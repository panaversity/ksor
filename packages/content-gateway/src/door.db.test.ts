/**
 * The door is a HANDLER, and a host is what binds it (specs/ksor/workers §1).
 *
 * Every other suite here reaches the door through a spawned process and a
 * listening socket, so none of them could notice if the door needed either.
 * This one composes from TEXT — no `instance.md`, no `system/gateways/` on
 * disk — and calls `fetch` directly, with no port bound. That is the shape a
 * host with no filesystem and no listener has to use, and the Node host is
 * rebuilt on the same two functions, so the existing suites hold that half.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applySchema,
  contentPool,
  runIngest,
  type EmbeddingState,
} from "@panaversity/ksor-content";

import { composeFrom, type Composition } from "./compose.js";
import buildDefaultGateway from "./default-gateway.js";
import { createDoor, type Door } from "./http.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DIM = 8;
const TENANT = "door-handler";
const HOST = "127.0.0.1:8790";

const INSTANCE = `---
format: 2
name: ${TENANT}
title: Door Handler
description: A record served with no file and no socket.
database:
  dsn_env: KSOR_DOOR_TEST_DSN
embedding:
  provider: fake
  model: fake-embed-001
  dim: ${DIM}
---

# Door Handler

Answer ONLY from this record.
`;

const rpc = (method: string, id = 1): Request =>
  new Request(`http://${HOST}/mcp`, {
    method: "POST",
    headers: {
      host: HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }),
  });

describe.runIf(adminDsn !== "")("the door as a fetch handler (no file, no socket)", () => {
  let admin: pg.Pool;
  let dbName: string;
  let composition: Composition;
  let door: Door;
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    dbName = `ksor_door_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    const seed = contentPool(url.toString(), 2);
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
                                     instance_bundle_sha256, schema_version, build_id, ledger_ids)
         VALUES ($1, $1, 1, 'active', 'fixture', 'fixture', '2.5', 'sha256:fixture', ARRAY[]::text[])`,
        [TENANT],
      );
      await c.query(
        `INSERT INTO content_nodes (tenant_id, generation, stable_id, kind, slug, title, audience, doc_status)
         VALUES ($1, 1, 'knowledge/one', 'document', 'one', 'One', ARRAY['public'], 'stable')`,
        [TENANT],
      );
    });
    await seed.end();

    for (const key of ["KSOR_DOOR_TEST_DSN", "KSOR_AUTH", "PORT", "KSOR_MCP_PORT"]) {
      saved[key] = process.env[key];
    }
    process.env["KSOR_DOOR_TEST_DSN"] = url.toString();
    process.env["KSOR_AUTH"] = "disabled-local";
    delete process.env["PORT"];
    delete process.env["KSOR_MCP_PORT"];

    composition = await composeFrom({
      instanceText: INSTANCE,
      registration: buildDefaultGateway,
      version: "0.0.0-test",
    });
    door = await createDoor(composition, { bind: { host: "127.0.0.1", port: 8790 } });
  }, 60_000);

  afterAll(async () => {
    await door?.close();
    await composition?.pool.end();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  it("answers /health and /ready through fetch alone", async () => {
    const health = await door.fetch(
      new Request(`http://${HOST}/health`, { headers: { host: HOST } }),
    );
    expect(health.status, await health.clone().text()).toBe(200);
    const ready = await door.fetch(
      new Request(`http://${HOST}/ready`, { headers: { host: HOST } }),
    );
    expect(ready.status, await ready.clone().text()).toBe(200);
  });

  it("serves the record's tools over /mcp with no listener", async () => {
    const response = await door.fetch(rpc("tools/list"));
    const text = await response.text();
    expect(response.status, text).toBe(200);
    // A 2025-era request is answered as one SSE frame; the payload is its data line.
    const payload = text.startsWith("{") ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? text);
    const names = (JSON.parse(payload) as { result: { tools: { name: string }[] } }).result.tools
      .map((tool) => tool.name)
      .sort();
    expect(names).toEqual(["outline", "read", "search"]);
  });

  it("keeps the rebind gate around the handler: a foreign Host is refused", async () => {
    const response = await door.fetch(
      new Request("http://evil.example/health", { headers: { host: "evil.example" } }),
    );
    expect(response.status, await response.clone().text()).toBe(421);
  });

  it("answers a platform's probe whatever Host it sends, and nothing else", async () => {
    // A platform checks an instance by its address, not by the public name in
    // KSOR_ALLOWED_HOSTS, and a refused check keeps a healthy server out of use.
    const at = (path: string): Promise<Response> =>
      Promise.resolve(
        door.fetch(new Request(`http://10.0.0.9:8790${path}`, { headers: { host: "10.0.0.9" } })),
      );
    expect(await (await at("/live")).json()).toEqual({ live: true });
    expect(await (await at("/ready")).json()).toEqual({ ready: true });
    expect((await at("/health")).status).toBe(421);
    expect((await at("/.well-known/oauth-protected-resource/mcp")).status).toBe(421);
  });

  it("keeps the Origin check on a probe: a web page may not ask", async () => {
    const response = await door.fetch(
      new Request(`http://${HOST}/ready`, {
        headers: { host: HOST, origin: "https://evil.example" },
      }),
    );
    expect(response.status).toBe(403);
  });

  it("/health says what the embedding provider last answered", async () => {
    const health = async (state: EmbeddingState): Promise<string> => {
      const at = await createDoor({ ...composition, embeddingState: () => state } as Composition, {
        bind: { host: "127.0.0.1", port: 8790 },
      });
      const response = await at.fetch(
        new Request(`http://${HOST}/health`, { headers: { host: HOST } }),
      );
      return ((await response.json()) as { embedding_provider: string }).embedding_provider;
    };
    expect(await health("not-asked")).toBe("not asked yet");
    expect(await health("ok")).toBe("ok");
    expect(await health("key-refused")).toMatch(/KEY REFUSED/);
    expect(await health("unavailable")).toMatch(/NOT ANSWERING/);
  });

  it("refuses a public bind with local-only auth, exactly as the Node host does", async () => {
    await expect(
      createDoor(composition, { bind: { host: "0.0.0.0", port: 8790 } }),
    ).rejects.toThrow(/disabled-local|loopback/i);
  });

  it("the protocol step is swappable, and ksor's gates stay around the swap", async () => {
    let calls = 0;
    const swapped = await createDoor(composition, {
      bind: { host: "127.0.0.1", port: 8790 },
      mcpHandler: () => ({
        fetch: async () => {
          calls += 1;
          return Response.json({ swapped: true });
        },
        close: async () => {},
      }),
    });
    const ok = await swapped.fetch(rpc("tools/list"));
    expect(await ok.json()).toEqual({ swapped: true });
    const refused = await swapped.fetch(
      new Request("http://evil.example/mcp", { method: "POST", headers: { host: "evil.example" } }),
    );
    expect(refused.status).toBe(421);
    expect(calls, "the swapped handler must not see a request the gate refused").toBe(1);
    await swapped.close();
  });
});
