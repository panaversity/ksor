/**
 * Provisioning and publishing name the database they changed. An address left
 * in a shell beats the one in `.env`, and the words were the same for both, so
 * a trial record went into a database that other work shared.
 *
 * Never in CI: the log of a public repository is public, and the address of a
 * hosted database is one of its secrets.
 */

import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { runContentCli } from "./commands.js";
import { profileDoc, writeRecord } from "./ingest/fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_which_database_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const DSN_ENV = "KSOR_WHICH_DATABASE_DSN";

describe.runIf(adminDsn !== "")("which database a command changed (db)", () => {
  let admin: pg.Pool;
  let root: string;
  let dsn: string;
  let host: string;
  let said = "";

  const run = async (...args: string[]): Promise<number> => {
    said = "";
    const hear = (chunk: string | Uint8Array): boolean => {
      said += String(chunk);
      return true;
    };
    const spies = [
      vi.spyOn(process.stdout, "write").mockImplementation(hear),
      vi.spyOn(process.stderr, "write").mockImplementation(hear),
    ];
    try {
      return await runContentCli([...args, "--instance", root]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  };
  /** Nothing of the address but the two names may be printed anywhere. */
  const secret = (): string[] => {
    const url = new URL(dsn);
    return [`${url.username}:${url.password}`, `:${url.port}`, "nobody", "://"];
  };

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    url.searchParams.set("application_name", "seen-by-nobody");
    dsn = url.toString();
    host = url.hostname;
    root = mkdtempSync(join(tmpdir(), "ksor-which-database-"));
    writeRecord(root, {
      name: "which",
      docs: { "a.md": profileDoc({ title: "A", body: "Refunds take thirty days to arrive." }) },
      instance: `---\nformat: 2\nname: which\ntitle: Which\ndescription: The record.\ndatabase:\n  dsn_env: ${DSN_ENV}\nembedding:\n  provider: fake\n---\n\nAnswer only from the record.\n`,
    });
  });
  beforeEach(() => {
    vi.stubEnv(DSN_ENV, dsn);
    vi.stubEnv("CI", "");
    vi.spyOn(process, "cwd").mockReturnValue(root);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  it("names it when it prepares one, and when it publishes into one", async () => {
    expect(await run("schema", "--apply"), said).toBe(0);
    expect(said).toContain(`(database ${DB} on ${host}, named by ${DSN_ENV})\n`);
    expect(said).not.toContain(".env");
    expect(await run("schema", "--apply"), said).toBe(0);
    expect(said).toContain(`nothing to do (database ${DB} on ${host}, named by ${DSN_ENV})\n`);
    expect(await run("grant"), said).toBe(0);
    expect(await run("ingest", "--flip"), said).toBe(0);
    expect(said).toContain(`\ndatabase ${DB} on ${host}, named by ${DSN_ENV}\n`);
    for (const part of secret()) expect(said).not.toContain(part);
  });

  it("in CI it names the variable, and nothing of the address", async () => {
    vi.stubEnv("CI", "true");
    for (const args of [
      ["schema", "--apply"],
      ["ingest", "--flip"],
    ]) {
      expect(await run(...args), said).toBe(0);
      for (const part of [DB, host, ...secret()]) expect(said).not.toContain(part);
    }
  });

  it("says when the shell's address beats another one in .env, and shows neither", async () => {
    const env = join(root, ".env");
    writeFileSync(env, `${DSN_ENV}="postgres://me:hunter2@db.example.com/mine"\n`);
    expect(await run("schema", "--apply"), said).toBe(0);
    expect(said).toContain(
      `note: ${DSN_ENV} is set in this shell, and that is used instead of the other value in .env\n`,
    );
    expect(said).not.toMatch(/hunter2|db\.example\.com/);
    writeFileSync(env, `${DSN_ENV}='${dsn}'\n`);
    expect(await run("schema", "--apply"), said).toBe(0);
    expect(said, "the same value beats nothing").not.toContain("note:");
  });
});
