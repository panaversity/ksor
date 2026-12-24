/**
 * The resumable embed worker — converted from the oracle (sor-agentfactory @
 * b554f91, sor_content/ingest/worker.py), generation-scoped.
 *
 * The three quarried rules, carried: read the WHOLE pending set once on a
 * short connection; embed each batch holding NO connection; write each batch
 * through a short transaction (commit per batch — a re-run touches only what
 * is still pending).
 *
 * Failures come in THREE kinds, because two was one too few. A RETRYABLE batch
 * error aborts the run loudly (chunks stay pending — never mass-quarantine on
 * a provider blip). A FATAL one aborts it the same way but without the retry
 * wrapper's patience first: the ACCOUNT, not the passage, is what is wrong, so
 * waiting cannot help and quarantining would be a lie about which chunk is bad.
 * Everything else BINARY-SPLITS down to the single poison chunk, which
 * quarantines as `failed` with its reason.
 *
 * The third kind is not decoration. `insufficient_quota` — a spent OpenAI
 * balance — arrives as 429 on every chunk in the run. Classified merely
 * non-retryable it took the poison path: each batch split to singletons, each
 * singleton quarantined, and a run whose failed fraction stayed under
 * MAX_FAILED_FRACTION then FLIPPED — publishing a generation in which exactly
 * the passages the owner had just edited were unsearchable, exit 0, with the
 * billing reason visible only in `chunks.embed_error` (review, 2026-09-01).
 */

import { embedInput } from "../lib/embedding.js";
import { keptBackSql } from "./kept-back.js";

export const BATCH: number = 32;

/** (chunk_id, embed input text) — the queue element, as in the oracle. */
export type PendingRow = readonly [chunkId: string, input: string];

/** $1 = tenant_id, $2 = generation. Deterministic queue order. Never a passage kept back. */
export function buildPendingSql(): string {
  return `
        SELECT c.chunk_id::text, c.content, COALESCE(c.heading_path_text, ''), n.title
        FROM chunks c
        JOIN sources s ON s.source_id = c.source_id AND s.tenant_id = c.tenant_id
                      AND s.generation = c.generation
        JOIN content_nodes n ON n.node_id = s.node_id AND n.tenant_id = s.tenant_id
        WHERE c.tenant_id = $1 AND c.generation = $2 AND c.embedding_status = 'pending'
          AND NOT ${keptBackSql("c")}
        ORDER BY c.source_id, c.ordinal
    `;
}

/** Rows as selected by buildPendingSql (array row mode): chunk_id, content, hpt, title. */
export function rowsToInputs(
  rows: readonly (readonly [string, string, string, string])[],
): PendingRow[] {
  return rows.map(([chunkId, content, hpt, title]): PendingRow => [
    chunkId,
    embedInput(title, hpt, content),
  ]);
}

/**
 * $1 = embedding_model, $2 = chunk ids, $3 = pgvector literals, pairwise. One
 * statement for the whole batch: a statement per vector was 32 waits on the
 * database for every batch written.
 */
export const WRITE_BATCH_SQL: string =
  "UPDATE chunks c SET embedding = v.embedding::vector, embedding_status = 'embedded'," +
  " embedded_at = now(), embedding_model = $1, embed_error = NULL" +
  " FROM unnest($2::uuid[], $3::text[]) AS v(chunk_id, embedding) WHERE c.chunk_id = v.chunk_id";
/** $1 = reason (≤500 code points), $2 = chunk_id. */
export const FAIL_SQL: string =
  "UPDATE chunks SET embedding_status = 'failed', embed_error = $1 WHERE chunk_id = $2::uuid";

/** The split policy, factored pure: front half first, ORDER PRESERVED. */
export function binarySplit<T>(batch: readonly T[]): readonly [readonly T[], readonly T[]] {
  const mid = Math.floor(batch.length / 2);
  return [batch.slice(0, mid), batch.slice(mid)];
}

/** Python `str(exc)[:500]` parity: the message, truncated by CODE POINT. */
export function failureReason(exc: unknown): string {
  const message = exc instanceof Error ? exc.message : String(exc);
  return [...message].slice(0, 500).join("");
}

export interface DrainIo {
  /** Embeds one batch; returns pgvector literals, one per input; RAISES on failure. */
  readonly embedBatch: (texts: readonly string[]) => Promise<readonly string[]>;
  /** Commits one batch of (literal, chunk_id) writes in its own short transaction. */
  readonly writeBatch: (
    rows: readonly (readonly [literal: string, chunkId: string])[],
  ) => Promise<void>;
  /** Quarantines one poison chunk in its own transaction. */
  readonly markFailed: (reason: string, chunkId: string) => Promise<void>;
  /** The ingest plane's PATIENT taxonomy (429 = retry) — the provider's own classifier. */
  readonly isRetryable: (exc: unknown) => boolean;
  /**
   * Is this a failure of the ACCOUNT rather than of the passage? Such an error
   * aborts the run with everything unwritten left pending, exactly like a
   * retryable one — but it is asked separately because the retry wrapper must
   * NOT spend five backoffs on it first. Optional: a provider that cannot tell
   * says nothing and keeps the two-kind behaviour.
   */
  readonly isFatal?: (exc: unknown) => boolean;
}

export interface DrainResult {
  readonly embedded: number;
  readonly failed: number;
  /** Why the first quarantined passage failed; null when none did. */
  readonly firstError: string | null;
}

/**
 * Drain the queue in batches of BATCH, sequentially — one batch in flight at
 * a time, no parallel fan-out anywhere. The I/O is injected, so this function
 * owns ONLY the resume/isolate policy and tests without a provider.
 */
export async function drain(pending: readonly PendingRow[], io: DrainIo): Promise<DrainResult> {
  let embedded = 0;
  let failed = 0;
  let firstError: string | null = null;
  const queue: (readonly PendingRow[])[] = [];
  for (let i = 0; i < pending.length; i += BATCH) queue.push(pending.slice(i, i + BATCH));
  while (queue.length > 0) {
    const batch = queue.shift()!;
    let literals: readonly string[];
    try {
      literals = await io.embedBatch(batch.map(([, text]) => text));
    } catch (exc) {
      if (io.isRetryable(exc)) throw exc; // abort the RUN; everything unwritten stays pending (resume = rerun)
      // Not the passage's fault and not a blip: abort with the queue intact, so
      // a re-run after the account is fixed embeds what this run did not.
      if (io.isFatal?.(exc) === true) throw exc;
      if (batch.length === 1) {
        const reason = failureReason(exc);
        await io.markFailed(reason, batch[0]![0]);
        failed += 1;
        firstError ??= reason;
        continue;
      }
      const [front, back] = binarySplit(batch);
      queue.unshift(front, back);
      continue;
    }
    if (literals.length !== batch.length) {
      // zip(strict=True) parity — a miscounting embed door is a bug, never a quiet drop.
      throw new Error(
        `embed batch returned ${literals.length} literals for ${batch.length} chunks — refusing to zip them`,
      );
    }
    await io.writeBatch(
      batch.map(([chunkId], i): readonly [string, string] => [literals[i]!, chunkId]),
    );
    embedded += batch.length;
  }
  return { embedded, failed, firstError };
}
