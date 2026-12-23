/**
 * `ksor takedown … | head -1`: the reader has gone before the act is done.
 *
 * The verb writes the file, says so, and only then writes the database row. A
 * process that stops when nobody listens stops exactly between the two, and
 * the server goes on giving out what the repository says is withdrawn.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applySchema, contentPool, grantIngest, runIngest } from "@panaversity/ksor-content";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";

const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_closed_pipe_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const TENANT = "closed-pipe";
const DSN_ENV = "KSOR_CLOSED_PIPE_DSN";

describe.runIf(adminDsn !== "")("a reader that goes away (db)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let dsn = "";
  let root = "";

  const write = (rel: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };

  /** Runs the built command with nobody reading what it says, and returns its exit code. */
  const unheard = (...args: string[]): Promise<number | null> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [cli, ...args], {
        cwd: root,
        env: { ...process.env, [DSN_ENV]: dsn },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.destroy();
      child.stderr.destroy();
      child.on("close", resolve);
    });

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    dsn = url.toString();
    pool = contentPool(dsn, 2);
    await applySchema(pool, 1536);
    await grantIngest(pool, TENANT);
    await runIngest(pool, TENANT, (c) =>
      c.query("INSERT INTO corpora (tenant_id, corpus_id, active_generation) VALUES ($1, $1, 1)", [
        TENANT,
      ]),
    );
    root = mkdtempSync(path.join(tmpdir(), "ksor-closed-pipe-"));
    write(
      "instance.md",
      `---\nformat: 2\nname: ${TENANT}\ntitle: Closed Pipe\ndescription: A record whose reader goes away.\ndatabase:\n  dsn_env: ${DSN_ENV}\n---\n\nInstructions.\n`,
    );
    write(
      ".ksor/governance.yaml",
      'version: "0.1"\napproval_authorities:\n  - actors: [human:kim]\ntakedown_authorities:\n  actors: [human:kim]\n',
    );
    write(
      "knowledge/old.md",
      '---\ntype: Document\ntitle: Old\ndescription: An old page.\nstatus: stable\ngenerated: { by: "test/1", at: 2026-08-01T00:00:00Z }\nksor:\n  audience: [public]\n  approval: { by: "human:kim", at: 2026-08-02T00:00:00Z }\n---\n\nBody.\n',
    );
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin?.end();
    rmSync(root, { recursive: true, force: true });
  });

  it("does not leave a takedown in the file and out of the database", async () => {
    const code = await unheard(
      "takedown",
      "--actor",
      "human:kim",
      "--reason",
      "replaced",
      "knowledge/old",
    );
    expect(readFileSync(path.join(root, ".ksor/takedowns.yaml"), "utf8")).toContain(
      "knowledge/old",
    );
    const rows = await runIngest(pool, TENANT, (c) =>
      c.query("SELECT stable_id FROM takedown_denylist"),
    );
    expect(rows.rows, "the row the server refuses on").toEqual([{ stable_id: "knowledge/old" }]);
    expect(code, "the act was done, so it does not report a failure").toBe(0);
  });
});
