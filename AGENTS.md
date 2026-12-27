# AGENTS.md

The durable contract for working in this repository: what ksor is, the
vocabulary, the decisions, and how it is built and tested.
Loaded every session, so it holds **only what stays true** — why each decision was
made, with its measurements and history, lives in
[`docs/decisions.md`](docs/decisions.md); what is true this week lives in
[`docs/status.md`](docs/status.md); the product pitch lives in
[`README.md`](README.md), its only home.

> CLAUDE.md is a symlink to this file. They are the same file: one contract for
> every agent — human-readable and agent-readable, like everything else here.

## Critical rules

1. **Never weaken provenance, citation, abstention, or governance guarantees to
   simplify an implementation.** They are the product, not features of it.
2. **Never push directly to `main`.** Every change lands through a pull request.
3. **Never break the agent-discoverable surfaces**: docs bundled in the npm
   package (`packages/ksor/docs/`), and the site's `llms.txt` and
   `/.well-known/mcp/server.json`. Agents finding ksor is how ksor gets used.

## Read when the work touches it

- [`docs/PRODUCT.md`](docs/PRODUCT.md): claims, product principles and invariants. Before you change a surface, a refusal, a field or an answer, or write about ksor.
- [`docs/DESIGN.md`](docs/DESIGN.md): the site's design rules. Before you change how the site looks.
- [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md): what ksor protects and refuses. Before you touch a check, sign-in, audiences, approvals or takedowns.

## What this is, in one line

A CLI (`ksor` — the npm package is `@panaversity/ksor`) that compiles a folder
of governed markdown into two surfaces — a static website for people and an MCP
server for AI agents — with cited answers and honest abstention. It is not an
agent framework; it is the knowledge layer agent frameworks read from.

**Which verbs are implemented is not recorded here.** This file describes what
ksor _is_; `docs/status.md` holds what is built this week. One rule keeps the
CLI itself the current answer: an unimplemented verb says so and exits `2`, an
unknown word is refused with exit `1` — so no document has to be kept in step
with the binary.

A Python-era predecessor (vsor, `panaversity/zia-vsor-sdk`) is a source to mine,
not an authority to follow (decision 6).

## Vocabulary

Used precisely; do not repurpose.

| Term                | Means                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| **corpus**          | the governed markdown under `knowledge/` — the source of truth. It is an OKF bundle (27)         |
| **concept**         | one governed document in the bundle. Its id is its bundle-relative path without `.md`            |
| **companion**       | a file attached to a concept — summary, flashcards, quiz, slides. Never a concept itself (24)    |
| **instance**        | one deployment configured (`instance.md`): identity, floors, budgets. **Not governance**         |
| **policy**          | `.ksor/governance.yaml` — the audience registry; who may approve, review and take down (27)      |
| **ledger**          | `.ksor/takedowns.yaml` — the committed, append-only record of every takedown act (27)            |
| **build**           | one execution of `ksor build`, identified by a `build_id`                                        |
| **refresh**         | the scaffold's `pnpm refresh` — PUBLISH: `ksor build`, then `ksor ingest --flip`, then `ksor gc` |
| **build_id**        | what every machine artefact stamps — the content hash of everything a projection reads           |
| **generation**      | the monotonic version of published content — what a citation pins. **Not `build_id`**            |
| **build.lock.json** | the committed record of a build: what was published, from which commit, with which toolchain     |
| **surface**         | something that serves the corpus — the website and the MCP server                                |
| **scaffold**        | what `ksor init` writes into an adopter's repo — owned by the adopter (decision 4)               |
| **audience**        | an identifier a concept lists and a viewer holds; the concept is admitted when they overlap      |
| **viewer**          | the audience list a build or a request is made for — always contains `public`                    |
| **trust tier**      | unverified · machine-confirmed · human-reviewed — derived from `verified[]`, never declared      |
| **abstain**         | the corpus does not cover this — a correct answer, never an error                                |

One command is confused with its own halves, so the mental model is written
down rather than left to be inferred: **`ksor build` makes the SITE correct**
(it checks the record, regenerates the indexes and writes the lock — no
database), **`ksor ingest` makes the AGENT DOOR correct** (it embeds, loads
Postgres and flips a generation), and **`pnpm refresh` runs both** so every
surface is current. The scaffold's script is the name an adopter uses;
`ksor ingest` is the name CI and this repo's docs use, because there the
individual step is the subject. That split is deliberate — it is not two ways
to do one thing.

Two pairs are confused often enough to be worth naming. **`build_id` is not a
`generation`**: the first connects every projection of one publication, the
second is the kernel's counter a citation pins, and they move independently.
**Audience is not `visibility`**: `visibility` was one ranked tier per document
and is now a refused key — a concept holds a LIST, a viewer holds a LIST, and
membership decides rather than rank (decision 27). "Level", the 0–4 numeric
ladder, is retired with it: what a record meets is the conformance floor, and
what it climbs is the trust tiers (product principle 7).

## Repository layout

| Path                                                       | What it is                                                                                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `packages/ksor/`                                           | the published package: CLI, SDK and, bundled in, the kernel                                                                         |
| `packages/{postgres,content,gateway-kit,content-gateway}/` | the kernel, never published by itself (12): Postgres access, the content store with retrieval and abstention, sign-in, the MCP door |
| `packages/ksor/docs/`                                      | user docs, shipped inside the npm tarball                                                                                           |
| `workbench/example-corpus/`                                | living KSoR fixture: dev target, test + eval surface                                                                                |
| `docs/status.md`                                           | the only authority on what is implemented (npm links it)                                                                            |
| `docs/decisions.md`                                        | every decision in full: reasons, measurements, revisions                                                                            |
| `research/`                                                | plans and records; frontmatter is guard-enforced                                                                                    |
| `specs/`                                                   | one-page feature contracts; frontmatter is guard-enforced                                                                           |
| `.agents/skills/`                                          | repo-maintenance skills (`.claude/skills` symlinks here)                                                                            |
| `scripts/`                                                 | guards, corpus checks, boundary tests — plain node/vitest                                                                           |
| `tsconfig.base.json`                                       | the shared strict base — extend, don't fork                                                                                         |
| `.githooks/`                                               | committed pre-commit hook (`pnpm prepare` sets hooksPath)                                                                           |

### How a package is named

The table above is generated by a rule, not by taste. ksor is built to hold
MORE records than one — the content SoR today, identity and praxis after it —
so the package names have to say which layer a thing belongs to before anyone
argues about it:

| Layer                 | Name                    | Holds                                              |
| --------------------- | ----------------------- | -------------------------------------------------- |
| shared infrastructure | `ksor-postgres`         | pooling, scoped transactions, retry classification |
| shared serving        | `ksor-gateway-kit`      | auth, fail-closed bind, transport security         |
| ONE record's store    | `ksor-<record>`         | `ksor-content`                                     |
| ONE record's MCP door | `ksor-<record>-gateway` | `ksor-content-gateway`                             |
| the product           | `@panaversity/ksor`     | the published CLI; bundles the rest                |

A second record adds exactly two packages — `ksor-identity` and
`ksor-identity-gateway` — and no new pattern. If a change needs a pattern that
is not here, that is the signal to stop and decide, not to invent a name.

**Never name a package for a layer that admits anything.** `platform`, `core`,
`common`, `shared` and `utils` constrain nothing, so unrelated code collects in
them. The test is that "does this belong in X?" has an answer: `postgres` and
`content` pass, `platform` never could.

## Commands

```sh
pnpm install              # respects the packageManager pin (pnpm 11)
pnpm build                # tsdown per package (<10s)
pnpm typecheck            # tsc --noEmit, packages + scripts (<5s)
pnpm lint                 # oxlint --fix (<1s)
pnpm fmt                  # oxfmt (<1s)
pnpm guard                # guard-invariants.mjs (<1s)
pnpm check:corpus         # the SHIPPED docs' frontmatter and links (<1s)
pnpm test:unit            # *.test.ts, colocated, pure (<3s)
pnpm build && pnpm test:integration   # built artifacts + repo-tree suites (~2 min)
pnpm test:search          # 100 questions, real embeddings (53); needs a database and a key
pnpm test:e2e             # the KSOR_E2E browser suites, after the playwright install
pnpm publint               # package manifest/tarball correctness (needs build)
```

Local checks are advisory: CI is the source of truth.

On a cloud machine, read [`CONTRIBUTING.md`](CONTRIBUTING.md) → "On a cloud machine" first.

## Decisions

One line for each decision, saying what is in force today. The reasons, the
measurements and the history are in [`docs/decisions.md`](docs/decisions.md):
**read the entry there before you touch what it covers.**

A decision is recorded in the same change that acts on it: its entry there, naming
what would reverse it, and its line here (guard rule 13). A reversed decision keeps
its entry and gains a dated revision note, and the line here changes with it.
**Work that contradicts one stops and goes back to a human.** "Owner only" means
that nobody but the owner may reverse it.

- **1.** TypeScript and npm are the front door: Node is the only runtime an
  adopter has to install.
- **2.** The package is `@panaversity/ksor` and the command is `ksor`. Not
  reversible. The name `ksor` on PyPI is left unclaimed on purpose.
- **3.** The whole repository is Apache-2.0, except the scaffold templates (10).
  Owner only.
- **4.** The adopter owns every file `ksor init` writes. `ksor migrate` shows its
  changes and writes only with `--write`, never over uncommitted work, and refuses
  by name rather than make up what the owner has to say. With `--write-site` it
  merges the site and leaves conflict markers, names every other file it does not
  carry, adds none that would start something by itself (a workflow, a list of
  servers, a file a host builds from), and deletes only a site file that ksor
  dropped, the owner never changed and git still holds.
- **5.** Toolchain: TypeScript 7 native and never its compiler API before 7.1,
  Node 24 or later, pnpm pinned exactly, pure ESM, tsdown with
  `isolatedDeclarations`, vitest tiers, oxlint and oxfmt, changesets with npm
  trusted publishing. There is no task runner: `pnpm -r` is the whole of it.
- **6.** The predecessor's work, Python included, may be converted to TypeScript.
  Ask first what a mechanism was for, and land it with tests here. The grant is
  not reversible.
- **7.** A person runs `ksor init` once and then talks to their coding agent; the
  other commands are for the agent, and the site is for preview and review, never
  an editor. `ksor serve` does not start without sign-in unless `KSOR_AUTH` turns
  it off on purpose: `disabled-local` for this machine only, `disabled-public` for
  everyone. What governance a record has reached is derived from it and never
  declared, and `ksor init` writes no empty folder.
- **8.** In a scaffold `knowledge/` is the record and all code is under `system/`.
  `knowledge/` is CommonMark, with two GFM extensions, footnotes and tables;
  maths and diagrams are written as ordinary code. The set of files at the root is
  closed: a new one needs a revision of this decision and a row in
  `specs/ksor/init/spec.md`, and the `Dockerfile` names no host and does not run
  as root.
- **9.** The scaffold's site is Next.js, Fumadocs and shadcn, and `ksor init`
  offers no other. Whatever the shell, it keeps the surface contract in
  `specs/ksor/init/spec.md`: it renders the record, writes `llms.txt` and a
  Markdown copy of each page, publishes no document outside its audience, and
  holds no authored content. It is a static export while sign-in is off, which is
  the default, and a Next.js server with sign-in on (48); showing each reader
  different pages is not decided (issue #130).
- **10.** What `ksor init` writes is MIT-0, and it never writes a LICENSE file.
  What is bundled into the emitted `check.mjs` keeps its own licence notices.
- **11.** Serving agents over MCP is part of every KSoR, so `ksor init` pins
  `@panaversity/ksor` at the exact version that ran; there is one transport,
  stateless Streamable HTTP. `ksor init`, `ksor build` and the site need no
  database and no key. Both are owner only. `ksor ingest` runs the same record
  checker as `ksor build` and refuses without a fresh lock, and the emitted
  `validate.yml` builds the site on every pull request.
- **12.** One package is published, with the kernel bundled in; the kernel
  packages stay private for ever, and `dist/THIRD-PARTY-LICENSES.txt` carries the
  licence of everything inlined. A runtime dependency needs a recorded decision
  and a place in guard rule 5, and install scripts stay denied
  (`pnpm-workspace.yaml`). Queries are raw `pg`, `schema.sql` is the only source
  of the schema, an embedding provider sits behind a seam and is called with
  `fetch`, not with its SDK, and an ingest that stored no vector is removed as it
  stops.
- **13.** The MCP door runs on the SDK's own Web-standard handler behind Hono,
  never on an HTTP layer of ours. The SDK is pinned to one exact version, so that
  the door we test is the door we ship.
- **14.** A takedown covers one document by default (owner only). A folder needs
  an explicit `subtree`, worked out while serving by walking `parent_id`, so that
  it also covers what is added later. Every read goes through
  `packages/content/src/lib/takedown.ts`, and a denial is an entry in
  `.ksor/takedowns.yaml` first and a database row second.
- **15.** A guarantee about a document is a column in the database plus one
  serving check that every read goes through
  (`packages/content/src/lib/admit.ts`), never a filter in one surface's build.
  Owner only. A floor measured under an older check counts as not measured.
- **16.** A database moves forward by migrations, each named by the version it
  starts from and the one it reaches, each in one transaction; never drop and
  recreate. `schema.sql` is what a new database gets.
- **17.** A quiet server holds no database connection: the pool's floor is zero
  and an idle one is closed; `KSOR_DB_CONNECT_PER_REQUEST=1` is an option, never
  the default. That is safe only while a connection keeps its error listener for
  the whole checkout (`withGuardedClient`). The statements of one call travel
  together, with `BEGIN` ahead of the `set_config` that scopes it, and the
  start-up checks run together but report in their fixed order.
- **18.** A rule that two surfaces must both keep is one table of cases, and both
  are tested against it (`AUDIENCE_CASES`, `LIFECYCLE_CASES`). The site cannot
  import the kernel, so it carries copies of the kernel's rule files, held by
  drift tests: change the kernel's file, then copy it.
- **19.** What one surface refuses, the other refuses too. When you add a refusal,
  say what the other surface does in that state; which status reaches which
  surface is the table in `specs/ksor/record/spec.md` §2.5. Owner only.
- **20.** The agent server's keyword search stays in Postgres and is never
  rewritten in JavaScript: a tokenizer that treats one word differently changes
  which questions get an answer, and nothing goes red. The website's own search is
  decision 45.
- **21.** A governance act names its actor, and the tool never guesses one from
  the environment. The checker, the build and the ingest test every ledger entry's
  actor against the policy, which is permission and not proof of identity, so
  `approval.checked` stays `"policy"`. An approved text that changed without a
  newer `generated.at` is refused at build and ingest, and where git history
  cannot be read they say `change-control: not checked`.
- **22.** A passage is left out of search as navigation when links are most of it,
  or when what is left without them is too small for search to use at all. A short
  fact is not navigation: a handbook's best facts are its shortest.
- **23.** The MCP tool registration is the adopter's code,
  `system/gateways/content.ts`; the handlers, the output schemas and the floor
  text stay in the package. The server inspects what it serves as it starts: a
  missing floor refuses (`ksor-gateway-floor-missing`), a missing optional
  parameter is only reported, so its default and its enforcement live in the
  handler. An adopter may rename a tool or add one, and ksor makes no provenance
  claim for an added one. `@panaversity/ksor/gateway` is a public API. Owner only.
- **24.** A summary, flashcards, a quiz or slides are part of their document. They
  have no id, route, search entry or MCP node of their own (owner only) and take
  its audience and its takedown. An attachment without its document is refused,
  and only a summary has frontmatter, exactly `type: Summary`. The kinds are one
  list, `packages/content/src/lib/attachment-rule.ts`, copied to the site. A new
  kind is one more suffix there and no new pattern: on the site one exclusion, on
  the collection `source` is built from, covers every list, map and index.
- **25.** `ksor init` writes the scaffold for the package manager that ran it:
  npm, pnpm or bun, and pnpm when it cannot tell. There is no flag. What npm and
  bun cannot protect against is said in the scaffold (owner only).
- **26.** The record's YAML is read by one parser, `yaml`, pinned exactly, in
  `packages/content/src/record/`, and never by a line scanner.
- **27.** The record is Markdown in the KSoR Profile of OKF, and its contracts are
  `specs/ksor/record/spec.md` and `specs/ksor/build/spec.md`. In force:
  - Every document has `type`, `title`, `description`, `status` and
    `ksor.audience`, and the policy names who may approve and who may take down.
  - An audience is a list and is matched by overlap. Leaving it out is refused,
    never defaulted (owner only).
  - The path is the id, and `sor_id` is refused (owner only).
  - `stable` needs an approval, not a review. A draft reaches the preview only;
    `KSOR_DRAFTS=show` adds it to pages for people and never to machines.
  - `index.md` is generated and committed, and nothing is written in it by hand.
    Each projection makes its own again: a copied one would publish internal
    titles.
  - Takedowns are an append-only ledger in git, and a lift is an entry too. A
    ledger that shrank refuses the build, and so does one that names a document
    that is gone, unless the entry says it was removed. `ksor takedown` refuses an
    id that matches nothing in the record, unless `--already-removed`. A withdrawn
    text published at another address is a notice; making it a refusal is the
    owner's decision.
  - Every time is ISO 8601 with an offset. `build_id` and `generation` are two
    things and are never mixed.
  - The emitted samples are approved by `ksor-starter/<version>`, a program: never
    write that a person approved them.
- **28.** Until 1.0 a retired surface is removed, never deprecated. The old name
  is refused with the fix, and a migration carries the record and the adopter's
  own tooling; with no migration, stop and ask a person. A broken guarantee
  refuses, a missing convenience is reported. This ends the day a record we do not
  operate is built by a published release; from then on a retirement needs a
  migration that runs unattended, or a major version.
- **29.** A deploy makes the indexes and `build.lock.json` again and does not
  compare them with the committed ones; the stricter choice is one line in the
  adopter's `vercel.json`. The emitted one passes `--allow-unverifiable-ledger`,
  because Vercel clones without the full history, and what the short history does
  show is still checked.
- **30.** The default embedding model is `gemini-embedding-001` at 1536
  dimensions. Another model is another embedding space: every record is embedded
  again and every floor measured again, so it changes only for one of the two
  reasons recorded.
- **31.** The scaffold ships three skills: `intake-interview`, `add-sources` and
  `format-checker`. A skill stays only if a real agent does better with it than
  without it (`*.agent.test.ts`). That tier signs in through `claude` itself,
  never with an API key.
- **32.** The door has two hosts over one set of checks and handlers: Node, which
  is the default and the only one `ksor init` writes, and a Cloudflare Worker,
  which an adopter opts into through the public API `@panaversity/ksor/worker`.
  Keep the Node listener out of what the Worker bundles. A Worker does not start
  without `KSOR_SNAPSHOT_KEYS` and uses a connection once.
- **33.** A key listed under `private_keys` in `.ksor/governance.yaml` is taken
  out where a publication is made (staging, bundles, ingest), and a comment in its
  place says so. Only a key the profile does not know can be listed. It is
  publication and not secrecy: a clone still holds the key.
- **34.** `ksor approve` writes down an approval somebody gave: `--by` is
  required, the record checker judges the result, and one refused document means
  nothing is written. It never approves on a merge, on a schedule or again after
  an edit.
- **35.** A `mermaid` fence is drawn while the site is built, by `mermaid`, a
  dependency of the emitted site only. A diagram it cannot draw stays a code
  block, and the build warns.
- **36.** The emitted `publish.yml` publishes `main` and approves nothing: never
  another branch, never an older commit, never a schema change. The secrets never
  reach the install step. Without a database secret it passes and says that
  nothing was published.
- **37.** `ksor rollback` only shows what readers gain and lose, until `--apply`
  with an `--actor` the policy names. It refuses to widen who may see a document, moved ones included,
  or to publish a key made private since; takedowns hold throughout. The rollback
  stays until the record changes or somebody passes `--republish`.
- **38.** `budgets.log_retention_days` lets `ksor gc` delete the history of
  readers and nothing else: what was published, and who withdrew or rolled back
  what, is never deleted. Unset keeps everything. A schema step that only an optional feature needs must not
  stop a running server (`SCHEMA_REQUIRED` is apart from `SCHEMA_VERSION`).
- **39.** `KSOR_READER_LIMIT_PER_MINUTE` limits a reader by verified identity,
  never by address, and each process counts for itself. Unset is no limit; a value
  that cannot be read refuses to start.
- **40.** An editor's note is not published: body comments, unused `[//]: #` lines
  and `#` comments in frontmatter are emptied where a publication is made. The
  parsers that read the page find them, never a pattern, so a comment in a code
  sample stays. A clone still holds every note. The body of `instance.md` is sent
  to agents as written.
- **41.** An `x.sim.html` runs in a frame that belongs to no site, and that
  isolation is in the published page itself, never only in the component around
  it. An SVG in the record must be only a picture (`ksor-asset-active`).
- **42.** An author may approve their own text. `ksor build` says so, one line per
  actor, and never refuses for it.
- **43.** `ksor.moved_from` lists the addresses a document had; they lead to it
  and are never its id. To whoever may not read the document, an old address
  answers as if it never existed, and one that is in use, claimed twice or
  withdrawn refuses the record. A document is withdrawn by its current address,
  which withdraws the old ones with it.
- **44.** `language`, on a document or as the default in `instance.md`, puts
  `lang` and `dir` on the author's text and never on the site's own words. It is
  judged by fixed tables in the record module, not by the machine's language data,
  and it is a label, not a translation.
- **45.** The website's search is our own index, split by word: one path for every
  size of record, no word dropped for being common, no outside service.
  `/api/search` stays as its manifest.
- **46.** The site build publishes a light WebP copy of each PNG and JPEG beside
  the author's own file, with `sharp` as a dependency of the emitted site only.
  Copies are made from the stage, never from `knowledge/`, so a picture a build
  leaves out has none; a copy that cannot be made is reported.
- **47.** The emitted `.claude/settings.json` makes Claude Code ask before
  `ksor approve`, `ksor takedown` and `ksor rollback --apply`, keeps it from
  reading `.env` and `.env.local`, and holds nothing else. It is a question and
  not a lock, so a refusal about an approval names `ksor approve`, never the keys
  to type.
- **48.** Sign-in on the website runs on the site's own server, with any OpenID
  provider that has a discovery document, and never in the browser: a static host
  cannot offer it, and the old browser settings are refused by name. No access or
  refresh token is kept unless `KSOR_SITE_KEEP_TOKENS=1`. It makes no page
  private, and private pages may not rest on its thirty-day session. A server
  answers only for what its build published.
- **49.** An approval covers a page's title, its description and who may read it, as
  well as its text. A change to one of them needs a newer approval, against all of the
  page's history, and more readers do too; fewer readers need none, so that anybody can
  close a page at once. The files beside a page, its pictures and its dates are not
  covered, and the documents say so.
- **50.** The text of a document nobody can be served (draft, withdrawn, deprecated,
  expired) is not sent to the embedding provider. One in force later is.
- **51.** A name in `verified` counts only when the policy allows it: whoever may
  approve the page, and whoever `verification_authorities` adds, machines included.
  Any other is refused, never ignored. It is permission and not proof that they read it.
- **52.** `disabled-public` serves public pages only: a server that also serves a group
  does not start, unless `disabled-behind-gateway` says the owner's gateway checks readers.
- **53.** Every pull request asks search 100 questions about ksor's own documents. A
  citation that does not open fails it; a lower score does once a person has read them.

**Not decided yet.** Two answers are needed before a second record exists: which
half of `schema.sql` is governance that every record shares (issue #17), and what
the published package bundles then, because bundling everything is no longer one
of the choices (issue #18). See [`docs/decisions.md`](docs/decisions.md) → Open
questions. Whether `ksor init` should write the second server in `.mcp.json`, one
of ours, is a question for the owner (8).

## How we work

1. **Test-driven, red first.** Acceptance and tests are written before the
   implementation and watched failing for the right reason; the
   implementation's job is to turn exactly those red lights green. Load
   $implement-spec before writing the first line. An aspect with no test
   planned is a hole in the plan, not a TODO.
2. **Small, composable units.** One responsibility per module; behavior lives
   in small pure functions composed upward; the CLI stays a thin caller of
   library functions (the boundary suite enforces that nothing imports it).
   Prefer composing what exists — net-new code states why composition failed.
3. **Never write the present tense about behaviour that does not run.** If it
   is not built, say "will". This is the rule that protects all the others.
4. **One fact, one file** — everywhere else is a pointer.
5. **Cite `file:line` against pinned SHAs, or say you do not know.**
6. **Supersession is visible.** A reversed decision keeps its entry and gains a
   revision note; superseded documents live in git history, not the working
   tree.
7. **Smallest change that proves the next assumption.**
8. **One obvious way.** Agents sample across options; a golden path is a
   compatibility guarantee.
9. **Never carry a mechanism across without asking what it was for** — from
   the predecessor or anywhere else.
10. **Governs acts, not artifacts.** Ask of every mechanism: which act does it
    constrain, who performs it, and what row exists afterwards proving they
    did — never merely what field it adds to a register. Rights checked at
    ingest but not at serving, approval attached to a corpus but not to an
    answer — those fail this test.
11. **Every change names its business claim** — the promise in
    `docs/PRODUCT.md` it serves. Work that cannot name which claim it serves does not
    get built.

**Specs — where they count, never for small things.** A change gets a spec at
`specs/<area>/<feature>/spec.md` only when it alters a public surface (CLI
verbs, scaffold contents, MCP tools, `build.lock.json`, response envelopes),
crosses a package boundary, is expensive to reverse, or will be built
unattended by an agent. A spec is one page: status, the business claim it
serves, the observable contract, acceptance, out-of-scope. Where spec and code
disagree, the code wins and the spec is corrected in the same commit. Specs
cite the research they distill; guard rule 8 enforces the frontmatter
(status + claim).

## Coding principles

1. **Code is liability — and so is context.** Every net-new snippet, file, and
   skill earns its right to exist; cut what stops earning it.
2. TypeScript strict, pure ESM, no `require()`, no `any`. **Derive types from
   values wherever a value already holds the truth** (`as const`, schema
   inference — a hand annotation wider than the value is a downgrade); declare
   them **explicitly at the exported boundary** (`isolatedDeclarations`
   enforces this) and wherever the type carries a constraint no value
   expresses (brands, discriminated unions that encode a protocol). Never
   depend on the TypeScript compiler API — TS 7 has no stable one until 7.1
   (guard rule 6).
3. Runtime dependencies need a recorded decision (guard rule 5). Wrap
   third-party libraries at a boundary module so they stay replaceable.
4. Pre-1.0: prefer breaking changes. Correctness and simplicity over backwards
   compatibility; no legacy fallback paths.
5. Comment why, not what. Default to no comment.
6. If a guard fails, fix the violation. Guards have no suppression mechanism;
   a rule that must land against existing violations lands together with the
   fixes.
7. Package boundaries are enrolled, never implied: every workspace package
   appears in `ALLOWED` in `scripts/boundaries.integration.test.ts`, declaring
   what it may import.

## Testing

Four tiers by filename convention; pick the tightest tier that can express the
assertion.

- `*.test.ts` — unit, colocated (packages `src/` and `scripts/`): pure, no
  fs/subprocess/network (<3s total)
- `*.integration.test.ts` — built artifacts, subprocesses, repo-tree scans,
  tmp dirs (~2 min).
- `*.db.test.ts` — real Postgres, gated on `KSOR_DB_URL` (`pnpm test:db`; CI
  provides the service). The kernel's guarantees are SQL, so the tier that runs
  them against a real database is where they are actually held. A suite here
  owns its own scratch DATABASE, named uniquely per run and stamped with the
  instant it was made (guard rule 12), so that two runs on one cluster never drop
  each other's. The tier also holds the few suites that need a real socket and a
  real clock; those run without a database too.
- `*.agent.test.ts` — a shipped skill run by a REAL coding agent (`claude -p`)
  in a fresh scaffold, with the skill and without it, graded on what it leaves
  behind (`pnpm test:agent`; `skill-evals.yml` runs it on push to main and by
  hand, never per PR — it spends model tokens). Gated on `CLAUDE_CODE_OAUTH_TOKEN`
  in CI or a logged-in `claude` locally, and it announces its own skip. The
  three-class split below applies: the deterministic graders GATE (files
  touched, the record builds, values verified), cost and the baseline arm are
  REPORTED. Decision 31.

The tiers are a contract, not a preference: a file that reads the filesystem
belongs in the second one however small or slow it is.

One obligation cuts across the tiers. The record's rules are run by THREE programs
— the kernel's `record/` modules, the emitted `check.mjs` built from them, and the
site's copies — so a rule is only held when one conformance fixture is judged
identically by all three (decision 18).

Agent evals — of the served door and of the shipped skills alike — are
CI-only because they spend model tokens, and come in three classes; being
explicit about which class gates is the design:
**behavioural** evals gate (abstains out-of-corpus, citations resolve,
unpublished generations never served); **relevance** evals are reported, never
gating — their gold is generated from the corpus under test, so a wrong rule
would generate a gold question that blesses the wrong rule; **correctness**
evals are externally authored and ratchet — the baseline may only grow.
Out-of-corpus probes must include scope-adjacent near-misses, not only
far-domain questions. Every suite includes at least one question whose only
passing answer is the abstention.

Three rules paid for with shipped defects (post-mortems in
`research/handover-vsor-to-ksor.md`):

- **Assert on shipped bytes and computed values, not behavior alone.**
- **The test tier must install the same tree the artifact installs.**
- **A failing assertion must print the value it actually saw.**

## Documentation

Update docs in the same PR as the behavior change; run `pnpm check:corpus`
before handing off.

Do not rely on training data for claims about ksor. In order: 1 source, types,
and tests · 2 real CLI output · 3 existing docs · 4 merged PRs and the
changelog. `research/` plans are intent, not behavior — cite as "planned".
For third-party systems, fetch current official docs; don't recall them.
Corpus documents name their sources precisely and copy load-bearing values
exactly; superseded documents are marked, never deleted. Any tree, count, or
list rendered into a doc is generated from source with a drift test, or not
rendered at all.

## Changesets and releases

Every PR changing anything under `packages/` needs a changeset — the bundled docs
ship in the tarball, and the kernel packages are bundled into it (CI gates both).
Repo docs and tooling outside `packages/` are exempt.
Patch by default pre-1.0; minor only for public-API breaks. Write the body
for release-notes readers.
Check: `pnpm changeset status --since=origin/main`.

Releases publish only from CI (`release.yml`: changesets action + npm trusted
publishing, full gate runs in the same job). Never run `changeset publish` or
`npm publish` locally; never cancel a running release — the concurrency group
queues.

## Skills

Always-on policy lives in this file; deep workflows live in skills and never
duplicate this file — they go deeper.

- $implement-spec — the implementation discipline: red-first, live
  verification, detail pass, truth sweep
- $release — the release airlock, pre-publish testing, and the red-Release
  runbook (trusted publisher, org PR-permission, snapshots)
- $site-design — before changing anything about how the scaffolded site looks
- $find-skills — discover/install ecosystem skills (hash-pinned in skills-lock.json)
- $skill-creator — vendored (anthropics/skills): create, improve, and eval skills
- $mcp-builder — vendored (anthropics/skills): MCP server design and tooling,
  for the `serve` slice

The contract for authoring one: frontmatter `name` equals the directory name
(guard rule 3), the `description` is the trigger — name the tasks and phrases,
bump `metadata.version` on every edit, and a new skill must beat its absence
in a with/without comparison recorded in the PR — a skill nobody can show
winning is deleted. Vendored skills (hash-pinned in `skills-lock.json`) keep
their upstream frontmatter untouched.

## Commit and PR style

Imperative, concise commit subjects. PRs describe problem → solution →
behavior for a reviewer, not a file list. Leave PRs in draft; a human marks
ready.

## Authority, and definition of done

1. **The code beats every document.** Where they disagree, correct the
   document in the same commit.
2. **This file** is authoritative on vocabulary and process, and
   **`docs/PRODUCT.md`** on the claims, principles and invariants.
3. **`docs/decisions.md`** is authoritative on the decisions. Where a line here
   disagrees with its entry, the newest revision there holds, and the line is
   corrected.
4. **`docs/status.md`** is the only authority on what is actually built.
5. **Superseded documents live in git history, not the working tree.**

Done means: red tests written first are green; acceptance passes on a clean
machine; any document the change made false was corrected in the same commit;
review findings were fixed or recorded, never quietly dropped.

## Do not

- Do not weaken provenance, citation, abstention, or governance to make a test
  pass.
- Do not add runtime dependencies without a recorded decision (guard rule 5).
- Do not author `id:` or `name:` in a concept: the path is the identity (product
  principle 3).
- Do not edit ALLOWED import graphs without review.
- Do not commit `.only` or skipped tests (guard rule 7 rejects them).
- Do not carry a predecessor mechanism across without asking what it was for,
  and never without tests here — conversion is granted (decision 6), blind
  copying is not.
- Do not create `knowledge/`, `governance/`, `.ksor/`, `build.lock.json`, or
  `instance.md` at this repo's root — those belong to scaffolded projects (the fixture lives under
  `workbench/`), and a root `instance.md` additionally makes `ksor init`
  refuse `error: nested` anywhere inside the checkout (guard rule 10).
- Do not create GitHub issues/comments or publish packages on your own
  initiative.
