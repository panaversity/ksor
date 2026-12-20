---
"@panaversity/ksor": patch
---

Pin every record text file to LF, and refuse cyclic YAML aliases by name.

The scaffold's `.gitattributes` pinned only markdown to LF, but `build_id` and
`build.lock.json` hash the bytes of `.ksor/governance.yaml`, the takedown
ledger, `people.yaml` and every companion YAML. On Windows a default checkout
(`core.autocrlf=true`) hands those files CRLF, so one commit produced two
different `build_id`s and the other platform refused the lock as
`ksor-lock-stale`. The default rule is now `text=auto eol=lf`; the ksor
repository itself takes the same rule.

A YAML alias pointing back at its own anchor is a cyclic object, not a
`!!tag`, and the plain-data walk had no cycle guard: `ksor build`, `ksor
ingest` and the emitted checker died with `RangeError: Maximum call stack
size exceeded` instead of a refusal. The walk now tracks the containers on
its own path and refuses the value at the path where it re-enters one.
