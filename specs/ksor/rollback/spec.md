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
and from which commit, and the documents readers would get back and lose. It
changes nothing and exits 0. "Readers get" means what the door serves: `stable`
and not withdrawn.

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

The door's own governance checks also run on the older generation first, so a
rollback cannot select one `ksor serve` would refuse to start on. A publish that
lands between the plan and the act refuses the act.

## Acceptance

`packages/content/src/rollback.db.test.ts`, through the commands against
Postgres: the plan, the actor, the audit row, one step only, the hold surviving
`gc` and a date-only change of `build_id`, release by a correction and by
`--republish`, and both refusals to show readers something they had lost.

## Out of scope

- The website. It is built from git and follows `git revert`.
- Choosing any older generation. One step is what `gc` guarantees is there.
- Rolling back a takedown. That is `ksor takedown --revoke`.
