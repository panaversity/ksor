/**
 * Naming the probes that held a calibration open.
 *
 * See overlap.ts for why this is not in `math.ts`: what that renders is
 * pinned byte-exact to the Python oracle's, and operator guidance should not
 * require regenerating a captured fixture to improve.
 */

import { describe, expect, it } from "vitest";

import { buildReport } from "./math.js";
import { calibrationText, overlapAdvice, overlappingProbes, plainResult } from "./overlap.js";

const meta = {
  generation: 1,
  pinned: false,
  model: "gemini-embedding-001",
  dim: 1536,
  door: "queries-file" as const,
  oocSource: "provided" as const,
};

/** The real shape, from the book that produced this finding. */
const DETAIL = [
  { query: "what is the ecosystem concept", in_corpus: true, score: 0.68 },
  { query: "what is a digital FTE", in_corpus: true, score: 0.79 },
  { query: "what roles does this book train me for", in_corpus: true, score: 0.81 },
  { query: "which vector database should I choose", in_corpus: false, score: 0.721 },
  { query: "how do I set up CI in GitHub Actions", in_corpus: false, score: 0.676 },
  { query: "what is the parental leave policy", in_corpus: false, score: 0.552 },
];

const reportOf = (detail: typeof DETAIL) =>
  buildReport(detail, meta, 0.95, new Date("2026-08-22T00:00:00Z"));

describe("the plain result, printed first", () => {
  it("says whether there is a floor, and whose reading it was measured as", () => {
    const failed = plainResult(reportOf(DETAIL), ["public", "staff"]);
    expect(failed).toMatch(/^result: NO usable floor/);
    expect(failed).toContain("1 question your record does not cover scored as high as");
    expect(failed).toContain("a reader who may open everything (public, staff)");

    const clean = plainResult(
      reportOf(DETAIL.map((d) => (d.in_corpus ? d : { ...d, score: 0.4 }))),
      ["public"],
    );
    expect(clean).toMatch(/^result: a floor was found/);
    expect(clean).toContain("0.680 or more");
    expect(clean).toContain("0.400 or less");
    expect(clean).toContain("(public)");
  });

  // A gap of 0.003 gave a floor of 0.326, and the first real question scored
  // 0.296: the answer was in the record and the server said it did not know.
  it("says when the gap is very thin, and what that does to real questions", () => {
    const gap = (weakest: number, strongest: number): string =>
      plainResult(
        reportOf([
          { query: "covered", in_corpus: true, score: weakest },
          { query: "covered too", in_corpus: true, score: 0.7 },
          { query: "not covered", in_corpus: false, score: strongest },
        ]),
        ["public"],
      );
    const [first] = gap(0.328, 0.325).split("\n");
    expect(first).toMatch(/^result: a floor was found, but the gap is very thin\. /);
    expect(first).toContain("0.328 or more");
    expect(first).toContain("0.325 or less");
    expect(first).toMatch(/will not answer some real questions.*more questions/);
    // The band `--check` already calls marginal, and not a second number.
    expect(gap(0.34, 0.33)).toMatch(/very thin/);
    expect(gap(0.341, 0.33)).not.toMatch(/very thin/);
  });

  // The two warnings that keep a flattering measurement from being pasted as it
  // is stand before the block, in plain words.
  it("says when the questions were not the owner's own", () => {
    const made = { ...meta, door: "synthesized" as const, oocSource: "built-in" as const };
    const at = new Date("2026-08-22T00:00:00Z");
    const text = plainResult(buildReport(DETAIL, made, 0.95, at), ["public"]);
    expect(text).toContain("--queries-file");
    expect(text).toContain("--ooc-file");
    expect(plainResult(reportOf(DETAIL), ["public"])).not.toContain("-file");
  });
});

describe("the order of the whole output", () => {
  const inOrder = (text: string, parts: readonly string[]): void => {
    const at = parts.map((p) => text.indexOf(p));
    expect(at, text).not.toContain(-1);
    expect(at, text).toEqual([...at].sort((a, b) => a - b));
  };

  it("is the result, the block to paste, then the statistics", () => {
    const clean = DETAIL.map((d) => (d.in_corpus ? d : { ...d, score: 0.4 }));
    const text = calibrationText(reportOf(clean), ["public"], "8bfb07d0e6f5");
    inOrder(text, ["result: a floor", "retrieval:", "floor_digest: 8bfb07d0e6f5\n\n", "AURC"]);
  });

  it("names the questions that overlap before what to do without a floor", () => {
    const text = calibrationText(reportOf(DETAIL), ["public"], "8bfb07d0e6f5");
    const parts = ["NO usable floor", "which vector database", "uncalibrated\n\n", "AURC"];
    inOrder(text, parts);
  });
});

describe("the probes that held a calibration open are named", () => {
  it("names the one that outscored the weakest in-corpus question", () => {
    const advice = overlapAdvice(reportOf(DETAIL));
    expect(advice, "a non-separable measurement must say WHICH probe").not.toBeNull();
    expect(advice).toMatch(/which vector database should I choose/);
    expect(advice, "with its score, so the margin is visible").toMatch(/0\.721/);
  });

  it("leaves out probes that scored below the weakest — they decided nothing", () => {
    const advice = overlapAdvice(reportOf(DETAIL)) ?? "";
    expect(advice).not.toMatch(/parental leave/);
    expect(advice).not.toMatch(/GitHub Actions/);
  });

  it("names BOTH readings, because either can be the right one", () => {
    // The probe is sometimes mislabelled and sometimes a genuine near-miss.
    // Asserting one alone sends half the readers the wrong way — the fixture's
    // own non-separable case is held open by "Best pizza place near me?", which
    // is not mislabelled at all.
    const advice = overlapAdvice(reportOf(DETAIL)) ?? "";
    expect(advice, "the mislabelled reading").toMatch(/COVERS|in-corpus side/);
    expect(advice, "and the genuine one").toMatch(/does not separate|uncalibrated/);
  });

  it("a question that a restricted page answers is one to leave out", () => {
    const restricted = calibrationText(reportOf(DETAIL), ["public", "staff"], "8bfb07d0e6f5");
    expect(restricted).toMatch(/leave out[^]*only some readers may open/i);
    const open = calibrationText(reportOf(DETAIL), ["public"], "8bfb07d0e6f5");
    expect(open, "nothing in this record is restricted").not.toMatch(/some readers/);
  });

  it("says nothing at all when the measurement separated", () => {
    const clean = DETAIL.map((d) =>
      d.query.startsWith("which vector") ? { ...d, score: 0.4 } : d,
    );
    const report = reportOf(clean);
    expect(report.separable, "the fixture must actually separate here").toBe(true);
    expect(overlappingProbes(report)).toEqual([]);
    expect(overlapAdvice(report)).toBeNull();
  });

  it("orders them worst first — the most likely culprit leads", () => {
    const two = [
      ...DETAIL,
      { query: "how do I deploy an agent to production", in_corpus: false, score: 0.7 },
    ];
    expect(overlappingProbes(reportOf(two)).map((d) => d.score)).toEqual([0.721, 0.7]);
  });
});
