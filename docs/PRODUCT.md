# Product

What ksor claims, the principles it is built on, and the invariants every change must
keep. Read it before you write about ksor for anybody outside the team, before you add
or change a surface, a refusal or a field, and whenever a comment or a spec names a
"product principle" or a "product invariant".

- The pitch is in [`README.md`](../README.md), what is built this week in
  [`status.md`](status.md), and the reason for each decision in
  [`decisions.md`](decisions.md). A number such as (27) is a decision there.
- **The numbers below are cited across the code, the specs and the decisions.** Never
  renumber them, and add a new one at the end.
- Where this page and the code disagree, the code is right and this page is corrected
  in the same pull request.

## What we claim, and to whom

Positioning, recorded because a session that re-derives it tends to describe the
machinery instead of the value:

- **A system of record is where the official version lives.** When the ledger and a
  spreadsheet disagree, the ledger wins. Businesses have had them for decades; **AI
  never did** — it answers from everything it has ever read, which is exactly why it
  cannot tell you which of its sentences were checked. KSoR is that record, for
  institutional knowledge.
- **Vendor-free is the ownership argument.** The agent surface speaks MCP, an open
  standard: one corpus answers in any assistant, agent framework or worker that speaks
  it. What a customer owns is the source; runtimes are interchangeable. Never position
  ksor as an integration with one assistant. Since decision 27 the SOURCE is open too,
  not only the protocol: the record is an OKF bundle in the KSoR Profile, so
  `knowledge/` handed to any OKF consumer reads as a conformant bundle with no ksor in
  the loop. That is the strongest available form of this claim — say it that way rather
  than reasoning from the protocol alone.
- **The interesting problem is not retrieval.** Chunking, embedding and hybrid search
  are commodity. Whether an agent can be _trusted_ is decided by the governance of what
  it reads — provenance, something citable, and a measured floor under which it
  declines. Lead with that, not the pipeline. The floor is measured for each record: one
  that has not declared a floor does not decline (invariant 2), so never promise it for
  a record that has none.
- **Agents are the operator, not the audience for a manual.** The owner tells the coding
  agent they already use; scaffolded projects therefore ship skills and rules as a
  product surface, not documentation.
- **Out of the box the owner is meant to touch knowledge only** — plain markdown, in any
  language they write in.

## Product principles

1. **Docs are priority #1.** Agents read the docs before they ever run the product; for a
   knowledge system of record, the docs are the product twice over.
2. **One source, two surfaces.** The site and the MCP surface must render the same corpus
   build — never let them read different truths. Adding a surface must never require
   editing a corpus.
3. **Identity derives from file path.** A document's path is its ID, its site route, and
   the address the agent server reads and cites it by, and nothing overrides it. An
   authored `id:` or `name:` is refused by name (`ksor-legacy-key`), with one exception:
   `instance.md` carries `name`, because a record has no path to derive one from.
   Addresses a document had before lead to it and are never its id (43).
4. **Errors are documentation.** Every failure states what is wrong, why the rule exists,
   and how to fix it. The CLI's exit codes are a contract (1 refused, 2 not implemented,
   3 environment), and when refusals gain detail, the first stderr line is a stable
   machine-readable slug.
5. **Abstention is a feature.** "Not in this corpus" is a correct answer, never an error,
   never a licence to fall back on model knowledge.
6. **Provenance is load-bearing — and provenance is not correctness.** Every build must
   record the exact corpus that produced it (`build.lock.json`); every answer must trace
   to a governed source. Provenance records who is named as saying it, and when; the
   expert judgment of whether a source is right is a separate mechanism — never sell one
   as the other. A name in the record is typed, not proved (21).
7. **Governance is a ladder, not a gate.** A new project works immediately and climbs only
   as far as its domain needs. Every record meets one floor (`type`, `title`,
   `description`, `status`, `ksor.audience`, and a policy naming approval and takedown
   actors); `Document`, the type that is never reserved, is the escape from owners and
   sources. Above the floor each concept climbs on its own: unverified, machine-confirmed,
   human-reviewed. Demanding `human-reviewed` of a record that has not asked anyone to
   review it is a bug, not rigour.
8. **Discoverability determines whether agents find you at all**: docs bundled in the npm
   package, the site's `llms.txt` and `/.well-known/mcp/server.json`, and a typed public
   API (`@panaversity/ksor/gateway` and `/worker`). ksor puts no record in the public MCP
   registry; `server.json` is served by the record's own site.

## Product invariants

They bind each slice of code as it lands, and tests assert them from day one of that
slice:

1. **The generation is the authorization.** Every citation the agent server gives carries
   it, and the server refuses content whose generation is not published. The website
   holds one build and stamps its `build_id` instead; the two are never mixed (27).
2. **Fail closed — once a floor is declared.** A declared-but-uncalibrated floor refuses. A
   corpus that declares no floor has the gate off, and the surface says so honestly
   (uncalibrated — will not refuse out-of-corpus questions). Honest absence, never silent
   weakness.
3. **Never copy a calibrated constant between corpora.** Recalibrate; record the
   measurement and its date beside the number — and record negative results beside the
   constant they explain.
4. **Zero chunk overlap.** Concatenating a node's chunks in order reproduces, byte for
   byte, the body as it was cleaned for ingest
   ([`chunking.ts`](../packages/content/src/ingest/chunking.ts), `cleanBody`).
5. **Reproducibility is a testable claim.** The same corpus tree, toolchain and `as_of`
   give the same `build_id`. Test it by building twice with the same `--as-of` and
   comparing `build.lock.json`: the two are byte-identical. Without it, a second build of
   an unchanged record leaves the file alone. Moving `as_of` across an `effective_from` or
   a `stale_after` changes what is published, so it must change the id.
