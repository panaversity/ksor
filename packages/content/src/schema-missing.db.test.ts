/**
 * What the first publish says when the database is not ready for it: never
 * provisioned, not created, not running, or named by a string that cannot be a
 * connection string. Each has its own name and its own remedy, because each
 * has a different next step.
 */

import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { runContentCli } from "./commands.js";
import { profileDoc, writeRecord } from "./ingest/fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_schema_missing_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const DSN_ENV = "KSOR_SCHEMA_MISSING_TEST_DSN";

describe.runIf(adminDsn !== "")("a database nobody provisioned (db)", () => {
  let admin: pg.Pool;
  let root: string;

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    root = mkdtempSync(join(tmpdir(), "ksor-schema-missing-"));
    writeRecord(root, {
      name: "acme",
      docs: { "a.md": profileDoc({ title: "A", body: "Refunds take thirty days to arrive." }) },
      instance: `---\nformat: 2\nname: acme\ntitle: Acme\ndescription: The record.\ndatabase:\n  dsn_env: ${DSN_ENV}\nembedding:\n  provider: fake\n---\n\nAnswer only from the record.\n`,
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  /** One `ingest`, with the exit code and what it printed. */
  const ingest = async (dsn: string): Promise<{ code: number; stderr: string }> => {
    vi.stubEnv(DSN_ENV, dsn);
    // The manager that runs THIS suite must not choose the words under test.
    vi.stubEnv("npm_config_user_agent", "npm/11.4.2 node/v24.5.0 linux x64");
    let stderr = "";
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
    const code = await runContentCli([
      "ingest",
      "--instance",
      join(root, "instance.md"),
      "--flip",
    ]).finally(() => spy.mockRestore());
    return { code, stderr };
  };

  const named = (database: string): string => {
    const url = new URL(adminDsn);
    url.pathname = `/${database}`;
    return url.toString();
  };

  it("ingest refuses by name and says what to run", async () => {
    const { code, stderr } = await ingest(named(DB));
    expect(code, stderr).toBe(1);
    expect(stderr).toContain("error: ksor-schema-missing\n");
    expect(stderr).toContain("npm run provision");
  });

  it("a database that does not exist is not one that was never provisioned", async () => {
    const { code, stderr } = await ingest(named(`${DB}_nosuch`));
    expect(code, stderr).toBe(1);
    expect(stderr).toContain("error: ksor-database-missing\n");
    expect(stderr).toMatch(/fix: create it[^]*correct the name/);
  });

  it("nothing listening: the address, and what localhost means in a container", async () => {
    const { code, stderr } = await ingest("postgres://ksor:hunter2@127.0.0.1:1/ksor");
    expect(code, stderr).toBe(3);
    expect(stderr).toContain("error: ksor-database-unreachable\nconnect ECONNREFUSED 127.0.0.1:1");
    expect(stderr).toContain("host.docker.internal");
    expect(stderr).not.toContain("hunter2");
  });

  it("quotation marks round the value are named, and the value is not repeated", async () => {
    const { code, stderr } = await ingest('"postgres://ksor:hunter2@db/ksor"');
    expect(code, stderr).toBe(3);
    expect(stderr).toContain(`error: ksor-dsn-invalid\n${DSN_ENV}: `);
    expect(stderr).toContain("remove the quotation marks");
    expect(stderr).not.toContain("hunter2");
  });

  it("no value at all points at .env, which the next shell still has", async () => {
    const { code, stderr } = await ingest("");
    expect(code, stderr).toBe(3);
    expect(stderr).toContain("error: ksor-dsn-missing\n");
    expect(stderr).toContain("in .env");
  });
});
