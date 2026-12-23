/**
 * The per-reader limit at the door, with real signed tokens: it is applied to
 * the verified reader, before any work is done for them, and a batch counts for
 * what it holds. No database: what is asserted happens before one is asked.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compose, type Composition } from "./compose.js";
import { createDoor, type Door } from "./http.js";
import { READER_LIMIT_ENV } from "./reader-limit.js";

const RESOURCE = "https://records.example.com/mcp";
const INSTANCE = `---
format: 2
name: limit-fixture
title: Limit Fixture
description: Drives the per-reader limit.
database:
  dsn_env: KSOR_LIMIT_DSN
embedding:
  provider: fake
---

Answer only from this fixture.
`;
const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

describe("one reader cannot use up the door", () => {
  const saved = { ...process.env };
  let dir: string;
  let as: Server;
  let composition: Composition;
  let door: Door;
  let token: (sub: string) => Promise<string>;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    let issuer = "";
    as = createServer((req, res) => {
      const body =
        req.url === "/jwks"
          ? { keys: [jwk] }
          : req.url === "/.well-known/oauth-authorization-server"
            ? { issuer, jwks_uri: `${issuer}/jwks` }
            : null;
      res.writeHead(body === null ? 404 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
    await new Promise<void>((done) => as.listen(0, "127.0.0.1", done));
    issuer = `http://127.0.0.1:${(as.address() as AddressInfo).port}`;
    token = (sub) =>
      new SignJWT({ sub })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuedAt()
        .setIssuer(issuer)
        .setAudience(RESOURCE)
        .setExpirationTime("10m")
        .sign(privateKey);

    dir = mkdtempSync(path.join(os.tmpdir(), "ksor-limit-"));
    writeFileSync(path.join(dir, "instance.md"), INSTANCE);
    delete process.env["KSOR_AUTH"];
    Object.assign(process.env, {
      KSOR_LIMIT_DSN: "postgres://ksor:ksor@127.0.0.1:1/ksor",
      KSOR_SSO_URL: issuer,
      KSOR_MCP_RESOURCE_URL: RESOURCE,
      KSOR_JWT_ALLOWED_AUDIENCES: RESOURCE,
      KSOR_READ_RETRY_ATTEMPTS: "1",
      KSOR_READ_RETRY_BACKOFF_S: "0",
      [READER_LIMIT_ENV]: "3",
    });
    composition = await compose(path.join(dir, "instance.md"), "0.0.0-test");
    door = await createDoor(composition, { bind: { host: "0.0.0.0", port: 443 } });
  }, 60_000);

  afterAll(async () => {
    await door?.close();
    await composition?.pool.end().catch(() => undefined);
    as?.close();
    rmSync(dir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  const post = async (bearer: string, body: unknown = LIST): Promise<Response> =>
    door.fetch(
      new Request(RESOURCE, {
        method: "POST",
        headers: {
          host: "records.example.com",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify(body),
      }),
    );

  it("answers 429 with a wait once a reader is over, and still serves another", async () => {
    const ana = await token("ana");
    for (let i = 0; i < 3; i += 1) expect((await post(ana)).status).not.toBe(429);
    const over = await post(ana);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await over.text()).toContain("3 a minute");
    expect((await post(await token("ben"))).status, "ben has their own allowance").not.toBe(429);
  });

  it("a fresh token for the same reader is the same reader", async () => {
    expect((await post(await token("ana"))).status).toBe(429);
  });

  it("counts a batch by what it holds", async () => {
    expect((await post(await token("cat"), [LIST, LIST, LIST, LIST])).status).toBe(429);
  });

  it("does not let a forged token spend anybody's allowance", async () => {
    const forged = `${(await token("dee")).split(".").slice(0, 2).join(".")}.AAAA`;
    for (let i = 0; i < 5; i += 1) expect((await post(forged)).status).toBe(401);
    expect((await post(await token("dee"))).status).not.toBe(429);
  });

  it("says at boot what each reader is allowed", () => {
    expect(door.keyLines.join("\n")).toContain("at most 3 requests a minute each");
  });
});
