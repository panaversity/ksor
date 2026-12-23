---
"@panaversity/ksor": patch
---

**`ksor takedown` refuses a name that is not in the record.** Before, a slip such as `knowledge/refund` for `knowledge/refunds`, or the file name with `.md` on the end, was recorded and reported as "denied", and the page stayed on the website and in every answer. Now the command names the closest pages, writes nothing and exits 1. A trailing `.md` is taken off for you.

- **Please check your record once.** Run `ksor takedown --ledger` and look at each name. If one is not the page you meant, withdraw the right one now. Entries with `expected: removed` in `.ksor/takedowns.yaml` are the ones to look at first.
- **If the page was deleted earlier** and must stay withdrawn, say so: add `--already-removed`.

**Lifting a takedown says so.** `ksor takedown --revoke` used to end with "no surface serves it from this request on", the opposite of what it had done.

**`ksor init` starts the project on a branch called `main`**, whatever your git calls a first branch. The publishing job runs on `main`, so a project that began on `master` never published. A repository that already exists is not touched. In a project you made before: `git branch -m main` before the first push.
