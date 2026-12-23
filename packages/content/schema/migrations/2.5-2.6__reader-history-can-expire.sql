-- 2.5 -> 2.6 · Reader history can expire; the record's own acts cannot.
--
-- `retrieval_log` names who asked and what they were given, and nothing could
-- ever delete a row of it. A record with readers has to be able to say how long
-- it keeps that (`budgets.log_retention_days`, applied by `ksor gc`).
--
-- Additive: a 2.5 reader still reads this database. Declared rather than carried:
-- the runner carries the LOWEST range the history ever recorded.
-- compatible_from: 2.5

-- The columns the DELETE names, and no others: this role still cannot read who
-- asked or what they were given.
GRANT SELECT (tenant_id, corpus_id, action, created_at), DELETE ON retrieval_log TO sor_content_ingest;

DROP POLICY IF EXISTS reader_history_expires ON retrieval_log;
CREATE POLICY reader_history_expires ON retrieval_log FOR DELETE TO sor_content_ingest
  USING (tenant_id = current_setting('app.tenant_id', true)
         AND action IN ('similarity_searched','search_abstained','outline_served','content_served')
         AND EXISTS (SELECT 1 FROM ingest_tenant_grants g WHERE g.role_name = current_user AND g.tenant_id = retrieval_log.tenant_id));
