---
status: draft
date: 2026-12-23
claim: the record is where the official version lives, so a wrong version that went out can be taken back at once, by a named person, without giving anybody a document they had lost
---

# `ksor rollback`

```
ksor rollback --instance <path> [--apply --actor <actor>]
```

Without `--apply` it prints the two generations, when the older one was built
and from which commit, the documents readers would get back and lose, and those
whose text would go back to an older version. It
changes nothing and exits 0. "Readers get" means what the door serves: `stable`
and not withdrawn. When the older generation was published by a ksor that still
served editors' notes, it says how many documents hold them. That is a notice
and never a refusal: a wrong page out now is worse than an old comment. It also
names each page that would be served with a review by somebody the current
version's policy does not name (decision 51), and who, because the page goes
back to the trust tier that review gave it. That is a notice too.

With `--apply` it moves the active pointer to the previous generation in one
transaction and writes a `generation_activated` row carrying the actor and
`{ rolled_back: true, from }`.

## Refusals (exit 1, nothing changed)

| slug                         | when                                                           |
| ---------------------------- | -------------------------------------------------------------- |
| `bad-args`                   | `--apply` without `--actor`, or an actor that is not one       |
| `ksor-rollback-unauthorised` | an actor the policy does not name (below)                      |
| `ksor-rollback-nothing`      | nothing published, one generation only, or already rolled back |
| `ksor-rollback-widens`       | a document would reach readers the current one excludes        |
| `ksor-rollback-exposes`      | the older one holds a frontmatter key since made private       |
| `ksor-rolled-back`           | `ksor ingest` of the build or the commit that was rolled back  |

The policy is `.ksor/governance.yaml` of the checkout the command runs in, read
before the database. A rollback changes every page at once, so it takes somebody
who may act on any page: one of `takedown_authorities`, or an approver of the
whole record. An approver of one folder is refused.

`ksor-rollback-widens` also covers a page that was MOVED and narrowed. Its id
is new, so the page is followed by `ksor.moved_from` and, where nothing
declares the move, by its text: a document of the older generation is refused
when the page it is now has a narrower audience or was withdrawn, unless the
words are still served to everyone the older one admitted. That holds when
another page has the old address by now. It names the old address and the new
one. A page moved twice whose `moved_from` still names only the first address is
followed too: both generations say who was at that address. The refusal also
covers a text that was withdrawn, then replaced, and its denial lifted, at its
own address or at the one the page moved to: the lift was for the text that took
its place, and only the older generation holds the one that was withdrawn. What
counts is whether the older generation was published with that lift in its
ledger, not the date written on it. It does not cover one still served, which the
lift was for. What it cannot catch is a page that was
moved without `moved_from`, narrowed AND edited, because then nothing says the
two are one page.

The door's own governance checks also run on the older generation first, so a
rollback cannot select one `ksor serve` would refuse to start on. A publish that
lands between the plan and the act refuses the act.

## Acceptance

`packages/content/src/rollback.db.test.ts`, through the commands against
Postgres: the plan, the actor, the audit row, one step only, the hold surviving
`gc` and a date-only change of `build_id`, release by a correction and by
`--republish`, the refusals to show readers something they had lost, a moved page
among them, the count of documents that hold notes, and the reviews by somebody
no longer named. Who may act:
`ingest/rollback.test.ts`.

## Out of scope

- The website. It is built from git and follows `git revert`.
- Choosing any older generation. One step is what `gc` guarantees is there.
- Rolling back a takedown. That is `ksor takedown --revoke`.
