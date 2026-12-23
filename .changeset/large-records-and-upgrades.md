---
"@panaversity/ksor": patch
---

**Large records are quicker, with the same answers.** On a copy of a book with 723 documents and 7,820 passages, a search fell from about 1 second to 0.2, and `ksor ingest` with nothing to publish from 32 seconds to 11. A load now waits on the database once per batch instead of once per document and per passage, which matters most when the database is far away. Nothing to do: a calibrated floor stays valid.

**`/health` says when the served version was published** (`published_at`). `docs/deploying.md` has the check that notices a publish that has stopped working.

**The publishing job can run after another workflow**, such as one that deploys your site or approves documents again: `docs/ingesting.md` has the few lines to change. An existing project copies the new `publish.yml` from a fresh `ksor init` made with its own package manager.

**`ksor migrate --write-site` no longer misses a new file with an unusual extension**, such as `.mts`, and adds one that an earlier update left out. Our CI now upgrades a customised 0.0.60 project and builds its site.

**A site build with sign-in on says that sign-in makes no page private.** `docs/ingesting.md` also says how to estimate the time and cost of a first publish.
