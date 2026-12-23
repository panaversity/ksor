/**
 * What a served call COSTS, in database round trips (specs/ksor/round-trips).
 *
 * Beside the database a round trip is free and nobody counts them; a network
 * away, the count IS the latency. Traced on 2026-12-21 a `search` made twelve,
 * nine of them transaction envelope. This holds the count where pipelining put
 * it, per call, so a change that adds a round trip goes red on the call it
 * slowed — with and without a calibrated floor, because the gate must not be
 * what adds one.
 *
 * Counted in-process through the door's own pool. `KSOR_DB_CONNECT_PER_REQUEST`
 * is set so every transaction opens a connection the counter has instrumented;
 * the connect itself is not a query and is not counted.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applySchema,
  buildShippedProvider,
  contentPool,
  embedInput,
  embedIntent,
  GATE_PREDICATE_DIGEST,
  runIngest,
  vectorLiteral,
} from "@panaversity/ksor-content";
import { watchFlights } from "@panaversity/ksor-postgres";

import { composeFrom, type Composition } from "./compose.js";
import buildDefaultGateway from "./default-gateway.js";
import { createDoor, type Door } from "./http.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DIM = 8;
const TENANT = "round-trips";
const HOST = "127.0.0.1:8792";
const BODY =
  "Zebra compensation bands are reviewed every fiscal year by the compensation committee and published to all staff.";

const instanceText = (retrieval: string): string => `---
format: 2
name: ${TENANT}
title: Round Trips
description: A record served to count what a call costs.
database:
  dsn_env: KSOR_ROUND_TRIPS_DSN
embedding:
  provider: fake
  model: fake-embed-001
  dim: ${DIM}
${retrieval}---

# Round Trips

Answer ONLY from this record.
`;

const call = (name: string, args: Record<string, unknown>): Request =>
  new Request(`http://${HOST}/mcp`, {
    method: "POST",
    headers: {
      host: HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });

const ENV = [
  "KSOR_ROUND_TRIPS_DSN",
  "KSOR_AUTH",
  "PORT",
  "KSOR_MCP_PORT",
  "KSOR_DB_CONNECT_PER_REQUEST",
];

describe.runIf(adminDsn !== "")("database round trips per served call", () => {
  let admin: pg.Pool;
  let dbName: string;
  const saved: Record<string, string | undefined> = {};
  const opened: { composition: Composition; door: Door }[] = [];

  beforeAll(async () => {
    dbName = `ksor_rt_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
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
    const provider = buildShippedProvider("fake", { apiKey: null, dim: DIM });
    const [vector] = await embedIntent([embedInput("Compensation bands", "", BODY)], {
      provider,
      intent: "document",
    });
    await runIngest(seed, TENANT, async (c) => {
      await c.query(
        "INSERT INTO corpora (tenant_id, corpus_id, active_generation) VALUES ($1, $1, 1)",
        [TENANT],
      );
      for (const generation of [1, 2]) {
        await c.query(
          `INSERT INTO ingestion_runs (tenant_id, corpus_id, generation, state, source_commit,
                                       instance_bundle_sha256, schema_version, build_id, ledger_ids)
           VALUES ($1, $1, $2, $3, 'fixture', 'fixture', '2.5', 'sha256:fixture', ARRAY[]::text[])`,
          [TENANT, generation, generation === 1 ? "active" : "ready"],
        );
        const node = await c.query(
          `INSERT INTO content_nodes (tenant_id, generation, stable_id, kind, slug, title, audience, doc_status)
           VALUES ($1, $2, 'policies/compensation', 'document', 'compensation', 'Compensation bands',
                   ARRAY['public'], 'stable') RETURNING node_id`,
          [TENANT, generation],
        );
        await c.query(
          `INSERT INTO sources (tenant_id, generation, source_id, node_id, title, origin_path,
                                content_hash, embedding_model, chunk_policy)
           VALUES ($1, $3, 'compensation:prose', $2, 'Compensation bands', 'compensation:prose',
                   'hash', 'fake-embed-001', 'heading-aware-1500-content-only-v5')`,
          [TENANT, node.rows[0].node_id, generation],
        );
        await c.query(
          `INSERT INTO chunks (tenant_id, generation, source_id, ordinal, content, chunk_hash,
                               labels, embedding, embedding_status, embedding_model)
           VALUES ($1, $4, 'compensation:prose', 0, $2, md5($2), '{"source_type": "prose"}', $3,
                   'embedded', 'fake-embed-001')`,
          [TENANT, BODY, vectorLiteral(vector ?? []), generation],
        );
      }
    });
    await seed.end();

    for (const key of ENV) saved[key] = process.env[key];
    process.env["KSOR_ROUND_TRIPS_DSN"] = url.toString();
    process.env["KSOR_AUTH"] = "disabled-local";
    process.env["KSOR_DB_CONNECT_PER_REQUEST"] = "1";
    delete process.env["PORT"];
    delete process.env["KSOR_MCP_PORT"];
  }, 60_000);

  afterAll(async () => {
    for (const { composition, door } of opened) {
      await door.close();
      await composition.pool.end();
    }
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  const GATES = [
    ["gate off", ""],
    // A floor low enough that the in-corpus question is answered: the count
    // under test is the answering path's, with the gate evaluated.
    [
      "calibrated floor",
      `retrieval:\n  vector_floor: 0.01\n  floor_digest: ${GATE_PREDICATE_DIGEST}\n`,
    ],
  ] as const;

  describe.each(GATES)("%s", (_label, retrieval) => {
    let composition: Composition;
    let door: Door;
    let flights: () => number;

    const spent = async (request: Request): Promise<{ trips: number; text: string }> => {
      const before = flights();
      const response = await door.fetch(request);
      const text = await response.text();
      expect(response.status, text).toBe(200);
      return { trips: flights() - before, text };
    };

    beforeAll(async () => {
      composition = await composeFrom({
        instanceText: instanceText(retrieval),
        registration: buildDefaultGateway,
        version: "0.0.0-test",
      });
      flights = watchFlights(composition.pool);
      door = await createDoor(composition, { bind: { host: "127.0.0.1", port: 8792 } });
      opened.push({ composition, door });
    }, 60_000);

    it("search: at most 3 (is anything published · the search · the audit row)", async () => {
      const { trips, text } = await spent(
        call("search", { query: "when are zebra compensation bands reviewed", k: 3 }),
      );
      expect(text).toContain("compensation");
      expect(text).toContain('\\"abstained\\":false');
      expect(trips, `search made ${trips} database round trips`).toBeLessThanOrEqual(3);
    });

    it("read: at most 4 (resolve · chunks and frontmatter · commit · the audit row)", async () => {
      const { trips, text } = await spent(call("read", { slug: "compensation" }));
      expect(text).toContain("Zebra compensation bands");
      expect(trips, `read made ${trips} database round trips`).toBeLessThanOrEqual(4);
    });

    it("read of the version before, with its token: 5 (one asks if it may still be served)", async () => {
      const serve = (active: number, before: number): Promise<unknown> =>
        composition.pool.query(
          "UPDATE corpora SET active_generation = $1, rollback_generation = $2",
          [active, before],
        );
      await serve(1, 0);
      const found = await spent(call("search", { query: "zebra compensation bands", k: 1 }));
      const token = /\\"token\\":\\"([^"\\]+)/.exec(found.text)?.[1];
      await serve(2, 1);
      const { trips, text } = await spent(
        call("read", { slug: "compensation", snapshot_token: token }),
      );
      expect(text).toContain("Zebra compensation bands");
      expect(text).toContain('\\"snapshot_status\\":\\"pinned\\"');
      expect(trips, `read made ${trips} database round trips`).toBeLessThanOrEqual(5);
    });

    it("outline: at most 2 (the outline · the audit row)", async () => {
      const { trips, text } = await spent(call("outline", {}));
      expect(text).toContain("compensation");
      expect(trips, `outline made ${trips} database round trips`).toBeLessThanOrEqual(2);
    });

    it("/ready: 1", async () => {
      const { trips } = await spent(
        new Request(`http://${HOST}/ready`, { headers: { host: HOST } }),
      );
      expect(trips, `/ready made ${trips} database round trips`).toBeLessThanOrEqual(1);
    });
  });
});
