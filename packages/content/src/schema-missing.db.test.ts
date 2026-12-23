/**
 * Publishing to a database nobody provisioned names the step that was missed.
 * It is the first thing a new publishing job meets when its secrets are right
 * and `provision` was never run (decision 36).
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
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    vi.stubEnv(DSN_ENV, url.toString());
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

  it("ingest refuses by name and says what to run", async () => {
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
    expect(code, stderr).toBe(1);
    expect(stderr).toContain("error: ksor-schema-missing\n");
    expect(stderr).toContain("ksor schema --apply");
  });
});
