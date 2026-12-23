/**
 * Search binds two pgvector settings, and one of them (`hnsw.iterative_scan`)
 * arrived in pgvector 0.8.0. On an older library the first search on a
 * connection is answered and the next ones fail with a "temporarily
 * unavailable" that never clears (run against a real 0.7.4, 2026-12-23).
 *
 * CI has one pgvector, a new one, so an older library is played here by the
 * place ksor asks: `pg_settings`, shadowed by a view without the setting.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runContentCli } from "./commands.js";
import { contentPool } from "./db.js";
import { grantIngest } from "./grant.js";
import { profileDoc, writeRecord } from "./ingest/fixtures/record-fixture.js";
import {
  applySchema,
  assertSchemaCompatible,
  assertVectorSettings,
  SchemaVersionError,
} from "./schema.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const MISSING = "hnsw.iterative_scan";

describe.runIf(adminDsn !== "")("a pgvector without the settings search binds", () => {
  let admin: pg.Pool;
  let work: string;
  const made: string[] = [];

  beforeAll(() => {
    admin = new pg.Pool({ connectionString: adminDsn, max: 2 });
    work = mkdtempSync(join(tmpdir(), "ksor-pgv-"));
    writeRecord(work, {
      name: "pgv",
      docs: { "leave.md": profileDoc({ title: "Leave", body: "# Leave\n\nTwenty-five days.\n" }) },
    });
    writeFileSync(join(work, "questions.txt"), "how many days of leave are there\n");
  });

  afterAll(async () => {
    for (const name of made) {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    }
    await admin?.end();
    rmSync(work, { recursive: true, force: true });
  }, 60_000);

  /** A scratch database, and a switch that makes its library look old to every new connection. */
  const scratch = async (): Promise<{ dsn: string; age: () => Promise<void> }> => {
    const name = `ksor_pgv_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    made.push(name);
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(adminDsn);
    url.pathname = `/${name}`;
    const dsn = url.toString();
    const age = (): Promise<void> =>
      using(dsn, async (pool) => {
        await pool.query(
          `CREATE VIEW public.pg_settings AS
             SELECT * FROM pg_catalog.pg_settings WHERE name <> '${MISSING}'`,
        );
        await pool.query(`ALTER DATABASE ${name} SET search_path = public, pg_catalog`);
      });
    return { dsn, age };
  };

  /** One connection, so two asks in a row are asked of the same one. */
  const using = async <T>(dsn: string, op: (pool: pg.Pool) => Promise<T>): Promise<T> => {
    const pool = contentPool(dsn, 1);
    try {
      return await op(pool);
    } finally {
      await pool.end();
    }
  };

  const ksor = async (
    dsn: string,
    verb: string,
    ...flags: string[]
  ): Promise<{ code: number; err: string }> => {
    const saved = process.env["KSOR_DB_URL"];
    process.env["KSOR_DB_URL"] = dsn;
    const err: string[] = [];
    const spies = [
      vi.spyOn(process.stderr, "write").mockImplementation((s) => (err.push(String(s)), true)),
      vi.spyOn(process.stdout, "write").mockImplementation(() => true),
    ];
    try {
      const code = await runContentCli([verb, "--instance", join(work, "instance.md"), ...flags]);
      return { code, err: err.join("") };
    } finally {
      for (const spy of spies) spy.mockRestore();
      process.env["KSOR_DB_URL"] = saved;
    }
  };

  it("serving refuses, naming the setting, what was found, the minimum and the fix", async () => {
    const { dsn, age } = await scratch();
    const found = await using(dsn, async (pool) => {
      await applySchema(pool, 1536);
      const r = await pool.query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
      return String(r.rows[0].extversion);
    });
    await age();
    await using(dsn, async (pool) => {
      // Twice on one connection: the first ask is what loads the library, and
      // the answer must not depend on whether it was loaded already.
      for (const loaded of [false, true]) {
        const error = await assertSchemaCompatible(pool).catch((e: unknown) => e);
        expect(error, `library already loaded: ${loaded}`).toBeInstanceOf(SchemaVersionError);
        const { message } = error as Error;
        for (const part of [MISSING, found, "0.8.0", "ALTER EXTENSION vector UPDATE"]) {
          expect(message).toContain(part);
        }
        expect(message, "only what is missing is named").not.toContain("hnsw.ef_search");
      }
    });
  }, 60_000);

  it("a server that has every setting passes, however old its extension row reads", async () => {
    // The settings come from the library. A server upgraded without
    // `ALTER EXTENSION` works, so it must not be stopped for its version row.
    const { dsn } = await scratch();
    await using(dsn, async (pool) => {
      await applySchema(pool, 1536);
      await pool.query("UPDATE pg_extension SET extversion = '0.6.0' WHERE extname = 'vector'");
      await expect(assertVectorSettings(pool)).resolves.toBeUndefined();
      await expect(assertSchemaCompatible(pool)).resolves.toBeUndefined();
    });
  }, 60_000);

  it("`schema --apply` refuses before it makes a single table", async () => {
    const { dsn, age } = await scratch();
    await age();
    const { code, err } = await ksor(dsn, "schema", "--apply");
    expect(code, err).toBe(3);
    expect(err).toContain(MISSING);
    const made = await using(dsn, (pool) =>
      pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"),
    );
    expect(made.rows, "nothing half-made is left behind").toEqual([]);
  }, 60_000);

  it("`schema --apply` says so on a database that already has the schema", async () => {
    const { dsn, age } = await scratch();
    await using(dsn, (pool) => applySchema(pool, 1536));
    await age();
    const { code, err } = await ksor(dsn, "schema", "--apply");
    expect(code, err).toBe(3);
    expect(err).toContain(MISSING);
  }, 60_000);

  it("`calibrate` refuses before it pays for a single embedding", async () => {
    const { dsn, age } = await scratch();
    await using(dsn, async (pool) => {
      await applySchema(pool, 1536);
      await grantIngest(pool, "pgv");
    });
    const published = await ksor(dsn, "ingest", "--flip");
    expect(published.code, published.err).toBe(0);
    await age();
    const { code, err } = await ksor(
      dsn,
      "calibrate",
      "--queries-file",
      join(work, "questions.txt"),
    );
    expect(code, err).toBe(3);
    expect(err).toContain(MISSING);
  }, 60_000);
});
