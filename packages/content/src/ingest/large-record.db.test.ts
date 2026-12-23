/**
 * A record with as many documents as a real book: 800, in about 4,000 passages.
 *
 * Every other suite here loads a handful of documents, and what a handful
 * cannot show is what a count multiplies: a wait on the database per row, work
 * done and thrown away on a refresh that changes nothing, and a vector index
 * holding several generations of the same text. Asked for by a project moving
 * 723 documents onto a served record (2026-12-23).
 *
 * The text is generated, from a seed, and embedded by the fake provider: this
 * measures ksor and Postgres, never a vendor.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { watchFlights } from "@panaversity/ksor-postgres";

import { contentPool, runRead } from "../db.js";
import { embedIntent, type EmbeddingProvider } from "../lib/embedding.js";
import { buildShippedProvider } from "../lib/providers/registry.js";
import { WHOLE_RECORD_SCOPE } from "../lib/audience.js";
import { hybridSearch, VECTOR_TXN_GUCS } from "../lib/search.js";
import { applySchema } from "../schema.js";
import { buildGeneration, type BuildReport } from "./build.js";
import { instanceOf, profileDoc, writeRecord } from "./fixtures/record-fixture.js";
import { BATCH } from "./worker.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const T = "large";
const DIM = 1536;
const DOCS = 800;
const SECTIONS = 5;
/** A round trip that does not depend on how much is being loaded. */
const FIXED_TRIPS = 100;

/** A small deterministic generator, so the same record is made every run. */
function words(seed: number): (n: number) => string {
  let x = seed * 2654435761 + 1;
  return (n) => {
    const out: string[] = [];
    for (let i = 0; i < n; i += 1) {
      x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) | 0;
      const w = (x >>> 0) % 2500;
      out.push(`w${w.toString(36)}o`);
    }
    return out.join(" ");
  };
}

/** The first passage of document `i`, whole: what a query embeds to find it. */
const passage = (i: number): string => `Fact ${i} ${words(i * 1000 + 1)(150)}.`;

function docs(edited = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < DOCS; i += 1) {
    const sections = Array.from({ length: SECTIONS }, (_, s) => {
      const changed = edited && i === 7 && s === 3;
      const text = s === 0 ? passage(i) : `${words(changed ? 9 : i * 1000 + s + 1)(150)}.`;
      return `## Part ${s + 1}\n\n${text}\n`;
    });
    out[`part-${Math.floor(i / 40)}/doc-${i}.md`] = profileDoc({
      title: `Document ${i}`,
      body: sections.join("\n"),
    });
  }
  return out;
}

describe.runIf(adminDsn !== "")("a large record", () => {
  const provider = buildShippedProvider("fake", { apiKey: null, dim: DIM });
  const instance = instanceOf(T, T);
  let admin: pg.Pool;
  let pool: pg.Pool;
  let flights: () => number;
  let dbName: string;
  let work: string;
  let original: string;

  const load = (recordRoot: string, sourceCommit: string, using = provider): Promise<BuildReport> =>
    buildGeneration(pool, instance, { recordRoot, sourceCommit, flip: true, provider: using });

  const timed = async <R>(op: () => Promise<R>): Promise<{ ms: number; trips: number; r: R }> => {
    const [at, before] = [Date.now(), flights()];
    const r = await op();
    return { ms: Date.now() - at, trips: flights() - before, r };
  };

  /** Search for the first passage of document `i`, by its meaning and its words. */
  const find = async (i: number): ReturnType<typeof hybridSearch> => {
    const query = `Document ${i}\n\nPart 1\n\n${passage(i)}`;
    const [vector] = await embedIntent([query], { provider, intent: "query" });
    return runRead(
      pool,
      T,
      (c) =>
        hybridSearch(
          c,
          { tenantId: T, corpusId: T, kinds: null, pinnedGeneration: null },
          vector ?? [],
          passage(i).slice(0, 60),
          5,
        ),
      { ...VECTOR_TXN_GUCS, ...WHOLE_RECORD_SCOPE },
    );
  };

  const chunkBytes = async (): Promise<number> =>
    Number((await pool.query("SELECT pg_relation_size('chunks', 'main') AS n")).rows[0].n);

  beforeAll(async () => {
    dbName = `ksor_large_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    pool = contentPool(url.toString(), 4);
    flights = watchFlights(pool);
    await applySchema(pool, DIM);
    await pool.query(
      "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
      [T],
    );
    for (const table of ["chunks", "content_nodes", "sources"]) {
      await pool.query(`ALTER TABLE ${table} SET (autovacuum_enabled = false)`);
    }
    work = mkdtempSync(join(tmpdir(), "ksor-large-"));
    original = writeRecord(join(work, "a"), { name: T, docs: docs() });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  }, 60_000);

  const STOP_AFTER = 50;

  it("a load that stops part-way keeps what it embedded, and publishes nothing", async () => {
    let batches = 0;
    const failing: EmbeddingProvider = Object.assign(Object.create(provider) as EmbeddingProvider, {
      embed: (...args: Parameters<EmbeddingProvider["embed"]>) => {
        batches += 1;
        return batches > STOP_AFTER
          ? Promise.reject(new Error("the connection went away"))
          : provider.embed(...args);
      },
      isRetryable: () => false,
      isFatal: () => true,
    });
    await expect(load(original, "first", failing)).rejects.toThrow("the connection went away");
    const kept = await pool.query(
      "SELECT count(*)::int AS n FROM chunks WHERE embedding_status = 'embedded'",
    );
    expect(kept.rows[0].n).toBe(STOP_AFTER * BATCH);
    const active = await pool.query("SELECT active_generation::int AS g FROM corpora");
    expect(active.rows[0].g, "nothing is served until a load finishes").toBe(0);
  }, 240_000);

  it("the next run carries that work on, and waits on the database per batch, not per row", async () => {
    const { trips, r, ms } = await timed(() => load(original, "first"));
    expect(r.flipped, String(r.refusal)).toBe(true);
    expect(r.chunks).toBeGreaterThanOrEqual(DOCS * SECTIONS);
    expect(r.carried, "embedded once, paid for once").toBe(STOP_AFTER * BATCH);
    expect(r.embedded).toBe(r.chunks - r.carried);
    // Before 0.0.74 this was one wait per node, per document and per vector:
    // thousands for this record, minutes of it against a distant database. Now
    // a batch is three: the vectors, the heartbeat, the commit.
    const batches = Math.ceil(r.embedded / BATCH);
    console.log(`large record: resumed load ${ms}ms, ${trips} database round trips`);
    expect(trips, `${trips} round trips for ${batches} batches`).toBeLessThanOrEqual(
      batches * 3 + FIXED_TRIPS,
    );
  }, 240_000);

  it("the first searches after the first publish answer, and quickly", async () => {
    // Postgres has had no time to gather statistics of its own here, and it is
    // kept from doing so (`beforeAll`): what it knows, the publish told it.
    const took: number[] = [];
    for (const i of [3, 403, 783]) {
      const at = Date.now();
      const { hits } = await find(i);
      took.push(Date.now() - at);
      expect(hits[0]?.slug).toBe(`doc-${i}`);
    }
    console.log(`large record: first searches ${took.join("ms, ")}ms`);
    // Without the statistics each takes over 3 seconds here, and on a real book
    // of this size all of them ran into the 15 second limit. With them, 0.2.
    expect(Math.max(...took), `took: ${took.join(" ")}`).toBeLessThan(1_500);
  }, 60_000);

  it("a refresh with nothing changed writes no passage at all", async () => {
    const before = await chunkBytes();
    const { ms, r } = await timed(() => load(original, "first"));
    console.log(`large record: unchanged refresh ${ms}ms`);
    expect(r.unchanged).toBe(true);
    // Rolled-back rows still take disk, and a daily job would add them daily. The
    // rows alone: a vacuum may add its own maps, or give space back, at any moment.
    expect((await chunkBytes()) - before, "bytes added to `chunks`").toBeLessThanOrEqual(0);
  }, 240_000);

  it("one edited passage embeds one passage and carries the rest", async () => {
    const edited = writeRecord(join(work, "b"), { name: T, docs: docs(true) });
    const { ms, r } = await timed(() => load(edited, "second"));
    console.log(`large record: refresh after one edit ${ms}ms`);
    expect(r.flipped, String(r.refusal)).toBe(true);
    expect(r.embedded).toBe(1);
    expect(r.carried).toBe(r.chunks - 1);
  }, 240_000);

  it("search still finds the right passage, by meaning, among three generations", async () => {
    // Three generations of nearly the same text share one vector index, and
    // only one of them may be served, so most of what the index offers is
    // refused. `topCosine` comes from the vector arm alone.
    const sample = Array.from({ length: 40 }, (_, i) => i * 20 + 3);
    const took: number[] = [];
    const missed: string[] = [];
    for (const i of sample) {
      const at = Date.now();
      const { hits, topCosine } = await find(i);
      took.push(Date.now() - at);
      if (hits[0]?.slug !== `doc-${i}` || (topCosine ?? 0) < 0.9) {
        missed.push(`doc-${i}: got ${hits[0]?.slug} at ${topCosine}`);
      }
    }
    took.sort((a, b) => a - b);
    console.log(`large record: search median ${took[20]}ms, slowest ${took.at(-1)}ms`);
    expect(missed).toEqual([]);
    // Not a benchmark: an ordinary run is about a tenth of this.
    expect(took[20], `sorted: ${took.join(" ")}`).toBeLessThan(1_000);
  }, 240_000);
});
