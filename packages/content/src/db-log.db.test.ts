/**
 * A failed read tells the caller only that the store is unavailable, on
 * purpose. The reason went nowhere: a statement that timed out and a setting
 * the database does not know looked the same to the person running the server.
 *
 * It goes to stderr now, and the other half matters as much: what is written
 * never carries a value from a query, a connection string or a person's text.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contentPool, ContentStoreError, runRead, type DbOp } from "./db.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const PRIVATE = "finance_director_dismissed";

describe.runIf(adminDsn !== "")("what a failed read tells the operator", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let dbName: string;
  let logged: string[];

  beforeAll(async () => {
    // Its own database, so the runtime role this reads under is the only thing
    // it needs from the cluster.
    dbName = `ksor_dblog_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    pool = contentPool(url.toString(), 1);
    await pool.query("CREATE EXTENSION vector");
    await pool.query(
      `DO $$ BEGIN CREATE ROLE sor_content_runtime NOLOGIN;
       EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`,
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, "error").mockImplementation(
      (line: unknown) => void logged.push(String(line)),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const failing = async (op: DbOp<unknown>, on: pg.Pool = pool): Promise<Error> => {
    const error = await runRead(on, "t", op).catch((e: unknown) => e);
    expect(error, "the caller is told the store is unavailable").toBeInstanceOf(ContentStoreError);
    return error as Error;
  };

  it("a statement that ran out of time is named, and the caller is not told", async () => {
    const error = await failing(async (c) => {
      await c.query("SET LOCAL statement_timeout = '20ms'");
      await c.query("SELECT pg_sleep(5)");
    });
    expect(logged.join("\n")).toContain("57014");
    expect(logged.join("\n")).toContain("ran past its time limit");
    expect(error.message).toBe("content store temporarily unavailable (DatabaseError)");
  });

  it("a setting the database does not know is not mistaken for an outage", async () => {
    // What an old pgvector answers, and what "temporarily unavailable" hid.
    await failing(async (c) => {
      await c.query("SELECT '[1]'::vector");
      await c.query("SELECT set_config('hnsw.not_a_setting', 'on', true)");
    });
    expect(logged.join("\n")).toContain("42602");
    expect(logged.join("\n")).toContain("does not know a setting");
  });

  it("a message that quotes a query's value is withheld, and its code is not", async () => {
    const op: DbOp<unknown> = (c) => c.query("SELECT ($1::text)::regconfig", [PRIVATE]);
    const raw = await pool
      .query("SELECT ($1::text)::regconfig", [PRIVATE])
      .catch((e: unknown) => e);
    expect((raw as Error).message, "the premise: Postgres does quote it").toContain(PRIVATE);

    await failing(op);
    expect(logged.join("\n")).toContain((raw as { code: string }).code);
    expect(logged.join("\n")).not.toContain(PRIVATE);
  });

  it("nothing from a connection string is written, for a refused login or a dead address", async () => {
    vi.stubEnv("KSOR_READ_RETRY_ATTEMPTS", "1");
    const at = new URL(adminDsn);
    const cases = [
      { dsn: `postgresql://nobody_here:hunter2@${at.host}/${dbName}`, code: /28P01|28000/ },
      { dsn: `postgresql://reader_x:hunter2@127.0.0.1:1/secret_name`, code: /ECONNREFUSED/ },
    ];
    for (const { dsn, code } of cases) {
      const dead = contentPool(dsn, 1);
      try {
        await failing((c) => c.query("SELECT 1"), dead);
      } finally {
        await dead.end();
      }
      const line = logged.join("\n");
      expect(line).toMatch(code);
      for (const part of [
        "nobody_here",
        "reader_x",
        "hunter2",
        "secret_name",
        "127.0.0.1",
        dbName,
      ]) {
        expect(line, `${code} must not carry ${part}`).not.toContain(part);
      }
    }
  });

  it("a request the caller got wrong is the caller's to read, not the operator's", async () => {
    await runRead(pool, "t", (c) => c.query("SELECT $1::int", [PRIVATE])).catch(() => undefined);
    expect(logged).toEqual([]);
  });
});
