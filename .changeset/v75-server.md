---
"@panaversity/ksor": patch
---

**A server on pgvector older than 0.8.0 now stops at start, and says so.** ksor asks the database for a setting that older versions do not have. On a server that keeps its connections open, every search after the first on a connection failed with "content store temporarily unavailable". **A server that opens a connection per request (`KSOR_DB_CONNECT_PER_REQUEST=1`, or the Cloudflare Worker) works on an old pgvector today and will stop too**: there the setting was ignored, and results could go missing once Postgres starts using the vector index. Before you upgrade, run `SELECT extversion FROM pg_extension WHERE extname = 'vector';`. If it says less than 0.8.0, install a newer pgvector and then run `ALTER EXTENSION vector UPDATE;`. `ksor schema --apply` and `ksor calibrate` check the same thing before they change or spend anything.

**`slug` in every reply is now the document's full id.** This changes a value on `search`, `read` and `outline`, not its name: `knowledge/travel/overview` where it was `overview`. Two documents may share a file name, and then an agent could not open what a search had just returned. In a copy of a book with 723 documents that was 44 results in 100, and is now none.

- **What you must do:** change anything of yours that compares `slug` with a short name, including queries on `slug` and `slugs` in `retrieval_log`. Rows written before the upgrade keep the short name.
- **What still works:** asking for a document by its short name, while only one has it. When several do, the refusal lists up to twenty full ids and counts the rest.
- **What it costs:** on that book, about 1,000 more characters in a search with ten results (some 250 tokens), and about 10,000 in a full outline page of 200 rows (some 2,500 tokens).

**Searches just after a first publish are quick on a large record too.** Until Postgres had gathered its own statistics about the new rows, which can take a minute or more, each search could run into the 15 second limit. `ksor ingest` now asks for them before it publishes. If its database login may not, or the tables are busy, it publishes anyway and says so. After restoring a database from a backup, run `ANALYZE chunks, content_nodes, sources;` once: `docs/ingesting.md`.

**When a read fails, the server's own log says why**: the database's error code, and never a question, a value or a connection string. The caller still gets the same general message.
