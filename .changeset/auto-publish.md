---
"@panaversity/ksor": patch
---

**Merged knowledge reaches the agent server by itself.** New projects include `.github/workflows/publish.yml`, which publishes after every merge to `main`, once a day, and on demand. Add two repository secrets to turn it on: `KSOR_DB_URL`, and `GEMINI_API_KEY` or `OPENAI_API_KEY`. Until then it does nothing.

It publishes what a person approved and merged, always from the current `main`, and never changes the database's tables. With an optional `KSOR_SITE_DEPLOY_HOOK` secret it also rebuilds the website daily, so a document whose `stale_after` has passed leaves the site on time.

Existing projects can copy the file from a fresh `ksor init`.

**The deployment guide starts with a table for choosing where to deploy**: a website alone, both surfaces on Vercel, the agent server on Cloudflare, or everything on your own infrastructure.
