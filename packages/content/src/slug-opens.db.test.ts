/**
 * Whatever name a reply gives a document, that name opens it.
 *
 * `search` and `outline` used to hand back the last part of the path. In a
 * record where every folder keeps its prose in `overview.md`, that is one name
 * for many documents, and opening it was refused: 44 of 100 search results on a
 * copy of a 723-document book (2026-12-23). No record in this repository
 * repeated a name, so no test could see it. This one does nothing else.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contentPool } from "./db.js";
import { grantIngest } from "./grant.js";
import { buildGeneration } from "./ingest/build.js";
import { instanceOf, profileDoc, writeRecord } from "./ingest/fixtures/record-fixture.js";
import { buildShippedProvider } from "./lib/providers/registry.js";
import { embedQueryVlit } from "./lib/query-embed.js";
import { keyRingFromEnv } from "./lib/snapshot.js";
import { applySchema } from "./schema.js";
import { outlineDocuments, readDocument, search, type ServiceContext } from "./service.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const TENANT = "slug-opens";
/** More folders holding a `minutes.md` than an error may list. */
const TEAMS = 23;

const about = (word: string): string =>
  `# ${word}\n\nThe ${word} page explains how the ${word} work is organised, who answers for it, ` +
  `and where the signed originals of every ${word} decision are kept.\n`;

const DOCS: Record<string, string> = {
  "overview.md": about("everything"),
  "hiring/overview.md": about("hiring"),
  "travel/overview.md": about("travel"),
  // The short path of one is the tail of the other's, so `hiring/overview`
  // names two documents.
  "archive/hiring/overview.md": about("retired"),
  "travel/visas.md": about("visas"),
  "handbook.md": Array.from(
    { length: 12 },
    (_, i) =>
      `## Part ${i + 1}\n\n${`Rule ${i + 1} of the handbook applies to everyone. `.repeat(20)}\n`,
  ).join("\n"),
  ...Object.fromEntries(
    Array.from({ length: TEAMS }, (_, i) => [`teams/team-${i}/minutes.md`, about(`minutes${i}`)]),
  ),
};
const docs = Object.fromEntries(
  Object.entries(DOCS).map(([path, body]) => [path, profileDoc({ title: path, body })]),
);
/** Shares its name with the four overviews, and is not for everyone. */
docs["pay/overview.md"] = profileDoc({
  title: "Pay",
  body: about("pay"),
  audience: ["board"],
});

describe.runIf(adminDsn !== "")("the name a reply gives a document opens it", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let ctx: ServiceContext;
  let dbName: string;
  let work: string;

  beforeAll(async () => {
    dbName = `ksor_slugs_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    admin = new pg.Pool({ connectionString: adminDsn, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminDsn);
    url.pathname = `/${dbName}`;
    pool = contentPool(url.toString(), 4);
    await applySchema(pool, 1536);
    await grantIngest(pool, TENANT);
    work = mkdtempSync(join(tmpdir(), "ksor-slugs-"));
    writeRecord(work, { name: TENANT, docs, audiences: ["board"] });
    const provider = buildShippedProvider("fake", { apiKey: null });
    const instance = instanceOf(TENANT, TENANT);
    await buildGeneration(pool, instance, {
      provider,
      recordRoot: work,
      flip: true,
      sourceCommit: "slugs",
    });
    ctx = {
      pool,
      instance,
      ring: keyRingFromEnv(undefined),
      instanceDigest: "slugs",
      embedQuery: (query) => embedQueryVlit(query, { provider }),
    };
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  });

  /** The addresses an "ambiguous" refusal offers. */
  const offered = (message: string): string[] => message.match(/knowledge\/[^\s,]+/g) ?? [];
  const refusal = async (op: Promise<unknown>): Promise<string> => {
    const error = await op.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, "a shared name is refused, never guessed").toBeInstanceOf(Error);
    return (error as Error).message;
  };
  const audit = async (action: string): Promise<Record<string, unknown>> =>
    (
      await pool.query(
        "SELECT detail FROM retrieval_log WHERE action = $1 ORDER BY id DESC LIMIT 1",
        [action],
      )
    ).rows[0].detail as Record<string, unknown>;

  it("every search hit opens, at the first try, as the document it came from", async () => {
    let shared = 0;
    for (const word of ["everything", "hiring", "travel", "retired", "visas", "minutes7"]) {
      const result = await search(ctx, `who answers for the ${word} work`, 10);
      expect(result.hits.length, word).toBeGreaterThan(0);
      for (const hit of result.hits) {
        if (hit.provenance.stable_id.endsWith("/overview")) shared += 1;
        const doc = await readDocument(ctx, hit.slug);
        expect(doc.provenance.stable_id).toBe(hit.provenance.stable_id);
        expect(hit.provenance.slug, "one name, both places").toBe(hit.slug);
      }
      expect((await audit("similarity_searched"))["slugs"]).toEqual([
        ...new Set(result.hits.map((h) => h.provenance.stable_id)),
      ]);
    }
    expect(shared, "the case under test must be among the hits").toBeGreaterThan(0);
  }, 60_000);

  it("every outline row opens: a document with read, a section with outline", async () => {
    const { nodes } = await outlineDocuments(ctx, { depth: 9 });
    expect(nodes.length).toBeGreaterThan(Object.keys(DOCS).length);
    for (const row of nodes) {
      if (row.kind === "section") {
        const { nodes: inside } = await outlineDocuments(ctx, { node: row.slug });
        expect(inside.length, `${row.slug} says it holds ${row.child_count}`).toBe(row.child_count);
        for (const child of inside) {
          expect(child.heading_path).toBe(
            `${row.heading_path}/${child.heading_path.split("/").at(-1)}`,
          );
        }
      } else {
        expect((await readDocument(ctx, row.slug)).provenance.stable_id).toBe(row.slug);
      }
    }
  }, 60_000);

  it("a long document goes on from the name the reply gave", async () => {
    const first = await readDocument(ctx, "handbook", { tokenBudget: 400 });
    expect(first.next, "the premise: it did not fit").toBeTruthy();
    const rest = await readDocument(ctx, first.slug, {
      fromHeading: first.next!,
      tokenBudget: 400,
    });
    expect(rest.provenance.stable_id).toBe(first.provenance.stable_id);
    expect(rest.text).not.toBe(first.text);
    expect((await audit("content_served"))["slug"]).toBe("knowledge/handbook");
  }, 60_000);

  it("a short name or a path still opens where only one document has it", async () => {
    for (const name of ["visas", "travel/visas", "travel/overview"]) {
      const doc = await readDocument(ctx, name);
      expect(doc.slug, name).toBe(`knowledge/travel/${name.split("/").at(-1)}`);
    }
  });

  it("a shared name is refused, and every address the refusal offers opens", async () => {
    for (const [name, sharers] of [
      ["overview", 4],
      ["hiring/overview", 2],
    ] as const) {
      const addresses = offered(await refusal(readDocument(ctx, name)));
      expect(addresses.length, name).toBe(sharers);
      for (const address of addresses) {
        expect((await readDocument(ctx, address)).provenance.stable_id).toBe(address);
      }
    }
    const sections = offered(await refusal(outlineDocuments(ctx, { node: "hiring" })));
    expect(sections.sort()).toEqual([
      "knowledge/archive/hiring#section",
      "knowledge/hiring#section",
    ]);
    for (const node of sections) {
      expect((await outlineDocuments(ctx, { node })).nodes.length).toBeGreaterThan(0);
    }
  }, 60_000);

  it("a refusal neither names nor counts a document its reader may not open", async () => {
    const asPublic = await refusal(readDocument(ctx, "overview"));
    expect(asPublic).not.toContain("pay");
    expect(asPublic).not.toContain("more");
    const board = { ...ctx, viewer: ["public", "board"] };
    expect(offered(await refusal(readDocument(board, "overview")))).toContain(
      "knowledge/pay/overview",
    );
  });

  it("a name shared by very many documents lists twenty and counts the rest", async () => {
    const message = await refusal(readDocument(ctx, "minutes"));
    expect(offered(message).length).toBe(20);
    expect(message).toContain(`and ${TEAMS - 20} more`);
  });
});
