---
"@panaversity/ksor": patch
---

Served calls make far fewer database round trips. A `search` made 12 for 3 real queries, because every transaction sent `BEGIN`, its settings and `COMMIT` one at a time and waited for each answer. They now travel together with the query: `search` 12 → 3, `read` 12 → 4, `outline` 8 → 2, the readiness check 4 → 1.

Beside the database this is barely visible. Where the database is a network hop away it is most of the latency: measured through a 50 ms round trip, a search went from 645 ms to 172 ms, a read from 642 ms to 225 ms, an outline from 428 ms to 115 ms. Answers, refusals and the audit trail are unchanged — the same statements run in the same transactions under the same role.

If a connection pooler in front of your database mishandles pipelined queries, set `KSOR_DB_PIPELINE=0` to send one statement per round trip as before. PgBouncer and Hyperdrive have not been tested with it yet.
