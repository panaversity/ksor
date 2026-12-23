---
status: ratified
date: 2026-12-23
claim: the site and the agent server are two surfaces of one record, and a surface a reader cannot search, or cannot afford to, is not one
---

# The site's search

**Why now.** The site used Fumadocs' own search, which downloads the whole
index before the first answer. On a real 723-document record that was one file
of 71 MB (11 MB compressed). Cloudflare Pages refuses a file over 25 MiB, so
the site could not be published there, and on any host every reader paid for
the whole record to ask one question.

**Why not Fumadocs' engine.** It has one shape: load everything, then search.
Its settings bring this record to 41 MiB at best, and indexing only titles
and headings makes every phrase in the text unfindable. Its other choices send
the record to a company's service, and Pagefind adds a program of 13.5 MB per
platform and does not run in `pnpm dev`.

This is the box on the website. The agent server's search is Postgres
(decision 20) and is untouched; this one never abstains, and does not claim to.

## 1 · What the build writes

| Address                             | Holds                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `/api/search`                       | the manifest: where the files are, and the first word of each word file   |
| `/search-index/<hash>/words/N.json` | a run of words in order, each with its pages and how strongly it is there |
| `/search-index/<hash>/pages/N.json` | one page: its title, headings and paragraphs, for the results to show     |

- The files are cut from the pages the site shows, so what staging keeps out
  (another audience's document, a draft, a withdrawn one) is in none of them.
  Nor is what the page does not show as words: a comment, a footnote's mark.
- **One way for every size of record.** A word file is about 32 KB, and no word
  is dropped for being common: a question that needs it would lose its page. A
  record that publishes no page yet has one empty word file, because Next
  refuses to build a site whose route has none.
- `<hash>` is of the content, so files of two builds are never mixed.
- `/api/search` keeps its address because `ksor migrate` keeps a file its owner
  changed: under another address, a project with its own copy of the old route
  would go on building the old index beside this one.

## 2 · What a search does

1. It starts at two characters ("R&D" and "C++" are questions), or at one of
   Chinese, Japanese or Korean.
2. It fetches the manifest once, the word files its words are in, and the ten
   best pages. Nothing is fetched before a reader searches.
3. Any of the words is enough. A page ranks by how rare the words it holds are
   and how strongly it holds them, with the title counting most. A word of
   three letters or more, or the last one typed, also finds longer words.
4. Accents, vowel marks and capitals do not matter. Chinese and Japanese are
   matched by character pairs, so no dictionary decides what a word is.
5. **When a file is missing**, usually because the site was published again, it
   reads the manifest once more. If that fails too, it says search is not
   available; an empty list would say the record holds nothing.

Badges, breadcrumbs and marked words are as before. The result list has the
roles of a list of choices, and the close button is named by the word it shows.

## 3 · Measured on that record, 2026-12-23

|                                  | Fumadocs' search | This one                       |
| -------------------------------- | ---------------- | ------------------------------ |
| search files, in all             | 1, 71.5 MB       | 789, 8.7 MB                    |
| largest file                     | 71.5 MB          | 102 KB                         |
| fetched for a first question     | 11.1 MB          | 90 KB (median), 156 KB (most)  |
| the same, typed letter by letter | 11.1 MB          | 274 KB (median), 757 KB (most) |

Fetched sizes are compressed, over 60 questions a reader might type. A whole
sentence costs more: 195 KB (median) and 519 KB (most) over 354 quiz questions,
each asked as a first one. A site
build took 4 to 6 minutes on a busy machine with either. In `pnpm dev` the first
search after a start took 16 seconds, and the next ones under one.

**Which page comes first.** A quiz question's right page is the one its quiz
belongs to. For the short questions it is our own judgement, made with both
lists of results in view.

|                                        | Fumadocs' search | This one |
| -------------------------------------- | ---------------- | -------- |
| 60 short questions: right page first   | 21               | 46       |
| 60 short questions: in the first three | 32               | 55       |
| 796 quiz questions: right page first   | 46%              | 55%      |
| 796 quiz questions: in the first three | 66%              | 74%      |

The weights were settled with the first 30 short questions in view; the other
30 were written afterwards (22 first, against 9).

**Where it is worse.** On 122 of the 796 quiz questions the right page is lower
than it was, and 53 of those left the first three (274 rose). They are long
sentences of common words. Of the 60 short ones, two are lower: "firmware
update rollback" gives the chapter above its section, and "ai ethics policy
template" went from fourth to ninth. And the box shows ten pages where the old
one listed more: in a separate sample of 245 quiz questions, 18 had their right
page below the tenth before, and do not show it now.

## 4 · Limits

- One more file per document: six for each, and about eight counting folders
  and pictures, so a host that limits the number of files is reached sooner.
- A fetch grows slowly with the record, because a common word is on every page:
  on 14 copies of this one (10,122 pages), four questions fetched up to three
  times as much.
- A search needs the site to be reachable; it used to work offline once loaded.
- A search tells the host which word files were asked for. It goes nowhere else.
- When pages can be private, these files need the same check as the pages.
- The build names any file over 20 MB. `llms-full.txt` is the next to grow
  there, at about 1,700 documents of this size.

## 5 · Acceptance

`packages/ksor/src/search-rule.test.ts` (every script, ranking, sizes at 2,000
documents, a site published again), `site-large-files.integration.test.ts`,
the search cases in `scaffold-e2e.integration.test.ts` (a browser under a
sub-path, no outside request, no comment text or footnote mark), the sweeps in
`visibility-conformance.integration.test.ts`, and `scripts/upgrade-acceptance.mjs`.

## 6 · Out of scope

Spelling mistakes, word endings, and a separate index for each language. Thai,
Lao, Khmer and Burmese words are cut by the dictionary in the reader's browser,
so there a search can miss what another browser finds.
