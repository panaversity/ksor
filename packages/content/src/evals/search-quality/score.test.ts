import { describe, expect, it } from "vitest";

import { QUESTIONS, type Question } from "./questions.js";
import {
  RUN_TO_RUN,
  SEARCH_BASELINE,
  compare,
  judge,
  rankOf,
  summaryOf,
  tallyOf,
  type Asked,
  type Baseline,
} from "./score.js";

const question = (q: string, page: string, style: Question["style"] = "plain"): Question => ({
  q,
  style,
  answers: { [page]: "quote" },
});
const asked = (q: string, pages: readonly string[], page = "right"): Asked => ({
  question: question(q, page),
  pages,
  quoted: pages.includes(page),
});
const baseline = (
  ranks: Baseline["ranks"],
  quoted: Baseline["quoted"] = Object.keys(ranks),
): Baseline => ({
  measuredOn: "2026-01-01",
  corpus: "abc",
  embedding: "e",
  predicateDigest: "p",
  ranks,
  quoted,
});
const READ = { by: "somebody", on: "2026-01-02" };

describe("the rank of the right page", () => {
  it("counts pages, not passages, and takes the best accepted one", () => {
    expect(rankOf(asked("q", ["a", "right"]))).toBe(2);
    expect(rankOf(asked("q", ["a", "b"]))).toBeNull();
    const two: Asked = {
      question: { q: "q", style: "plain", answers: { x: "1", y: "2" } },
      pages: ["z", "y", "x"],
      quoted: true,
    };
    expect(rankOf(two)).toBe(2);
  });

  it("is counted first and in the top three, in all and by style", () => {
    const rows: Asked[] = [
      asked("1", ["right"]),
      asked("2", ["a", "b", "right"]),
      asked("3", ["a", "b", "c", "right"]),
      { question: question("4", "right", "keywords"), pages: [], quoted: false },
    ];
    expect(tallyOf(rows)).toEqual({ total: 4, first: 1, topThree: 2, quoted: 3 });
    expect(tallyOf(rows.filter((r) => r.question.style === "keywords"))).toEqual({
      total: 1,
      first: 0,
      topThree: 0,
      quoted: 0,
    });
  });
});

describe("against the recorded score", () => {
  it("names each question that got worse or better, and says nothing of the rest", () => {
    const rows = [
      asked("fell", ["a", "right"]),
      asked("rose", ["right"]),
      asked("same", ["right"]),
      asked("gone", []),
      asked("moved below three", ["a", "b", "c", "d", "right"]),
    ];
    const diff = compare(
      rows,
      baseline({ fell: 1, rose: 4, same: 1, gone: 1, "moved below three": 7 }),
    );
    expect(diff.worse).toEqual([
      { q: "fell", was: 1, now: 2 },
      { q: "gone", was: 1, now: null },
    ]);
    expect(diff.better).toEqual([
      { q: "rose", was: 4, now: 1 },
      { q: "moved below three", was: 7, now: 5 },
    ]);
    expect(diff.unrecorded).toEqual([]);
  });

  it("does not call a question worse that was never measured", () => {
    const diff = compare([asked("new", [])], baseline({}));
    expect(diff).toEqual({ worse: [], better: [], unrecorded: ["new"] });
  });
});

describe("whether the score fails the build", () => {
  /** Ten questions, all recorded first, of which `lost` now have their page at `rank`. */
  const run = (lost: number, rank: 2 | 4): Asked[] =>
    Array.from({ length: 10 }, (_, i) =>
      asked(`q${i}`, i < lost ? [...["x", "y", "z"].slice(0, rank - 1), "right"] : ["right"]),
    );
  const base = baseline(Object.fromEntries(run(0, 2).map((r) => [r.question.q, 1])));

  it("never does while no person has read the questions", () => {
    const verdict = judge(run(10, 4), base, null);
    expect(verdict.fails).toBe(false);
    expect(verdict.reason).toMatch(/no person has read the questions/);
  });

  it("does once a person has, when more right pages lost the first place than chance moves", () => {
    const verdict = judge(run(RUN_TO_RUN + 1, 2), base, READ);
    expect(verdict.fails).toBe(true);
    expect(verdict.reason).toContain("first: 7 of 10, was 10");
  });

  it("does when they left the top three, though as many come first as before", () => {
    const rows = run(RUN_TO_RUN + 1, 4);
    const second = Object.fromEntries(rows.map((r) => [r.question.q, rankOf(r) === 1 ? 1 : 2]));
    expect(judge(rows, baseline(second), READ).fails).toBe(true);
  });

  it("does when the pages stay and the passages that answer are gone", () => {
    const rows = run(0, 2).map((r, i) => ({ ...r, quoted: i > RUN_TO_RUN }));
    const verdict = judge(rows, base, READ);
    expect(verdict.fails).toBe(true);
    expect(verdict.reason).toContain("the words that answer: 7 of 10, was 10");
  });

  it("does not say that nothing changed when as many questions fell as rose", () => {
    const rows = [asked("fell", ["a", "right"]), asked("rose", ["right"])];
    const verdict = judge(rows, baseline({ fell: 1, rose: 2 }), READ);
    expect(verdict).toMatchObject({ fails: false });
    expect(verdict.reason).toContain("Questions that moved down: 1, up: 1.");
  });

  it("does not for a change that two runs of the same code can show", () => {
    expect(judge(run(RUN_TO_RUN, 4), base, READ).fails).toBe(false);
  });
});

describe("what the check's page says", () => {
  it("gives the score, the recorded score, each question that got worse and where it went", () => {
    const text = summaryOf(
      [asked("a | b", ["x", "right"]), asked("c", ["right"])],
      baseline({ "a | b": 1, c: 1 }),
      null,
    );
    expect(text).toContain(
      "| All questions | 1 of 2 | 2 of 2 | 2 of 2 | 2 of 2 | 2 of 2 | 2 of 2 |",
    );
    expect(text).toContain("| a \\| b | 1 | 2 | x |");
    expect(text).toContain("no person has read the questions");
  });

  it("lists every question whose right page was not first, whatever was recorded", () => {
    const text = summaryOf([asked("a", ["x", "y", "right"])], baseline({ a: 3 }), null);
    expect(text).toContain("No question got worse.");
    expect(text).toContain("| a | 3 | x, y, right |");
  });

  it("names each question that lost the passage that answers it", () => {
    const rows = [{ ...asked("a", ["right"]), quoted: false }];
    expect(summaryOf(rows, baseline({ a: 1 }), null)).toContain(
      "No longer given the words that answer: a",
    );
  });

  it("says so when nothing got worse", () => {
    expect(summaryOf([asked("a", ["right"])], baseline({ a: 1 }), READ)).toContain(
      "No question got worse.",
    );
  });
});

describe("the list and the recorded score belong together", () => {
  it("asks each question once, and every question has a page", () => {
    const seen = QUESTIONS.map((q) => q.q);
    expect(seen.filter((q, i) => seen.indexOf(q) !== i)).toEqual([]);
    expect(QUESTIONS.filter((q) => Object.keys(q.answers).length === 0)).toEqual([]);
  });

  it("has a recorded rank for every question, and for no other", () => {
    expect(
      Object.keys(SEARCH_BASELINE.ranks).sort(),
      "a question struck out: delete its line from search-baseline.json. " +
        "One added or reworded: measure again with KSOR_SEARCH_RECORD=1 pnpm test:search",
    ).toEqual(QUESTIONS.map((q) => q.q).sort());
  });
});
