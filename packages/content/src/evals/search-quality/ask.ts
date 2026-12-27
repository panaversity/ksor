/** Asking the questions, and opening what is cited. Search and read are handed in. */
import { flat } from "./corpus.js";
import type { Question } from "./questions.js";
import type { Asked } from "./score.js";

/** The part of a search hit this check reads. */
export interface Cited {
  readonly content: string;
  readonly provenance: { readonly stable_id: string; readonly generation: number };
}

export interface Reply {
  /** Null when the embedding provider did not answer and only words were matched. */
  readonly top_cosine: number | null;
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
  for (const question of questions) {
    let reply = await via.search(question.q);
    for (let tried = 1; reply.top_cosine === null; tried += 1) {
      if (tried === ATTEMPTS) {
        throw new NotMeasured(
          `NOT MEASURED: the embedding provider did not answer ${JSON.stringify(question.q)} ` +
            `in ${ATTEMPTS} attempts. This says nothing about search. Run the check again.`,
        );
      }
      await via.pause();
      reply = await via.search(question.q);
    }
    const ids = reply.hits.map((h) => h.provenance.stable_id.replace(/^knowledge\//, ""));
    rows.push({ question, pages: [...new Set(ids)], hits: reply.hits });
  }
  return rows;
}

/** Each citation that does not lead to the passage it was given for, in words. */
export async function brokenCitations(
  hits: readonly Cited[],
  read: (
    id: string,
  ) => Promise<{ readonly text: string; readonly provenance: { readonly generation: number } }>,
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
      }
    }
  }
  return broken;
}
