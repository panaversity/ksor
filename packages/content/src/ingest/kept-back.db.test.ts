/**
 * What a publish sends to the embedding provider: the text assistants may be
 * given, and no other. Until this suite, a draft and a withdrawn document went
 * there on every publish, though no reader was ever served either.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runContentCli } from "../commands.js";
import { contentPool, runRead } from "../db.js";
import { audienceGucs } from "../lib/audience.js";
import type { EmbeddingProvider } from "../lib/embedding.js";
import { FAKE_EMBED_MODEL } from "../lib/providers/fake.js";
import { buildShippedProvider } from "../lib/providers/registry.js";
import { keywordSearch } from "../lib/search.js";
import { applySchema } from "../schema.js";
import { buildGeneration, type BuildReport } from "./build.js";
import {
  instanceOf,
  instanceText,
  profileDoc,
  TAKEDOWN_ACTOR,
  writeRecord,
  type DocSpec,
} from "./fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_kept_back_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const DSN_ENV = "KSOR_KEPT_BACK_DSN";
const DIM = 1536;

const body = (word: string): string =>
  `# About ${word}\n\nThe ${word} rule is ordinary prose, long enough to be a passage that search can return.\n`;
const doc = (word: string, spec: Partial<DocSpec> = {}): string =>
  profileDoc({ title: `Title ${word}`, body: body(word), ...spec });

const denial = (id: string, stableId: string, scope = "node"): string =>
  `- id: ${id}\n  stable_id: "${stableId}"\n  scope: ${scope}\n  reason: test\n` +
  `  by: ${TAKEDOWN_ACTOR}\n  at: ${id.slice(0, 20)}\n  expected: present\n`;
const revocation = (id: string, revokes: string): string =>
  `- id: ${id}\n  revokes: ${revokes}\n  reason: test\n  by: ${TAKEDOWN_ACTOR}\n  at: ${id.slice(0, 20)}\n`;
const D1 = "2026-08-22T09:00:00Z-aaaaaa";
const D2 = "2026-08-23T09:00:00Z-bbbbbb";

describe.runIf(adminDsn !== "")("what a publish sends to the embedding provider (db)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let tenant = "";
  let n = 0;
  let sent: string[] = [];
  const roots: string[] = [];

  /** The key-free provider, remembering every text it was given. */
  const provider = (): EmbeddingProvider => {
    const fake = buildShippedProvider("fake", {
      apiKey: null,
      modelId: FAKE_EMBED_MODEL,
      dim: DIM,
    });
    const listening = Object.create(fake) as EmbeddingProvider;
    listening.embed = (texts, ...rest) => {
      sent.push(...texts);
      return fake.embed(texts, ...rest);
    };
    return listening;
  };

  const record = async (docs: Record<string, string>, ledger?: string): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), "ksor-kept-back-"));
    roots.push(root);
    return writeRecord(root, {
      name: tenant,
      docs,
      ...(ledger === undefined ? {} : { ledger }),
      instance: instanceText(tenant).replace("KSOR_DB_URL", DSN_ENV),
    });
  };

  const publish = async (docs: Record<string, string>, ledger?: string): Promise<BuildReport> => {
    sent = [];
    return buildGeneration(pool, instanceOf(tenant, tenant), {
      recordRoot: await record(docs, ledger),
      sourceCommit: "commit-1",
      flip: true,
      provider: provider(),
    });
  };

  const found = async (word: string): Promise<string[]> =>
    runRead(
      pool,
      tenant,
      async (client) =>
        (
          await keywordSearch(
            client,
            { tenantId: tenant, corpusId: tenant, kinds: null, pinnedGeneration: null },
            word,
            10,
          )
        ).map((hit) => hit.stableId),
      audienceGucs(["public"]),
    );

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const dsn = new URL(adminDsn);
    dsn.pathname = `/${DB}`;
    process.env[DSN_ENV] = dsn.toString();
    pool = contentPool(dsn.toString());
    await applySchema(pool, DIM);
  }, 180_000);

  beforeEach(async () => {
    tenant = `kept-back-${++n}`;
    await pool.query(
      "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
      [tenant],
    );
  });

  afterAll(async () => {
    delete process.env[DSN_ENV];
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
    for (const root of roots) await rm(root, { recursive: true, force: true });
  });

  it("sends approved, current text and nothing else", async () => {
    const report = await publish(
      {
        "current.md": doc("quartz"),
        "later.md": doc("garnet", { ksor: '  effective_from: "2999-01-01T00:00:00Z"' }),
        "draft.md": doc("walrus", { status: "draft" }),
        "old.md": doc("ferret", {
          status: "deprecated",
          ksor: `  deprecated: { by: "${TAKEDOWN_ACTOR}", at: 2026-08-22T09:00:00Z }`,
        }),
        "expired.md": doc("badger", { extra: 'stale_after: "2026-08-24T00:00:00Z"' }),
        "withdrawn.md": doc("otter"),
        "folder/inside.md": doc("magpie"),
      },
      denial(D1, "knowledge/withdrawn") + denial(D2, "knowledge/folder#section", "subtree"),
    );
    expect(report.refusal).toBeNull();
    expect(report.flipped).toBe(true);
    const all = sent.join("\n");
    expect(all).toContain("quartz");
    // It starts to be served by the clock, with no publish in between.
    expect(all, "approved, and in force later").toContain("garnet");
    for (const word of ["walrus", "ferret", "badger", "otter", "magpie"]) {
      expect(all, `${word} left for the provider`).not.toContain(word);
    }
    expect(report.keptBack).toEqual([
      { id: "knowledge/draft", why: "draft" },
      { id: "knowledge/expired", why: "past its stale_after" },
      { id: "knowledge/folder/inside", why: "withdrawn" },
      { id: "knowledge/old", why: "deprecated" },
      { id: "knowledge/withdrawn", why: "withdrawn" },
    ]);
    expect(await found("quartz")).toEqual(["knowledge/current"]);
  });

  it("sends a draft at the publish after its approval", async () => {
    const stays = { "current.md": doc("quartz") };
    await publish({ ...stays, "page.md": doc("walrus", { status: "draft" }) });
    expect(await found("walrus")).toEqual([]);
    const report = await publish({ ...stays, "page.md": doc("walrus") });
    expect(sent.join("\n")).toContain("walrus");
    expect(sent.join("\n"), "and only that").not.toContain("quartz");
    expect(report.keptBack).toEqual([]);
    expect(await found("walrus")).toEqual(["knowledge/page"]);
  });

  it("sends a withdrawn document at the publish after the withdrawal is lifted", async () => {
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    await publish(docs, denial(D1, "knowledge/page"));
    expect(sent.join("\n")).not.toContain("otter");
    await publish(docs, denial(D1, "knowledge/page") + revocation(D2, D1));
    expect(sent.join("\n")).toContain("otter");
    expect(await found("otter")).toEqual(["knowledge/page"]);
  });

  it("does not call a record unchanged while a text it may send now is still kept back", async () => {
    // The row was lifted from a branch whose ledger never came here, so nothing
    // this record holds has changed: neither a document nor the ledger's ids.
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    const ledger = denial(D1, "knowledge/page");
    await publish(docs, ledger);
    expect((await publish(docs, ledger)).unchanged, "nothing to send yet").toBe(true);
    await pool.query("DELETE FROM takedown_denylist WHERE tenant_id = $1", [tenant]);
    await pool.query("UPDATE ingestion_runs SET ledger_ids = '{}' WHERE tenant_id = $1", [tenant]);
    const report = await publish(docs);
    expect(report.unchanged).toBe(false);
    expect(sent.join("\n")).toContain("otter");
  });

  it("keeps the vector of a text that was sent before, and sends nothing again", async () => {
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    await publish(docs);
    const report = await publish(docs, denial(D1, "knowledge/page"));
    expect(sent).toEqual([]);
    expect(report.keptBack, "nothing was waiting to be sent").toEqual([]);
    expect(await found("otter"), "withdrawn all the same").toEqual([]);
    // So a lift gives back what it gave before: search finds it at once.
    await pool.query("UPDATE takedown_denylist SET revoked_at = now() WHERE tenant_id = $1", [
      tenant,
    ]);
    expect(await found("otter")).toEqual(["knowledge/page"]);
  });

  it("publishes a record that has nothing to send, so an approval taken back takes effect", async () => {
    await publish({ "page.md": doc("walrus") });
    expect(await found("walrus")).toEqual(["knowledge/page"]);
    const report = await publish({
      "page.md": doc("walrus", { status: "draft", body: body("marmot") }),
    });
    expect(sent).toEqual([]);
    expect(report.refusal).toBeNull();
    expect(report.flipped).toBe(true);
    expect(await found("walrus")).toEqual([]);
  });

  it("says which documents it kept back, and what a lift still needs", async () => {
    const root = await record(
      {
        "current.md": doc("quartz"),
        "draft.md": doc("walrus", { status: "draft" }),
        "page.md": doc("otter"),
      },
      denial(D1, "knowledge/page"),
    );
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await runContentCli(["ingest", "--instance", root, "--flip"]), out.join("")).toBe(0);
      expect(out.join("")).toContain(
        "not sent to the embedding provider: 2 document(s) that assistants are not given: " +
          "knowledge/draft (draft), knowledge/page (withdrawn)\n",
      );
      out.length = 0;
      const lift = ["takedown", "--instance", root, "--revoke", D1, "--actor", TAKEDOWN_ACTOR];
      expect(await runContentCli(lift), out.join("")).toBe(0);
      expect(out.join("")).toContain("search finds knowledge/page only after the next publish");
    } finally {
      vi.restoreAllMocks();
    }
  });

  /** Run the commands an operator runs, and return everything they said. */
  const cli = async (...args: string[]): Promise<{ code: number; said: string }> => {
    const said: string[] = [];
    const take = (c: unknown): boolean => (said.push(String(c)), true);
    vi.spyOn(process.stdout, "write").mockImplementation(take);
    vi.spyOn(process.stderr, "write").mockImplementation(take);
    try {
      return { code: await runContentCli(args), said: said.join("") };
    } finally {
      vi.restoreAllMocks();
    }
  };

  it("says what a lift still needs when --apply brings it to the database", async () => {
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    const root = await record(docs, denial(D1, "knowledge/page"));
    expect((await cli("ingest", "--instance", root, "--flip")).code).toBe(0);
    const lift = ["--revoke", D1, "--actor", TAKEDOWN_ACTOR, "--file-only"];
    expect((await cli("takedown", "--instance", root, ...lift)).code).toBe(0);
    const { code, said } = await cli("takedown", "--instance", root, "--apply");
    expect(code, said).toBe(0);
    expect(said).toContain("search finds knowledge/page only after the next publish");
  });

  it("a rollback leaves a page in search whose text the older version kept back", async () => {
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    await publish(docs, denial(D1, "knowledge/page"));
    const lifted = denial(D1, "knowledge/page") + revocation(D2, D1);
    await publish({ ...docs, "current.md": doc("quartz", { body: body("quartz new") }) }, lifted);
    expect(await found("otter")).toEqual(["knowledge/page"]);
    sent = [];
    const root = await record(docs, lifted);
    const { code, said } = await cli(
      ...["rollback", "--instance", root, "--apply", "--actor", TAKEDOWN_ACTOR],
    );
    expect(code, said).toBe(0);
    expect(await found("otter"), said).toEqual(["knowledge/page"]);
    expect(said, "nothing is missing, so nothing is said").not.toContain("search does not find");
  });

  it("a rollback names a page search loses, when no version holds its vector", async () => {
    const docs = { "current.md": doc("quartz"), "page.md": doc("otter") };
    const denied = denial(D1, "knowledge/page");
    await publish(docs, denied);
    await publish({ ...docs, "current.md": doc("quartz", { body: body("quartz new") }) }, denied);
    const root = await record(docs, denied);
    const lift = ["--revoke", D1, "--actor", TAKEDOWN_ACTOR];
    expect((await cli("takedown", "--instance", root, ...lift)).code).toBe(0);
    const { code, said } = await cli(
      ...["rollback", "--instance", root, "--apply", "--actor", TAKEDOWN_ACTOR],
    );
    expect(code, said).toBe(0);
    expect(said).toContain(
      "search does not find knowledge/page until the record is published again",
    );
  });
});
