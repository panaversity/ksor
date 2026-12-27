/**
 * The search check's arithmetic: which rank the right page got, how that
 * compares with the recorded run, and whether it may fail a build. Pure.
 */
import type { Question, Style } from "./questions.js";
import recorded from "./search-baseline.json" with { type: "json" };

/** One question, and the pages search gave for it, best first, each once. */
export interface Asked {
  readonly question: Question;
  readonly pages: readonly string[];
  /** A passage that was returned holds the words quoted from an accepted page. */
  readonly quoted: boolean;
}

/** 1 is first; null is not among the passages returned. */
export type Rank = number | null;

/** A recorded run. `KSOR_SEARCH_RECORD=1 pnpm test:search` writes it. */
export interface Baseline {
  readonly measuredOn: string;
  /** The commit the pages were taken from. */
  readonly corpus: string;
  readonly embedding: string;
  /** `GATE_PREDICATE_DIGEST`: which passages could be found at all. */
  readonly predicateDigest: string;
  readonly ranks: Readonly<Record<string, Rank>>;
  /** The questions whose `quoted` was true. */
  readonly quoted: readonly string[];
}

export const SEARCH_BASELINE: Baseline = recorded;

export interface Tally {
  readonly total: number;
  readonly first: number;
  readonly topThree: number;
  /**
   * An agent is handed passages, and a right page can come first on a passage
   * that says nothing. A lower bound: other words of the page may answer too.
   */
  readonly quoted: number;
}

export interface Moved {
  readonly q: string;
  readonly was: Rank;
  readonly now: Rank;
}

export interface Comparison {
  readonly worse: readonly Moved[];
  readonly better: readonly Moved[];
  /** Asked now, and not in the recorded run. */
  readonly unrecorded: readonly string[];
}

export function rankOf(asked: Asked): Rank {
  const at = asked.pages.findIndex((id) => Object.hasOwn(asked.question.answers, id));
  return at === -1 ? null : at + 1;
}

interface Result {
  readonly rank: Rank;
  readonly quoted: boolean;
}

function tallyOfResults(results: readonly Result[]): Tally {
  return {
    total: results.length,
    first: results.filter((r) => r.rank === 1).length,
    topThree: results.filter((r) => r.rank !== null && r.rank <= 3).length,
    quoted: results.filter((r) => r.quoted).length,
  };
}

export function tallyOf(rows: readonly Asked[]): Tally {
  return tallyOfResults(rows.map((r) => ({ rank: rankOf(r), quoted: r.quoted })));
}

/** The recorded run's tally over the same questions, so the two compare. */
function recordedTally(rows: readonly Asked[], baseline: Baseline): Tally {
  const quoted = new Set(baseline.quoted);
  return tallyOfResults(
    rows.flatMap(({ question: { q } }) => {
      const rank = baseline.ranks[q];
      return rank === undefined ? [] : [{ rank, quoted: quoted.has(q) }];
    }),
  );
}

export function compare(rows: readonly Asked[], baseline: Baseline): Comparison {
  const worse: Moved[] = [];
  const better: Moved[] = [];
  const unrecorded: string[] = [];
  for (const row of rows) {
    const { q } = row.question;
    const was = baseline.ranks[q];
    if (was === undefined) {
      unrecorded.push(q);
      continue;
    }
    const now = rankOf(row);
    const change = (now ?? Infinity) - (was ?? Infinity);
    if (change > 0) worse.push({ q, was, now });
    // Two misses subtract to NaN, which is neither.
    else if (change < 0) better.push({ q, was, now });
  }
  return { worse, better, unrecorded };
}

/**
 * How many questions may move with nothing changed: the provider does not give
 * exactly the same vector twice. Five runs of the same code, 2026-12-27, put 82
 * to 84 right pages first and 94 in the top three.
 */
export const RUN_TO_RUN = 2;

export interface Verdict {
  readonly fails: boolean;
  readonly reason: string;
}

/**
 * Whether the score fails the build. Only once a person has read the questions:
 * a wrong question written by a program would otherwise hold back a good change
 * (AGENTS.md → Testing). Then a fall in any of the three numbers does, if it is more than
 * two runs of the same code can differ by.
 */
export function judge(
  rows: readonly Asked[],
  baseline: Baseline,
  readBy: { readonly by: string; readonly on: string } | null,
): Verdict {
  const now = tallyOf(rows);
  const was = recordedTally(rows, baseline);
  const numbers =
    `right page first: ${now.first} of ${now.total}, was ${was.first}; ` +
    `in the top three: ${now.topThree} of ${now.total}, was ${was.topThree}; ` +
    `with the words that answer: ${now.quoted} of ${now.total}, was ${was.quoted}`;
  if (readBy === null) {
    return {
      fails: false,
      reason: `${numbers}. Reported only: no person has read the questions yet.`,
    };
  }
  const fails =
    Math.max(was.first - now.first, was.topThree - now.topThree, was.quoted - now.quoted) >
    RUN_TO_RUN;
  const { worse, better } = compare(rows, baseline);
  return {
    fails,
    reason:
      `${numbers}. ${fails ? "The score fell." : "The score did not fall."} ` +
      `Questions that moved down: ${worse.length}, up: ${better.length}.`,
  };
}

const STYLES: Readonly<Record<Style, string>> = {
  plain: "Plain questions",
  indirect: "Without the product's words",
  keywords: "Keywords",
  misspelled: "Misspelled",
  "roman-urdu": "Urdu in Latin letters",
};

const cell = (text: string): string => text.replaceAll("|", "\\|");
const place = (rank: Rank): string => (rank === null ? "not found" : String(rank));

/** The check's own page, in Markdown. */
export function summaryOf(
  rows: readonly Asked[],
  baseline: Baseline,
  readBy: { readonly by: string; readonly on: string } | null,
): string {
  const line = (name: string, some: readonly Asked[]): string => {
    const now = tallyOf(some);
    const was = recordedTally(some, baseline);
    return (
      `| ${name} | ${now.first} of ${now.total} | ${was.first} of ${was.total} ` +
      `| ${now.topThree} of ${now.total} | ${was.topThree} of ${was.total} ` +
      `| ${now.quoted} of ${now.total} | ${was.quoted} of ${was.total} |`
    );
  };
  const { worse, better, unrecorded } = compare(rows, baseline);
  const pagesFor = new Map(rows.map((r) => [r.question.q, r.pages]));
  const moved = (title: string, list: readonly Moved[]): string[] =>
    list.length === 0
      ? []
      : [
          "",
          `### ${title}`,
          "",
          "| Question | Rank recorded | Rank now | Page that came first |",
          "| --- | --- | --- | --- |",
          ...list.map(
            (m) =>
              `| ${cell(m.q)} | ${place(m.was)} | ${place(m.now)} | ${pagesFor.get(m.q)?.[0] ?? "none"} |`,
          ),
        ];
  const wasQuoted = new Set(baseline.quoted);
  const lost = rows.filter((r) => !r.quoted && wasQuoted.has(r.question.q));
  const notFirst = rows.filter((r) => rankOf(r) !== 1);
  return [
    "## Search quality",
    "",
    judge(rows, baseline, readBy).reason,
    "",
    "| | Right page first | Recorded | Right page in the top three | Recorded | A passage returned holds the words that answer | Recorded |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    line("All questions", rows),
    ...(Object.keys(STYLES) as Style[]).flatMap((style) => {
      const some = rows.filter((r) => r.question.style === style);
      return some.length === 0 ? [] : [line(STYLES[style], some)];
    }),
    ...(worse.length === 0 ? ["", "No question got worse."] : moved("Got worse", worse)),
    ...moved("Got better", better),
    ...(lost.length === 0
      ? []
      : [
          "",
          `No longer given the words that answer: ${lost.map((r) => cell(r.question.q)).join("; ")}`,
        ]),
    ...(unrecorded.length === 0
      ? []
      : ["", `Not in the recorded run: ${unrecorded.map(cell).join("; ")}`]),
    ...(notFirst.length === 0
      ? []
      : [
          "",
          `<details><summary>All ${notFirst.length} questions where the right page was not first</summary>`,
          "",
          "| Question | Rank now | Pages that came first |",
          "| --- | --- | --- |",
          ...notFirst.map(
            (r) =>
              `| ${cell(r.question.q)} | ${place(rankOf(r))} | ${r.pages.slice(0, 3).join(", ")} |`,
          ),
          "",
          "</details>",
        ]),
    "",
    `One or two questions can move with nothing changed, so a fall counts from ${RUN_TO_RUN + 1}.`,
    "",
    `Recorded on ${baseline.measuredOn}, with ${baseline.embedding}. The pages are ksor's own ` +
      `documents at \`${baseline.corpus.slice(0, 8)}\`. The questions were written by an AI agent.`,
    "",
  ].join("\n");
}
