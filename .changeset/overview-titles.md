---
"@panaversity/ksor": patch
---

**A folder is named after its `overview.md`.** `ai-worker/` with an overview titled "The AI Worker" now reads "The AI Worker" instead of "Ai worker": in the sidebar, in the generated `index.md` files and in the agent server's `outline`. The folder's sidebar row opens that page. A title that only says "Overview" is passed over, and a caller who may not read the overview sees the directory's name. Run `ksor build` after upgrading: the committed indexes change for a folder that has one.
