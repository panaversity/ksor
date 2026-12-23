---
"@panaversity/ksor": patch
---

**Large records are quicker, with the same answers.** On a copy of a book with 723 documents and 7,820 passages, a search fell from about 1 second to 0.2, and a refresh with nothing to publish from 32 seconds to 11. A load now waits on the database once per batch instead of once per document and per passage, which matters most when the database is far away. Nothing to do: a calibrated floor stays valid.

**`/health` says when the served version was published** (`published_at`). `docs/deploying.md` says what to compare to notice a publish that has stopped working.

**The publishing job can run after another workflow**, such as one that deploys your site or approves documents again: `docs/ingesting.md` has the few lines to change. An existing project copies the new `publish.yml` from a fresh `ksor init`.

**`ksor migrate --write-site` no longer misses a new file with an unusual extension**, such as `.mts`. Every release is now checked by upgrading a customised 0.0.60 project and building its site.

**A site build with sign-in on says that sign-in makes no page private.** `docs/ingesting.md` also says how to estimate the time and cost of a first publish.
