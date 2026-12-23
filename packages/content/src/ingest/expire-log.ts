/**
 * Delete reader history older than the record's own `budgets.log_retention_days`.
 *
 * Only the four READ actions. What was published, rolled back or withdrawn, and
 * by whom, is the record's own evidence and is kept for ever — the database
 * policy says so as well, so no caller of this can widen it.
 */

import type pg from "pg";

import { runIngest } from "../db.js";
import type { ContentInstance } from "../instance.js";

export const READER_ACTIONS = [
  "similarity_searched",
  "search_abstained",
  "outline_served",
  "content_served",
] as const;

/** Rows removed, or null when this database predates the permission (schema 2.6). */
export async function expireReaderLog(
  pool: pg.Pool,
  instance: ContentInstance,
  days: number,
): Promise<number | null> {
  const allowed = await pool.query(
    "SELECT has_table_privilege('sor_content_ingest', 'retrieval_log', 'DELETE') AS ok",
  );
  if (allowed.rows[0]?.ok !== true) return null;
  return runIngest(pool, instance.tenantId, async (client) => {
    const r = await client.query(
      "DELETE FROM retrieval_log WHERE tenant_id = $1 AND corpus_id = $2" +
        " AND action = ANY($3::text[]) AND created_at < now() - make_interval(days => $4)",
      [instance.tenantId, instance.corpusId, [...READER_ACTIONS], days],
    );
    return r.rowCount ?? 0;
  });
}
