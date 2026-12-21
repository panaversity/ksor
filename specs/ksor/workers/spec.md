---
status: draft
date: 2026-12-21
claim: vendor-free is the ownership argument — the MCP door is a Request→Response handler, so it should run wherever a handler runs, with the same guarantees, instead of only where a container does
---

# The MCP door, runnable as a fetch handler (Cloudflare Workers first)

**Why now.** The door can only run as a long-lived Node process (`ksor serve`
in a container). Its core is already a `Request → Response` handler — Hono plus
the MCP SDK's Web-standard transport (decision 13) — but it is sealed inside
`runHttp`, which also reads files, binds a port and traps signals. No record's
door is public yet (`agentfactory-v2` has not published `mcp_url`), so the
shape can change now without breaking anyone.

## 1 · The change is a SPLIT, not a second door

One handler, two thin hosts. Nothing about what the door serves or refuses
changes on either host.

| Layer       | Today                                                                                 | After                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| compose     | `compose(path, version)` reads `instance.md` and imports `system/gateways/content.ts` | `composeFrom({ instanceText, registration, env, version })`; `compose(path, …)` becomes the Node wrapper that reads both and calls it |
| handler     | built inside `runHttp`                                                                | `createDoor(composition, env) → { fetch }`, exported                                                                                  |
| Node host   | `runHttp`                                                                             | unchanged behaviour: `createDoor` + bind + boot report + SIGTERM drain                                                                |
| Worker host | —                                                                                     | `@panaversity/ksor/worker`: `defineWorker({ instance, registration })` → `{ fetch(request, env, ctx) }`                               |

`env` is threaded instead of `process.env` everywhere the serving path reads it
(`compose.ts`, `http.ts`, `ksor-postgres`'s `connectPerRequest` and pooled
endpoint). `buildAuth(env)` already takes it.

## 2 · What the Worker host does

- **Composes once per isolate, lazily**, on the first request, from the
  bundled `instance.md` text and the statically imported registration. Boot
  checks start deferred, and **already gate every request**: `/mcp` answers 503
  naming the failing check until they pass (`http.ts`, the
  `verifyBoot` gate). A Worker is therefore fail-closed with no new safety code.
- **Connects per request.** Postgres is reached through a Hyperdrive binding;
  the door opens and closes a `pg` client per request — decision 17's
  `KSOR_DB_CONNECT_PER_REQUEST` posture, which names exactly this runtime.
  `pg` is 8.23 (Hyperdrive needs ≥ 8.16.3).
- **Has no loopback.** Every Worker request is a public bind, so auth must be
  the SSO door or `KSOR_AUTH=disabled-public` — `disabled-local` refuses, as it
  does on a container.
- **Requires `KSOR_SNAPSHOT_KEYS`.** Every isolate is a separate process, so an
  unset ring would sign search tokens no other isolate accepts. The Worker host
  refuses to serve without it (`ksor-worker-snapshot-keys`), where the Node host
  only warns.
- **No boot report on stderr, no SIGTERM.** The posture lines are served at
  `/health` (already) and logged once per isolate.

## 3 · Hyperdrive's query cache must be OFF — a hard requirement

Hyperdrive caches read queries for **60 s by default** and does not invalidate
on writes ([docs][hd-cache]). With it on, a takedown would keep answering for up
to a minute and a published generation would lag behind the flip — breaking
"the MCP door stops serving it immediately" and "the generation is the
authorization". The deploy documentation requires `--caching-disabled`, and
the door must not rely on that being remembered: see open question 1.

## 4 · Acceptance (red first)

1. **No behaviour change on Node:** the existing gateway, http and db suites
   pass unmodified against `runHttp` rebuilt on `createDoor`.
2. **Same answers on both hosts:** a conformance suite drives one fixture record
   through `createDoor().fetch` on Node and through the Worker entry under
   `workerd` (Miniflare), against the same Postgres, and compares
   `tools/list`, a `search`, a `read` and an abstention byte-for-byte.
3. **Fail-closed on the Worker:** unset auth refuses; `disabled-local` refuses;
   unset `KSOR_SNAPSHOT_KEYS` refuses; a database that cannot be reached
   answers 503 on `/mcp` and `ready: false`, never a result.
4. **Takedown is immediate on the Worker:** deny a document, then search within
   one second through the Worker host — refused. (Run against a real
   Hyperdrive in a gated live tier, see open question 1.)
5. **Bundle fits:** the Worker bundle of the door alone (no CLI, no ingest, no
   build) is measured and recorded beside the limit it must fit.

## 5 · Out of scope

Running ingest, build, calibrate or migrate on a Worker (they stay CLI verbs on
a machine with a filesystem); emitting a `wrangler` config or Worker entry from
`ksor init` (the closed root set does not grow — the recipe lives in
`docs/deploying.md`); Cloudflare Containers; replacing the Dockerfile, which
stays the portable artifact (decision 8).

## 6 · Open questions for the owner

1. **How the door proves Hyperdrive caching is off.** Options: (a) document it
   and test it only in a gated live tier; (b) the Worker host refuses unless an
   explicit `KSOR_HYPERDRIVE_CACHE=disabled` is set — a self-assertion, weaker
   than it looks; (c) run serving reads inside a transaction or with a
   non-cacheable marker, which Hyperdrive does not cache — robust if confirmed
   against the live service. Recommendation: (c), verified by (a).
2. **Whether `docs/deploying.md` ships the Worker recipe as tested text** (an
   example `wrangler.jsonc` and `worker.ts` that a test bundles), or only
   prose.
3. **Whether this is worth carrying at all** before a record needs it: the
   split in §1 is worth doing regardless (it makes the door one handler); the
   Worker host is the part that adds a second runtime to keep green.

[hd-cache]: https://developers.cloudflare.com/hyperdrive/concepts/query-caching/
