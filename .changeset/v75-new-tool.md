---
"@panaversity/ksor": patch
---

**`ksor takedown` refuses a name that is not in the record.** Before, a slip such as `knowledge/refund` for `knowledge/refunds`, or the file name with `.md` on the end, was recorded and reported as "denied", and the page stayed on the website and in every answer. Now the command names the closest pages, writes nothing and exits 1. A trailing `.md` or a leading `./` is taken off for you.

- **Please check your record once.** Run `ksor takedown --ledger` and look at each name. If one is not the page you meant, withdraw the right one now. Look first at the entries with `expected: removed`.
- **If the page was deleted earlier** and must stay withdrawn, add `--already-removed`. Pages with a name like it that are still published are listed.

**It also says what each surface does.** A denied page leaves the answers at once and the website at its next build; before, the message said that every surface had dropped it. A lift is reported as a lift, not in a denial's words. When `KSOR_DB_URL` holds a value that cannot work, the command stops before it writes anything.

**`ksor init` starts the project on a branch called `main`**, whatever your git calls a first branch. The publishing job runs on `main`, so a project that began on `master` never published. A repository that already exists is not touched. In a project you made before: `git branch -m main` before the first push.

**An embedding failure is named.** `ksor ingest` and `ksor calibrate` stop at the first refusal of a wrong key with `ksor-provider-key-rejected` (exit 3), the provider's own sentence and the variable to correct. Any other failure that stops a publish is `ksor-embedding-failed`. Before, a wrong key ended as `ksor-shrink-guard`, which sent you to a setting that had nothing to do with it. A run that stored no embedding now leaves nothing behind, so one try with a wrong key no longer ties the database to that provider.

**A command that cannot use its database says why, and what to do**: no TLS, nothing listening, a refused password, a database that does not exist, quotation marks round `KSOR_DB_URL`. `ksor serve` says it at the first failed connection, not after half a minute. New first lines to match on: `ksor-dsn-missing`, `ksor-dsn-invalid`, `ksor-database-unreachable` (exit 3) and `ksor-database-missing` (exit 1). Advice to `export` a variable now says to put it in `.env`, the sign-in message names all three variables, and a missing embedding key also tells you how to try ksor without one.

**A running server shows when its embedding key is refused.** Searches went on with word matching only and nothing told the operator. Now the log says it once, and `/health` has a new `embedding_provider` line.

**`/live` and `/ready` answer to any Host**, so a platform that checks an instance by its address no longer gets 421 when `KSOR_ALLOWED_HOSTS` is set. `/health` and everything else still check it.

**The start report has less noise and two new warnings**: `instance.md` still carries the starter text, and a secret in `KSOR_SNAPSHOT_KEYS` is shorter than 32 characters. **Replace a short one**: `openssl rand -hex 32`. The server still starts.

**`ksor rollback` lists the documents whose text goes back** to an older version, not only those that come and go.

**`ksor build` lists what the public version leaves out**, and why. It also says so while `instance.md` still describes ksor and not your record.

**`ksor migrate` keeps your package manager's commands.** In an npm or bun project it offered to change the format checker's instructions to `pnpm`. And it no longer stops, saying the database cannot be reached, when `KSOR_DB_URL` names a new database that `ksor schema` has not prepared yet.

**`ksor calibrate` leads with its result in one sentence.** When it finds no floor it no longer advises adding questions, which cannot help; it says what can, and that you may leave `retrieval:` out.

**Refusals are easier to act on.** A frontmatter key in the wrong shape is refused with the right one, ready to copy. An approved text that was edited is put right with one command, `ksor approve`. And a refusal that names a `ksor` command ends with how to type it in your project: `npx ksor`, `pnpm exec ksor` or `bunx ksor`.
