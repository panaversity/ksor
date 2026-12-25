---
status: ratified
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
| schema gate | `schemaVersion()` reads `schema/schema.sql` from disk on every boot check             | `SCHEMA_VERSION` and `SCHEMA_COMPATIBLE_FROM` are constants, held equal to the DDL by a test                        |
| handler     | built inside `runHttp`                                                                | `createDoor(composition, options) → { fetch, close, … }`, exported                                                  |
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
  `KSOR_AUTH=disabled-public`, which is refused beside a restricted audience as on the
  Node host (`ksor-open-restricted`, decision 52), or `disabled-behind-gateway`. Observed: `disabled-local` and an unset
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

**Not tested here:** anything on Cloudflare's real network, Hyperdrive, a real
embedding provider — §3a ran those, and §3c ran sign-in with real tokens. Still
untested anywhere: cost against the container.

## 3a · The live run (2026-12-21, Cloudflare + Neon, not merged)

The same split, deployed for real: a Worker on Cloudflare's network (Workers
Free plan), Hyperdrive in front of a Neon database in `aws-us-east-2`, the
fixture record embedded with real `gemini-embedding-001`, a calibrated floor
(`vector_floor: 0.607`), auth off, driven from one client. Everything created
for it is throwaway. This closes most of §3's "not tested" list; sign-in with
real tokens came later, in §3c.

**Correct.** Hits and abstentions matched the Node host on every question
(largest score difference 0.0008, inside the embedding provider's own
run-to-run wobble of about 0.0005). Boot checks pass through Hyperdrive. 20,
40 and 60 concurrent calls all answered correctly. A takedown was refused on
the next poll.

**Slower per call than the wire suggests.** Server-side, warm:

| Call    | Default placement | Placed beside the database (`aws:us-east-2`) |
| ------- | ----------------- | -------------------------------------------- |
| search  | 580 ms            | 560 ms                                       |
| read    | 556 ms            | 519 ms                                       |
| outline | 386 ms            | 348 ms                                       |

The cause is measured, not guessed: through Hyperdrive a connection opens in
2–13 ms, but each database round trip costs 36–71 ms and a four-statement
transaction 150–273 ms. A `read` is about ten sequential round trips. On the
container the same round trips are sub-millisecond to a database beside it.
Placement moves the Worker, not Hyperdrive's pool, and bought 20–40 ms.

**A fresh instance pays the boot checks.** 20 of 40 sequential `/ready` calls
landed on a new instance (four locations); composing the door there took
953–2,554 ms before the first answer. A container pays this once per start;
a Worker pays it per instance, and instances are many and short-lived.

**Throughput has a ceiling.** 30 s at each level, placed Worker, SDK handler:

| Concurrent | OK   | Requests/s | p50      | p95       |
| ---------- | ---- | ---------- | -------- | --------- |
| 10         | 100% | 11.1       | 564 ms   | 1,655 ms  |
| 25         | 100% | 24.8       | 605 ms   | 1,723 ms  |
| 50         | 100% | 34.4       | 979 ms   | 2,563 ms  |
| 100        | 100% | 36.0       | 1,958 ms | 7,289 ms  |
| 200        | 100% | 34.9       | 4,061 ms | 14,321 ms |

No errors, but about 35 requests/s is the limit on this plan and database
size; beyond it calls queue. No container comparison was run on the same
database, so this is a floor under the Worker, not a ranking.

**The two handlers behave the same.** Same hits and abstentions (largest score
difference 0.0007); under load Cloudflare's handler at 25 / 50 / 100
concurrent gave p50 617 / 973 / 1,957 ms against the SDK's 605 / 979 / 1,958.
That run was partly polluted by client-side connect timeouts, and the clean
back-to-back rerun could not happen (next paragraph), so treat this as "no
difference seen", not "proven equal".

**The free plan stops serving at 100,000 queries a day.** After roughly 6,800
successful calls the Worker answered every call `503` — content store
unreachable — while Neon was up with 21 of 112 connections in use. Hyperdrive
on Workers Free allows 100,000 database queries per day, resetting at 00:00 UTC ([pricing][hd-pricing]); at about ten queries a call
that is some 10,000 calls a day. The door failed closed, which is right, but a
record on the free plan has a daily budget nothing in ksor reports, and the
limit is the plan's, so other Hyperdrive configs on the account likely share it
(not verified).

**Hyperdrive's cache did not apply.** With caching on (`max_age` 60 s) the
timings did not improve (632 / 631 / 419 ms) and a takedown was still refused
on the next poll. The likely reason is that ksor's serving
queries run inside transactions; the cause was not isolated. §5's caution stands, but there is no latency to buy.

## 3b · The re-measurement (2026-12-22, after the round-trip work)

Same shape as §3a — a Worker on Workers Free, placed in `aws:us-east-2`,
Hyperdrive in front of a fresh Neon database there, one client — built from
`main` after the split (§1), the round-trip work
(`specs/ksor/round-trips/spec.md`) and the Node host move. The fixture was
embedded with the key-free `fake` provider, so this measures the database
path and says nothing new about retrieval quality. Twenty sequential calls per
tool, per setting, server-side:

| Call      | `KSOR_DB_PIPELINE=0` | Default (pipelined) | Change |
| --------- | -------------------- | ------------------- | ------ |
| `search`  | 579 ms               | 323 ms              | −44%   |
| `read`    | 555 ms               | 338 ms              | −39%   |
| `outline` | 368 ms               | 229 ms              | −38%   |

The unpipelined column reproduces §3a (560 / 519 / 348), so the two runs are
comparable. Replies were identical between the settings apart from timestamps
and the snapshot token that embeds one, and `read` and `outline` matched a
Node host on the same database byte for byte.

**Hyperdrive passes a pipeline through, and so does PgBouncer.** That was the
open question in the round-trips spec. A scoped four-statement transaction
through Hyperdrive read the tenant setting it had just bound, pipelined and
not. The real CLI against Neon's pooled endpoint (PgBouncer, transaction mode)
gave the same replies with pipelining on as off.

**But a pipelined statement is not free there.** Through Hyperdrive one query
took 37–47 ms and a four-statement transaction 143–160 ms sequential against
97–110 ms pipelined — one round trip would have been about 40. Each further
statement in a flight costs roughly 20 ms, so the intermediary handles them
one after another rather than as a batch. The plain 50 ms delay proxy in the
round-trips spec could not show this; it is why the gain here is about 40%
and not the 73% measured there. What would cut it further is fewer STATEMENTS
per call, not fewer round trips — the envelope's `BEGIN`, `set_config` and
`COMMIT` are still three of the four.

**A fresh instance still pays the boot checks.** Composing the door took 1,169 ms
median pipelined against 1,911 ms unpipelined (nine and eight cold calls).
Better, and still over a second before a new instance answers.

**Start-up, re-measured the same day after the boot checks were made
concurrent** (`specs/ksor/round-trips/spec.md` §3b): composing the door on a
fresh instance fell from a median 424 ms to 115 ms, the two builds deployed in
turn to one Worker. The "over a second" above was a whole cold CALL — compose
plus the search behind it — and is not the same quantity.

**Not re-measured:** throughput under load (the free plan's daily query budget
makes a stress run cost a day of serving, §3a), Cloudflare's handler, and
sign-in with real tokens.

## 3c · As shipped, and run as shipped (2026-12-22)

`defineWorker({ instance, registration })` from `@panaversity/ksor/worker`,
in `packages/content-gateway/src/worker-host.ts`. Packed with `pnpm pack`,
installed into an empty project, deployed with the five-line entry file from
`packages/ksor/docs/deploying-workers.md` — so what ran is the artifact, not
the source tree.

**It differs from §1's table in two places.** The option is `instance`, the
text of `instance.md`, and the database arrives as a Hyperdrive BINDING passed
to `composeFrom` as a value, never as a variable.

**Sign-in, with real tokens** — RS256, a throwaway authorization server,
`KSOR_SSO_ISSUER` set:

| Call                                                                   | Reply                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| no token                                                               | `401`, `WWW-Authenticate` naming the resource metadata                  |
| the metadata document                                                  | `200`, the resource and its authorization server                        |
| a valid token                                                          | `200`, an answer                                                        |
| wrong audience · wrong issuer · expired · tampered payload · not a JWT | `401 invalid_token`                                                     |
| right key id, signed by another key                                    | `401 invalid_token`                                                     |
| an unknown key id                                                      | `503`, unchallenged — rotation lag is our outage, not the token's fault |

Six repetitions of each, identical every time. One caution for whoever repeats
this: for about a minute after a deploy, Cloudflare still routes some requests
to the PREVIOUS version. A first run seemed to show bad tokens answered `200`;
they were answered by the previous, auth-off deployment.

**A defect, found here and fixed:** with sign-in on, three of 24 valid calls
never answered. Decision 32 records the cause and the fix. After it, 60 of 60.

**Load, bounded by the free plan's daily budget:** 15 s at each level, sign-in
on, a mix of `read`, `outline` and `search`:

| Concurrent | OK   | Requests/s | p50 (client) | p95 (client) |
| ---------- | ---- | ---------- | ------------ | ------------ |
| 10         | 100% | 40.3       | 219 ms       | 560 ms       |
| 25         | 100% | 81.2       | 254 ms       | 680 ms       |
| 50         | 100% | 101.4      | 424 ms       | 978 ms       |

3,471 calls, none refused, none hung. §3a's ceiling of about 35 requests/s was
the door before the round-trip work; this is not a ceiling either — the run
stopped at 50 to stay inside the day's query budget.

**Still not done:** sustained load on a paid plan, a record of realistic size,
Cloudflare's own handler under load, and a `workerd` run in CI (§6.2).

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
(minimum 1 s). §3a tested it on the real service: with caching on, nothing got
faster and a takedown still landed at once, so today the trade buys nothing.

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
6. **The schema constants cannot drift:** a test fails if the written version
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
4. **Whether to carry a second host at all.** _Decided by the owner,
   2026-12-21: Workers is a goal, reached in order._ (1) The split in §1 —
   done, panaversity/ksor#299. (2) Fewer database round trips per call — done,
   panaversity/ksor#302. (3) Move the Node host out of the door's module graph
   (done, panaversity/ksor#304) and re-measure — done, §3b.

   **Where that leaves it (2026-12-22):** shipped as an opt-in recipe (§3c,
   decision 32). A warm call is 230–340 ms, a fresh instance composes in about
   115 ms, sign-in holds with real tokens, and 100 requests/s were answered
   without a refusal. It is not the default and `ksor init` does not scaffold
   it; what would change that is a sustained run on a paid plan against a
   record of realistic size, and a `workerd` run in CI. What would move the
   numbers further is fewer statements per call (§3b).

[hd-cache]: https://developers.cloudflare.com/hyperdrive/concepts/query-caching/
[hd-pricing]: https://developers.cloudflare.com/hyperdrive/platform/pricing/
