---
"@panaversity/ksor": patch
---

**Diagrams.** A `mermaid` fence is drawn on the site, at build time and in both themes, so readers download no drawing library. GitHub draws the same block, and agents still read the author's source. One that cannot be drawn is shown as its source, and the build names the file and line. This adds `mermaid` 13.0.0 to the scaffolded site.

**Wide tables on a phone.** In a narrow column, a table of three or more columns becomes one card per row, with each value under its column's name.

Existing projects get both with `ksor migrate --write-site`.
