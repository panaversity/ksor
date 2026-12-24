---
status: draft
date: 2026-08-25
claim: provenance is load-bearing — every build records the exact corpus that produced it, every machine artefact names its build, and one governance decision runs before every projection, so the site, the discovery files, the door and an exchange bundle can never read different truths
---

# `ksor build` (Class B)

The database-free verb that turns the record into projections, and the one
place the governance decision runs for static output. Steps 1–4 and the lock
run (`packages/ksor/src/build/`; `--bundles` is issue #158). Plan:
`research/okf-native.md`; record contract: `specs/ksor/record/spec.md`.

## 1 · Contract

```
ksor build [--instance <path>] [--as-of <instant>] [--strict]
           [--allow-unverifiable-ledger] [--bundles] [--json]
```

`--instance` (the file, or a directory at or below the root) defaults to the
nearest ancestor `instance.md` through one resolution helper exported from
`packages/content` and shared with `migrate`, `takedown` and `ingest`
(enrolled in the boundary suite); none found is a refusal
(`ksor-instance-missing`). `knowledge/`, `.ksor/` and the lock resolve from
that directory. Needs no database, no provider key, no network. The verb's
own refusals, outside the record checker's set: `bad-args` (an `--as-of` that
is not an instant, an unknown flag), `ksor-instance-missing`,
`ksor-ledger-unverifiable`, `ksor-build-dirty`, `ksor-governance-ignored` (a
`.ksor/governance.yaml` or `.ksor/takedowns.yaml` that is present and
git-ignored — it is in no commit, so a clone would build without it),
`ksor-lock-invalid` (a committed lock this ksor cannot parse — delete and
rebuild; it is NOT regenerated, because the lock is a takedown baseline and
one nothing can parse holds nothing, and `ksor migrate` offers that deletion
so the upgrade is not a hand-`rm`). `--help` prints
the contract and performs nothing. `--json` is `specs/ksor/approve/spec.md` §2.

1. **Indexes, in memory.** One per directory, in OKF §8 form: the heading is
   the instance `title` at the root; below it, the title of the folder's
   `overview.md`, or the humanised directory name when it has none or that
   title only says "Overview" (`FOLDER_TITLE_CASES`; the door's `outline`
   applies the same rule per caller, so an overview a caller may not read
   never names a folder to them); ONE bullet list holding both kinds of child, concept bullets
   `* [Title](file.md) - description` and subdirectory bullets
   `* [Name](dir/)` — the folder carries no description, a deviation from §8's
   SHOULD recorded in draft 10 (a folder is a container; a concept describes
   itself). The list is ordered by the reading-order rule
   (`packages/content/src/lib/order-rule.ts`, decision 18): declared `order:`
   first and ties broken on the name with a markdown extension removed, case
   preserved — NOT on the title, and NOT with folders emitted after
   documents, both of which made the site's order and the MCP door's
   `outline` disagree about the same record. A directory's `order:` is the
   lowest among the concepts anywhere BENEATH it, so a folder sorts where its
   first concept does even when that concept lives another level down. The
   root carries
   `okf_version: "0.2"` as its only frontmatter and no summary line (the
   instance `description` seeds `llms.txt`, not the index — §8 is headings
   and bullets). Every status and every audience is listed: this is the
   record's own map, and anyone with the repository has the files.
2. **Check.** Runs the record checker (record spec §6) against the tree with
   the fresh indexes, and beside it the change-control check against git
   history (record spec §2.2, `ksor-generated-stale` and
   `ksor-approval-outdated`): a `stable` body that
   differs from a committed version stable under a `generated.at` this tree
   has not advanced past — the same instant, or one moved backward —
   refuses here as it does at ingest (the emitted `check.mjs` does not run
   it — it is the format gate, and reads no document history). So does a new
   title, a new description or more readers under an approval no later than the
   one that covered the old ones. Any refusal exits
   `1` with the slug on the first stderr line; nothing is written, so a red
   build leaves the tree as it found it. When two or more pages need nothing but
   an approval, stderr ends with one `ksor approve` command for all of them. Where history cannot be read —
   outside a repository, before the first commit, or on a shallow clone
   admitted by `--allow-unverifiable-ledger` — stdout carries
   `change-control: not checked — …` (or `checked against the N committed
version(s) this shallow clone holds`) beside the provenance line, and the
   build never counts a check that did not run as passed.
3. **Write.** Index files whose bytes changed — and delete a committed index
   whose directory earns none, since it would be stale forever, with the folder
   when that leaves it empty — then
   `build.lock.json` (§2). Stdout first counts the documents approved and current
   for everyone, then for each audience, because one total counted a restricted
   page as if it were public. It names every file written and the
   `build_id`; every document the public version does not hold, with the reason
   (draft, deprecated, withdrawn, its audience, or a date), twenty of a kind at
   most and the rest counted; each published address that is gone since the last
   committed lock ([moved pages](../moved-pages/spec.md) §4); each page that lock
   had for `public` and this build does not, which stays online until the site is
   published again and with assistants until the next refresh; and, while
   `instance.md` still carries the starter's own sentences, one notice that every
   surface repeats them. Without those sentences, a project with a site is told
   in one line that `site.url` is missing, because its sitemap is then published
   empty. A withdrawal that a mistyped name made empty is named with the commands
   that put it right (record spec §5). A withdrawn document is given that reason
   alone.
4. **Bundles** (`--bundles`, plan §4.2): for `public` and each registered
   audience X, an OKF bundle at `.ksor/out/bundles/<X>/` built for the viewer
   list `[public, X]` exactly: the admitted concepts (§2), companions beside
   their parents, indexes generated for the filtered tree, `okf_version` at
   the root, each file as published: the author's bytes less the notes and the
   private keys (record spec §4). No byte of a concept excluded for AUDIENCE —
   not a title, path, description, link target or asset (R5); the checker is
   what makes that byte-complete, because it refuses upstream any link,
   supersession pointer or companion body reaching a narrower audience
   (`ksor-link-widens`), so a body cannot name one. An exclusion for
   a LIFECYCLE or LEDGER reason is not byte-complete and is not meant to be:
   the body is not rewritten to hide it, so the excluded concept's path ships as a
   dangling link target, reported per bundle (below). Only an asset a held
   body references travels, or an image nothing published mentions would ship
   into every bundle. The admission is the lock's own `admitted` set
   (`admittedViewersOf`), never a second predicate. `.ksor/out/bundles/` is
   REPLACED on every `--bundles` run — a bundle for an audience the policy no
   longer registers must not sit beside the fresh ones — and a copy of the
   lock is written beside them so the output travels with its provenance. An
   audience identifier that cannot name a directory (`../x`, a leading `.` or
   `-`, or a TRAILING `.`, which Win32 path normalization strips — so
   `internal.` and `internal` are one directory there) is refused before
   anything is written
   (`ksor-audience-identifier-invalid`), as are two identifiers differing only
   in case (`ksor-audience-identifier-collides`) — two viewers and one
   directory on a case-insensitive filesystem. Both run on EVERY build, flag or
   not, because §2's `bundles[]` is written either way and a digest for a
   directory the tool refuses to write is provenance for something that cannot
   exist. A link from a held body to a concept the bundle excludes for a
   lifecycle or ledger reason dangles — the body is not rewritten —
   and stdout names it; a link that would widen audience never reaches here,
   because the checker refuses it (`ksor-link-widens`).

In every manager's scaffold the `build` script becomes `ksor build` followed
by the site build and `export-denylist` is removed (decision 25's
per-manager forms, `init/manager.ts`). `pnpm dev` keeps the staging path it
already has (`stage-knowledge.ts:712-716`): drafts admitted and marked, no
lock required, machine routes carrying `build_id: null` and
`unstamped: true`, lifecycle at now.

## 2 · `build.lock.json`

Committed (AGENTS.md vocabulary), root-level, outside `.ksor/`.

```json
{
  "format": 1,
  "build_id": "sha256:…",
  "ksor_version": "0.1.0",
  "okf": { "version": "0.2", "commit": "ad30107c…", "spec_sha256": "26aa5da0…" },
  "source_commit": "abc123…",
  "dirty": false,
  "as_of": "2026-08-25T12:00:00Z",
  "drafts": "hidden",
  "instance_sha256": "…",
  "policy_sha256": "…",
  "people_sha256": "…",
  "ledger_sha256": "…",
  "ledger_entries": [{ "id": "2026-08-01T00:00:00Z-a1b2c3", "digest": "…" }],
  "audiences": {
    "registry": ["internal"],
    "viewers": { "public": ["public"], "internal": ["public", "internal"] }
  },
  "documents": [
    {
      "path": "policies/purchase-approval.md",
      "sha256": "…",
      "status": "stable",
      "audience": ["public"],
      "admitted": ["public", "internal"]
    }
  ],
  "companions": [{ "path": "what-is-a-ksor.summary.md", "sha256": "…" }],
  "assets": [{ "path": "policies/diagram.png", "sha256": "…" }],
  "indexes": [{ "path": "index.md", "sha256": "…" }]
}
```

- `source_commit` is the last commit touching an input (`knowledge/`,
  `instance.md`, `.ksor/governance.yaml`, `.ksor/people.yaml`,
  `.ksor/takedowns.yaml`) — not HEAD, so committing the lock itself does not
  move it. `/health` names another one, the commit that was checked out when
  `ksor ingest` ran, which is how a monitor sees that publishing stopped; `null` when there is
  no commit yet or no repository at all. `dirty` is true when an input
  differs from that commit (an untracked input included), and always when
  there is no commit; a dirty lock still stamps, with `dirty` in every
  stamp, and `--strict` refuses it (`ksor-build-dirty`) — including the
  build's OWN output: an index this run would regenerate is uncommitted
  content, so `--strict` refuses before writing and a loose build stamps
  `dirty: true`. Outside a
  repository the committed lock is the only ledger baseline; inside one, a
  shallow clone is refused (`ksor-ledger-unverifiable`) unless
  `--allow-unverifiable-ledger` is explicit (record spec §5). A repository
  with NO COMMIT — which is what `ksor init` leaves behind — is neither:
  there is no history for a ledger id to have disappeared from, so its
  baseline is empty and verified and the build stamps `source_commit: null`,
  `dirty: true`.
- **The file is left alone when only the time is new.** With `--as-of` absent,
  if every other field is what the file on disk says, and no date has changed the
  badge of any page since its `as_of`, nothing is written: the older instant
  gives every reader the same answer, and git stays quiet. A new commit does
  change it (`source_commit`, `dirty`), so building, committing and building
  again records the commit once, and a commit of the lock alone changes nothing.
- `as_of` defaults to **now** and `--as-of` pins it. Every lifecycle
  evaluation in the site build and in bundles uses the lock's `as_of`;
  staleness therefore leaves the open web on the next build, and a scheduled
  rebuild is the operator's obligation (plan §5). `drafts` is `hidden` or
  `shown` (`KSOR_DRAFTS=show`, human surfaces only).
- `assets[]` is every non-markdown file of the bundle, by bytes — images, PDFs,
  anything the site copies. It is in the lock because the site PUBLISHES those
  bytes: without it, replacing a diagram after the lock was written changed what
  the site serves with no refusal anywhere, so "a projection only publishes what
  was checked" stopped at the markdown, on records where the substance is often
  in the diagram.
- `indexes[]` is every §8 `index.md` this build GENERATED, by the bytes it
  wrote — the only files under `knowledge/` the build authors rather than
  reads, and the surface an external reader parses to find anything at all.
  They belonged to no other section (`documents[]` is the concepts, and the
  checker skips `index.md`; `companions[]` is the attachment kinds;
  `assets[]` is the non-markdown), so the record of what was published stopped
  short of the file that lists what was published.
- `bundles[]` is one `{ viewer, sha256, files }` per canonical viewer, in the
  lock's viewer order, recorded on EVERY build and not only under `--bundles`:
  the digest is sha256 over the JSON of the bundle's sorted `[path, sha256]`
  pairs, stated this plainly so a recipient holding only the directory can
  recompute it and find the publication it came from. It is NOT in `build_id`,
  and for the same reason it is on every build — the bundles are a pure
  function of what the id already hashes (the documents, their `admitted`
  sets, the companions, the assets, the instance), so hashing them again could
  not move it, and the lock is the same lock whether or not the directories
  exist. A lock without the key is `ksor-lock-invalid` — refused, never read
  around (decision 28), and `ksor migrate` offers the deletion the refusal
  names, which is the migration decision 28 pairs a removal with.
- `build_id` = sha256 over everything a projection reads: the sorted
  `documents[]`, `companions[]`, `assets[]` and `indexes[]` `(path, sha256)` pairs, `instance_sha256`,
  `policy_sha256`, `people_sha256`, `ledger_sha256`, `ksor_version`, `drafts`, and each
  document's `admitted` list — the canonical viewers whose machine artefacts
  contain it at `as_of` (stable, effective, unexpired, not denied, audience
  overlapping). It excludes `as_of`, `source_commit` and `dirty` themselves.
  So **the same tree with the same toolchain yields the same `build_id`**
  unless `as_of` crosses an effectivity or staleness boundary, in which case
  a different admitted set gets a different id (R21). The product invariant's
  wording gains "+ same `as_of`" (plan §2.9).
- `ledger_entries` is one `(id, digest)` pair per ledger entry, sorted by id —
  maximal by construction, because a build that lost an id is refused — and one
  of the two baselines the ledger is judged against (record spec §5). The digest
  is over the entry's governing fields, not the file's bytes, so it is one of
  the two things that makes `ksor-ledger-amended` reachable: an id alone cannot
  tell a committed denial from the same id RETARGETED at another document.
  `ledger_sha256` hashes the file's bytes, or the empty string when no ledger
  exists. `people_sha256` hashes `.ksor/people.yaml` the same way. _2026-09-01:
  the phone book was not hashed at all. The site prints what it maps in PLACE
  of the stored actor on every Owner, Approved, Withdrawn and Trust row, so
  editing it republished a different approver while `pnpm check` stayed green,
  `build.lock.json` stayed byte-identical, and the `/md/` twin of the same
  `build_id` still named the actor as stored — the two surfaces of one build
  disagreeing about who approved a document. It was excluded so that correcting
  a name would not refuse the next site build; that is the trade critical rule 1
  forbids, and refusing until `ksor build` is re-run is the correct behaviour._
  `as_of` is written with millisecond precision (`…T12:00:00.000Z`).

Two identities, never confused in prose: `build_id` is what R14 stamps and
what connects every projection of one publication (KSP-001's "Generation",
renamed "Publication" in draft 10); `generation` remains the kernel's
monotonic counter that a citation pins. `ksor ingest` runs the record
checker, refuses `ksor-lock-missing` / `ksor-lock-stale` (ANY digest the lock
records disagrees with the tree — the four file lists and the instance, policy
and ledger digests, not the documents alone), and records `build_id` on the run
it publishes;
the door evaluates lifecycle at request time.

## 3 · What the site does with it

Staging runs for **every** build — the level-0 fast path that served
`knowledge/` unstaged (`stage-knowledge.ts:699-710`) is removed, because no
record is now safe to serve raw. A build and a dev server load the site's
configuration in several processes, and one stages at a time. One that waited
takes the stage just finished when no file of the record, of its governance or
of the lock has changed since (path, size, inode, date and change time) and the
viewer is the same; otherwise it stages again. Every writing of the stage gets a
mark of its own, and a build must end with the mark it began with: if a preview
or another build wrote there meanwhile, it refuses (`ksor-stage-changed`) and
removes what it made. The agent server reads no stage, so it has no such state.
`KSOR_AUDIENCE` is a comma list, validated
against the lock's registry (`ksor-viewer-unregistered`) and required to
include `public` (`ksor-viewer-omits-public`; unset means `[public]`). For
the configured viewer list: stage the admitted concepts and their companions
at the lock's `as_of`; **regenerate** each directory's `index.md` from the
staged tree with the same generator — never copy the committed one — and
give a directory with no admitted concept no entry in its parent; exclude
`**/index.md` from the docs collection (the folder page component renders it;
no `llms.txt` line, no twin except the record-root `/md/index.md`); read
denials from `.ksor/takedowns.yaml` in ledger order. Human and machine
surfaces admit by the record spec's §2.5 table; `KSOR_DRAFTS=show` admits
drafts to human surfaces only. A `shown` build, and a build for more readers than
`public`, carry `<meta name="robots" content="noindex">`; the second also has
`Disallow: /` in `robots.txt` and an empty sitemap. Every page whose twin exists
carries `rel="alternate" type="text/markdown"`; every page carries
`rel="describedby"`. `llms.txt`, `llms-full.txt`, every twin and
`/.well-known/mcp/server.json` carry `build_id`, `source_commit` (with
`dirty` when set) and `ksor_version` (R14); `server.json` keeps its own
`version`, which is the record's. The site build refuses without a fresh
lock (`ksor-lock-missing`, `ksor-lock-stale`) outside development.
**Fresh covers the CONTROL files, not only the documents**: `instance.md`,
`.ksor/governance.yaml`, `.ksor/people.yaml` and `.ksor/takedowns.yaml` are
hashed against `instance_sha256`, `policy_sha256`, `people_sha256` and
`ledger_sha256`, every asset against
`assets[]`, every COMMITTED `index.md` against `indexes[]` — the same four
lists `ksor ingest` compares, so the two surfaces refuse the same tree — and
the lock's
`ledger_entries` are passed to the checker as a `ksor-ledger-amended`
baseline. The index comparison is against the committed bytes, never against
the per-viewer set the stage regenerates: the lock records the WHOLE record's
indexes, so a restricted build's shorter index is correct and must not refuse. Without that, a takedown was lifted by deleting four lines and the
committed lock still validated (reproduced 2026-08-25) — a freshness claim
that cannot see the ledger is not a freshness claim. The site reads GIT
HISTORY as the second baseline, exactly as the emitted checker does (record
spec §5): the lock is hand-editable and travels in the same change as the
ledger, so on its own it cannot see an entry DELETED — recomputing
`ledger_sha256` and emptying `ledger_entries` made the two agree about a
denial that was gone, and the denied document staged again (reproduced
2026-08-25). On a shallow clone the site reads the commits it holds and prints a
note of what it compared with, which is no refusal and carries no slug: `ksor
build` refuses that state unless `--allow-unverifiable-ledger` is explicit, so a
person has already said to go on. The drafts switch must
agree in BOTH directions: a `drafts: shown` lock refuses a build that did not
ask for drafts, because one preview lock accidentally committed would
otherwise publish every draft on every later production deploy. `as_of` and
`ksor_version` are VALIDATED, not merely non-empty — an `as_of` that does not
parse made every lifecycle comparison false (fail-open on both sides), and a
`ksor_version` the site cannot compare slipped past the outdated gate and was
stamped verbatim into every machine artefact. The site
refuses `ksor-site-outdated` when the lock's `ksor_version` is newer than
the site's stamped rule-module version — the adopter-owned site is upgraded
by `ksor migrate --write-site`, which merges what ksor changed into it
(decision 4). The same command replaces a file outside the site when it is byte
for byte what an earlier ksor wrote for this project, and names every other one
it leaves, with the reason: the owner changed it, has none, or the new one would
start to act by itself (`.mcp.json`, and a file in `.github/` that differs in more
than its comments).

Inside the site it asks rather than leaves something that does not work: a file
where both sides changed the same lines, and a file that a clean merge gave the
same name twice, both end in `ksor-site-conflicts`. A version the owner raised
past ksor's stays. Where the site has sign-in routes of its own, ksor's sign-in
files are left out and named. Carried pages that exchange messages with the site
are named, because no build notices when that stops (decision 41). So are the
owner's scripts and workflows that look for `ksor-generated-stale` and not for
`ksor-approval-outdated`, both copies of the checker program, and, with the command
that shows ksor's change to each, the files the owner deleted or moved. The dry run
prints the lines that changed, and three around them, whatever the length of a file.

Asset staging resolves relative and bundle-absolute links through the record
checker's resolver, including percent-encoded paths and fragments. Encoded
links do not bypass document, companion, audience, or path-containment rules.

## 4 · Acceptance

1. `ksor build` on the emitted starter after its first commit: exit `0`;
   every directory has an `index.md` matching the golden; the root carries
   `okf_version`; a second run writes nothing; with `--as-of` repeated,
   byte-identical. All five documents are
   `stable` and `admitted: ["public"]` — the emitted starter PUBLISHES, so the
   run reports `5 approved and current for everyone` (init spec, `knowledge/` row,
   2026-08-25 owner decision). The all-draft record is still a state this spec
   requires to build, and acceptance 4's last clause is where it is asserted.
2. Editing one document's `description` and rebuilding changes exactly that
   file's index entry, its hash, and `build_id`. Appending a ledger entry
   changes `build_id`. Moving `--as-of` across a concept's `effective_from`
   changes `build_id`; within the same admitted set it does not. Committing
   the lock does not change `source_commit`.
3. A record with a checker refusal: exit `1`, first stderr line is the slug,
   no index and no lock written; a stale index alone is never a refusal
   here; a dirty input is refused only under `--strict`, and a stale
   COMMITTED index is one — `--strict` refuses it and a loose build that
   rewrites it stamps `dirty: true`. A stable body edited under an unmoved
   or BACKDATED `generated.at` is `ksor-generated-stale` — uncommitted, or
   committed without a bump and built on a clean tree — naming the commit
   whose body differs and the stamp, with a bump alone then refused
   `ksor-generated-after-approval` and bump plus re-approval building; a new title, a new description or more readers under the old
   approval is `ksor-approval-outdated`, uncommitted or committed, a revert to
   the title of an older approval included, and a new approval alone builds;
   taking back a title that nobody approved builds as well; fewer readers,
   another frontmatter key, a concept stable for the first time and a renamed
   one are not refused; a body committed only in a hand-resolved MERGE — in
   neither parent — is compared too, and the merge is the commit named; a record below its repository root is read at its
   own path; a repository with no commit builds and prints `change-control:
not checked`, a shallow clone under `--allow-unverifiable-ledger` prints
   how many versions it read.
4. After a `[public]` site build: `llms.txt`, `llms-full.txt`, `/md/index.md`
   and `server.json` carry the lock's stamps; no draft appears in any page,
   sidebar entry, search entry or machine artefact; `out/` contains no byte
   of an `[internal]` concept's title, path or description; a `deprecated`
   concept's page names its successor and is absent from `llms.txt`; a
   not-yet-effective and a stale stable concept render with their badges and
   are absent from `llms.txt`; a level-0 record with one draft and a
   committed index builds `out/` with no byte of the draft's title — a record
   nobody has approved is not a refusal, which is where an owner lands after
   replacing the samples with their own first documents.
5. The three manager scaffolds' `build` scripts run `ksor build` and no
   `export-denylist`, walked per manager as today; a site build without a
   lock, or with a stale one, refuses outside development.
6. (plan §4.2) The `public` bundle of a record with one `[internal]` concept
   contains no byte of it, read back by a bare OKF parser; the `internal`
   bundle contains both.

## 5 · Status against acceptance (2026-09-02)

Walked against the built CLI at this date. `ksor build --help` prints the §1
contract; on `workbench/example-corpus` the lock carries exactly the §2 keys
(`format` 1, `okf.commit` `ad30107c…`, `spec_sha256` `26aa5da0…`). Acceptance
1–5 are asserted by `packages/ksor/src/build.integration.test.ts`,
`site-staging.integration.test.ts` and the per-manager scaffold walks. **6
does not hold**: `ksor build --bundles` prints `designed but not implemented
in 0.0.58` and exits `2`, as §1 says — the bundles clause is the line that
keeps this spec a draft, and it flips when `--bundles` lands with its test.

## 6 · Out of scope

SLSA/Sigstore attestation of the lock (P-Verified). Running the site build
itself. Import. A REST surface. `log.md`.
