---
"@panaversity/ksor": patch
---

The MCP door can now run on Cloudflare Workers. A new entry, `@panaversity/ksor/worker`, exports `defineWorker`: a five-line `worker.ts` serves the same record, with the same tools, refusals and audit trail, from a Worker behind Hyperdrive. It is opt-in — `ksor init` still scaffolds the container, which stays the default host — and the recipe, the settings that differ, what it costs and what Cloudflare's free plan limits are in `docs/deploying-workers.md`.

Measured on a live deployment of this package: a warm call in about 230–340 ms, a fresh instance in about 115 ms, and 100 requests per second answered with sign-in on.

Also fixed, for any deployment using `KSOR_DB_CONNECT_PER_REQUEST=1`: two start-up checks returned their database connection to the pool instead of closing it. On a runtime that ties a connection to the request that opened it, a later request could stall. Every connection is now closed after one use, and the log no longer reports a connection the server closed on purpose as an error.
