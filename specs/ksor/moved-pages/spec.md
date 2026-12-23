---
status: draft
date: 2026-12-23
claim: a citation has to resolve, and people move documents. An address that was published goes on leading to the document, without giving the document a second identity and without showing anybody a document they may not read
---

# `ksor.moved_from`

```yaml
ksor:
  audience: [public]
  moved_from: [policies/refunds] # every address this document had before
```

An address is a document's id: its path inside `knowledge/`, without `.md`. **The
id is still the path.** `moved_from` names addresses that lead to the document; a
citation never carries one, and nobody can withdraw a document by one. A page
that moved twice lists both old addresses: they are not followed one through
another.

## 1. What the checker refuses

`pnpm check`, `ksor build`, `ksor ingest` and the site build, by one rule set:

| slug                        | when                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ksor-moved-from-form`      | not a list, or an address no document could have had: `knowledge/` in front, `.md` behind, a `#`, a step that is empty or `..`, a companion, a name the record refuses |
| `ksor-moved-from-live`      | a document, a file or a folder is at the address now                                                                                                                   |
| `ksor-moved-from-duplicate` | two documents say they had it                                                                                                                                          |
| `ksor-moved-from-denied`    | a takedown in force covers the address, for the page or for the folder it was in                                                                                       |

Letter case is ignored in the last three. A document that is itself withdrawn is
excused from the last one. Without that, withdrawing a folder would refuse the
very build that takes it off the website.
When a link still uses an old address, `ksor-link-dead` gives the link to write
in that document, with the heading the old one named. An older ksor
refuses the `moved_from` key, because the `ksor:` block is closed.

## 2. Agents

`ksor ingest` stores each old id with the document's id (`slug_aliases`, no
schema change). `read` tries the id it was given, then the full old id, then the
leaf name as before, so a document that exists is never replaced by an old
address, and part of an old address does not count as one. `outline` finds its
`node` the same way.

The document found that way passes every check any read passes, in the version
being served: withdrawn, audience, status, dates, trust. The denylist is asked
about the OLD id as well. When any of them says no, the answer is word for word
the one for an address that never existed. The reply carries the document's own
`stable_id`. A reader whose snapshot is from before the move gets the current
document and `snapshot_status: "refreshed (moved)"`.

## 3. People

The site build writes a page at each old address of each document **in that
build**: an immediate refresh, a canonical link and a visible link. It is not
marked `noindex`, which would drop the address from a search engine instead of
passing it on. A document this build does not publish has no such page, and
nothing in the output names its old address. Where the document is given to
agents, `/md/<old>.md` is one line naming the new file; otherwise it is not
written. No old address is in the sidebar, the search index, the sitemap or
`llms.txt`. A reader's quiz answers and flashcard progress follow the page.

An old address is part of the document's frontmatter, so **the name of the
folder it was in is as public as the document**.

## 4. `ksor build` says what is gone

It compares with the last committed `build.lock.json` (outside a git repository,
with the one the last build left) and names every address
that was published and is not there now, unless a document claims it. Where the
text is the same, it names the new address and the line to add. A notice, never
a refusal. A project that has committed its pages more than once and never the
lock has nothing to compare with, and is told so in one line.

It also says when a withdrawn page is gone from its address and its text is
published at another one, or something is published at an address it had before.
The page's last committed version says what both were, so this holds on every
build and when the frontmatter differs, as it does after a move is taken back.

## 5. Withdrawing, and going back

- `ksor takedown` on an address a page has left is refused
  (`ksor-takedown-moved`), and so is a folder every page has left. The refusal
  names where each page is now. Two withdrawals it accepts do not reach a page
  that had left: of a folder other pages are still in, and from a checkout older
  than the move. The verb then names that page, where it is, and the two ways to
  go on, because `ksor build` refuses the record until one of them is taken
  (`ksor-moved-from-denied`).
- Where nothing declares the move, the verb knows a page by its text. After a
  denial it looks at what is being served, and only says that no agent is served
  the text when that is so. Otherwise it names the address
  (`ksor-takedown-still-served`) and a command that works from this checkout:
  with `--already-removed` when the page has left the address here, after
  `git pull` when the page is newer than the checkout.
- The verb says, with the command to run, when its own entry will stop the next
  `ksor build`: a file recorded as removed that is still there, a lift that
  leaves an older entry on an old address, and an entry written in a checkout
  that is older than the page.
- A page moved twice whose line names only the first address is still one page:
  the published one that claims the same address is withdrawn with it, unless the
  record still has a document there.
- Withdrawing the page where it is now withdraws its old addresses too, as rows
  under the same ledger entry, because an older version still being served, or
  brought back, holds the page under its old one. Revoking the entry lifts all of
  them. Until then agents are not given another document at such an address
  either, and `ksor ingest` says so.
- `ksor rollback` follows `moved_from`, so it refuses a page that was moved,
  rewritten and given a narrower audience. A withdrawn page does not come back
  under its old address. A withdrawn FOLDER that is not in the older version
  refuses the rollback: one page saying where it was does not answer for the
  others.

## 6. Acceptance

- `packages/content/src/moved.db.test.ts`: section 2 for a withdrawn, internal,
  draft, expired and scheduled document, each compared with an address that never
  existed; section 5.
- `packages/content/src/record/moved.test.ts` and the conformance fixture:
  section 1.
- `packages/ksor/src/scaffold-e2e.integration.test.ts`: section 3 in a real
  export under a sub-path, in a browser. On a site that runs as a server,
  `site-server.integration.test.ts`: the same page, and a hidden address
  compared with one that never existed.
- `packages/ksor/src/build/vanished-notice.test.ts`,
  `packages/content/src/withdrawn-text.integration.test.ts` and
  `build.integration.test.ts`: section 4.

## 7. What this is not

It does not replace a host's own redirects for a section of a page, for an
address that was never a document, or for an address that is a folder now. A
`ksor move` command, redirect rules for hosts, and following an old path through
history in the change check are not built.
