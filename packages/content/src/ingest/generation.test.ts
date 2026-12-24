/**
 * The pure algebra of the generational lifecycle: the ready gate, how much of a
 * record may be gone, the closing sentence, and the carry-forward match key — each factored out of the SQL so
 * the policy is pinned without a database.
 */

import { describe, expect, it } from "vitest";

import {
  ABANDONED_AFTER_MS,
  carryKeyMatches,
  GC_GRACE_MS,
  generationReady,
  MAX_FAILED_FRACTION,
  MIN_COMPLETE_GENERATIONS,
  publishedSentence,
  toleratedLoss,
  tooMuchGone,
  type CarryKey,
  type PublishDelta,
  type PublishedDoc,
} from "./generation.js";

describe("constants (oracle generation.py values, exactly)", () => {
  it("carries the §5 numbers", () => {
    expect(GC_GRACE_MS, "TOKEN_TTL 30min + 10min").toBe(40 * 60 * 1000);
    expect(MIN_COMPLETE_GENERATIONS).toBe(2);
    expect(ABANDONED_AFTER_MS).toBe(24 * 60 * 60 * 1000);
    expect(MAX_FAILED_FRACTION).toBe(0.02);
  });
});

describe("ready gate", () => {
  const health = (embedded: number, pending: number, failed: number, keptBack = 0) => ({
    generation: 1,
    embedded,
    pending,
    failed,
    keptBack,
  });

  it("refuses any pending — the queue must fully drain", () => {
    expect(generationReady(health(100, 1, 0))).toBe(false);
  });

  it("refuses zero embedded — an empty generation never serves", () => {
    expect(generationReady(health(0, 0, 0))).toBe(false);
    expect(generationReady(health(0, 0, 5)), "all-failed is not ready").toBe(false);
    expect(generationReady(health(0, 0, 5, 9)), "whatever was kept back").toBe(false);
  });

  it("tolerates a failed fraction up to exactly 2%", () => {
    // 1 failed / 50 total == 0.02 — the boundary is INCLUSIVE (<=).
    expect(generationReady(health(49, 0, 1)), "1/50 == 2% must pass").toBe(true);
    // 1 failed / 10 total == 10% — the fixture-tree case: one poison chunk withholds readiness.
    expect(generationReady(health(9, 0, 1)), "1/10 == 10% must refuse").toBe(false);
    // 1 / 60 ≈ 1.7% — under the floor.
    expect(generationReady(health(59, 0, 1))).toBe(true);
  });

  it("is ready with nothing but text kept back, or a page made a draft would stay served", () => {
    expect(generationReady(health(0, 0, 0, 3))).toBe(true);
    expect(generationReady(health(0, 1, 0, 3))).toBe(false);
  });

  it("does not count text kept back, so drafts never hide a page the provider refused", () => {
    expect(generationReady(health(9, 0, 1, 60)), "1 of the 10 that were sent").toBe(false);
    expect(generationReady(health(49, 0, 1, 60)), "1 of the 50 that were sent").toBe(true);
  });

  it("a clean drain is ready", () => {
    expect(generationReady(health(10, 0, 0))).toBe(true);
  });
});

const doc = (over: Partial<PublishedDoc> = {}): PublishedDoc => ({
  served: true,
  audience: ["public"],
  sample: false,
  print: "p1",
  ...over,
});
const docs = (count: number, over: Partial<PublishedDoc> = {}): [string, PublishedDoc][] =>
  Array.from({ length: count }, (_, i) => [`knowledge/page-${i + 1}`, doc(over)]);
const delta = (
  before: readonly (readonly [string, PublishedDoc])[],
  after: readonly (readonly [string, PublishedDoc])[],
): PublishDelta => ({
  from: before.length === 0 ? 0 : 4,
  before: new Map(before),
  after: new Map(after),
});

describe("how much of a record may be gone before publishing stops", () => {
  const stops = (before: number, after: number): boolean =>
    tooMuchGone(delta(docs(before), docs(after)), toleratedLoss(before)) !== null;

  it("never stops a first publish, or a record that grew", () => {
    expect(stops(0, 10)).toBe(false);
    expect(stops(10, 12)).toBe(false);
  });

  it("stops when more than 15% is gone, and not at 15%", () => {
    expect(stops(10, 8), "20%").toBe(true);
    expect(stops(20, 17), "15%").toBe(false);
  });

  it("lets one page go from a small record, unless it was most of it", () => {
    expect(stops(5, 4)).toBe(false);
    expect(stops(2, 1), "half is not most").toBe(false);
    expect(stops(1, 0)).toBe(true);
    expect(stops(5, 3), "two pages are 40%").toBe(true);
  });

  it("does not count the samples, whoever deletes them", () => {
    const samples = docs(5, { sample: true }).map(([id, d]) => [`${id}-sample`, d] as const);
    expect(tooMuchGone(delta([...docs(3), ...samples], docs(3)), 0.15)).toBeNull();
    expect(tooMuchGone(delta(samples, []), 0.15), "nothing of the owner's was there").toBeNull();
    // And they do not hide a loss either: 3 of 4 own pages, whatever the samples say.
    expect(tooMuchGone(delta([...docs(4), ...samples], [...docs(1), ...samples]), 0.15)).toEqual({
      gone: ["knowledge/page-2", "knowledge/page-3", "knowledge/page-4"],
      of: 4,
    });
    // Nor when somebody approved them in the same publish: they are no new pages.
    const approved = samples.map(([id]) => [id, doc()] as const);
    expect(
      tooMuchGone(delta([...docs(4), ...samples], [...docs(1), ...approved]), 0.15)?.gone,
    ).toHaveLength(3);
  });

  it("counts, so a page that only moved is no loss", () => {
    const moved = [...docs(2), ["knowledge/elsewhere", doc()] as const];
    expect(tooMuchGone(delta(docs(3), moved), 0.15)).toBeNull();
  });
});

describe("the sentence a publish ends with", () => {
  const said = (d: PublishDelta): string => publishedSentence(d, 5);

  it("names what changed for the people and assistants who read it", () => {
    const before = [...docs(3), ["knowledge/old", doc()] as const];
    const after = [
      ...docs(2),
      ["knowledge/page-3", doc({ print: "p2" })] as const,
      ["knowledge/new", doc()] as const,
    ];
    expect(said(delta(before, after))).toBe(
      "published generation 5: 1 new (knowledge/new.md), 1 changed (knowledge/page-3.md), " +
        "1 gone (knowledge/old.md). Assistants get this from now on.",
    );
  });

  it("counts a first publish instead of naming every page", () => {
    expect(said(delta([], [...docs(5), ["knowledge/draft", doc({ served: false })]]))).toBe(
      "published generation 5: assistants can now read 5 document(s).",
    );
  });

  // "Assistants can now read 7" counted a page that a server open to everybody
  // refuses, and whoever read it asked that server for the page.
  it("says for whom a page is, when it is not for everyone", () => {
    const staff = { audience: ["staff"] };
    const both = { audience: ["staff", "contractors"] };
    const first = [
      ...docs(6, { audience: ["contractors", "public"] }),
      ["knowledge/pay", doc(staff)] as const,
      ["knowledge/rota", doc(both)] as const,
      ["knowledge/shifts", doc({ audience: ["contractors", "staff"] })] as const,
    ];
    expect(said(delta([], first))).toBe(
      "published generation 5: assistants can now read 9 document(s): 6 for everyone, " +
        "2 only for contractors and staff, 1 only for staff.",
    );
    expect(
      said(
        delta(
          [...docs(2), ["knowledge/pay", doc(staff)]],
          [
            docs(1)[0]!,
            ["knowledge/page-2", doc({ ...both, print: "p2" })],
            ["knowledge/z", doc()],
          ],
        ),
      ),
    ).toBe(
      "published generation 5: 1 new (knowledge/z.md), 1 changed (knowledge/page-2.md only for " +
        "contractors and staff), 1 gone (knowledge/pay.md only for staff). Assistants get this from now on.",
    );
  });

  // Rows from before schema 2.5 hold no audience, and the next publish names them.
  it("names no readers for a page whose old row says none", () => {
    expect(said(delta([...docs(1), ["knowledge/old", doc({ audience: [] })]], docs(1)))).toContain(
      "1 gone (knowledge/old.md). ",
    );
  });

  it("says that nothing changed when only a draft did", () => {
    const before = [...docs(2), ["knowledge/draft", doc({ served: false })] as const];
    const after = [...docs(2), ["knowledge/draft", doc({ served: false, print: "p2" })] as const];
    expect(said(delta(before, after))).toBe(
      "published generation 5: no document that assistants read has changed.",
    );
  });

  it("calls a page new when a draft became readable, and gone when it stopped being", () => {
    const hidden = ["knowledge/x", doc({ served: false })] as const;
    const shown = ["knowledge/x", doc()] as const;
    expect(said(delta([hidden, ...docs(1)], [shown, ...docs(1)]))).toContain(
      "1 new (knowledge/x.md)",
    );
    expect(said(delta([shown, ...docs(1)], [hidden, ...docs(1)]))).toContain(
      "1 gone (knowledge/x.md)",
    );
  });
});

describe("carry-forward match key (the SQL predicate, pinned)", () => {
  const key = (over: Partial<CarryKey> = {}): CarryKey => ({
    chunkHash: "h1",
    headingPathText: "part-1/intro",
    nodeTitle: "Course",
    embeddingModel: "fake-embed-001",
    ...over,
  });

  it("matches only when ALL four fields agree — everything feeding embedInput plus the model", () => {
    expect(carryKeyMatches(key(), key())).toBe(true);
    expect(carryKeyMatches(key(), key({ chunkHash: "h2" })), "content changed").toBe(false);
    expect(
      carryKeyMatches(key(), key({ headingPathText: "part-1/setup" })),
      "heading path changed",
    ).toBe(false);
    expect(carryKeyMatches(key(), key({ nodeTitle: "Course v2" })), "node title changed").toBe(
      false,
    );
    expect(
      carryKeyMatches(key(), key({ embeddingModel: "gemini-embedding-001" })),
      "the R-1 gate: a model bump must re-embed, never carry",
    ).toBe(false);
  });

  it("heading_path_text is NULL-safe (IS NOT DISTINCT FROM): null matches null, never a string", () => {
    expect(carryKeyMatches(key({ headingPathText: null }), key({ headingPathText: null }))).toBe(
      true,
    );
    expect(carryKeyMatches(key({ headingPathText: null }), key({ headingPathText: "" }))).toBe(
      false,
    );
  });
});
