---
"@panaversity/ksor": patch
---

**The text of drafts and withdrawn documents is no longer sent to the embedding provider.** Publishing sent every document in `knowledge/` to Gemini or OpenAI, though no assistant was ever given a draft or a withdrawn document. Now only text that can be served is sent. Deprecated documents and those past their `stale_after` stay back too. `ksor ingest` names what it did not send. A draft is sent at the publish after its approval. Text that an older version sent already cannot be called back.

**One thing to know when you lift a withdrawal.** A document that was withdrawn before its first publish, or edited while it was withdrawn, can be opened at once, and search finds it after the next `pnpm refresh`. `ksor takedown --revoke` says so when it applies. Every other document comes back in search at once, as before. The database needs no change.

**Corrected in the docs:** the log of a record keeps what was published, when and from which commit, and who withdrew or rolled back what. It never held who published.
