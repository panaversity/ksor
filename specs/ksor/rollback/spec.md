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
and never a refusal: a wrong page out now is worse than an old comment.

With `--apply` it moves the active pointer to the previous generation in one
transaction and writes a `generation_activated` row carrying the actor and
`{ rolled_back: true, from }`.

## Refusals (exit 1, nothing changed)

| slug                    | when                                                            |
| ----------------------- | --------------------------------------------------------------- |
| `bad-args`              | `--apply` without `--actor`, or an actor that is not one        |
| `ksor-rollback-nothing` | nothing published, one generation only, or already rolled back  |
| `ksor-rollback-widens`  | a document in both would reach readers the current one excludes |
| `ksor-rollback-exposes` | the older one holds a frontmatter key since made private        |
| `ksor-rolled-back`      | `ksor ingest` of the build or the commit that was rolled back   |

`ksor-rollback-widens` also covers a page that was MOVED, then narrowed or
withdrawn. Its id is new, so the text is compared: a document the older
generation serves is refused when a current one has the same words and a narrower
audience, or was withdrawn, unless the words are still served to everyone the
older one admitted. That holds too when another page has the old address now. It
names the old address and the new one. What it cannot catch is a page that was
moved AND edited, because then nothing says the two are one page.

The door's own governance checks also run on the older generation first, so a
rollback cannot select one `ksor serve` would refuse to start on. A publish that
lands between the plan and the act refuses the act.

## Acceptance

`packages/content/src/rollback.db.test.ts`, through the commands against
Postgres: the plan, the actor, the audit row, one step only, the hold surviving
`gc` and a date-only change of `build_id`, release by a correction and by
`--republish`, the refusals to show readers something they had lost, a moved page
among them, and the count of documents that hold notes.

## Out of scope

- The website. It is built from git and follows `git revert`.
- Choosing any older generation. One step is what `gc` guarantees is there.
- Rolling back a takedown. That is `ksor takedown --revoke`.
