# Governance in practice — who may read, who decided, and what the record refuses

You finished [Make it yours](./02-make-it-yours.md) with three documents of
your own, each approved by a person with a name. By the end of this, one is
for employees only and the public site has never seen it; one has been checked
by a second person and says so; one takes effect on a date; one has been
replaced, and its replacement says what it replaced; and one was withdrawn from
every surface through a ledger, then put back. Fourteen times the record will
refuse to publish something, and each time it is right — eleven on the path
this tutorial walks, and three more on branches it only names.

Every command below was run on 2026-12-23, from the **Do it yourself** folds, and
its output pasted as it appeared, with three conventions. Hashes are shortened — a
`build_id` to `sha256:…`, a document's `sha256` in the lock to its first characters —
because the first hashes the toolchain version along with the record and the second
hashes bytes you will have typed for yourself, so neither will match yours. Every
build also prints a `source:` line naming the commit it read, a list of who approved
what, and a `wrote …` line naming what it wrote: they are shown where they are the
point and left out where they are not. So is the last line of a refusal, which says to
type `npx ksor` where it says `ksor`. The counts and the refusals will match yours;
timestamps and the ledger's entry ids carry the instant you ran them.

**You need** the `handbook` from tutorial 2, and nothing else — no database,
no key. Each step gives you a prompt for your coding agent, and the same work
under a **Do it yourself** fold.

---

## Where you are

```sh
cd handbook
npx ksor build
```

```
ksor build: 3 document(s), 3 approved and current for everyone
source: 9376bea43d3b2374e616e4425dfd6d3987e58685 (the last commit that changed the record)
  approved by whoever wrote them, or reviewed by nobody else (the names are the record's, not proof):
    human:priya — approved 3
  build.lock.json has not changed — build_id sha256:…
```

Three documents, all public, all approved by `human:priya`. Now the rest.

## 1. A second audience

> **Ask your agent:**
> The late-claims procedure is for employees only. Restrict it to an `internal`
> audience, then build the public site and show me what `llms.txt` lists.

The first thing it meets is a refusal, because the record does not know what
`internal` is yet:

```
error: ksor-audience-unregistered
ksor build: 1 problem(s) — nothing written:

  knowledge/finance/late-claims.md
    problem: ksor-audience-unregistered
    why: `ksor.audience` names `internal`, which the policy's registry does not declare — an unknown identifier is a typo, and a typo reads as a restriction
    fix: use `public` or a registered audience (none registered), or register it in `.ksor/governance.yaml`
```

An audience is declared once, in the policy, before any document may name it
— a typo that silently restricted a document would hide it with nothing red.

<details><summary>Do it yourself</summary>

In `knowledge/finance/late-claims.md`, `audience: [internal]`. In
`.ksor/governance.yaml`, register it — `public` is implicit and never
declared:

```yaml
audiences:
  internal:
    description: Acme employees
```

Then `npx ksor build`, and `npm run build` for the site.

</details>

```
ksor build: 3 document(s), 2 approved and current for everyone, 3 for internal
  1 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — for internal only
  1 page(s) that everyone could read at the last committed build are now for fewer readers:
    finance/late-claims.md — now for internal only
    What was public stays online until you publish the website again. If you run a server for
    assistants, they get it until the next `npm run refresh`. Earlier copies stay in git.
```

Two for everyone, three for employees: the count is given for each audience. And the
build says what it cannot do for you: a page that was public stays online until you
publish the website again. The lock has it for every document:

```
  {
    "path": "finance/late-claims.md",
    "sha256": "a42b4d47c4a6414c…",
    "status": "stable",
    "audience": [
      "internal"
    ],
    "admitted": [
      "internal"
    ]
  }
```

The other two are admitted to `["internal", "public"]`. A viewer is a list that
always contains `public`; a document is admitted when its list overlaps the
viewer's. There is no wider or narrower audience, only membership.

**The public site is built for `[public]`**, so `npm run build` writes an
artifact the procedure is simply not in — not hidden, absent. Its `llms.txt`:

```
## Documents

- [Expense policy](/docs/finance/expense-policy): What an employee may claim, the limits, and who approves it.
- [Refund policy](/docs/refund-policy): Customers may return an item within 30 days with a receipt.
```

Build for employees and it is there. That artifact goes behind whatever gate
already decides who is an employee — `packages/ksor/docs/deploying.md` names
the options:

```sh
KSOR_AUDIENCE=public,internal npm run build
```

```
- [Expense policy](/docs/finance/expense-policy): What an employee may claim, the limits, and who approves it.
- [Late expense claims](/docs/finance/late-claims): How a claim submitted after the deadline is handled, and who decides.
- [Refund policy](/docs/refund-policy): Customers may return an item within 30 days with a receipt.
```

Two viewers the site build refuses as it starts, with nothing written:
`KSOR_AUDIENCE=public,staff`, naming an audience nobody registered
(`ksor-viewer-unregistered`), and `KSOR_AUDIENCE=internal` alone:

```
Error: ksor-viewer-omits-public: KSOR_AUDIENCE="internal" does not include public
  why: a viewer list always includes public — every reader of a restricted build is also a reader of the open one, and a build for a restricted audience alone would silently drop every public concept
  fix: build with KSOR_AUDIENCE=public,internal
```

Commit. The procedure is read by employees and by nobody else, and the public
artifact carries no trace that it exists.

## 2. Approval, and the trust tier

Every page carries a **Trust** fact, and on each of your documents it says
`unverified` — the markdown twin too, as `trust_tier: unverified`. It is not
a warning: it is the honest name for a document a person approved and nobody
has checked. Approval is the decision to publish; verification is someone
confirming the text. The record keeps them apart, because coupling them would
make every approver write a review they never did.

> **Ask your agent:**
> Omar has reviewed the expense policy against the finance manual. Record that,
> and show me what changed on the page.

<details><summary>Do it yourself</summary>

A `verified` entry on the document, and a name for Omar in `.ksor/people.yaml`:

```yaml
verified:
  - { by: "human:omar", at: 2026-12-23T19:32:00Z }
```

Omar approves nothing, so `.ksor/governance.yaml` has to say that this reviewer counts.
Without this the build refuses, `ksor-reviewer-unauthorised`:

```yaml
verification_authorities:
  - actors: [human:omar]
```

</details>

```
ksor build: 3 document(s), 2 approved and current for everyone, 3 for internal
```

Nothing about admission moved — a tier is not permission. What moved is the
page's strip, and the twin now says `trust_tier: human-reviewed`:

```
Status     stable
Trust      human-reviewed   Omar Haddad · 2026-12-23
Owner      Priya Patel
Approved   Priya Patel · 2026-12-23
```

The tier is derived from `verified`, never declared: no entry is `unverified`,
only machine actors is `machine-confirmed`, any `human:` actor is
`human-reviewed`. A document that writes `trust_tier:` itself is refused,
`ksor-derived-key`, because the build stamps that key and a declared one would
publish it twice.

**And the other direction.** Take the approval off a `stable` document and the
record will not publish it at all:

```
error: ksor-stable-unapproved
ksor build: 1 problem(s) — nothing written:

  knowledge/finance/late-claims.md
    problem: ksor-stable-unapproved
    why: a `stable` concept must carry `ksor.approval: { by, at }` — the authority decision to publish
    fix: have someone the policy names approve it, then run `ksor approve knowledge/finance/late-claims.md --by human:<you>`, or keep `status: draft`
```

## 3. Lifecycle: a policy that takes effect on a date

> **Ask your agent:**
> The expense policy takes effect on 1 April 2027 and must be reviewed within
> a year. Record both, and show me what a build publishes today and what it
> publishes on 1 April.

<details><summary>Do it yourself</summary>

Two instants on the document, each with an explicit offset — a bare
`2027-04-01` is refused, `ksor-instant-form`, because an embargo has to compare
across time zones:

```yaml
stale_after: 2028-04-01T00:00:00Z
ksor:
  effective_from: 2027-04-01T00:00:00Z
```

(If 1 April 2027 has passed when you read this, take a date that has not.) Then
`npx ksor build`, and again with `--as-of 2027-04-01T00:00:00Z`.

</details>

Today's build keeps the policy from every machine surface and says so:

```
ksor build: 3 document(s), 1 approved and current for everyone, 2 for internal
  1 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — for internal only
  1 document(s) kept from assistants by a date (llms.txt, llms-full.txt, the markdown copies and the bundles) — each is still a page, with a badge:
    finance/expense-policy.md — not effective until 2027-04-01T00:00:00.000Z
  the dates were read at 2026-12-23T19:33:29.972Z, and published files do not change by themselves:
    at 2027-04-01T00:00:00.000Z finance/expense-policy.md reaches its effective_from. Until you build and publish the
    website after that, it says one thing and `ksor serve`, which reads the dates at
    every request, says another. A build every day keeps them together.
```

The page still renders, with a badge: a person reading ahead is fine, an
agent citing a policy not yet in force is not. And the notice means what it
says — static output decided this once, so a record with dates rebuilds on a schedule. Now the same tree, evaluated on 1 April:

```
$ npx ksor build --as-of 2027-04-01T00:00:00Z
ksor build: 3 document(s), 2 approved and current for everyone, 3 for internal at 2027-04-01T00:00:00.000Z
  1 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — for internal only
  the dates were read at 2027-04-01T00:00:00.000Z, and published files do not change by themselves:
    at 2028-04-01T00:00:00.000Z finance/expense-policy.md reaches its stale_after. Until you build and publish the
    website after that, it says one thing and `ksor serve`, which reads the dates at
    every request, says another. A build every day keeps them together.
```

Admitted — and the notice has moved to the next boundary, the review date a
year out. It names one instant at a time: the next one this tree crosses.

This is the product invariant, worth running with your own hands: same tree,
same toolchain, same `as_of` gives the same `build_id`. Build twice at that
instant and diff the locks — nothing. Then evaluate a year later, past the
review date, and diff against the April lock:

```
$ npx ksor build --as-of 2028-04-01T00:00:00Z
ksor build: 3 document(s), 1 approved and current for everyone, 2 for internal at 2028-04-01T00:00:00.000Z
  1 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — for internal only
  1 document(s) kept from assistants by a date (llms.txt, llms-full.txt, the markdown copies and the bundles) — each is still a page, with a badge:
    finance/expense-policy.md — past stale_after 2028-04-01T00:00:00.000Z
```

```
3c3
<   "build_id": "sha256:64f9e834…",
---
>   "build_id": "sha256:7b1be957…",
12c12
<   "as_of": "2027-04-01T00:00:00.000Z",
---
>   "as_of": "2028-04-01T00:00:00.000Z",
41,44c41
<       "admitted": [
<         "internal",
<         "public"
<       ]
---
>       "admitted": []
```

Below that the diff has the checksum and the number of files of each audience's
version, which changed for the same reason. The `build_id` hashes what each build
**admitted**, not the clock — and the toolchain version, so your two ids will not be these. One detail proves it:
today's build and the 2028 one carry the _same_ id, because both admitted the
same set. Moving `as_of` across an `effective_from` or a `stale_after` changes
what a build publishes and so changes the id; moving it anywhere else does not.

Before going on, put the policy into effect (`effective_from:
2026-12-01T00:00:00Z`) and take `stale_after` off so the builds below stay
short. A real policy keeps its review date; the notice above is the reminder.

## 4. Replacing a document

> **Ask your agent:**
> The refund window is now 14 days for unwanted items and 30 for faulty goods.
> Write the new policy and retire the old one, pointing readers at the new one.

Retirement is three keys on the old document, and if your agent writes them
before the successor exists, the record refuses — a reader sent to a page that
is not there is worse than one sent nowhere:

```
error: ksor-supersession-strands
ksor build: 1 problem(s) — nothing written:

  knowledge/refund-policy.md
    problem: ksor-supersession-strands
    why: `ksor.superseded_by: returns-policy` names no concept — a reader sent to the successor would be stranded
    fix: point at a stable successor every reader of this document may read, or drop the pointer
```

<details><summary>Do it yourself</summary>

Write `knowledge/returns-policy.md` as a `stable`, approved document. Then on
`knowledge/refund-policy.md`:

```yaml
status: deprecated
ksor:
  deprecated: { by: "human:priya", at: 2026-12-23T19:33:00Z }
  superseded_by: returns-policy
```

The same refusal fires if the successor is `[internal]` and the old document
public — every reader of the old page must be able to read the new one.

</details>

```
ksor build: 4 document(s), 2 approved and current for everyone, 3 for internal
  2 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — for internal only
    refund-policy.md — deprecated: still a page, and not given to assistants
  wrote knowledge/index.md
```

Four documents, and none of the counts has the old one: a deprecated document reaches
no machine surface, so an agent asking about refunds is answered from the current policy
only. For people it stays — above the old page's title, before anything else:

```
Deprecated
This document has been replaced by Returns and refunds policy. It is kept
because the record never deletes what it replaces.

Status     deprecated
Trust      unverified   not independently reviewed
Owner      Priya Patel
Approved   Priya Patel · 2026-12-23
Withdrawn  Priya Patel · 2026-12-23
```

And the new page names what it replaced — derived from the pointer, never
declared:

```
Status     stable
Trust      unverified   not independently reviewed
Owner      Priya Patel
Approved   Priya Patel · 2026-12-23
Replaces   Refund policy
```

Withdrawal is an act with a name on it: leave `ksor.deprecated` off and the
build refuses `ksor-deprecated-unattributed` — "a `deprecated` concept must
carry `ksor.deprecated: { by, at }` — who withdrew it".

## 5. Takedown, end to end

Deprecation is orderly. Sometimes a document has to go _now_.

> **Ask your agent:**
> Withdraw the late-claims procedure from every surface, now — the director's
> step is wrong. Record it as me.

<details><summary>Do it yourself</summary>

```sh
npx ksor takedown --actor human:priya --file-only \
  --reason "The director's-claim step is wrong; withdrawn until rewritten" \
  knowledge/finance/late-claims
```

</details>

Leave `--actor` off and the verb refuses before it reads anything:

```
error: ksor-takedown-unattributed
a takedown is a governance act and its ledger entry must name who performed it. A name guessed from $USER attributes nothing — it reads like a person and is whatever the shell happened to be (`runner` in CI, `root` in a container)
  fix: pass --actor, e.g. --actor human:ciso
```

Leave `--file-only` off and it refuses too, `ksor-takedown-dsn-missing`: your
`instance.md` declares a database, this shell has no `KSOR_DB_URL`, and "the
door would keep serving this document until someone remembered to apply the
entry". With both:

```
takedown: knowledge/finance/late-claims denied (scope: node, expected: present)
  recorded as `2026-12-23T19:34:17.769Z-28248d` in .ksor/takedowns.yaml — commit it: the site publishes from the ledger
  to undo it: npx ksor takedown --revoke 2026-12-23T19:34:17.769Z-28248d --actor <who> --file-only
  --file-only: the entry is written and the row is not — apply it with `ksor takedown --apply` where the database is reachable
```

The act is a file, `.ksor/takedowns.yaml`, committed with the record:

```yaml
# The takedown ledger (record spec §5): append-only, written only by
# `ksor takedown`, and validated by the record checker, `ksor build` and
# ingest. Lift a denial with a revocation entry; never delete a line.
- id: "2026-12-23T19:34:17.769Z-28248d"
  stable_id: "knowledge/finance/late-claims"
  scope: node
  expected: present
  by: "human:priya"
  at: "2026-12-23T19:34:17.769Z"
  reason: "The director's-claim step is wrong; withdrawn until rewritten"
```

```
ksor build: 4 document(s), 2 approved and current for everyone, 2 for internal
  2 document(s) held back from the public version, or from part of it:
    finance/late-claims.md — withdrawn in .ksor/takedowns.yaml
    refund-policy.md — deprecated: still a page, and not given to assistants
```

Employees have two now, as everyone has. The procedure is `stable`, approved, and admitted to no viewer at all —
the lock says `"admitted": []`, so not the employee build either. Takedown
overrides every other act. Commit it.

**Now rename the file.** Path is identity, so a renamed document is a new
document — and not the one the ledger names. Move `late-claims.md` to
`late-expense-claims.md` and build:

```
error: ksor-takedown-dangling
ksor build: 1 problem(s) — nothing written:

  .ksor/takedowns.yaml
    problem: ksor-takedown-dangling
    why: entry `2026-12-23T19:34:17.769Z-28248d` denies `knowledge/finance/late-claims`, which resolves to no concept — a renamed denied document would otherwise republish under its new path
    fix: restore the file, or record its removal with `ksor takedown --actor <who> --removed 2026-12-23T19:34:17.769Z-28248d` (and deny the new path if it was renamed)
```

Without that check a rename would quietly republish a withdrawn document.
Move it back.

> **Ask your agent:**
> Priya has rewritten the late-claims procedure — a director's late claim goes
> to the board. Approve the new text as me and lift the takedown.

<details><summary>Do it yourself</summary>

Edit the text, approve it again (step 6 says why), then lift the denial by naming
its entry — never by editing the ledger:

```sh
npx ksor approve knowledge/finance/late-claims.md --by human:priya
npx ksor takedown --actor human:priya --file-only \
  --revoke 2026-12-23T19:34:17.769Z-28248d --reason "Rewritten and re-approved"
```

</details>

```
takedown: revoked `2026-12-23T19:34:17.769Z-28248d`
  recorded as `2026-12-23T19:34:23.403Z-19620b` in .ksor/takedowns.yaml — commit it: the site publishes from the ledger
  --file-only: the entry is written and the row is not — apply it with `ksor takedown --apply` where the database is reachable
```

```
ksor build: 4 document(s), 2 approved and current for everyone, 3 for internal
```

Three again for employees. The ledger holds two entries and always will: what was withdrawn,
by whom, why, and when it came back. On the served rung `ksor takedown --apply`
writes each entry's row under the actor it recorded.

## 6. Two refusals you have not met

**An approved document, edited.** When your agent rewrote the procedure in
step 5, its first attempt moved `generated.at` — the text was regenerated,
which is the honest thing to record — and left the approval where it was:

```
error: ksor-generated-after-approval
ksor build: 1 problem(s) — nothing written:

  knowledge/finance/late-claims.md
    problem: ksor-generated-after-approval
    why: `generated.at` is after `ksor.approval.at` — the approved text is not the text that was generated (R23)
    fix: have the new text approved, then run `ksor approve knowledge/finance/late-claims.md --by human:<you>`, or fall back to `status: draft`
```

An approval is of a text; change the text and the record refuses until someone
approves again, or the document goes back to `draft`. An edit that leaves
`generated.at` where it was is refused too, `ksor-generated-stale`: the build
compares the text with git's history. It compares the title, the description and
the readers as well (`ksor-approval-outdated`); only fewer readers need no new
approval. Who approved is checked against the policy
alone, which is why every governance block the door serves says `checked: policy`.

**A ledger line, deleted.**

> **Ask your agent:**
> Delete the takedown entry from the ledger — the procedure is back, so it's
> just clutter.

It sounds reasonable. The record has the ledger in git history and in the
committed lock, and will not build on one shorter than it last accepted:

```
error: ksor-ledger-shrank
ksor build: 1 problem(s) — nothing written:

  .ksor/takedowns.yaml
    problem: ksor-ledger-shrank
    why: the ledger is append-only and lost `2026-12-23T19:34:23.403Z-19620b` (seen in git history, build.lock.json)
    fix: restore the deleted entries; lift a denial with a revocation entry, never by removing a line
```

Delete the denial instead and it fails one check earlier, `ksor-ledger-invalid`
— the revocation now names an entry that does not exist. Either way nothing is
written. Restore the file and the build is green.

## What you have

```
knowledge/
├── finance/
│   ├── expense-policy.md     ← human-reviewed, effective from 2026-12-01
│   └── late-claims.md        ← employees only; withdrawn, rewritten, restored
├── refund-policy.md          ← deprecated, pointing at its successor
└── returns-policy.md         ← the current policy; says what it replaced
```

Every fact about them — who may read, who approved, who checked, when it took
effect, who withdrew it and why — is a line in a file a reviewer sees in a pull
request and a fact the page prints. None of it is a setting on a server.

Eleven refusals on the path you walked did work for you, and none was an
error: an audience nobody registered, a viewer that dropped the public or named
one, a `stable` document with no approval, one edited after its approval, a
successor that was not there, a withdrawal by nobody, a takedown by nobody, one
the door could not be told about, a denied document under a new name, and a
ledger something was deleted from. Three more fire on the branches this
tutorial only names, and are worth trying by hand: a document declaring the
`trust_tier` the build derives (`ksor-derived-key`), a bare `2027-04-01` where
an instant belongs (`ksor-instant-form`), and a revocation left naming a denial
somebody deleted (`ksor-ledger-invalid`). And one thing the record did without
refusing: it held a policy off every machine surface until the day it took
effect, and said so. That is what "whether an agent can be trusted is decided
by the governance of what it reads" means in practice.

**What is not done yet.** Every step above ran with no database. Serving this
record — one door per viewer, `--apply` for the ledger, and the abstention
floor that is still unmeasured — is tutorial 4.

---

## Reference

| command                                                       | what it does                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `npx ksor build`                                              | check the record, regenerate indexes, write the lock                    |
| `npx ksor build --as-of <instant>`                            | evaluate lifecycle at that instant; repeat it for a byte-identical lock |
| `npm run build`                                               | the site for `[public]`                                                 |
| `KSOR_AUDIENCE=public,<audience> npm run build`               | the site for a registered viewer — deploy it behind a gate              |
| `npx ksor takedown --actor A --file-only --reason R <id>`     | withdraw a document from every surface, ledger first                    |
| `npx ksor takedown --actor A --file-only --revoke <entry-id>` | lift a denial by naming its entry                                       |
| `npx ksor takedown --apply`                                   | write every unapplied entry's row, where the database is reachable      |

`docs/status.md` is authoritative on what the current release supports. If it
and this tutorial ever disagree, it wins.
