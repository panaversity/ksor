/**
 * The WORKER host (specs/ksor/workers §2): the door bound to a runtime that
 * hands it Requests and a bindings object, instead of a socket and a
 * filesystem.
 *
 * Driven here in Node, which is the half this tier can hold: the host's own
 * contract — it reads its database from a binding, it boots on the first
 * request and once, and every state a Worker deployment can be left in by a
 * missing setting REFUSES instead of serving. That the same code runs under
 * `workerd` is held by deploying the packed package (the recipe in
 * `packages/ksor/docs/deploying-workers.md`), not by this file.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { applySchema, contentPool, runIngest } from "@panaversity/ksor-content";

import buildDefaultGateway from "./default-gateway.js";
import { defineWorker } from "./worker-host.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DIM = 8;
const TENANT = "worker-host";
const HOST = "record.example.workers.dev";
const SNAPSHOT = "k1=d29ya2VyLWhvc3QtdGVzdC13b3JrZXItaG9zdC10ZXN0";

const INSTANCE = `---
format: 2
name: ${TENANT}
title: Worker Host
description: A record served by the Worker host.
database:
  dsn_env: KSOR_DB_URL
embedding:
  provider: fake
  model: fake-embed-001
  dim: ${DIM}
---

# Worker Host

Answer ONLY from this record.
`;

const get = (path: string): Request =>
  new Request(`https://${HOST}${path}`, { headers: { host: HOST } });
const toolsList = (): Request =>
  new Request(`https://${HOST}/mcp`, {
    method: "POST",
    headers: {
      host: HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });

// Everything the host or the door reads, so each case starts from nothing.
const ENV = [
  "KSOR_DB_URL",
  "KSOR_AUTH",
  "KSOR_AUDIENCE",
  "KSOR_SNAPSHOT_KEYS",
  "KSOR_ALLOWED_HOSTS",
  "KSOR_DB_CONNECT_PER_REQUEST",
  "KSOR_SSO_URL",
  "KSOR_MCP_RESOURCE_URL",
  "KSOR_JWT_ALLOWED_AUDIENCES",
  "PORT",
  "KSOR_MCP_PORT",
];

describe.runIf(adminDsn !== "")("the Worker host", () => {
  let admin: pg.Pool;
  let dbName: string;
  let dsn: string;
  const saved: Record<string, string | undefined> = {};

  const worker = (): ReturnType<typeof defineWorker> =>
    defineWorker({ instance: INSTANCE, registration: buildDefaultGateway, version: "0.0.0-test" });
  const env = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    HYPERDRIVE: { connectionString: dsn },
    KSOR_AUTH: "disabled-public",
    KSOR_SNAPSHOT_KEYS: SNAPSHOT,
    KSOR_ALLOWED_HOSTS: HOST,
    ...over,
  });

  beforeAll(async () => {
    for (const key of ENV) saved[key] = process.env[key];
    dbName = `ksor_wh_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    dsn = url.toString();
    const seed = contentPool(dsn, 2);
    await applySchema(seed, DIM);
    await seed.query(
      "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
      [TENANT],
    );
    await runIngest(seed, TENANT, async (c) => {
      await c.query(
        "INSERT INTO corpora (tenant_id, corpus_id, active_generation) VALUES ($1, $1, 1)",
        [TENANT],
      );
      await c.query(
        `INSERT INTO ingestion_runs (tenant_id, corpus_id, generation, state, source_commit,
                                     instance_bundle_sha256, schema_version, build_id, ledger_ids, policy)
         VALUES ($1, $1, 1, 'active', 'fixture', 'fixture', '2.5', 'sha256:fixture', ARRAY[]::text[],
                 '{"audiences":["staff"]}'::jsonb)`,
        [TENANT],
      );
      await c.query(
        `INSERT INTO content_nodes (tenant_id, generation, stable_id, kind, slug, title, audience, doc_status)
         VALUES ($1, 1, 'knowledge/one', 'document', 'one', 'One', ARRAY['public'], 'stable')`,
        [TENANT],
      );
    });
    await seed.end();
  }, 60_000);

  beforeEach(() => {
    for (const key of ENV) delete process.env[key];
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  it("serves the record from a database BINDING, booting on the first request and once", async () => {
    const host = worker();
    const bindings = env();
    const health = await host.fetch(get("/health"), bindings);
    expect(health.status, await health.clone().text()).toBe(200);
    const listed = await host.fetch(toolsList(), bindings);
    const text = await listed.text();
    expect(listed.status, text).toBe(200);
    for (const name of ["search", "read", "outline"]) expect(text).toContain(`"name":"${name}"`);
    await host.close();
  });

  it("logs a healthy start as information, and a short snapshot secret as an error", async () => {
    const errors: string[] = [];
    const info: string[] = [];
    const saved = { error: console.error, log: console.log };
    console.error = (...args: unknown[]): void => void errors.push(args.join(" "));
    console.log = (...args: unknown[]): void => void info.push(args.join(" "));
    try {
      const host = worker();
      expect((await host.fetch(get("/health"), env())).status).toBe(200);
      await host.close();
      expect(info.join("\n")).toMatch(/ksor serve ·[^]*generation/);
      expect(errors, "an alert on error lines would page somebody at every start").toEqual([]);

      const guessable = worker();
      const still = await guessable.fetch(get("/health"), env({ KSOR_SNAPSHOT_KEYS: "k1=abc" }));
      expect(still.status, "a warning, and the server still starts").toBe(200);
      await guessable.close();
    } finally {
      Object.assign(console, saved);
    }
    expect(errors.join("\n")).toMatch(/SHORT SECRET in KSOR_SNAPSHOT_KEYS \(k1\)/);
  });

  it("copies string bindings into the environment the door reads, and nothing else", async () => {
    const host = worker();
    const response = await host.fetch(get("/health"), env({ KSOR_ALLOWED_HOSTS: "other.example" }));
    // The Host allowlist came from the binding: this request's Host is not on it.
    expect(response.status).toBe(421);
    await host.close();
  });

  for (const [name, over, expected] of [
    ["no database binding", { HYPERDRIVE: undefined }, /HYPERDRIVE/],
    ["no snapshot keys", { KSOR_SNAPSHOT_KEYS: undefined }, /KSOR_SNAPSHOT_KEYS/],
    ["an address for a host", { KSOR_ALLOWED_HOSTS: `https://${HOST}` }, /KSOR_ALLOWED_HOSTS/],
    ["no auth configured", { KSOR_AUTH: undefined }, /KSOR_AUTH|KSOR_SSO_URL/],
    ["the local-only auth posture", { KSOR_AUTH: "disabled-local" }, /disabled-local|PUBLIC/],
    [
      "a restricted group and the door open to everyone",
      { KSOR_AUDIENCE: "public,staff" },
      /ksor-open-restricted[^]*KSOR_AUTH=disabled-behind-gateway/,
    ],
  ] as const) {
    it(`REFUSES with ${name}: 503, names the setting, serves nothing`, async () => {
      const logged: string[] = [];
      const original = console.error;
      console.error = (...args: unknown[]): void => void logged.push(args.join(" "));
      try {
        const host = worker();
        const response = await host.fetch(toolsList(), env(over));
        const body = await response.text();
        expect(response.status, body).toBe(503);
        expect(body, "a refusal must not answer as the record").not.toContain('"tools"');
        // The CAUSE goes to the operator's log, not to whoever called.
        expect(logged.join("\n")).toMatch(expected);
        expect(body).not.toMatch(/postgres:\/\//);
        await host.close();
      } finally {
        console.error = original;
      }
    });
  }

  it("serves a restricted group once the owner says their own gateway checks who asks", async () => {
    const host = worker();
    const over = { KSOR_AUDIENCE: "public,staff", KSOR_AUTH: "disabled-behind-gateway" };
    const response = await host.fetch(toolsList(), env(over));
    const body = await response.text();
    expect(response.status, body).toBe(200);
    expect(body).toContain('"tools"');
    await host.close();
  });

  it("a refused boot is retried on the next request, so fixing the setting needs no redeploy", async () => {
    const original = console.error;
    console.error = (): void => undefined;
    try {
      const host = worker();
      const refused = await host.fetch(get("/health"), env({ KSOR_SNAPSHOT_KEYS: undefined }));
      expect(refused.status).toBe(503);
      const served = await host.fetch(get("/health"), env());
      expect(served.status, await served.clone().text()).toBe(200);
      await host.close();
    } finally {
      console.error = original;
    }
  });
});
