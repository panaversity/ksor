---
"@panaversity/ksor": patch
---

The per-call cost figures in `docs/tool-surface.md` and the scaffold's `AGENTS.md` now include `generated`. Every `search` hit and `read` reply carries it since the previous release, so the governance block measures 333 chars for a document with a verification, an approval and a `generated` stamp (was 262) and 150 for a level-0 record (was 133). A default `k=10` search is now ~4,374 tokens (was ~4,196), and the scaffold's figure for deleting `outline` and `read` is corrected to ~2,421 tokens, matching the measured definitions.
