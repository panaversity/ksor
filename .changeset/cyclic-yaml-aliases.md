---
"@panaversity/ksor": patch
---

Refuse a self-referential YAML alias by name instead of crashing.

A YAML alias pointing back at its own anchor (`owner: *k` inside `&k`) is valid YAML that parses into an object containing itself, and the plain-data walk had no cycle guard: `ksor build`, `ksor ingest` and the emitted checker died with `RangeError: Maximum call stack size exceeded`. The walk now tracks the containers on its own path and refuses the value by name, at the path where it re-enters one (`ksor-frontmatter-invalid` for a document's frontmatter). A shared alias that is not a cycle is still accepted. The same reader covers `.ksor/governance.yaml`, `.ksor/takedowns.yaml` and `.ksor/people.yaml`.
