/**
 * The search check: 100 questions put to ksor's own documents, with real
 * embeddings and a real database, against the run recorded in
 * `search-baseline.json` (decision 53).
 *
 *   KSOR_DB_URL=… GEMINI_API_KEY=… pnpm test:search
 *   … KSOR_SEARCH_RECORD=1 pnpm test:search     writes the recorded run again
 *
 * It fails when a citation does not lead to its passage, and when the provider
 * did not answer. The SCORE fails it only once a person has read the questions
 * (`QUESTIONS_READ_BY`).
 *
 * Whether ksor says "not covered" is not asked here, because search alone does
 * not decide it: no floor separates near misses from covered questions.
 *
 * Its own command and its own CI job, so that the score is a check with a name,
 * and `pnpm test:db` does not pay for it a second time.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contentPool } from "../../db.js";
import { grantIngest } from "../../grant.js";
import { buildGeneration } from "../../ingest/build.js";
import { instanceOf, profileDoc, writeRecord } from "../../ingest/fixtures/record-fixture.js";
import { buildShippedProvider } from "../../lib/providers/registry.js";
import { BREAKER_COOLDOWN_S, embedQueryVlit } from "../../lib/query-embed.js";
import { GATE_PREDICATE_DIGEST } from "../../lib/search.js";
import { keyRingFromEnv } from "../../lib/snapshot.js";
import { applySchema } from "../../schema.js";
import { readDocument, search, stripAssetMarkup } from "../../service.js";
import { askAll, brokenCitations, type Row } from "./ask.js";
import { CORPUS_COMMIT, corpusPages, flat, isCorpusFile, type CorpusPage } from "./corpus.js";
import { QUESTIONS, QUESTIONS_READ_BY } from "./questions.js";
import { judge, rankOf, SEARCH_BASELINE, summaryOf, type Baseline } from "./score.js";
import type { ServiceContext } from "../../service.js";
import type pg from "pg";

const wanted = process.env["KSOR_SEARCH_EVAL"] === "1";
const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const apiKey = process.env["GEMINI_API_KEY"] ?? "";
const canMeasure = wanted && adminDsn !== "" && apiKey !== "";

const DB = `ksor_search_quality_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const TENANT = "search-quality";
const EMBEDDING = { model: "gemini-embedding-001", dim: 1536 };

/** Shown on the check's page on GitHub, and in the log everywhere. */
function report(markdown: string): void {
  console.log(`\n${markdown}`);
  const page = process.env["GITHUB_STEP_SUMMARY"];
  if (page !== undefined && page !== "") appendFileSync(page, `${markdown}\n`);
}

function pagesFromGit(): CorpusPage[] {
  const git = (...args: string[]): string =>
    execFileSync("git", args, {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  let listing: string;
  try {
    listing = git("ls-tree", "-r", "--name-only", "--full-tree", CORPUS_COMMIT);
  } catch {
    throw new Error(
      `this clone does not hold commit ${CORPUS_COMMIT}, which the pages come from. ` +
        `Fetch it: git fetch --depth=1 origin ${CORPUS_COMMIT}`,
    );
  }
  const paths = listing.split("\n").filter(isCorpusFile);
  return corpusPages(new Map(paths.map((p) => [p, git("show", `${CORPUS_COMMIT}:${p}`)])));
}

describe.runIf(wanted)("the questions and the pages", () => {
  it("every accepted page says what the question list quotes from it", () => {
    const pages = new Map(pagesFromGit().map((p) => [p.id, flat(`${p.title} ${p.body}`)]));
    const wrong = QUESTIONS.flatMap(({ q, answers }) =>
      Object.entries(answers)
        .filter(([id, quote]) => pages.get(id)?.includes(quote) !== true)
        .map(([id, quote]) => `${q} -> ${id}: ${quote}`),
    );
    expect(wrong).toEqual([]);
  });

  it.runIf(!canMeasure)("says that nothing was measured without a database and a key", () => {
    report(
      "## Search quality\n\n**Not measured.** This run has no `KSOR_DB_URL` or no " +
        "`GEMINI_API_KEY`. GitHub gives no key to a pull request from a fork.",
    );
    expect(
      process.env["CI"] !== "true" || process.env["KSOR_SEARCH_MAY_SKIP"] === "true",
      "this repository's own run must measure: is the GEMINI_API_KEY secret gone?",
    ).toBe(true);
  });
});

describe.runIf(canMeasure)("search over ksor's own documents (db, live)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let ctx: ServiceContext;
  let root = "";
  let rows: Row[] = [];
  // The run just made, when this is the command that records one.
  let baseline: Baseline = SEARCH_BASELINE;

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    pool = contentPool(url.toString(), 4);
    await applySchema(pool, EMBEDDING.dim);
    await grantIngest(pool, TENANT);

    root = mkdtempSync(join(tmpdir(), "ksor-search-quality-"));
    const docs = pagesFromGit().map((p): [string, string] => [
      `${p.id}.md`,
      profileDoc({ title: p.title, body: p.body }),
    ]);
    writeRecord(root, { name: TENANT, docs: Object.fromEntries(docs) });

    const provider = buildShippedProvider("gemini", { apiKey });
    const instance = instanceOf(TENANT, TENANT, {
      embeddingProvider: "gemini",
      embeddingModel: EMBEDDING.model,
      embeddingDim: EMBEDDING.dim,
    });
    try {
      await buildGeneration(pool, instance, {
        provider,
        recordRoot: root,
        flip: true,
        sourceCommit: CORPUS_COMMIT,
      });
    } catch (error) {
      report("## Search quality\n\n**Not measured.** The pages could not be loaded.");
      throw error;
    }
    ctx = {
      pool,
      instance,
      ring: keyRingFromEnv(undefined),
      instanceDigest: TENANT,
      embedQuery: (q: string) => embedQueryVlit(q, { provider }),
      audience: null,
    } as ServiceContext;

    try {
      rows = await askAll(QUESTIONS, {
        search: async (q) => {
          const { degraded_reason, hits } = await search(ctx, q, 10);
          return { unavailable: degraded_reason !== undefined, hits };
        },
        pause: () => new Promise((resolve) => setTimeout(resolve, (BREAKER_COOLDOWN_S + 1) * 1000)),
      });
    } catch (error) {
      report("## Search quality\n\n**Not measured.** The embedding provider did not answer.");
      throw error;
    }
    report(summaryOf(rows, baseline, QUESTIONS_READ_BY));

    if (process.env["KSOR_SEARCH_RECORD"] === "1") {
      baseline = {
        measuredOn: new Date().toISOString().slice(0, 10),
        corpus: CORPUS_COMMIT,
        embedding: `${EMBEDDING.model} @ ${EMBEDDING.dim}`,
        predicateDigest: GATE_PREDICATE_DIGEST,
        ranks: Object.fromEntries(rows.map((r) => [r.question.q, rankOf(r)])),
        quoted: rows.filter((r) => r.quoted).map((r) => r.question.q),
      };
      const file = fileURLToPath(new URL("search-baseline.json", import.meta.url));
      writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
    }
  }, 600_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (root !== "") rmSync(root, { recursive: true, force: true });
  });

  it("asked every question", () => {
    expect(rows.length).toBe(QUESTIONS.length);
  });

  it("every citation opens the page it names, at the version it names, with that passage", async () => {
    const hits = rows.flatMap((r) => r.hits);
    expect(hits.length, "no passage was returned at all").toBeGreaterThan(0);
    const stored = await pool.query<{ id: string; heading_path: string; content: string }>(
      `SELECT n.stable_id AS id, coalesce(c.heading_path_text, '') AS heading_path, c.content
         FROM chunks c
         JOIN sources s USING (tenant_id, generation, source_id)
         JOIN content_nodes n ON n.node_id = s.node_id AND n.tenant_id = s.tenant_id`,
    );
    const passages = Map.groupBy(
      stored.rows.map((r) => ({ ...r, content: stripAssetMarkup(r.content) })),
      (r) => r.id,
    );
    const broken = await brokenCitations(hits, async (id) => ({
      ...(await readDocument(ctx, id)),
      passages: passages.get(id) ?? [],
    }));
    expect([...new Set(broken)]).toEqual([]);
  }, 120_000);

  it("search is no worse than the recorded run, once a person has read the questions", () => {
    const verdict = judge(rows, baseline, QUESTIONS_READ_BY);
    expect(verdict.fails, verdict.reason).toBe(false);
  });

  it("the recorded run looked through the same pages and the same passages", () => {
    expect(
      { corpus: baseline.corpus, predicate: baseline.predicateDigest },
      "what search may return has changed, so the two runs do not compare. Look at the score, " +
        "then record it again: KSOR_SEARCH_RECORD=1 pnpm test:search",
    ).toEqual({ corpus: CORPUS_COMMIT, predicate: GATE_PREDICATE_DIGEST });
  });
});
