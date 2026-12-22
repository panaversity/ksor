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

## 3b · Start-up (2026-12-22)

The same count, taken of the boot checks. A container pays them once per
start; a host that starts an instance per burst pays them constantly, and on
Cloudflare composing the door took over a second
(`specs/ksor/workers/spec.md` §3b).

Traced on 0.0.66: 25 statements for 10 real queries, on one connection, one
check after another — schema version, text-search configuration, the
governance gate (four queries), the serving policy, the published generation,
the embedding space (two). About sixteen round trips deep, connection
included.

None of the six needs another's answer, so they now start together
(`settledInOrder`) and the wait is the longest check rather than the sum. Two
things are held exactly as they were. **Every check still runs** — none was
dropped; the published generation is not a guard, only a boot-report line, but
run beside the others it costs no waiting, and dropping it would have emptied
a line operators read. **Precedence is unchanged**: the earliest-listed
failure is reported whichever fails first in time, and each verdict is raised
inside its own slot, so a too-old schema is still what an operator is told
when it is the cause. The gate's three follow-up reads are asked together, in
the same transaction and so the same snapshot of the denylist.

Measured as round trips deep — boot through a proxy that delays every chunk,
boot without it, divide by the delay — so the figure does not depend on the
machine: **15.9 before, held at 9 or under by `boot-round-trips.db.test.ts`**.
Real CLI, launch to `serving`, through a 50 ms round trip: about 1,320 ms
before and about 600 ms after, of which about 310 ms is the process starting.

What it costs: for the moment the set runs, a boot holds up to six pooled
connections where it held one. A pool capped below six queues them and is no
slower than before.

## 4 · What is not known yet

- **Poolers pass a pipeline through — measured 2026-12-22.** Hyperdrive and
  Neon's PgBouncer endpoint both gave identical replies with pipelining on.
  The saving through them is about 40%, not the 73% of the plain-delay table
  above, because each statement in a flight still costs about 20 ms there
  (`specs/ksor/workers/spec.md` §3b). `KSOR_DB_PIPELINE=0` stays as the switch
  for a pooler nobody has tested.
- **`pipeline` upstream:** documented, opt-in, added in 8.23.0 (the floor
  every package here already declares). Its one stated caveat is the one
  `scopedFlight` enforces: do not pipeline a query that needs an earlier
  answer.
- **Start-up on Cloudflare — measured 2026-12-22.** The build before §3b and
  the build after, deployed in turn to one Worker (Workers Free, Hyperdrive,
  Neon in the same region), three deploys of 25 `/ready` calls each. Composing
  the door on a fresh instance took a median **424 ms before (43 cold starts,
  370–800) and 115 ms after (23 cold starts, 89–212)**. Sign-in and load were
  not part of this run.

## 5 · Out of scope

Merging queries into fewer statements; caching the published generation
(the generation is the authorization — a cached one serves a withdrawn
record); moving the audit write off the reply path; an HTTP database driver.
Each trades a guarantee or a second code path for latency, and none is needed
to reach the table in §2.
