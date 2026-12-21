---
"@panaversity/ksor": patch
---

Pin every record text file to LF in the scaffold's `.gitattributes`.

`build_id` and `build.lock.json` hash the bytes of `.ksor/governance.yaml`,
the takedown ledger, `people.yaml` and companion YAML, not only markdown. A
default Windows checkout (`core.autocrlf=true`) handed those files CRLF, so
one commit produced two different `build_id`s and the other platform refused
the lock as `ksor-lock-stale`. The default rule is now `text=auto eol=lf`,
held by a test that clones an emitted scaffold with autocrlf on.
