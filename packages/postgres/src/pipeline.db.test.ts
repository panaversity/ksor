/**
 * The transaction envelope travels WITH the work (specs/ksor/round-trips).
 *
 * Two things are held here. The count: a scoped transaction costs the round
 * trips its queries cost, not three more for BEGIN / set_config / COMMIT. And
 * the guarantee that makes the count safe to chase: a query written to the
 * socket behind a `set_config` that fails must never run unscoped.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createPool, scopedFlight, scopedTxn, watchFlights } from "./db.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
// A role is cluster-wide, so it is stamped per run like the scratch database
// and dropped with it.
const ROLE = `pipe_role_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const GUCS = { "app.tenant_id": "acme", role: ROLE };
const WHO = "SELECT current_user AS who, current_setting('app.tenant_id', true) AS tenant";

describe.runIf(adminDsn !== "")("pipelined scoped transactions (db)", () => {
  let admin: pg.Pool;
  let dbName: string;
  let dsn: string;
  const pools: pg.Pool[] = [];

  const open = (): { pool: pg.Pool; flights: () => number } => {
    const pool = createPool(dsn, { maxSize: 1, minSize: 0 });
    pools.push(pool);
    return { pool, flights: watchFlights(pool) };
  };

  beforeAll(async () => {
    dbName = `ksor_pipe_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.query(`CREATE ROLE ${ROLE} NOLOGIN`);
    const url = new URL(adminDsn);
    await admin.query(`GRANT ${ROLE} TO "${decodeURIComponent(url.username)}"`);
    url.pathname = `/${dbName}`;
    dsn = url.toString();
  });

  afterEach(async () => {
    delete process.env["KSOR_DB_PIPELINE"];
    await Promise.all(pools.splice(0).map((pool) => pool.end()));
  });

  afterAll(async () => {
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await admin?.end();
  });

  it("scopedTxn: the envelope rides with the first query — 2 round trips, not 4", async () => {
    const { pool, flights } = open();
    const row = await scopedTxn(pool, GUCS, async (client) => (await client.query(WHO)).rows[0]);
    expect(row).toEqual({ who: ROLE, tenant: "acme" });
    expect(flights(), "BEGIN + set_config + query, then COMMIT").toBe(2);
  });

  it("scopedFlight: a single-flight transaction is ONE round trip", async () => {
    const { pool, flights } = open();
    const [a, b] = await scopedFlight(pool, GUCS, (client) =>
      Promise.all([client.query(WHO), client.query("SELECT 2 AS n")]),
    );
    expect(a.rows[0]).toEqual({ who: ROLE, tenant: "acme" });
    expect(b.rows[0]).toEqual({ n: 2 });
    expect(flights()).toBe(1);
  });

  it("nothing leaks out of the transaction: the next checkout is unscoped", async () => {
    const { pool } = open();
    await scopedFlight(pool, GUCS, (client) => client.query(WHO));
    const after = (await pool.query(WHO)).rows[0] as { who: string; tenant: string | null };
    expect(after.who).not.toBe(ROLE);
    expect(after.tenant ?? "").toBe("");
  });

  for (const [name, run] of [
    ["scopedTxn", scopedTxn],
    ["scopedFlight", scopedFlight],
  ] as const) {
    it(`${name}: a query behind a FAILED set_config never runs, and the cause is reported`, async () => {
      const { pool } = open();
      let rows: unknown = "never answered";
      const attempt = run(pool, { ...GUCS, role: "no_such_role_anywhere" }, async (client) => {
        const result = await client.query(WHO);
        rows = result.rows;
        return result;
      });
      // The set_config's own error (22023: the role does not exist), not the
      // 25P02 the query behind it was refused with — the cause, not the symptom.
      await expect(attempt).rejects.toMatchObject({ code: "22023" });
      expect(rows, "the query must not have produced a row").toBe("never answered");
      const after = (await pool.query(WHO)).rows[0] as { who: string; tenant: string | null };
      expect(after.who).not.toBe(ROLE);
      expect(after.tenant ?? "").toBe("");
    });
  }

  it("scopedFlight: a query issued AFTER the flight left is refused, never run unscoped", async () => {
    const { pool } = open();
    const attempt = scopedFlight(pool, GUCS, async (client) => {
      const first = await client.query("SELECT 1 AS n");
      // By now COMMIT is already on the wire: this would run outside the
      // transaction, as the login role, with no tenant bound.
      return [first, await client.query(WHO)];
    });
    await expect(attempt).rejects.toThrow(/scopedFlight.*scopedTxn/s);
  });

  it("a failing query rejects with its own error and leaves the connection clean", async () => {
    const { pool } = open();
    await expect(
      scopedFlight(pool, GUCS, (client) => client.query("SELECT * FROM no_such_table_anywhere")),
    ).rejects.toMatchObject({ code: "42P01" });
    await expect(
      scopedTxn(pool, GUCS, (client) => client.query("SELECT * FROM no_such_table_anywhere")),
    ).rejects.toMatchObject({ code: "42P01" });
    const row = await scopedFlight(pool, GUCS, async (client) => (await client.query(WHO)).rows[0]);
    expect(row).toEqual({ who: ROLE, tenant: "acme" });
  });

  it("an operation that THROWS synchronously still closes its transaction", async () => {
    const { pool } = open();
    await expect(
      scopedFlight(pool, GUCS, () => {
        throw new Error("thrown before any query");
      }),
    ).rejects.toThrow("thrown before any query");
    // max 1: this is the same connection. It must not still be inside the
    // transaction the failed flight opened, carrying its role and tenant.
    const after = (await pool.query(`${WHO}, pg_current_xact_id_if_assigned() IS NULL AS idle`))
      .rows[0] as { who: string; tenant: string | null };
    expect(after.who).not.toBe(ROLE);
    expect(after.tenant ?? "").toBe("");
  });

  it("KSOR_DB_PIPELINE=0 is the off switch: same answers, one statement per round trip", async () => {
    process.env["KSOR_DB_PIPELINE"] = "0";
    const { pool, flights } = open();
    const row = await scopedFlight(pool, GUCS, async (client) => (await client.query(WHO)).rows[0]);
    expect(row).toEqual({ who: ROLE, tenant: "acme" });
    expect(flights()).toBe(4);
    await expect(
      scopedTxn(pool, { ...GUCS, role: "no_such_role_anywhere" }, (client) => client.query(WHO)),
    ).rejects.toMatchObject({ code: "22023" });
  });
});
