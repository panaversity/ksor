/**
 * Text that is not sent to the embedding provider: that of a document no reader
 * can be given (decision 50). A draft, a deprecated or expired document and a
 * withdrawn one are served to nobody, so a third party has no reason to see them.
 *
 * The rule is the door's own, `LIFECYCLE_ADMITS` and the takedown walk, with one
 * difference: a document that comes into force LATER is sent. The clock alone
 * makes it served, with no publish in between to send it then.
 *
 * A passage kept back stays `pending` and says why in `embed_error`. It is
 * stored like any other, so a document can be opened as soon as its withdrawal
 * is lifted; search finds it from the next publish. A vector that an earlier
 * publish paid for is carried forward as before, because carrying sends nothing.
 */
import type pg from "pg";

import { DENIED_CTE } from "../lib/takedown.js";

const MARK = "kept back: ";

export interface KeptBack {
  /** The document's stable_id. */
  readonly id: string;
  readonly why: string;
}

/** Is the passage aliased `alias` one that was kept back? */
export function keptBackSql(alias: string): string {
  return `(${alias}.embedding_status = 'pending' AND COALESCE(${alias}.embed_error, '') LIKE '${MARK}%')`;
}

/**
 * Why nobody can be served the document aliased `n`, or NULL when somebody can,
 * now or by the clock. A status this does not know keeps the text back too.
 */
const WHY = `CASE
    WHEN n.node_id IN (SELECT node_id FROM denied) THEN 'withdrawn'
    WHEN n.doc_status IS DISTINCT FROM 'stable' THEN COALESCE(n.doc_status, 'no status')
    WHEN n.stale_after <= now() THEN 'past its stale_after'
  END`;

/** $1 = tenant_id, $2 = corpus_id, $3 = generation. */
const DOCUMENTS = `WITH RECURSIVE g AS (SELECT $3::bigint AS gen), ${DENIED_CTE},
  docs AS (
    SELECT s.tenant_id, s.generation, s.source_id, n.stable_id, ${WHY} AS why
      FROM sources s
      JOIN g ON s.generation = g.gen
      JOIN content_nodes n ON n.node_id = s.node_id AND n.tenant_id = s.tenant_id
     WHERE s.tenant_id = $1 AND n.corpus_id = $2
  )`;

interface Generation {
  readonly tenantId: string;
  readonly corpusId: string;
  readonly generation: number;
}

/** Mark what must not be sent. Runs after the carry and before the queue is read. */
export async function keepBack(client: pg.PoolClient, of: Generation): Promise<KeptBack[]> {
  const { rows } = await client.query<KeptBack>(
    `${DOCUMENTS}, marked AS (
      UPDATE chunks c SET embed_error = '${MARK}' || d.why
        FROM docs d
       WHERE c.tenant_id = d.tenant_id AND c.generation = d.generation
         AND c.source_id = d.source_id AND c.embedding_status = 'pending'
         AND d.why IS NOT NULL
      RETURNING d.stable_id AS id, d.why)
    SELECT DISTINCT id, why FROM marked`,
    [of.tenantId, of.corpusId, of.generation],
  );
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Does this generation keep back a text that may be sent now? */
export async function wouldSendNow(client: pg.PoolClient, of: Generation): Promise<boolean> {
  const { rows } = await client.query<{ yes: boolean }>(
    `${DOCUMENTS} SELECT EXISTS (
       SELECT 1 FROM chunks c JOIN docs d ON c.tenant_id = d.tenant_id
          AND c.generation = d.generation AND c.source_id = d.source_id
        WHERE d.why IS NULL AND ${keptBackSql("c")}) AS yes`,
    [of.tenantId, of.corpusId, of.generation],
  );
  return rows[0]?.yes === true;
}

/** The documents in force again that search cannot find until the next publish. */
export async function awaitingPublish(
  client: pg.PoolClient,
  of: { readonly tenantId: string; readonly corpusId: string },
): Promise<string[]> {
  const active = await client.query<{ generation: string }>(
    "SELECT active_generation AS generation FROM corpora WHERE tenant_id = $1 AND corpus_id = $2",
    [of.tenantId, of.corpusId],
  );
  const generation = Number(active.rows[0]?.generation ?? 0);
  const { rows } = await client.query<{ id: string }>(
    `${DOCUMENTS} SELECT DISTINCT d.stable_id AS id
       FROM chunks c JOIN docs d ON c.tenant_id = d.tenant_id
        AND c.generation = d.generation AND c.source_id = d.source_id
      WHERE d.why IS NULL AND ${keptBackSql("c")}
      ORDER BY id`,
    [of.tenantId, of.corpusId, generation],
  );
  return rows.map((r) => r.id);
}
