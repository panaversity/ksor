/**
 * CORS, over a real socket — the wiring `cors.test.ts` cannot hold.
 *
 * The rule's table says which origin is granted; this says the DOOR does it:
 * that a preflight is answered before auth and before the boot gate, that a
 * REFUSAL still carries the grant (a browser client that cannot read a 503 or a
 * 401 cannot tell its user why), and that everything a non-browser client sees
 * is exactly as it was.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";

import { exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compose } from "./compose.js";
import { runHttp } from "./node-host.js";
import type { ServerType } from "@hono/node-server";

const PORT = 8866;
const BASE = `http://127.0.0.1:${PORT}`;
const APP = "https://app.example.com";

const INSTANCE = `---
format: 2
name: cors-fixture
title: CORS Fixture
description: Drives the door's CORS answers over a real socket.
database:
  dsn_env: KSOR_CORS_DSN
embedding:
  provider: fake
---

Answer only from this fixture.
`;

const TOOLS_LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

describe("the door answers CORS for the origins it was told about, and nobody else", () => {
  let server: ServerType;
  let pool: { end: () => Promise<void> };
  const saved = { ...process.env };

  beforeAll(async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ksor-cors-"));
    const instancePath = path.join(dir, "instance.md");
    writeFileSync(instancePath, INSTANCE);
    // No database is reached: the boot defers, so `/mcp` answers its refusal —
    // which is the reply a browser most needs to be allowed to read.
    process.env["KSOR_CORS_DSN"] = "postgres://ksor:ksor@127.0.0.1:1/ksor";
    process.env["KSOR_AUTH"] = "disabled-local";
    process.env["KSOR_MCP_PORT"] = String(PORT);
    process.env["KSOR_ALLOWED_ORIGINS"] = APP;
    process.env["KSOR_READ_RETRY_ATTEMPTS"] = "1";
    process.env["KSOR_READ_RETRY_BACKOFF_S"] = "0";
    const composition = await compose(instancePath, "0.0.0-test");
    pool = composition.pool;
    server = await runHttp(composition);
  }, 60_000);

  afterAll(async () => {
    server?.close();
    await pool?.end().catch(() => undefined);
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  const preflight = (origin: string, pathname = "/mcp", method = "POST") =>
    fetch(`${BASE}${pathname}`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": method,
        "access-control-request-headers": "authorization, content-type, mcp-protocol-version",
      },
    });

  const post = (headers: Record<string, string>) =>
    fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: TOOLS_LIST,
    });

  it("answers a listed origin's preflight with 204 and the grant, before auth or the boot gate", async () => {
    const res = await preflight(APP);
    expect(res.status, await res.text()).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("access-control-allow-methods")).toBe("POST");
    expect(res.headers.get("access-control-allow-headers")).toBe(
      "authorization, content-type, mcp-protocol-version",
    );
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    // The hardening pair still rides on it.
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("lets that origin READ a refusal: the 503 of a door whose store is down carries the grant", async () => {
    const res = await post({ origin: APP });
    expect(res.status, "the store is unreachable, so this door refuses").toBeGreaterThanOrEqual(
      400,
    );
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");
    expect(res.headers.get("vary")).toContain("Origin");
  });

  it("refuses an unlisted origin at the gate, with no grant on either request", async () => {
    for (const res of [
      await preflight("https://evil.example.com"),
      await post({ origin: "https://evil.example.com" }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("changes nothing for a client that sends no Origin", async () => {
    const res = await post({});
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-expose-headers")).toBeNull();
  });

  it("grants nothing on the probes, even to a listed origin", async () => {
    const res = await fetch(`${BASE}/health`, { headers: { origin: APP } });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(
      (await preflight(APP, "/health", "GET")).headers.get("access-control-allow-origin"),
    ).toBeNull();
  });

  it("an OPTIONS that is not a preflight is still not a route", async () => {
    const res = await fetch(`${BASE}/mcp`, { method: "OPTIONS", headers: { origin: APP } });
    expect(res.status).toBe(404);
  });
});

/**
 * The flow a browser-based client actually walks: no token, a 401 naming the
 * metadata document, then that document. Each step is a cross-origin read, so
 * each has to carry the grant — and `WWW-Authenticate` has to be EXPOSED, or
 * script sees a 401 with no way to learn where to sign in.
 */
describe("a browser client can walk the sign-in handshake", () => {
  const DOOR_PORT = 8867;
  const AS_PORT = 8868;
  const DOOR = `http://127.0.0.1:${DOOR_PORT}`;
  const RESOURCE = `${DOOR}/mcp`;
  const METADATA = "/.well-known/oauth-protected-resource/mcp";
  let server: ServerType;
  let as: Server;
  let pool: { end: () => Promise<void> };
  const saved = { ...process.env };

  beforeAll(async () => {
    const { publicKey } = await generateKeyPair("RS256", { extractable: true });
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    const issuer = `http://127.0.0.1:${AS_PORT}`;
    as = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/.well-known/oauth-authorization-server") {
        res.end(JSON.stringify({ issuer, jwks_uri: `${issuer}/jwks` }));
      } else if (req.url === "/jwks") {
        res.end(JSON.stringify({ keys: [jwk] }));
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => as.listen(AS_PORT, "127.0.0.1", resolve));

    const dir = mkdtempSync(path.join(os.tmpdir(), "ksor-cors-sso-"));
    const instancePath = path.join(dir, "instance.md");
    writeFileSync(instancePath, INSTANCE);
    delete process.env["KSOR_AUTH"];
    process.env["KSOR_CORS_DSN"] = "postgres://ksor:ksor@127.0.0.1:1/ksor";
    process.env["KSOR_MCP_PORT"] = String(DOOR_PORT);
    process.env["KSOR_ALLOWED_ORIGINS"] = APP;
    process.env["KSOR_SSO_URL"] = issuer;
    process.env["KSOR_MCP_RESOURCE_URL"] = RESOURCE;
    process.env["KSOR_JWT_ALLOWED_AUDIENCES"] = RESOURCE;
    process.env["KSOR_READ_RETRY_ATTEMPTS"] = "1";
    process.env["KSOR_READ_RETRY_BACKOFF_S"] = "0";
    const composition = await compose(instancePath, "0.0.0-test");
    pool = composition.pool;
    server = await runHttp(composition);
  }, 60_000);

  afterAll(async () => {
    server?.close();
    await new Promise<void>((resolve) => as?.close(() => resolve()));
    await pool?.end().catch(() => undefined);
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  it("the 401 carries the grant and exposes the challenge that names the metadata document", async () => {
    const res = await fetch(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", origin: APP },
      body: TOOLS_LIST,
    });
    expect(res.status, await res.text()).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${DOOR}${METADATA}"`);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");
  });

  it("the metadata document answers that origin, preflight and read", async () => {
    const pre = await fetch(`${DOOR}${METADATA}`, {
      method: "OPTIONS",
      headers: { origin: APP, "access-control-request-method": "GET" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toBe("GET");

    const res = await fetch(`${DOOR}${METADATA}`, { headers: { origin: APP } });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(await res.json()).toEqual({
      resource: RESOURCE,
      authorization_servers: [`http://127.0.0.1:${AS_PORT}`],
    });
  });
});
