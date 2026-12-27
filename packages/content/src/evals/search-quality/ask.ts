/** Asking the questions, and opening what is cited. Search and read are handed in. */
import { flat } from "./corpus.js";
import type { Question } from "./questions.js";
import type { Asked } from "./score.js";

export interface Passage {
  readonly heading_path: string;
  readonly content: string;
}

/** The part of a search hit this check reads. */
export interface Cited extends Passage {
  readonly provenance: { readonly stable_id: string; readonly generation: number };
}

export interface Reply {
  /** The embedding provider did not answer. Finding nothing is not this. */
  readonly unavailable: boolean;
  readonly hits: readonly Cited[];
}

/**
 * The provider was down, so there is no score. It is a failure of its own and
 * never a low number: search without vectors is a different search.
 */
export class NotMeasured extends Error {
  override readonly name: string = "NotMeasured";
}

const ATTEMPTS = 4;

/**
 * Pauses in the whole run, at about 16 seconds each with the call that failed.
 * More would reach the test's own time limit, which ends it without a word.
 */
export const MAX_PAUSES = 20;

export interface Row extends Asked {
  readonly hits: readonly Cited[];
}

export async function askAll(
  questions: readonly Question[],
  via: {
    readonly search: (q: string) => Promise<Reply>;
    /** Long enough for the query path's breaker to close again. */
    readonly pause: () => Promise<void>;
  },
): Promise<Row[]> {
  const rows: Row[] = [];
  let pauses = 0;
  for (const question of questions) {
    let reply = await via.search(question.q);
    for (let tried = 1; reply.unavailable; tried += 1) {
      if (tried === ATTEMPTS || pauses === MAX_PAUSES) {
        throw new NotMeasured(
          `NOT MEASURED: the embedding provider did not answer ${JSON.stringify(question.q)} ` +
            `(attempt ${tried}, after ${pauses} pauses). This says nothing about search. Run the check again.`,
        );
      }
      pauses += 1;
      await via.pause();
      reply = await via.search(question.q);
    }
    const ids = reply.hits.map((h) => h.provenance.stable_id.replace(/^knowledge\//, ""));
    rows.push({
      question,
      pages: [...new Set(ids)],
      quoted: reply.hits.some((h, i) => {
        const quote = Object.hasOwn(question.answers, ids[i]!) && question.answers[ids[i]!];
        return quote !== false && quote !== undefined && flat(h.content).includes(quote);
      }),
      hits: reply.hits,
    });
  }
  return rows;
}

/** Each citation that does not lead to the passage it was given for, in words. */
export async function brokenCitations(
  hits: readonly Cited[],
  read: (id: string) => Promise<{
    readonly text: string;
    readonly provenance: { readonly generation: number };
    /** The page's passages as they were stored, whole. */
    readonly passages: readonly Passage[];
  }>,
): Promise<string[]> {
  const broken: string[] = [];
  const byPage = Map.groupBy(hits, (h) => h.provenance.stable_id);
  for (const [id, cited] of byPage) {
    let page: Awaited<ReturnType<typeof read>>;
    try {
      page = await read(id);
    } catch (error) {
      broken.push(`${id} does not open: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const text = flat(page.text);
    for (const hit of cited) {
      if (hit.provenance.generation !== page.provenance.generation) {
        broken.push(
          `${id} is cited from version ${hit.provenance.generation}, and version ` +
            `${page.provenance.generation} opens`,
        );
      } else if (!text.includes(flat(hit.content))) {
        broken.push(
          `${id} does not contain the passage cited from it: ${JSON.stringify(hit.content.slice(0, 120))}`,
        );
      } else if (
        hit.content.trim() === "" ||
        !page.passages.some((p) => p.heading_path === hit.heading_path && p.content === hit.content)
      ) {
        broken.push(
          `${id} has no such passage under ${JSON.stringify(hit.heading_path)}: ` +
            JSON.stringify(hit.content.slice(0, 120)),
        );
      }
    }
  }
  return broken;
}
