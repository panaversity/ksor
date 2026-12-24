---
status: draft
date: 2026-12-22
claim: a governance act names its actor — approving is one command that writes who approved and when, refuses anyone the policy does not name, and never supplies a name of its own
---

# `ksor approve`, and `ksor build --json`

Approving was three hand edits (`status`, `ksor.approval`, `generated.at`), so
each project wrote its own script for them. One team's is what this replaces
(AgentFactory v2 review, 2026-12-22).

## 1 · `ksor approve`

```
ksor approve <document>... --by <actor> [--generated-by <actor>] [--instance <path>]
```

For each document: `ksor.approval` becomes `{ by, at: now }`; `draft` becomes
`stable`; `generated.at` moves to now when the body differs from a committed
version whose stamp is not older, or when `--generated-by` names who wrote it. A
new title, a new description or new readers are not a new text, so they leave
`generated` alone.

- **`--by` is required and never guessed** (`ksor-approve-unattributed`,
  decision 21).
- **The checker decides.** The verb writes nothing until `checkRecord` and the
  change-control check pass on the result, so who may approve is the policy's
  rule and not a second copy of it. A defect in another document does not stop
  it; the build will name that.
- **An approver may have written the text**, and the build that follows says so
  when the record does (record spec §2.3). When the text changed and `--generated-by` was not
  given, it keeps the author already named and says whose name that is. It does not
  refuse: nobody but the caller knows who made the edit.
- **It prints what the approval now covers**: a title, a description or readers that
  changed since the one it replaces (decision 49), from what to what.
- `now` has whole seconds, unless a commit already holds an act of that second on
  one of these documents: a later act must have a later instant.
- **A page that needs no approval gets none.** Approved by the same `--by`, as
  committed, and with nothing against it in the whole history, it is left as it is;
  one line says so and the exit is 0, also for one page of a list. A new date alone
  would change the record, and a changed record ends the hold `ksor rollback` keeps
  on a text it took back (`specs/ksor/rollback/spec.md`). Another approver, another
  `--generated-by`, an edit that is not committed, a text that differs from a
  committed one of the same date, an approval dated in the future, a shallow clone, or
  no git: it is approved as any other.
- It never says that nothing changed, only that git shows no change: an edit made
  between an approval and its commit is not in git, nor is where a copied approval
  came from. It names the way to approve such a page: `status: draft`, and again.
- **All or none.** One refused document leaves every file as it was.
- Only the approval's own bytes change. The edit is read back, and refused if
  the frontmatter does not then say exactly what was meant.
- `deprecated` is refused (`ksor-approve-deprecated`): approving would put a
  withdrawn document back in force. A generated index, a companion, or a file
  outside `knowledge/` is `ksor-approve-target`.
- Where git history cannot be read it says so and leaves `generated.at` alone,
  unless `--generated-by` has just answered the question.
- **A refusal about an approval names this command**, never the keys to change:
  an assistant told which keys to change types the approval in itself, and Claude
  Code's question before `ksor approve` (decision 47) is never asked.

It is authorisation, not verification: `--by` is what the caller typed. The
envelope still says `checked: policy`.

## 2 · `ksor build --json`

One object on stdout; exit codes and stderr do not change.

- Passed: `{ format: 1, ok: true, build_id, as_of, source_commit, dirty,
documents, admitted, wrote[], removed[], notices[] }`.
- Refused: `{ format: 1, ok: false, refusals: [{ slug, path, why, fix }] }`,
  `path` null when the refusal is about the run and not a file.

## 3 · Acceptance

`packages/ksor/src/approve.integration.test.ts` and `approve/edit.test.ts`.

## 4 · Out of scope

Approving on a schedule or on merge: an approval nobody performed is the event
R17 forbids. Verifying the person behind `--by` (decision 21). Writing
`verified[]`, which is a different claim.
