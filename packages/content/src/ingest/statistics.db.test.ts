/**
 * Postgres plans a search from statistics about the tables, and a table nobody
 * has analyzed has none. Right after a first load that is every table ksor
 * searches: on 7,820 passages three of three searches ran into the 15 second
 * limit, and after ANALYZE the same three took about a quarter of a second
 * (2026-12-23). Postgres gets round to it by itself, some time later.
 *
 * So ingest does it, before the generation can be served. `autovacuum` is off
 * for these tables, or this would pass whenever Postgres happened to be quick.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { contentPool } from "../db.js";
import { buildShippedProvider } from "../lib/providers/registry.js";
import { applySchema } from "../schema.js";
import { buildGeneration, type BuildReport } from "./build.js";
import { instanceOf, profileDoc, writeRecord } from "./fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const T = "statistics";
const TABLES = ["chunks", "content_nodes", "sources"];
const LOGIN = `stats_login_${randomBytes(6).toString("hex")}`;

describe.runIf(adminDsn !== "")("a published generation comes with statistics", () => {
  let admin: pg.Pool;
  let work: string;
  let pool: pg.Pool;
  let dbName: string;
  let url: URL;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    work = mkdtempSync(join(tmpdir(), "ksor-stats-"));
    writeRecord(work, {
      name: T,
      docs: {
        "leave.md": profileDoc({
          title: "Leave",
          body: "# Leave\n\nFull-time staff take twenty-five days of paid leave in a year.\n",
        }),
      },
    });
    await admin.query(`CREATE ROLE ${LOGIN} LOGIN PASSWORD 'statistics'`);
  });

  beforeEach(async () => {
    await pool?.end();
    if (dbName !== undefined) await admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`);
    dbName = `ksor_stats_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    pool = contentPool(url.toString(), 2);
    await applySchema(pool, 1536);
    await pool.query(
      "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
      [T],
    );
    for (const table of TABLES) {
      await pool.query(`ALTER TABLE ${table} SET (autovacuum_enabled = false)`);
    }
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.query(`DROP ROLE IF EXISTS ${LOGIN}`);
    await admin?.end();
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  }, 60_000);

  const load = async (on: pg.Pool, flip: boolean): Promise<{ r: BuildReport; said: string }> => {
    const said: string[] = [];
    const r = await buildGeneration(on, instanceOf(T, T), {
      provider: buildShippedProvider("fake", { apiKey: null }),
      recordRoot: work,
      flip,
      sourceCommit: "statistics",
      onReport: (line) => said.push(line),
    });
    return { r, said: said.join("\n") };
  };
  const analyzed = async (): Promise<string[]> =>
    (
      await pool.query(
        "SELECT DISTINCT tablename FROM pg_stats WHERE tablename = ANY($1) ORDER BY 1",
        [TABLES],
      )
    ).rows.map((row: { tablename: string }) => row.tablename);

  it("they exist for every table a search joins, before the generation is served", async () => {
    expect(await analyzed(), "the premise: nobody has looked yet").toEqual([]);
    const { r, said } = await load(pool, true);
    expect(r.flipped, String(r.refusal)).toBe(true);
    expect(await analyzed()).toEqual(TABLES);
    const late = await pool.query(
      `SELECT s.relname FROM pg_stat_user_tables s, corpora c
        WHERE s.relname = ANY($1) AND s.last_analyze > c.updated_at`,
      [TABLES],
    );
    expect(late.rows, "analyzed after the generation was already being served").toEqual([]);
    expect(said, "nothing to say when it worked").not.toContain("ANALYZE");
  }, 60_000);

  it("a login that may not refresh them publishes all the same, and says so", async () => {
    // Able to publish, and the owner of nothing: a login made for one job.
    await admin.query(`GRANT sor_content_ingest TO ${LOGIN}`);
    const own = new URL(url);
    own.username = LOGIN;
    own.password = "statistics";
    const limited = contentPool(own.toString(), 2);
    try {
      const { r, said } = await load(limited, true);
      expect(r.flipped, String(r.refusal)).toBe(true);
      expect(await analyzed()).toEqual([]);
      expect(said).toContain("ANALYZE chunks, content_nodes, sources");
      expect(said.split("\n").filter((line) => line.includes("ANALYZE")).length).toBe(1);
    } finally {
      await limited.end();
    }
  }, 60_000);

  it("nor does somebody else's long VACUUM hold a publish up", async () => {
    // It lets the rows in and keeps ANALYZE out for as long as it runs, which
    // on a large table can be hours.
    const busy = new pg.Client({ connectionString: url.toString() });
    await busy.connect();
    try {
      await busy.query("BEGIN; LOCK TABLE chunks IN SHARE UPDATE EXCLUSIVE MODE");
      const { r, said } = await load(pool, true);
      expect(r.flipped, String(r.refusal)).toBe(true);
      expect(said).toContain("statistics: not refreshed");
    } finally {
      await busy.end();
    }
  }, 30_000);
});
