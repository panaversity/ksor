/**
 * How long the boot checks make a fresh process WAIT on the database
 * (specs/ksor/round-trips §3b).
 *
 * A container pays the boot checks once per start. A host that starts an
 * instance per burst pays them constantly: measured on Cloudflare, composing
 * the door took over a second, nearly all of it the checks waiting in a queue
 * behind each other. Traced on 2026-12-22 they were six checks run strictly in
 * turn — about sixteen round trips, connection included.
 *
 * The checks do not depend on each other, so they run TOGETHER and the wait is
 * the longest one, not the sum. This holds that, measured the only way that
 * does not depend on how fast the machine is: boot through a proxy that delays
 * every chunk, boot again without it, and divide the difference by the delay.
 * What is left is how many round trips deep the wait was.
 */
import { randomBytes } from "node:crypto";
import net from "node:net";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applySchema, contentPool, runIngest } from "@panaversity/ksor-content";

import { composeFrom } from "./compose.js";
import buildDefaultGateway from "./default-gateway.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DIM = 8;
const TENANT = "boot-trips";
const DELAY_MS = 40;

const INSTANCE = `---
format: 2
name: ${TENANT}
title: Boot Trips
description: A record booted to count what its checks cost.
database:
  dsn_env: KSOR_BOOT_TRIPS_DSN
embedding:
  provider: fake
  model: fake-embed-001
  dim: ${DIM}
---

# Boot Trips

Answer ONLY from this record.
`;

/** A TCP proxy delaying every chunk each way, in order: one round trip costs 2 × DELAY_MS. */
function delayProxy(target: { host: string; port: number }): Promise<net.Server> {
  const relay = (from: net.Socket, to: net.Socket): void => {
    let last: Promise<unknown> = Promise.resolve();
    from.on("data", (chunk) => {
      const due = new Promise((resolve) => setTimeout(resolve, DELAY_MS));
      last = Promise.all([last, due]).then(() => {
        if (!to.destroyed) to.write(chunk);
      });
    });
    from.on("close", () => void last.then(() => to.end()));
    from.on("error", () => to.destroy());
  };
  const server = net.createServer((client) => {
    const upstream = net.connect(target.port, target.host);
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    relay(client, upstream);
    relay(upstream, client);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const ENV = ["KSOR_BOOT_TRIPS_DSN", "KSOR_AUTH", "PORT", "KSOR_MCP_PORT"];

describe.runIf(adminDsn !== "")("database round trips the boot checks wait on", () => {
  let admin: pg.Pool;
  let dbName: string;
  let direct: string;
  let delayed: string;
  let proxy: net.Server;
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    dbName = `ksor_boot_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    direct = url.toString();
    const seed = contentPool(direct, 2);
    await applySchema(seed, DIM);
    await seed.query(
      "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
      [TENANT],
    );
    // A PUBLISHED generation, so the governance gate runs all of its queries:
    // an empty record returns after the first and would flatter the count.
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

    proxy = await delayProxy({ host: url.hostname, port: Number(url.port || 5432) });
    const through = new URL(direct);
    through.hostname = "127.0.0.1";
    through.port = String((proxy.address() as net.AddressInfo).port);
    delayed = through.toString();

    for (const key of ENV) saved[key] = process.env[key];
    process.env["KSOR_AUTH"] = "disabled-local";
    delete process.env["PORT"];
    delete process.env["KSOR_MCP_PORT"];
  }, 60_000);

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise((resolve) => proxy?.close(resolve));
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  const bootMs = async (dsn: string): Promise<number> => {
    process.env["KSOR_BOOT_TRIPS_DSN"] = dsn;
    const started = performance.now();
    const composition = await composeFrom({
      instanceText: INSTANCE,
      registration: buildDefaultGateway,
      version: "0.0.0-test",
    });
    const elapsed = performance.now() - started;
    expect(composition.bootVerified(), "the checks must have RUN, not been deferred").toBe(true);
    await composition.pool.end();
    return elapsed;
  };
  const median = (values: number[]): number =>
    values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

  it("the boot checks wait at most 9 round trips deep, connection included", async () => {
    const plain: number[] = [];
    const slow: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      plain.push(await bootMs(direct));
      slow.push(await bootMs(delayed));
    }
    const deep = (median(slow) - median(plain)) / (2 * DELAY_MS);
    expect(
      deep,
      `boot waited ${deep.toFixed(1)} round trips deep ` +
        `(${median(plain).toFixed(0)} ms direct, ${median(slow).toFixed(0)} ms through a ` +
        `${2 * DELAY_MS} ms round trip) — the checks are queueing behind each other again`,
    ).toBeLessThanOrEqual(9);
  }, 60_000);
});
