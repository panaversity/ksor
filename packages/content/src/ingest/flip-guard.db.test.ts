/**
 * The pre-flip guards, through the COMMAND — the path an adopter runs.
 *
 * `ingest.db.test.ts` (5) covers the shrink guard by calling `buildGeneration`
 * with `flip: true`. That kept passing while the guard stopped working: `ksor
 * ingest --flip` now builds with `flip: false` and flips itself afterwards, so
 * the governance gate can run against the new generation BEFORE it becomes the
 * active one — and the shrink check, which lived inside the build's flip
 * branch, was stepped straight over. A record that lost 80% of its documents
 * published without a word (found live 2026-08-21, auditing 0.0.10).
 *
 * So this drives `runContentCli` itself. A guard that only one of two flip
 * paths performs is not a guard, and the tier that proves it has to install the
 * same path the adopter does.
 */

import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runContentCli } from "../commands.js";
import { contentPool } from "../db.js";
import { grantIngest } from "../grant.js";
import { applySchema } from "../schema.js";
import { profileDoc, writeRecord } from "./fixtures/record-fixture.js";
import type pg from "pg";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_flip_guard_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;

let work = "";
let dsn = "";
let pool: pg.Pool;
let admin: pg.Pool;
let out: string[] = [];
let errors: string[] = [];

const note = (i: number): string =>
  profileDoc({
    title: `Note ${i}`,
    body: `# Note ${i}\n\nA guard-fixture note, number ${i}, written past the navigation floor so it is\nindexed as prose rather than skipped as structure.\n`,
  });

const INSTANCE = `---\nformat: 2\nname: guard\ntitle: Guard\ndescription: The guard record.\ndatabase:\n  dsn_env: KSOR_FLIP_GUARD_DSN\nembedding:\n  provider: fake\n---\n\nThis record exists to drive the ingest command's pre-flip guards.\n`;

const STARTER = "ksor-starter/0.0.77";
const policy = `version: "0.1"\napproval_authorities:\n  - actors: [human:cfo, ${STARTER}]\ntakedown_authorities:\n  actors: [human:ciso]\n`;
const approvedByStarter = (i: number): string =>
  note(i).replace('by: "human:cfo"', `by: "${STARTER}"`);

/** Write a whole record with `count` documents, and return its instance.md path. */
async function corpusOf(name: string, count: number): Promise<string> {
  const docs: Record<string, string> = {};
  for (let i = 1; i <= count; i += 1) docs[`note-${i}.md`] = note(i);
  writeRecord(join(work, name), { name: "guard", instance: INSTANCE, docs });
  return join(work, name, "instance.md");
}

async function ingest(instancePath: string, flip: boolean): Promise<number> {
  out = [];
  errors = [];
  const write = process.stdout.write.bind(process.stdout);
  const complain = process.stderr.write.bind(process.stderr);
  const agent = process.env["npm_config_user_agent"];
  process.env["npm_config_user_agent"] = "pnpm/11.0.0 npm/? node/v24";
  process.stderr.write = ((chunk: string): boolean => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.stdout.write = ((chunk: string): boolean => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    return await runContentCli(["ingest", "--instance", instancePath, ...(flip ? ["--flip"] : [])]);
  } finally {
    process.stdout.write = write;
    process.stderr.write = complain;
    if (agent === undefined) delete process.env["npm_config_user_agent"];
    else process.env["npm_config_user_agent"] = agent;
  }
}

const active = async (): Promise<number> =>
  Number(
    (await pool.query("SELECT active_generation FROM corpora WHERE tenant_id = 'guard'")).rows[0]
      ?.active_generation ?? 0,
  );

describe.runIf(adminDsn !== "")("ksor ingest --flip refuses what serving would (db)", () => {
  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    dsn = url.toString();
    pool = contentPool(dsn, 4);
    await applySchema(pool, 1536);
    await grantIngest(pool, "guard");

    work = await mkdtemp(join(tmpdir(), "ksor-flip-guard-"));
    process.env["KSOR_FLIP_GUARD_DSN"] = dsn;
  }, 300_000);

  afterAll(async () => {
    delete process.env["KSOR_FLIP_GUARD_DSN"];
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (work !== "") await rm(work, { recursive: true, force: true });
  });

  it("publishes a first generation, and ends with what assistants got", async () => {
    expect(await ingest(await corpusOf("full", 10), true)).toBe(0);
    expect(await active()).toBe(1);
    const text = out.join("");
    expect(text).toMatch(/published generation 1: assistants can now read 10 document\(s\)\.\n$/);
    expect(text, "no word of the machinery").not.toMatch(/FLIP|flip|nodes|chunks/);
  });

  it("REFUSES to activate a generation that lost most of the record", async () => {
    const code = await ingest(await corpusOf("shrunk", 2), true);
    const text = out.join("");
    expect(code, `exit code; output was:\n${text}`).toBe(1);
    expect(await active(), "the previous generation must keep serving").toBe(1);
    expect(errors.join("")).toMatch(/^error: ksor-shrink-guard$/m);
    expect(errors.join(""), "the whole command, in the words of this project").toContain(
      "KSOR_ALLOW_SHRINK=1 pnpm refresh",
    );
    expect(errors.join("")).toContain("knowledge/note-3.md");
  });

  it("activates the same shrunken corpus when the drop is declared deliberate", async () => {
    process.env["KSOR_ALLOW_SHRINK"] = "1";
    try {
      expect(await ingest(await corpusOf("shrunk2", 2), true)).toBe(0);
      expect(await active()).toBeGreaterThan(1);
    } finally {
      delete process.env["KSOR_ALLOW_SHRINK"];
    }
  });

  it("never refuses a build that was not asked to activate", async () => {
    const before = await active();
    expect(await ingest(await corpusOf("nano", 1), false)).toBe(0);
    expect(await active(), "no flip was requested, so nothing moved").toBe(before);
    expect(out.join("")).toMatch(/is ready and not published/);
  });

  // The first thing a new owner is told to do.
  it("publishes a record whose samples were deleted, and says they are gone", async () => {
    const own = { "note-1.md": note(1), "note-2.md": note(2) };
    const samples = Object.fromEntries(
      [1, 2, 3, 4, 5].map((i) => [
        `sample-${i}.md`,
        approvedByStarter(i + 10).replace(/(generated: \{ by: )"[^"]+"/, `$1"${STARTER}"`),
      ]),
    );
    const record = { name: "guard", instance: INSTANCE, policy };
    writeRecord(join(work, "with"), { ...record, docs: { ...own, ...samples } });
    writeRecord(join(work, "without"), { ...record, docs: own });
    expect(await ingest(join(work, "with", "instance.md"), true), errors.join("")).toBe(0);
    expect(await ingest(join(work, "without", "instance.md"), true), errors.join("")).toBe(0);
    expect(out.join("")).toContain("5 gone (knowledge/sample-1.md, ");
  });

  it("says who can read what it published, and how many withdrawals are in force", async () => {
    const shut = note(32).replace("audience: [public]", "audience: [staff]");
    expect(shut).not.toBe(note(32));
    const denial = (id: string, page: string): string =>
      `- id: 2026-08-24T10:00:00Z-${id}\n  stable_id: knowledge/${page}\n  scope: node\n  expected: present\n  by: human:ciso\n  at: 2026-08-24T10:00:00Z\n  reason: superseded\n`;
    const undone =
      denial("aaaaaa", "open") +
      "- id: 2026-08-24T11:00:00Z-bbbbbb\n  revokes: 2026-08-24T10:00:00Z-aaaaaa\n  by: human:ciso\n  at: 2026-08-24T11:00:00Z\n  reason: not superseded\n";
    const record = (root: string, ledger: string): string => {
      writeRecord(join(work, root), {
        name: "guard",
        instance: INSTANCE.replace("name: guard", "name: readers"),
        policy: `${policy}audiences:\n  staff:\n    description: Staff\n`,
        docs: { "open.md": note(31), "shut.md": shut, "other.md": note(33) },
        ledger,
      });
      return join(work, root, "instance.md");
    };
    await grantIngest(pool, "readers");
    expect(await ingest(record("undone", undone), true), errors.join("")).toBe(0);
    expect(out.join("")).toContain("2 for everyone, 1 only for staff.\n");
    expect(out.join("")).toContain(
      "withdrawals: 1 change(s) taken from .ksor/takedowns.yaml, none in force now\n",
    );
    expect(
      await ingest(record("denied", undone + denial("cccccc", "other")), true),
      errors.join(""),
    ).toBe(0);
    expect(out.join("")).toContain(
      "withdrawals: 1 change(s) taken from .ksor/takedowns.yaml, 1 in force now\n",
    );
  });

  // A page made by copying a sample often keeps the sample's approval line.
  it("counts the owner's own page, whoever its approval names", async () => {
    const docs = Object.fromEntries(
      [1, 2, 3, 4, 5].map((i) => [`own-${i}.md`, approvedByStarter(i + 20)]),
    );
    const record = { name: "guard", instance: INSTANCE, policy };
    writeRecord(join(work, "whole"), { ...record, docs });
    writeRecord(join(work, "part"), { ...record, docs: { "own-1.md": docs["own-1.md"]! } });
    expect(await ingest(join(work, "whole", "instance.md"), true), errors.join("")).toBe(0);
    expect(await ingest(join(work, "part", "instance.md"), true), out.join("")).toBe(1);
    expect(errors.join("")).toContain("4 of 5 document(s) are gone");
  });
});
