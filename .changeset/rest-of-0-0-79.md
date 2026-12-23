---
"@panaversity/ksor": patch
---

**What you took back stays taken back.** An agent that holds the version token of an earlier search now reads the page as it is today, and is told so, when the earlier version holds a text you withdrew, words you moved to a page it may not read, or a frontmatter key you made private since. `ksor rollback` refuses an older version with such a text even when the lift was written before that version went out. Nothing to do: upgrade, and start your server again.

**A refused server says which setting changes only the port.** `PORT=8081 pnpm serve` was refused as a public server, and the message did not name `KSOR_MCP_PORT`, which is the one for another port on your own computer. It still refuses.
