---
status: draft
date: 2026-08-19
claim: whether an agent can be trusted is decided by the governance of what it reads — serve is where provenance, citations, and the measured floor become answers
evidence: research/kernel-conversion.md · sor-agentfactory @ b554f91 (production oracle)
---

# ksor serve — the agent surface

The MCP surface over a built record: governed evidence with citations and
honest abstention, converted whole from the production kernel
(`research/kernel-conversion.md`, `docs/decisions.md` 11). Serve is the rung
an adopter climbs to — `ksor init` and `pnpm dev` never require it, a
database, or a provider key.

## Observable contract

**A start that cannot serve says why at once** (2026-12-23). The first failed
connection is printed as it happens, with the driver's words and, for the four
faults a first deployment meets, the fix: a database without TLS
(`?sslmode=disable`, on a private network only), nothing listening on this
machine (what `localhost` means inside a container), a refused user name or
password (and how one is written in a URL), and a database that does
not exist, which is a refusal of its own and not "schema never applied". The
checks still run to the end before the port opens. `ksor-dsn-missing` and
`ksor-dsn-invalid` (quotation marks round the value, or no scheme) exit 3
without trying to connect, and never repeat the value. The verbs that use the
database name the same faults `ksor-database-unreachable` (exit 3) and
`ksor-database-missing` (exit 1).

**`ksor calibrate` says in its first line when a floor stands on a very thin gap**: 0.01
or less, the band `--check` calls marginal. Without a floor, in a record with
restricted pages, it says to leave out a question that such a page answers. What is
measured is unchanged.

**`ksor schema --apply` and `ksor ingest` name the database they used**: its name
and its host, and never the user, the password, the port, the options or the query.
With `CI` set they print neither, because the log of a public repository is public.
Every verb that opens the database, except `serve`, says when a value set in the shell
beats another one in `.env`, and shows neither value. Held by `which-database.db.test.ts`.

**An ingest the embedding provider refused ends by name.** A refused key is
`ksor-provider-key-rejected` (exit 3), at the first answer; any other failure is
`ksor-embedding-failed` (exit 1), with the provider's own words. Readers keep
the published generation, and a run that stored no vector leaves nothing behind
that could decide the embedding model.

**Text that nobody can be served is not sent to the embedding provider** (decision 50,
2026-12-24). `ksor ingest` keeps back the passages of a document that is a draft,
deprecated, past its `stale_after` or withdrawn, itself or with its folder; one whose
`effective_from` is still to come is sent. It prints how many it kept back, which, and
why. They are stored without a vector, a record with nothing else still publishes, and the
2% of passages a publish may lose to the provider is 2% of those that were sent. They are sent at the first publish after the document can
be served, which is never reported as `unchanged`. Until then a document whose
withdrawal was lifted can be read and not found by search, and `ksor takedown --revoke`
and `--apply` name it. `ksor rollback --apply` takes over the vectors of the version it
leaves where the text is the same, and names a page that is still without one. A vector from an earlier publish is carried as before. Held by
`kept-back.db.test.ts`.

**The sign-in refusal fits the address.** With no `KSOR_AUTH` and no sign-in
settings it names all three variables sign-in needs, and offers
`disabled-local` only where only this machine can reach the server.

**A refused embedding key is visible to the operator** (2026-12-23). `/health`
carries `embedding_provider`: `not asked yet`, `ok`, `KEY REFUSED` or `NOT
ANSWERING`, from the provider's last answer to a real search, and the log has
one line per change with the provider's own words. Search results are
unchanged: `degraded_reason` as before.

**Start-up warnings, never a refusal.** `identity`: instance.md is a
template or still carries the starter text. `snapshot`: a secret in
`KSOR_SNAPSHOT_KEYS` under 32 characters, named by its id.

**Tools — evidence, never prose.** `search` (governed passages, each with
citation + generation + score), `outline` (the record's structure in reading
order), `read` (one document, byte-faithful; the predecessor's
`read_lesson`, renamed corpus-neutral). The calling model composes answers;
serve never runs a generation-side model. The query embed is the one
provider call at read time.

**The envelope is a discriminated union** (code wins; corrected to the
implemented shape 2026-08-19): `{ ok: true, abstained: false, hits,
snapshot } | { ok: false, abstained: true, reason: "abstained", hits: [],
snapshot }` — abstention is a type a caller branches on at compile time,
never a phrasing. Each hit carries `provenance` (corpus_id, stable_id,
slug, generation, retrieved_at); the `snapshot` token pins the generation
a search answered from and the read tool honors it — an invalid or expired
token never errors, it serves active and says why (`snapshot:
"refreshed (<reason>)"`). **Every `slug` in a reply is the document's
`stable_id`** — on a hit, in both `provenance` blocks, on the `read` reply and on
an `outline` row — so whatever a reply names, `read` or `outline` opens
(`slug-opens.db.test.ts`). _Corrected 2026-12-23: it was the file name, which
several documents may share, and on a copy of a 723-document book 44 of 100
hits could not be opened by the name they came with. A short name or a path
suffix is still accepted where one document has it; a shared one is refused,
listing at most twenty stable_ids and counting the rest._ Only served generations are queryable (the
generation CTE resolves `COALESCE(pinned, active_generation)` inside every
statement — the generation is the authorization).

**Abstention is the retrieval gate**, with THREE representable states
(the fail-closed invariant made grammar — review, 2026-08-19):
`retrieval.vector_floor:` a NUMBER gates (abstain below it); ABSENT/`null`
declares no gate (off, surfaced honestly — "will not refuse out-of-corpus
questions"); the literal `uncalibrated` is a DECLARED-but-unmeasured floor
that REFUSES every serve (search and read alike) until a number is pasted —
a corpus that intends to gate must not serve ungated or on a guess. Floors
are calibrated per corpus per embedding space by the converted calibrate
method, human-ratified into instance.md, measurement and door recorded
beside the number. A floor is a threshold inside ONE retrieval predicate, so
`ksor calibrate` also writes `retrieval.floor_digest:` — the digest of the
predicate it measured through. A declared number whose digest is not the
serving predicate's, ABSENT included, enters the same
declared-but-uncalibrated refusal, and `gate` on the wire reads
`uncalibrated` rather than `off`: a number that no longer describes the set
it gates is not a rung on the ladder, and `off` would tell an agent this
record cannot abstain. **The config layer fails closed on the same principle
as the gate**: unknown top-level keys are refused, never dropped, so a
misspelled `retreival:` cannot silently disable the gate.

**Degradation fails closed.** If the embedding provider is unreachable and a
vector floor IS declared, serve ABSTAINS — the gate cannot be evaluated
without the embed, and keyword search does not separate in- from
out-of-corpus (a measured negative result), so serving keyword results
ungated would answer out-of-corpus questions during the outage. Only a
corpus with no declared floor (gate already off) serves keyword-only under
an outage, and says so (`degraded_reason`).

**Revocation closes the snapshot window.** A snapshot pins a generation; a
pinned read is honored only while that generation is still SERVABLE (the
active pointer or the rollback pointer). A rolled-back (withdrawn)
generation is neither, so its outstanding tokens refresh to active
(`snapshot: "refreshed (withdrawn)"`) instead of serving withdrawn content
for the token's TTL. "The generation is the authorization" holds at read
time, not only at issue time. A document that moved since the snapshot and is
asked for by its old address is read as it is now (`snapshot: "refreshed
(moved)"`, [moved pages](../moved-pages/spec.md) §2).

**A pin opens only what the caller could have read then.** Admission is asked of
the record as it is now AND of the version the text comes from. A page that was a
draft, or for other readers, in the pinned version is read as it is now, with
`snapshot: "refreshed (not in that version)"` — the same answer as for a page that
version did not have.

**A pin gives back nothing that was taken away since.** The same answer is given,
and the page is read as it is now, when the pinned version holds:

- a page whose withdrawal, or its folder's, was lifted since. A lift is often for
  the text that took the place of the withdrawn one. "Since" is asked of the
  ledger that version was published with, never of a date: a lift is dated when it
  is written, and another version may go out before it is merged. `ksor rollback`
  asks the same question the same way.
- a page whose words are now only where this caller may not read them, though
  another page has its address.
- a page that moved on, where this caller may not read it now or its withdrawal was
  lifted since. Both versions naming one old address is how it is known, as in
  `ksor rollback`; a move that nothing declares, of a text that changed too, is not.
- a frontmatter key that the record's `private_keys` withholds now. The older
  version is not rewritten, so the whole page is read from the current one.

It errs towards the current version: a page whose lift was for the very same text
is read from the current one too, and the words are the same. A version published
with the lift in its ledger, and a page that never had the key, are pinned as
before. Held by `packages/content/src/governance-chain.db.test.ts`.

**Serving fails safe** (decision 7). Serve refuses to boot unauthenticated
at all: a local run says so explicitly with `KSOR_AUTH=disabled-local` and
binds loopback; a public bind additionally refuses unless the SSO door is
configured or `KSOR_AUTH=disabled-public` (or `disabled-behind-gateway`, below) is deliberate
(`packages/gateway-kit/src/auth.ts:243-284`,
`packages/content-gateway/src/http.ts:325-336`) — a dropped auth variable must
never silently ship an open door. _Corrected 2026-09-02: this read "Local serve
binds loopback with auth off", the default decision 7's 2026-08-20 revision
records the code has never had._ ONE transport: stateless Streamable
HTTP — the shape the production gateway ships, spoken by hosted clients
and local coding agents alike against a URL (no stdio door; one obvious
way). The bind is the posture: unset PORT → loopback (the dev door,
rebind-protected, where `disabled-local` is the intended shape); a public
bind is deliberate.

**Open to everyone means public pages only** (decision 52). With
`KSOR_AUTH=disabled-public` and an audience other than `public` in `KSOR_AUDIENCE`,
serve refuses to start: exit 1, first stderr line `error: ksor-open-restricted`, then the
groups by name and each way out. On every address, loopback included, on both hosts,
and also while the database cannot be reached. `KSOR_AUTH=disabled-behind-gateway` is the
owner's word that their own gateway checks who is asking: it starts on any address, serves
every listed audience, and the start-up report names the restricted ones. `disabled-local`
with a restricted audience is refused the same way when `KSOR_ALLOWED_HOSTS` names a host that is not
this machine. A plain proxy or tunnel serve cannot see, so the report names the groups there too. The Worker
answers 503 and puts the reason in its log only. Held by `door-refusal.test.ts` and
`worker-host.db.test.ts`.

**The probes answer to any Host.** `/live` and `/ready` skip the Host half of
the rebind gate and keep the Origin half: a platform asks an instance by its
address. They say whether the server runs and is ready (and, when it is not,
whether the store was unreachable or a boot check refused), and nothing the
record holds.
`/health` and every other route keep both. Held by `door.db.test.ts`.

**CORS is opt-in, and bounded by the Origin allow-list.** The door sends CORS
headers only to an origin named in `KSOR_ALLOWED_ORIGINS`, echoed exactly and
never `*`; never `Allow-Credentials` (it reads a bearer header, not a cookie);
and only on `/mcp` and `/.well-known/oauth-protected-resource/mcp`. It answers
that origin's preflight before auth and the boot gate, grants on refusals as on
answers (a 401 and a 503 must be readable), and exposes `WWW-Authenticate`.
With no allow-list it sends none, and a request carrying no `Origin` is
untouched either way. Held by `cors.test.ts` and `cors.integration.test.ts`.

**A list that could match nothing refuses the start.** An entry of
`KSOR_ALLOWED_HOSTS` is a host name with or without a port, and one with a `/` in
it is an address; an entry of `KSOR_ALLOWED_ORIGINS` is an origin. Either one
written as the other stops both hosts, and the message says what to write. Held by
`transport-security.test.ts` and `worker-host.db.test.ts`.

**The protocol revision is 2026-07-28** (SDK v2's `createMcpHandler`;
decision 13 revision 2026-08-20): handshake-free, with `server/discover` in
place of `initialize` and the per-request `_meta` envelope. 2025-era clients
are still served through the same stateless idiom, so adopting the current
revision is not a cutoff for assistants that have not moved. Both eras are
pinned by acceptance tests — the MCP client alone cannot prove which era is
served, because it negotiates whichever the server offers.

**The snapshot token binds the viewer.** A pin re-serves the generation a
search answered from, so without the viewer in its digest a token minted for a
public caller would re-serve that generation to an internal one, and back — the
one route where a value the CALLER holds could widen or narrow what they are
shown. Proved from the door with two servers differing only in `KSOR_AUDIENCE`.

**Visibility.** _Corrected 2026-08-25 (decision 27): this clause
described an architecture serve has never had, and named a model that no longer
exists. It read "serve reads the staged tier of the audience it is built for …
nothing outside the tier is on disk". Serve reads POSTGRES; there is no staged
directory on the door at all, and there is no tier — a concept holds an
audience LIST and a viewer holds one, and the concept is admitted when they
overlap._

Serve's viewer list is parsed from `KSOR_AUDIENCE` at boot and validated
against the registry the ACTIVE generation was ingested with, so a door cannot
be configured for an audience the published record does not know. Admission is
one predicate set — audience overlap, lifecycle and trust floor beside the
denial seam — composed into the SQL of both search arms, `read`, `outline` and
the calibration sampler, so nothing outside the viewer is RETURNABLE rather
than merely absent from disk. The rule is the record spec (§2.4, §2.5) and it
is the same rule the site stages by; `AUDIENCE_CASES` and `LIFECYCLE_CASES`
assert both halves against each other.

**Errors are documentation.** Refusals exit 1 with a remedied message;
environment failures exit 3. The kernel is BUNDLED into the one published
package `@panaversity/ksor` (decision 12 publish revision 2026-08-20): the CLI
inlines the kernel and exposes one `ksor` binary. `ksor serve` no longer exits
2 — it runs the gateway IN-PROCESS (a direct import of the bundled boot;
stateless HTTP, loopback by default, a public bind deliberate), reading
`./instance.md`. A missing `instance.md` exits 3 with a remedy. The corpus
operations `ksor ingest`/`schema`/`calibrate`/`gc` are the same binary.

## Acceptance

1. Conformance fixtures extracted from the Python oracle pass: same gold
   sets, same schema contract, same calibration outcomes on the recorded
   history.
2. Behavioural evals gate in CI (AGENTS.md → Testing): abstains
   out-of-corpus including scope-adjacent near-misses; every citation
   resolves; an unpublished generation is never served; at least one
   question whose only passing answer is the abstention.
3. The envelope union is exercised by a compile-time branch in a consumer
   test; no code path yields prose without citations.
4. A public bind with no auth configuration refuses to boot, slugged; the
   deliberate opt-out flag boots and says what it did.
5. A serve configured for a viewer list returns zero traces of any concept
   whose audience list does not overlap it — through search, read, outline,
   citations, counts and positions (canary method, positive controls).
   _Corrected 2026-08-25: this read "any narrower tier", which cannot be
   evaluated now that audiences are unordered identifiers._

## Status against acceptance (2026-08-19 — the draft's honest ledger)

Proven live: the three tools through a real MCP client over stateless HTTP against
Postgres; the typed abstention under a calibrated floor (including the
question whose only passing answer is the abstention); snapshot pinning +
the refresh path; byte-exact read; the HTTP door's fail-closed boot and
probes; oracle-fixture parity for chunking, calibration math, windowing,
manifest; and the calibrate CLI's synthesized door (`calibrateCommand` builds
the text generator and passes it into `runCalibration` — corrected 2026-08-20:
this spec listed it as unwired after the code landed; the code wins). _Corrected
2026-09-02: this list also carried "not yet wired: behavioural evals as a CI
gate, and the `.mcp.json` scaffold rung". Both are wired — `pnpm test:db` runs
`evals/behavioural.db.test.ts` in CI with the provider key
(`.github/workflows/ci.yml:197-200`), and `.mcp.json` has been emitted since
0.0.54 (`init.integration.test.ts:604`; decision 8 revision 2026-09-01)._
_Corrected 2026-08-25: this list also carried "the visibility-staged tier as
serve's source". That is retired rather than pending — the audience decision IS
wired and enforced in the serving predicate, and it will never be wired as a
staged tier, which is not the architecture._
The "declared-but-uncalibrated refuses" invariant is now REPRESENTABLE and
enforced (`retrieval.vector_floor: uncalibrated` refuses every serve —
resolved 2026-08-19), so the grammar is no longer a two-state gap. It also
covers a floor that WAS measured but not through this predicate
(`retrieval.floor_digest`, 2026-08-25).

**What an arm admits** (record spec §2.4/§2.5, decision 26): the audience
overlap, the lifecycle window and the trust floor compose into one admitted
set bound beside the takedown denial in search's two arms, read, outline and
the calibration sampler. A section declares no governance of its own and is
admitted iff a descendant is visible, by a recursive `parent_id` walk. The
caller's trust floor is `ServiceContext.minTrustTier` (0 unverified, 1
machine-confirmed, 2 human-reviewed; absent = 0), and the door exposes it as
`search`'s `min_trust_tier`. The deployment's own floor is
`KSOR_MIN_TRUST_TIER`; the two compose by the higher of the pair, so
configuration TIGHTENS and a request never loosens. The default and the
enforcement live in the HANDLER, not in the adopter-owned registration
(decision 23), so a registration emitted before the parameter existed keeps
working and the boot inspection NOTICES the absence rather than refusing it.

**Every hit AND every `read` carries its governance**: `status`, `trust_tier`, the latest
`verified` act (or null), `generated` — the act that stamped the text an agent is
reading (or null) — `effective_from`, `stale_after`, and `approval` with
`checked: "policy"` — honest absence in the envelope's own idiom, exactly as
`gate: "off"` is: the approver was checked against the Governance Policy's
authority list and NOT against change control, which is phase B. `generated`
travels BESIDE `verified` because comparing the two is the only way an agent can
see that a document's latest review predates the text it was handed; `approval`
cannot answer that, since re-approving unchanged text moves `approval.at`
without the content changing. It travels with the PASSAGE, because an agent
deciding whether to rely on a sentence is deciding about the document it came
from, and a per-response summary cannot say which of several hits was the
reviewed one. `read` carries the same block, from the same seven columns through
the same seam, taken from the LIVE node row rather than a pinned one — a
snapshot exists so a citation keeps resolving to the same bytes, never so the
record's position on those bytes is frozen too.

**`read` returns the concept's frontmatter as published** — the author's bytes
from `sources.frontmatter`, less the YAML comments and the private keys (record
spec §4), never a re-serialisation of the parsed columns:
the profile preserves unknown keys, so a re-rendered block would hand an agent
a document the record does not contain. It is UNTRUSTED corpus text, and it
sits beside `governance`, which is not: the frontmatter is what the author
DECLARED, `governance` is what the record STORED — checked per field, not as a
block: `approval` against the Governance Policy, `trust_tier` only DERIVED from
`verified` entries the document declares about itself, which no policy family
gates (record spec §2.3). The floor text says which is which. Offering only the
authored block on the surface an agent reads documents from would invite it to
read a declaration as a verification, so both go out and the floor says which
is which. The in-band injection advisory is computed over BOTH channels.

**`read` and `outline` take no per-call trust floor** — deliberately, for now.
The deployment's floor binds every arm including theirs, so neither can serve
past `KSOR_MIN_TRUST_TIER`; what a caller cannot yet do is tighten on those two
the way `search` lets it. With `governance` on the read reply the agent can see
the tier it got and decide, which is the honest half; the parameter is
worth adding when a caller has a reason to make the door refuse instead. An
`outline` row carries no governance at all — it is a title and a path, not a
claim — and that is the sharper open question, because an agent choosing what
to read from an outline has no trust signal to choose by.

**Every serving act's `retrieval_log` row records its scope**: the viewer list,
the trust floor that applied, whether it abstained, how many results it
returned (`result_count` — one name for that fact across every action), and the
generation. Never content and never the query — telemetry
that accumulated passages would be a second copy of the record with no
audience predicate over it and no takedown seam bound to it.

## Status against acceptance (2026-09-02)

Walked against the tree at this date. 1: the oracle fixtures are in
`packages/content/src/ingest/fixtures/` and `calibrate/fixtures/`, asserted by
`chunking.test.ts`, `manifest.test.ts`, `windowing.test.ts`, `calibrate/math`.
2: `evals/behavioural.db.test.ts` gates under `pnpm test:db` in CI. 3:
`kernel.db.test.ts:335-340` narrows on `ok === false` and reads `reason`. 5:
`snapshot-viewer.db.test.ts` proves the viewer-bound token from the door. **4
does not hold as written.** The refusal is real and exits 1
(`content-gateway/src/http.ts:325-336`, `main.ts:101`), but its first stderr
line is prose (`error: refusing an UNAUTHENTICATED PUBLIC bind …`), not a
slug — `AuthConfigError` carries none — so "refuses to boot, slugged" is the
line that keeps this spec a draft. Product principle 4 says a refusal that
gains detail leads with a slug; giving this one a slug is a product change,
not a spec correction.

## Out of scope

Answer synthesis inside serve (the caller is the model); `ksor dev`
(re-evaluated after serve exists); multi-instance bundle transport unless
its decision-6 gate answers what it is for here; per-request visibility
filtering (its own spec, on a named trigger).
