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
shape can change now without breaking anyone. Panaversity's own stack for MCP
apps is Cloudflare Workers + Neon behind Hyperdrive + Better Auth
(`panaversity/learn-mcp`, `docs/agent-factory-stack.md`), so a Worker host is
the one its teams would reach for first.

**Status of the evidence.** §3 records a throwaway experiment run on
2026-12-21. It answers "does it run, and what breaks"; it does not answer "is
it faster or cheaper than the container". Nothing below is built.

## 1 · The change is a SPLIT, not a second door

One handler, two thin hosts. Nothing about what the door serves or refuses
changes on either host.

| Layer       | Today                                                                                 | After                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| compose     | `compose(path, version)` reads `instance.md` and imports `system/gateways/content.ts` | `composeFrom({ instanceText, registration, version })`; `compose(path, …)` becomes the Node wrapper that reads both |
| schema gate | `schemaVersion()` reads `schema/schema.sql` from disk on every boot check             | the expected version and `compatible_from` are constants generated at build time, held equal to the DDL by a test   |
| handler     | built inside `runHttp`                                                                | `createDoor(composition, options) → { fetch }`, exported                                                            |
| Node host   | `runHttp`                                                                             | unchanged behaviour: `createDoor` + bind + boot report + SIGTERM drain                                              |
| Worker host | —                                                                                     | `@panaversity/ksor/worker`: `defineWorker({ instance, registration })` → `{ fetch(request, env, ctx) }`             |

The experiment did this split in 60 changed lines across four files, and
ksor's own gateway suites passed on it unmodified (176 unit, 74 db).
`process.env` did not need threading: under `nodejs_compat` at a current
compatibility date the runtime populates it from the Worker's variables.

## 2 · What the Worker host does

- **Composes once per isolate, lazily**, on the first request. Boot checks
  start deferred and **already gate every request**: `/mcp` answers a refusal
  until they pass (`http.ts`, the `verifyBoot` gate), so a Worker is
  fail-closed with no new safety code. Observed: with the store unreachable the
  Worker answered `ready: false` and refused every tool call, then recovered by
  itself when the store returned.
- **Opens one database client per request and shares no pool.** This is a
  REQUIREMENT, found by the experiment: ksor's shared `pg.Pool` (20 by default)
  queues callers past its size, and in a Worker a caller queued behind another
  request's connection is never woken. At 40 concurrent requests 4–11 timed out
  after 60 s, with either MCP handler; with the pool raised so nothing queued,
  40 and 60 concurrent requests all answered. `KSOR_DB_CONNECT_PER_REQUEST`
  (decision 17) is not enough by itself, because it still queues on the pool.
  Hyperdrive does the pooling.
- **Has no loopback.** Every request is a public bind, so auth is the SSO door
  (any standard authorization server, Better Auth included) or
  `KSOR_AUTH=disabled-public`. Observed: `disabled-local` and an unset
  `KSOR_AUTH` both refuse on the Worker.
- **Requires `KSOR_SNAPSHOT_KEYS`.** Every isolate is a separate process, so an
  unset ring would sign search tokens no other isolate accepts. The Worker host
  refuses without it (`ksor-worker-snapshot-keys`); the Node host only warns.
- **Classifies the runtime's socket errors.** During an outage the Worker
  returned the runtime's raw "proxy request failed" text where the Node host
  says the content store is unavailable. The retry classifier must learn those
  shapes before this ships.
- **Logs its posture at info level.** The boot report is written with
  `console.error`, which a Worker's logs label as errors.

## 3 · The experiment (2026-12-21, local `workerd`, not merged)

One fixture record (6 documents, 22 chunks, the key-free `fake` embedder) in
real Postgres, served by the Node host and by a Worker under Cloudflare's local
runtime, driven by the MCP SDK's own client. Volatile fields (tokens,
timestamps) were normalised; two Node runs were confirmed identical first.

| Check                                                    | Worker, SDK handler            | Worker, Cloudflare `createMcpHandler` |
| -------------------------------------------------------- | ------------------------------ | ------------------------------------- |
| tools, instructions, outline, read, search, not-found    | byte-identical to Node         | byte-identical to Node                |
| 2025-era client (`initialize`)                           | identical bar the test version | not run                               |
| takedown, then read / search / outline at once           | refused, as on Node            | not run                               |
| `disabled-local`, unset auth                             | both refuse                    | not run                               |
| store down, then back                                    | not ready, then recovers       | not run                               |
| bundle (uncompressed; the limit is 64 MiB on every plan) | 1,749 KiB                      | 2,442 KiB                             |
| 40 concurrent requests, default pool                     | stalls (§2)                    | stalls (§2)                           |

**Not tested, and not claimed:** anything on Cloudflare's real network — cold
start and cost against the container, Hyperdrive itself, its cache; sign-in
with real tokens (auth was off); search with a real embedding provider.

## 4 · Which MCP handler

The protocol step is made swappable — `createDoor({ mcpHandler })` — with the
SDK's own `createMcpHandler` as the default on every host. ksor's gates (auth,
the boot gate, host and origin checks, the body cap, the in-flight cap) stay
around whichever handler runs.

Cloudflare's `createMcpHandler` (`agents/mcp/server`) wraps the same SDK
handler and adds: CORS headers and preflight; its own host and origin checks;
a legacy-client path it maintains itself; and identity handed over from
Cloudflare's OAuth provider. It exposes the same `.fetch(request, { authInfo })`
call the door already makes, so it drops in with no adapter. Against that: it
pins the SDK to an exact version (2.4.0 at `agents` 0.37.1, while ksor is on
2.6.0), adds ~690 KiB and a second copy of the SDK, and makes two protocol
paths that must be held identical. The experiment measured no difference in
answers. **Recommendation: ship the SDK handler; keep the seam.** Revisit if a
record needs something only Cloudflare's handler provides.

One thing this comparison exposed about ksor itself: the door answers no CORS
headers on ANY host, so a browser-based MCP client cannot call it
cross-origin. That is open question 3, and it is independent of Workers.

## 5 · Hyperdrive's query cache: off by default, and why

Hyperdrive caches read queries for 60 s by default and does not invalidate on
writes ([docs][hd-cache]). A cached serving read would keep answering from a
document for up to `max_age` after a takedown, and would lag a published
generation — against "the MCP door stops serving it immediately" and "the
generation is the authorization". So the Worker recipe creates the Hyperdrive
config with caching disabled, which is also what the stack already mandates for
tenant isolation.

Turning it on is possible and is an OWNER decision, not a tuning knob: it
trades immediacy of takedown for latency, bounded by the `max_age` chosen
(minimum 1 s). Two facts are unknown until tested on the real service: whether
ksor's serving queries are cacheable at all (Hyperdrive skips queries using
`STABLE` or `VOLATILE` functions, and each search embeds a distinct vector),
and whether the readiness probe's read of the published generation would be
served stale.

## 6 · Acceptance (red first)

1. **No behaviour change on Node:** the existing gateway, http and db suites
   pass unmodified against `runHttp` rebuilt on `createDoor`.
2. **Same answers on both hosts:** a conformance suite drives one fixture record
   through the Node host and the Worker entry under `workerd`, against the same
   Postgres, and compares `tools/list`, a `search`, a `read`, an abstention and
   a 2025-era `initialize` byte-for-byte.
3. **No stall under load:** more concurrent requests than the Node pool's size
   all answer through the Worker host.
4. **Fail-closed on the Worker:** unset auth refuses; `disabled-local` refuses;
   unset `KSOR_SNAPSHOT_KEYS` refuses; an unreachable store answers a refusal
   in ksor's own words on `/mcp` and `ready: false`, never a result.
5. **Takedown is immediate on the Worker:** deny a document, then read, search
   and outline within one second — refused. Repeated against a real Hyperdrive
   in a gated live tier.
6. **The schema constants cannot drift:** a test fails if the generated version
   or `compatible_from` differs from what `schema.sql` declares.

## 7 · Out of scope

Running ingest, build, calibrate or migrate on a Worker (they stay CLI verbs on
a machine with a filesystem); emitting a Worker entry or a Cloudflare config
from `ksor init` (the closed root set does not grow — the recipe lives in
`docs/deploying.md`, written for the `cf` CLI the stack now uses); Cloudflare
Containers; replacing the Dockerfile, which stays the portable artifact
(decision 8).

## 8 · Open questions for the owner

1. **Hyperdrive caching:** off, as §5 recommends, or on with a stated bound on
   how long a takedown may take to reach the door?
2. **Handler:** the SDK's, as §4 recommends, or Cloudflare's on Workers?
3. **CORS on the door**, on every host: should ksor answer it, and for which
   origins? Today a browser client cannot call the door.
4. **Whether to carry a second host at all** before a record needs it. The
   split in §1 is worth doing regardless; the Worker host is the part that adds
   a runtime to keep green, and its case rests on measurements §3 did not take.

[hd-cache]: https://developers.cloudflare.com/hyperdrive/concepts/query-caching/
