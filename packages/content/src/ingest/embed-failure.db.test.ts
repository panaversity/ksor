/**
 * What `ksor ingest` says when the embedding provider refuses, walked through
 * the CLI against a real database. A wrong key used to come out as
 * `ksor-shrink-guard`, with the provider's sentence only in a column, so the
 * person was sent to a setting that had nothing to do with it.
 */

import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { runContentCli } from "../commands.js";
import { contentPool } from "../db.js";
import { grantIngest } from "../grant.js";
import { applySchema } from "../schema.js";
import { profileDoc, writeLock, writeRecord } from "./fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_embed_failure_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const TENANT = "embed-failure";
const DSN_ENV = "KSOR_EMBED_FAILURE_DSN";
const KEY = "AIza-this-is-not-a-key";

/** After the notice that this scratch record is in no git repository. */
const slugOf = (said: string): string | undefined =>
  said.split("\n").find((line) => line.startsWith("error: "));

const answer = (status: number, error: object): Response =>
  new Response(JSON.stringify({ error: { code: status, ...error } }), { status });

describe.runIf(adminDsn !== "")("ingest, when the provider refuses (db)", () => {
  let pool: pg.Pool;
  let admin: pg.Pool;
  let root: string;
  const out: string[] = [];
  const err: string[] = [];

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    process.env[DSN_ENV] = url.toString();
    process.env["GEMINI_API_KEY"] = KEY;
    pool = contentPool(url.toString(), 4);
    await applySchema(pool, 1536);
    await grantIngest(pool, TENANT);
    root = mkdtempSync(join(tmpdir(), "ksor-embed-failure-"));
    writeRecord(root, {
      name: TENANT,
      docs: Object.fromEntries(
        [1, 2, 3].map((n) => [
          `rule-${n}.md`,
          profileDoc({
            title: `Rule ${n}`,
            body: `Rule ${n} is long enough to be a passage of its own, which is all this needs.`,
          }),
        ]),
      ),
      instance: `---\nformat: 2\nname: ${TENANT}\ntitle: T\ndescription: D\ndatabase:\n  dsn_env: ${DSN_ENV}\n---\n\nAnswer only from the record.\n`,
    });
  }, 180_000);

  const ingest = async (reply: () => Response): Promise<{ code: number; calls: number }> => {
    out.length = 0;
    err.length = 0;
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return reply();
    });
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c) => (err.push(String(c)), true));
    const code = await runContentCli(["ingest", "--instance", root, "--flip"]);
    return { code, calls };
  };

  /** The same record, on another provider than Gemini. */
  const withProvider = async (provider: string, act: () => Promise<void>): Promise<void> => {
    const at = join(root, "instance.md");
    const gemini = readFileSync(at, "utf8");
    writeFileSync(
      at,
      gemini.replace("---\n\nAnswer", `embedding:\n  provider: ${provider}\n---\n\nAnswer`),
    );
    writeLock(root);
    try {
      await act();
    } finally {
      writeFileSync(at, gemini);
      writeLock(root);
    }
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    delete process.env[DSN_ENV];
    delete process.env["GEMINI_API_KEY"];
    rmSync(root, { recursive: true, force: true });
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  it("a rejected key stops at the first answer, by name, exit 3", async () => {
    const { code, calls } = await ingest(() =>
      answer(400, {
        message: "API key not valid. Please pass a valid API key.",
        details: [{ reason: "API_KEY_INVALID" }],
      }),
    );
    const said = err.join("");
    expect(code, said).toBe(3);
    expect(slugOf(said)).toBe("error: ksor-provider-key-rejected");
    expect(said).toContain("GEMINI_API_KEY");
    expect(said).toContain("API key not valid. Please pass a valid API key.");
    expect(said + out.join(""), "the key itself is never printed").not.toContain(KEY);
    expect(calls, "one refusal is enough to know").toBe(1);
    const failed = await pool.query("SELECT count(*) FROM chunks WHERE embedding_status='failed'");
    expect(Number(failed.rows[0].count), "and no passage is blamed for it").toBe(0);
  }, 60_000);

  it("any other refusal is said in the provider's words, not as a shrink", async () => {
    const { code } = await ingest(() => answer(400, { message: "content is not allowed" }));
    const said = err.join("");
    expect(code, said).toBe(1);
    expect(slugOf(said)).toBe("error: ksor-embedding-failed");
    expect(said).toContain("the first error: Gemini API error 400: content is not allowed");
    expect(said).not.toMatch(/shrink|review finding/i);
  }, 60_000);

  it("a provider that will not go on ends the run, by name", async () => {
    // An account with no credit left is refused at once. A provider that cannot
    // be reached arrives here too, once the retries are spent.
    vi.stubEnv("OPENAI_API_KEY", KEY);
    await withProvider("openai", async () => {
      const { code } = await ingest(() =>
        answer(429, { message: "You exceeded your current quota", type: "insufficient_quota" }),
      );
      const said = err.join("");
      expect(code, said).toBe(1);
      expect(slugOf(said)).toBe("error: ksor-embedding-failed");
      expect(said).toContain("You exceeded your current quota");
      expect(said).toContain("readers keep what they had");
    });
  }, 60_000);

  it("a run that stored no vector leaves the choice of provider open", async () => {
    // The rows of the refused run named its model, and one database holds one
    // model: somebody who then tried ksor without a key was sent to create a
    // new database, for a run that had published nothing.
    await ingest(() => answer(401, { message: "bad key" }));
    await ingest(() => answer(400, { message: "content is not allowed" }));
    const left = await pool.query(
      "SELECT (SELECT count(*) FROM sources) AS sources, " +
        "(SELECT count(*) FROM ingestion_runs WHERE state <> 'reaped') AS runs",
    );
    expect(left.rows[0]).toEqual({ sources: "0", runs: "0" });

    await withProvider("fake", async () => {
      const { code } = await ingest(() => answer(500, { message: "not reached" }));
      expect(code, err.join("")).toBe(0);
    });
  }, 60_000);
});
