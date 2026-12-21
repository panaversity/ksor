---
status: ratified
date: 2026-12-21
claim: a surface offers a measured floor under which it declines — and an answer an agent waits half a second for on every call is one it stops asking for; the door must cost what its guarantees cost and no more
---

# Fewer database round trips per call

**Why now.** The live Cloudflare run (`specs/ksor/workers/spec.md` §3a)
measured a served call at about half a second, and found the cause: through
Hyperdrive each database round trip costs 36–71 ms, and a call makes about a
dozen. Beside the database a round trip is sub-millisecond, so the container
hides the count; anywhere the database is a network away, the count is the
latency. This is step 2 of the Workers goal (that spec, §8.4) and is worth
doing for every host.

## 1 · What a call costs today (traced 2026-12-21)

One fixture record served by `ksor serve` 0.0.64 against Postgres 17 with
`log_statement=all`, gate off, one warm connection. Every statement is one
round trip: node-pg sends the next query only after the previous answer.

| Call      | Round trips | Real queries | Transactions                                       |
| --------- | ----------- | ------------ | -------------------------------------------------- |
| `search`  | 12          | 3            | is anything published · the search · the audit row |
| `read`    | 12          | 6            | resolve + chunks + frontmatter (5 queries) · audit |
| `outline` | 8           | 2            | the outline · the audit row                        |
| `/ready`  | 4           | 1            | the published generation                           |

`tools/list` touches no database. A `read` carrying a search token adds one
more transaction (is the pinned generation still servable). A calibrated floor
was not traced; the gate reads the vector arm of the search query it already
runs, so it is not expected to add a round trip, and acceptance 1 pins that.

The pattern: every scoped transaction (`scopedTxn`,
`packages/postgres/src/db.ts`) is `BEGIN`, one `set_config` statement, the
work, `COMMIT` — three round trips of envelope around what is usually ONE
query. Of `search`'s twelve, nine are envelope.

## 2 · The change: send the envelope with the work

node-pg 8.23 has a `pipeline` client option: queries issued without waiting
are written to the socket at once and answered in order. With it:

- **`scopedTxn`** issues `BEGIN` and `set_config` without awaiting either, so
  they travel with the operation's first query. Envelope cost falls from three
  round trips to one (`COMMIT`).
- **A single-statement transaction** — the published-generation check, the
  audit row, `/ready`, and the search and outline queries themselves — issues
  all four statements together: one round trip.
- **`read`** keeps its one transaction (the frontmatter must be the frontmatter
  of the bytes handed over) and issues its independent queries together.

| Call      | Today | Target |
| --------- | ----- | ------ |
| `search`  | 12    | 3      |
| `read`    | 12    | 4      |
| `outline` | 8     | 2      |
| `/ready`  | 4     | 1      |

**No guarantee moves.** Same statements, same order, same transactions, same
roles and settings; only when they are written to the socket changes. The
audit row stays synchronous and in its own transaction (`lib/rlog.ts`: a
background write loses rows on scale-to-zero), the published-generation check
stays ahead of the embedding call, and every read stays scoped.

**It stays fail-closed, and that is the acceptance that matters.** A query sent
behind a `set_config` that fails must not run unscoped. It cannot: `BEGIN` is
ahead of both, so the failure aborts the transaction and the query is refused
with `25P02`. Probed on 2026-12-21 against real Postgres with a role that does
not exist: `BEGIN` ok, `set_config` error `22023`, the query error `25P02`,
`COMMIT` answered `ROLLBACK`, and the connection came back as the login role
with no tenant bound. The same probe measured a scoped single-query
transaction at 1.52 ms sequential and 0.75 ms pipelined on loopback, where
round trips are nearly free; the saving scales with the distance.

## 3 · Acceptance (red first)

1. **The count is asserted, not hoped for.** A db-tier test serves the fixture
   and counts round trips per call from the server's own statement log or a
   counting socket: `search` ≤ 3, `read` ≤ 4, `outline` ≤ 2, `/ready` ≤ 1,
   with and without a calibrated floor. A later change that adds a round trip
   goes red on the call it slowed.
2. **Fail-closed under pipelining:** a `set_config` that errors (unknown role;
   a statement timeout that is not a number) means the query behind it returns
   an error and reads no row, and the connection is returned unscoped. Asserted
   for `runRead`, `runAudit` and `runIngest`.
3. **A failed query still rolls back** and releases the connection; a
   connection that dies mid-flight rejects every query issued on it, and the
   retry classification (`ConnectTimeoutError`, saturation) is unchanged.
4. **Answers do not change:** the gateway, kernel and behavioural suites pass
   unmodified, and the served-surface golden is byte-identical.
5. **The audit row still lands before the reply**, and a reply still says
   `audit: "degraded"` when it does not.

## 3a · As built (2026-12-21)

`scopedTxn` pipelines its envelope; `scopedFlight` is the one-round-trip
transaction, and it hands the operation a client that REFUSES a query issued
after the flight has left, so a dependent query fails loudly rather than
running after the `COMMIT`. That refusal found one on its first run: a
drill-down `outline` resolves its anchor before it walks, so it keeps the
ordinary transaction and costs more than the table's browse figure.

| Call               | Before | After |
| ------------------ | ------ | ----- |
| `search`           | 12     | 3     |
| `read`             | 12     | 4     |
| `outline` (browse) | 8      | 2     |
| `/ready`           | 4      | 1     |

`read` resolves an address by asking its three lookups (stable id, alias,
slug) together instead of in turn. A read by stable id therefore runs two
lookups it used to skip — two indexed queries of work for two round trips
saved. Unpipelined they stay sequential with the early return.

Through a proxy adding 50 ms per round trip, real CLI, six calls each:

| Call      | `KSOR_DB_PIPELINE=0` | Default |
| --------- | -------------------- | ------- |
| `search`  | 645 ms               | 172 ms  |
| `read`    | 642 ms               | 225 ms  |
| `outline` | 428 ms               | 115 ms  |

Replies were identical apart from their timestamps.

## 4 · What is not known yet

- **Whether poolers pass a pipeline through.** PgBouncer in transaction mode
  and Hyperdrive each sit between the door and Postgres. The protocol allows
  it; neither was tested. If one does not, the option is off for that
  deployment and the door is exactly as fast as today — so it ships as a
  default with an off switch (`KSOR_DB_PIPELINE=0`), and step 3 of the Workers
  goal re-measures through Hyperdrive before any claim is made about Workers.
- **`pipeline` upstream:** documented, opt-in, added in 8.23.0 (the floor
  every package here already declares). Its one stated caveat is the one
  `scopedFlight` enforces: do not pipeline a query that needs an earlier
  answer.
- **The start-up checks.** A fresh instance spent 1–2.5 s composing the door
  on Cloudflare. They were not traced here and this spec does not shorten
  them; the same technique likely applies and needs its own trace.

## 5 · Out of scope

Merging queries into fewer statements; caching the published generation
(the generation is the authorization — a cached one serves a withdrawn
record); moving the audit write off the reply path; an HTTP database driver.
Each trades a guarantee or a second code path for latency, and none is needed
to reach the table in §2.
