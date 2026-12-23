---
"@panaversity/ksor": patch
---

**`ksor takedown` refuses a name that is not in the record.** Before, a slip such as `knowledge/refund` for `knowledge/refunds`, or the file name with `.md` on the end, was recorded and reported as "denied", and the page stayed on the website and in every answer. Now the command names the closest pages, writes nothing and exits 1. A trailing `.md` is taken off for you.

- **Please check your record once.** Run `ksor takedown --ledger` and look at each name. If one is not the page you meant, withdraw the right one now. Entries with `expected: removed` in `.ksor/takedowns.yaml` are the ones to look at first.
- **If the page was deleted earlier** and must stay withdrawn, say so: add `--already-removed`.

**Lifting a takedown says so.** `ksor takedown --revoke` used to end with "no surface serves it from this request on", the opposite of what it had done.

**`ksor init` starts the project on a branch called `main`**, whatever your git calls a first branch. The publishing job runs on `main`, so a project that began on `master` never published. A repository that already exists is not touched. In a project you made before: `git branch -m main` before the first push.

**A wrong embedding key is named as a wrong key.** `ksor ingest` and `ksor calibrate` stop at the provider's first refusal with `error: ksor-provider-key-rejected`, the provider's own sentence and the name of the variable to correct, and exit 3. Before, every passage was tried and the run ended with `ksor-shrink-guard`, which sent you to a setting that had nothing to do with it. Any other embedding failure is now `ksor-embedding-failed` and shows the first error the provider gave.

**A server or a publish that cannot start says what to do.** The first failed connection is printed at once instead of after half a minute, with the fix: when `?sslmode=disable` is acceptable, what `localhost` means inside a container, that quotation marks round `KSOR_DB_URL` must go, and that a database does not exist (before, this read "the schema was never applied"). Advice to `export` a variable now says to put it in `.env`. The sign-in message names all three variables. A missing embedding key also tells you how to try ksor without one. New first lines to match on: `ksor-dsn-missing`, `ksor-dsn-invalid`, `ksor-database-unreachable` (exit 3) and `ksor-database-missing` (exit 1).

**A running server shows when its embedding key is refused.** Searches went on with word matching only and nothing told the operator. Now the log says it once, and `/health` has a new `embedding_provider` line.

**`/live` and `/ready` answer to any Host**, so a platform that checks an instance by its address no longer gets 421 when `KSOR_ALLOWED_HOSTS` is set. `/health` and everything else still check it.

**The start report is quieter and true.** A library's sentence about `responseMode` is gone, `KSOR_AUTH=disabled-public` on your own machine no longer claims a public address would be refused, and on a Worker a healthy start is logged as information, not as errors. Two new lines ask for something: `instance.md` still carries the starter text, and a secret in `KSOR_SNAPSHOT_KEYS` is shorter than 32 characters. **Replace a short one**: `openssl rand -hex 32`. The server still starts.

**A publish that failed at the embedding step no longer decides your embedding model.** After one try with a wrong key, a different provider was refused and the only way on was a new database. A run that stored no embedding now leaves nothing behind.

**The `ksor rollback` preview lists the documents whose text goes back** to an older version, not only those that come and go, and says "nothing has been applied yet".

**`ksor build` says what the public version leaves out**: each document held back, and why (a draft, withdrawn, deprecated, or for named readers only), twenty at most and the rest counted. It also says so while `instance.md` still describes ksor and not your record.

**`ksor migrate` keeps your package manager's commands.** In an npm or bun project it offered to change the format checker's instructions to `pnpm`.

**`ksor calibrate` leads with its result in one sentence**, and says which readers it measured for. When it finds no floor it no longer advises adding questions, which cannot help; it says what can, and that you may leave `retrieval:` out instead of making the server refuse everything.

**A frontmatter key in the wrong shape is refused with the right one**, ready to copy: `sources: [{ id, title, resource }]`. Messages no longer point at a specification that is not in the package. An approved text that was edited is put right with one command, `ksor approve`, and the refusal now says so.

**A refusal says how the command is typed in your project.** Messages say `ksor build`, which is not a command in a new project's terminal. The last line now gives the one that is: `npx ksor`, `pnpm exec ksor` or `bunx ksor`.
