---
title: Writing documents
status: draft
---

# Writing documents — the reference

A scaffolded project's `AGENTS.md` carries the rules every document must meet.
This page is the rest: what a document can hold beyond prose, and what each key
does on the page. Read the part you need when you need it. Commands use the pnpm
spelling; your project's own `AGENTS.md` speaks its package manager.

| to do this                                                | read                                                      |
| --------------------------------------------------------- | --------------------------------------------------------- |
| add a summary, flashcards, a quiz or slides to a document | [Study attachments](#study-attachments)                   |
| show one instruction per tool, a callout or an embed      | [Tabs](#tabs), [Callouts](#callouts), [Embeds](#embeds)   |
| use a picture                                             | [Pictures](#pictures)                                     |
| draw a diagram, set a table, write an equation            | [Diagrams](#diagrams), [Tables](#tables), [Maths](#maths) |
| write in a language other than English                    | [Languages](#languages)                                   |
| move or rename a document                                 | [Moving a document](#moving-a-document)                   |
| know what the page and the agent files show               | [What each key does](#what-each-key-does-on-the-page)     |
| print people's names instead of ids                       | [Names and authority](#names-and-authority)               |

## Study attachments

A document may carry four optional companions named
after it, in the same folder: `<doc>.summary.md` (a short précis),
`<doc>.slides.yaml` (a presentation), `<doc>.flashcards.yaml` (a recall deck)
and `<doc>.quiz.yaml` (a multiple-choice check). The summary appears as a
second tab beside the document's own words; the presentation appears after
the document's INTRODUCTION — everything before its first `##` section —
because a deck is the shape of the thing and belongs where the reader has
just been told what the thing is; the deck and the quiz appear at the END,
because those are used after reading. None of them appears anywhere
else in the site.

An attachment is **part of its document**, not a document. It has no URL of
its own, no sidebar row, no line in `llms.txt`, and no identity an agent can
cite — so a summary's frontmatter is exactly `type: Summary` and nothing
else (the checker refuses any other key), and every attachment takes its
audience and any takedown from its parent. Restrict the
document and its summary and deck go with it; there is no way to publish a
summary more widely than the document it summarises. An attachment whose
document is missing is refused, by `pnpm check` and by `pnpm build` alike.

A deck is YAML, and the extension is exactly `.flashcards.yaml` — `.yml` is
refused by name:

```yaml
deck:
  title: Expense approvals
  description: Recall checks for the approvals policy.
cards:
  - front: Who approves a purchase above the threshold?
    back: A second approver, independent of the requester.
    why: Optional — a prompt shown before the answer.
```

No `id:` anywhere, on the deck or a card: the path is the deck's identity,
and a card's identity is its own text. Edit a card and only that card's
review progress starts again; the rest is untouched.

**A card may only say what its document says.** The summary and the deck are
ways of rehearsing the record, never a second source — a card asserting
something its document does not is a claim nothing governs and no agent can
cite. Ask your coding agent to write them from a document and to check every
answer back against it.

Review scheduling uses a simple interval ladder (an SM-2 variant): a missed
card returns in about a minute, a recalled card's interval grows by roughly
2.5x each time. It is not FSRS and makes no retention guarantee. Progress is
kept in the reader's own browser, so it is per-person and per-device, and it
is not part of the record.

A **quiz** is the same idea with an answer to choose. Each question carries
two to six options, `answer` as the zero-based index of the correct one, a
required `explanation`, and an optional `source` naming where in the document
the answer lives:

```yaml
quiz:
  title: Expense approvals
  questionsPerRound: 10 # optional; the default
questions:
  - question: Who approves a purchase above the threshold?
    options:
      - A second approver, independent of the requester
      - The requester's own manager, in every case
      - The finance team, after the purchase completes
    answer: 0
    explanation: Why that is right, and why the others are not.
    source: Approvals — thresholds
    reasons: # optional: why each WRONG option is wrong
      1: A manager may not approve a request from their own team.
      2: Finance checks the payment, after the approval.
  - question: Which two purchases need a second approver?
    options: [A new supplier, A repeat order, Anything above the threshold, Postage]
    answer: [0, 2] # several right options: the reader must find them all
    explanation: Both are named in the rule.
```

Write `reasons` whenever you can. A reader who chose wrongly sees why THEIR
option was wrong before the explanation. It covers every wrong option or the
build refuses. The page says how many to choose, so the question need not.

The reader sees whether they were right **immediately**, then the
explanation — a quiz here teaches through the mistake, and it does not
certify anybody, so there is no pass mark. Answers stay in the reader's
browser and are sent nowhere. A bank larger than `questionsPerRound` is drawn
from at random and offers another round; a smaller one is simply asked in
full.

**`pnpm build` refuses a quiz a reader could pass without reading** (the
audit runs in the site build, not in `pnpm check`), and this is worth knowing
before you write one, because it is easy to trip by accident:

| Refusal                    | Means                                                 |
| -------------------------- | ----------------------------------------------------- |
| `ksor-quiz-answer-bias`    | more than 60% of answers sit at one option position   |
| `ksor-quiz-length-bias`    | picking the longest (or shortest) option usually wins |
| `ksor-quiz-answer-run`     | four or more questions in a row share an answer       |
| `ksor-quiz-contradiction`  | an explanation calls the marked answer wrong          |
| `ksor-quiz-duplicate-stem` | two questions open with the same 60 characters        |

So: move the correct answer around, and keep the options close in length.
The ratio rules do not apply below five questions, where spreading answers
would mean the checker choosing them for you. These checks come from the
predecessor, where the same mistakes shipped and were found by readers — one
quiz had every correct answer in the same position across 451 questions.

A **presentation** is slides the record owns. Ask your coding agent for one
rather than writing it by hand: it reads the document whole, writes the
deck, checks every claim and every number back against the document, and
tells you what it left out because the document did not support it:

```yaml
slides:
  title: Expense approvals
  description: The 15-minute version, for a room.
deck:
  - heading: When two copies disagree, one wins
    bullets:
      - Two approvers above the threshold, always
      - The threshold is per invoice, including tax
    note: Spoken, never shown. Pause here — people remember this one wrong.
```

`heading` is required and should be a claim rather than a label; `lead` is
one sentence for a single-point slide; `bullets` caps at six because a slide
someone reads aloud is a slide nobody listens to; `note` is what the
presenter SAYS and never appears on the slide, including in fullscreen.

The slides render in the page — no third party, no request to anyone, and
every slide is in the shipped HTML, so a reader without JavaScript still gets
the whole deck. Because they live in the record they are reviewed in the same
pull request as the document, versioned with it, and withdrawn with it.

**A deck you keep elsewhere** can be pointed at instead — `slides.url:` and
no `deck:`. The embed url is derived for Google Slides, Canva and SlideShare;
anything else needs an explicit `embed:` or renders as a link. The url must
be `https` (a browser blocks a mixed-content frame silently), and the frame
loads on CLICK, so nothing is requested from the host until a reader asks.
Declaring both `deck:` and `slides.url:` is refused — two presentations with
nothing to say which one governs.

## Links to a heading

`[late fees](returns.md#late-fees)` opens a page at one of its headings, and
`[late fees](#late-fees)` a heading on the same page. The address is the heading
in small letters, without its punctuation and with a hyphen for each space:

| Heading                      | Address                     |
| ---------------------------- | --------------------------- |
| `## Late fees`               | `#late-fees`                |
| `## What's new in 1.2?`      | `#whats-new-in-12`          |
| `## Late fees`, a second one | `#late-fees-1`              |
| `## واپسی کی پالیسی`         | `#واپسی-کی-پالیسی`          |
| `## Late fees [#fees]`       | `#fees`, a name of your own |

A link to a heading that is not there is refused (`ksor-link-heading-missing`),
and the message names the closest ones. Give a heading a name of its own when
other pages link to it and its words may change.

## Tabs

**One instruction per tool, as tabs.** When a document has to say the same
thing two ways — one command for one agent, another for another — put each in
its own fenced block and give the fence a `tab`:

````markdown
```bash tab="Claude Code" tab-group="agent"
curl -fsSL https://claude.ai/install.sh | bash
```

```bash tab="OpenCode" tab-group="agent"
curl -fsSL https://opencode.ai/install | bash
```
````

Consecutive blocks that declare a `tab` become one tab group. This is still
CommonMark: a fence's info string is free text, so any other markdown reader
shows both blocks one after another — correct, just without the picker.

**`tab-group` is what makes the choice stick.** Blocks sharing a group name
switch together across the whole page and the choice is remembered for the
reader's next visit, so a document with ten tabbed sections is one decision
rather than ten. Leave it off and each group is independent, which is almost
never what you want. Use the same group name for the same axis throughout a
record.

A tool the site knows gets its own colour and mark on its tab; anything else
renders in the site's accent. The list lives in `system/site/app/global.css`
and is yours — adding a tool is its colour, the ink that reads on it
(`--ksor-tool-ink`), and one mark.

## Callouts

**A passage the reader must not miss, as a CALLOUT.** GitHub's alert syntax —
a blockquote whose first line is the kind in brackets:

```markdown
> [!WARNING]
> This threshold changed in March. The figure below is the old one.
```

Five kinds: `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`. The site tints
the panel in that kind's colour and rules its left edge; every other reader
of the record — GitHub, a plain editor, `/md/`, `llms-full.txt` — shows an
ordinary blockquote carrying a visible label, so nothing is lost and nothing
becomes punctuation.

**Not `:::warning`.** That form is a dialect: a record written in one renders
as literal colons in every reader except the one site that understands it.

## Diagrams

**A diagram, as a `mermaid` fence.** The site draws it, GitHub draws the same
block, and an agent reads your source:

````md
```mermaid
flowchart TB
  Q[Question] --> C{Covered?}
  C -->|yes| A[Answer with a citation]
  C -->|no| N[Say it is not covered]
```
````

One the site cannot draw is shown as its source, and the build names the file
and line, so read the build's output. Say in the text what the diagram shows:
a passage an agent cites is prose, not a picture.

## Pictures

**Keep a picture beside the document that uses it**, linked by a relative path,
at the size you have it: `![How a claim is approved](./approval.png)`. The site
sends readers a lighter copy of a PNG or JPEG, at most 1344 pixels wide, and
still publishes your file. Agents get your link unchanged, so say in the text
what the picture shows.

The first build after you add many pictures takes longer. If the build says
`sharp could not be loaded`, run your install command, then build again: that
build made no new light copies. A picture you add while the preview is running
is shown at full size until you restart it.

**An SVG must be only a picture:** one holding a script, an `on…` handler, a
`javascript:` link or a `foreignObject` is refused as `ksor-asset-active`, because
a browser would run that code when the file is opened. draw.io and Mermaid write text labels as
`foreignObject`, so turn HTML labels off before exporting, or export a PNG.
Illustrator adds one when a file is saved to be edited again: export it without
"Preserve Illustrator Editing Capabilities".

## Tables

**A table of three or more columns** becomes one card per row on a phone, each
value under its column's name. Put what the row is about in the first column:
it is the card's title.

## Maths

**An equation, in GitHub's maths syntax.** A displayed equation is a fence
whose language is `math`; an inline one is a code span with a dollar sign
against each backtick:

````markdown
```math
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
```

so for $`x^2 - 5x + 6 = 0`$ the roots are $`x = 2`$ and $`x = 3`$.
````

The site renders both with KaTeX. GitHub renders them too, and every other
reader — a plain editor, `/md/`, `llms-full.txt`, an agent — shows your TeX
exactly as written, in code.

**Not `$x^2$`.** Bare dollars are not maths here: `costs $5 and $10` would
otherwise become an equation, and outside code TeX's `_` and `*` are read as
emphasis. A malformed expression refuses `pnpm build` with
`ksor-math-invalid`, naming the file and line; `pnpm check` does not parse
TeX, so check the build before handing off a document with maths in it.

## Long lines

**A long line is the reader's to unwrap.** Nothing to author — a fenced block
wider than the column gets a button beside its copy button that wraps it, and
a block that fits gets no button at all.

## Languages

You can write a document in any language. Say which one, and the page tells the
browser and a screen reader, and Urdu, Arabic, Persian or Hebrew reads from right
to left:

```yaml
language: ur
```

Put it in a document's frontmatter, or in `instance.md` for the whole record. A
document's own key wins, so one English page in an Urdu record says
`language: en`. A summary, quiz, flashcards and slides follow their document.

Write the short code: `en` for English, `ur` for Urdu, `ar` for Arabic,
`zh-Hant` for Traditional Chinese. `Urdu` and `en_US` are refused
(`ksor-language-unknown`), and the message says what to write.

- **It is a label, not a translation.** Nothing is translated, and a document
  is not linked to its version in another language.
- **The site's own buttons and labels stay in English**, and code, formulas and
  diagrams still read from left to right.
- **Adding the key needs no new approval**, because the text did not change.
- **Agents see a document's own key, not the one in `instance.md`.** Search by an
  agent works no better in Urdu than before.
- An older ksor refuses an `instance.md` that has the key. Raise
  `toolchain.requires` there when you add it.

## Embeds

**Something running, as an embed.** A document that wants to show a page in
motion — a simulation, a player, a dashboard — links to it and gives the link
the title `embed`:

```markdown
[Play run-until-done](goal-loop.sim.html "embed")
```

Still CommonMark: a link title is a tooltip everywhere else, so GitHub, a
plain editor, `/md/` and `llms-full.txt` all show the author's link. Nothing
loads until a reader clicks, which is what keeps a built page free of
external requests — and the panel names what it is about to reach, so the
click is informed.

**You do not state a height.** A page carried in the record is measured, so
the frame is exactly as tall as what it holds, to the pixel. A number written
into a document would be a number some other measure makes wrong.

**Carry the page in where you can.** A file named `<name>.sim.html`, sitting
beside its document exactly like a figure, is published by the build and
served from this site — so it works offline, tells nobody outside what
someone is reading, and is versioned with the document instead of changing
under it. It is an ASSET, not an attachment: named freely, as many per
document as the prose needs.

**A carried page runs apart from your site**, whether a reader plays it in its
document or opens it on its own. It cannot read the site's cookies, storage or
pages, or act as a signed-in reader. It can run scripts and open tabs. Forms,
dialogs such as `confirm`, and downloads work only when it is opened on its own.
What that means for whoever writes the page:

- `localStorage` and `sessionStorage` work as usual. What a page saves is its
  own: no other carried page sees it. It may keep about 500,000 characters in
  each.
- Cookies, IndexedDB and `fetch` to your own site are refused, and so is a
  service that answers only your site. Put the data a page needs inside its file.
- Another site framed inside it, such as a video player, may not work, because
  that site cannot use its own cookies or storage there. Link to it instead.
- Its `scrollIntoView` moves its own boxes, never the document around it.
- The file must be UTF-8. The page needs JavaScript, and printing one opened on
  its own prints what is on the screen.

An `https:` link works too, for a page you cannot carry. It is the weaker
option for a reason worth knowing: many hosts send `X-Frame-Options:
SAMEORIGIN`, which forbids any other site from framing them, and a browser
enforces that whatever this record does. Check before you rely on one.

## What an approval covers

What a reader is told, and who that reader may be:

| You change, on an approved page                       | Does it need a new approval?         |
| ----------------------------------------------------- | ------------------------------------ |
| the text                                              | yes (`ksor-generated-stale`)         |
| the title or the description                          | yes (`ksor-approval-outdated`)       |
| `ksor.audience`, so that **more** people may read it  | yes (`ksor-approval-outdated`)       |
| `ksor.audience`, so that **fewer** people may read it | no: anybody can close a page at once |
| any other key, such as `order` or `verified`          | no                                   |

`ksor build` and `ksor ingest` compare the page with every approved version in git.
When something changed without an approval, they name it, from what to what, and give
you the command:

```sh
pnpm exec ksor approve knowledge/returns.md --by human:<you>
```

- **Read the change first.** If the new title or description is a mistake, put the old
  one back: that needs no approval. If something else is wrong, correct the page, then
  run the command.
- **All of its history counts.** A page that was closed to some readers while it was
  `stable`, and is opened again, needs an approval. So does a page whose old title came
  back after a newer one was approved.
- **Only `stable` pages are compared.** A `deprecated` page is still on the website, so look
  at its title and its readers yourself when somebody changes it. The same goes for a page
  that was a draft for a time, and says something else when it comes back.
- **`public` means everybody**, so adding a group beside it changes nothing.
  `[staff]` to `[staff, board]` is more readers, and so is `[staff]` to `[board]`.
- **Closing a page does not take the old one off the internet.** Build and publish the
  website again, then `pnpm refresh`.

**An approval does not cover** the summary, flashcards, quiz and slides beside the page,
its pictures, or the dates it is valid between (`ksor.effective_from`, `stale_after`).
They are published with it and nobody is asked, so look for them when you review a change.

## Moving a document

A document's address is its path, so moving the file changes the address. Write
the old one on the document, and it goes on working:

```yaml
ksor:
  audience: [public]
  moved_from: [policies/refunds]
```

It is the path inside `knowledge/`, without `.md`. If the document moves again,
add the next old address to the list and keep the first.

**Then correct the links to it** in your other documents. The build refuses a link to a file
that is not there (`ksor-link-dead`). A corrected link changes the text of that page, so an
approved page needs a new approval too. Look for the links before you move a document that
many others name.

**Change nothing else on the page in the same step.** `ksor build` compares a page with the
versions at its own address, so after a move it cannot see what else you changed.

- **On the website**, the old address opens the page where it is now. Quiz
  answers and flashcard progress go with it.
- **For agents**, `read` with the full old id returns the document, under its
  current `stable_id`.
- **Nobody learns of a document they may not read.** For them the old address
  answers as if nothing had ever been there. But whoever can read the document
  can see its old addresses, so an old folder name becomes as public as the
  document is.

`ksor build` names every published address that has gone since the last committed
`build.lock.json`, and says where the text is now when it is unchanged. So commit
that file with your pages: without it in git, ksor cannot notice. It
refuses an old address that another document has (`ksor-moved-from-live`,
`ksor-moved-from-duplicate`) or that was withdrawn (`ksor-moved-from-denied`).
A checker, site or server older than 0.0.76 refuses a record that has the line, so
[upgrade](./upgrading.md) all of them first.

It covers documents only. For a heading inside a page, a page that is not a
document, or an address that is a folder now, use your host's redirects.

## What each key does on the page

- **Each page says how long it takes to read**, counted from the document's own
  words when the site is built. Fenced code and frontmatter do not count toward
  it, so a short page carrying a long example is not reported as a long read.
  Nothing to author — it is derived. It sits with the owner and the effective
  date, in the row under the title; a document with a SUMMARY moves it onto
  that view's own strip instead, where it reports the view you are reading
  rather than the document. Each tab names its own figure to a screen reader,
  so the cost of each view is available without switching to it.
- **The governance keys are rendered, so they are worth filling in.** Each
  page shows its owner and effective date under the title, lists its
  `sources` once each at the foot — the ones a footnote cites first, numbered as
  in the text, and — for a deprecated document —
  carries a notice above the title naming its successor and linking to it. A
  key you leave off renders nothing at all: the site never invents a value, so
  a missing owner reads as missing rather than as unowned.
- **The agent surface carries them too — by EXCLUDING what it must not
  hand over.** `llms.txt` and `llms-full.txt` list only what the §2.5 table
  admits to a machine surface: stable, effective, unexpired, undenied. A
  draft, a deprecated document, and one whose `stale_after` had passed **when
  the build ran**, are not entries at all, so an agent is never handed a
  withdrawn document as plain prose. `llms-full.txt` serves each document's own
  frontmatter without its comments, plus the derived `trust_tier` and this build's stamps —
  so what an agent reads carries the same governance a reader sees on the page.
- **Those files are a SNAPSHOT, and keeping them true is yours.** A build
  decides admission ONCE, at its own instant, and writes the answer into files;
  static output cannot re-decide itself. So a document whose `stale_after`
  passes AFTER a build keeps appearing in `llms.txt` and in its markdown twin
  until the next build, while `ksor serve` — which evaluates the same rule per
  request — already refuses it. `ksor build` prints the next instant at which
  this goes out of date, and prints which documents it held back and why.
  If this record uses `stale_after` or `ksor.effective_from`, add the
  `KSOR_SITE_DEPLOY_HOOK` secret, and `publish.yml` asks the host for a rebuild
  every day. Without it nothing rebuilds on a schedule, and you accept that the static half is as current as the last build.
- **Don't want any of it on the published pages?** Set `governance: false`
  under `site:` in `instance.md`. The record keeps every key — the agent
  surface and your audit trail still read them, and `llms.txt`/`llms-full.txt`
  keep publishing them — and the pages simply stay plain. One consequence worth
  knowing: the home page shows the agent surface VERBATIM in its panel, so the
  keys stay visible there even with this off. That panel's whole claim is that
  it is the bytes an agent is served, and editing them to match a page setting
  would make it lie. Remove the panel if you need the front page silent too.
  What it does not hide is a CAVEAT: the supersession notice stays, and so does
  the chip on a document the record has not brought into force yet or has not
  reviewed since its `stale_after` — a reader handed one of those with no word
  of it has been misled, and the sidebar, the listings and the search results
  say it whatever this key is set to.
- **A `stable` page says so, under its title**: "Status stable", with who approved it and
  when. A `deprecated` page carries that word in the lists and in search too. `draft`
  appears only under `pnpm dev`: a built site has no draft page.
- **"Trust unverified, not independently reviewed" does not mean that your approval
  failed.** Approved means that somebody who may decide let it out. Reviewed means that
  somebody checked the text against its sources, and nobody has written that down yet. When
  somebody has, add them to the document, and the page names them:

  ```yaml
  verified:
    - { by: "human:kim", at: 2026-12-23T09:00:00Z }
  ```

  A review counts only from somebody the policy names. Whoever may approve the document
  may also review it. Anybody else, a script or a tool too, goes in
  `.ksor/governance.yaml`:

  ```yaml
  verification_authorities:
    - actors: [human:kim]
  ```

  Put every reviewer in that one `actors` list: `[human:kim, human:omar]`. Two rules of the
  same scope admit only the names they share, so a new rule for each name would leave nobody.
  They may then review and still not approve. A `scope:` limits a rule to some folders
  or types, as it does for `approval_authorities`. Any other name in `verified` stops the
  build, `ksor-reviewer-unauthorised`. When somebody leaves, keep the name in the rule for
  as long as a document carries their review, or take the entry out. ksor checks that the
  name is allowed, and not that the person read the text.

## Names and authority

Display names for those actors live in `.ksor/people.yaml`, a small phone book
mapping each actor to the name a page should print — `"human:bashiraziz": Bashir
Aziz` — so a page reads "Owner · Bashir Aziz" instead of "Owner ·
human:bashiraziz". The two are not derivable from each other (`human:ciso` is
nobody's squashed full name), which is why both are written down.

It is a SEPARATE file from `.ksor/governance.yaml` deliberately: the policy is
the root of authority, its key set is closed so that nothing sits there without
being enforced, and its digest is hashed into `build.lock.json` — so a display
name living there would mean correcting the spelling of somebody's name refused
your next build. Appearing in `people.yaml` confers no authority whatsoever; it
only changes what is printed.

An actor with no entry renders exactly as stored, and the governance skills
offer to add one when they are about to write an actor the file does not know.

**The two files list different things, and neither is derived from the other.**
`governance.yaml` names who MAY act — an actor must be in `approval_authorities`
to approve a document, in that list or in `verification_authorities` to be named as its
reviewer, or in `takedown_authorities` to withdraw one.
`people.yaml` names what to PRINT for any actor the record cites. An approver
or a reviewer usually appears in both, for two different reasons. A document's `ksor.owner`
appears only in `people.yaml`, because it carries no authority. And an
authority whose handle already reads fine needs no entry at all.

Nothing cross-checks them, deliberately: a person who leaves the authority list
is still the recorded approver of everything they approved, and their name must
keep rendering on those acts. A governance act is history; the policy is
current state.

## Make approval hold on GitHub

In a new project, Claude Code stops and asks you before it runs `ksor approve`,
`ksor takedown` or `ksor rollback --apply`. It also cannot open `.env` or
`.env.local`, where your keys are. Both come from `.claude/settings.json`, and
add to your own settings.

That is a question at the right moment, not a lock:

- It works in Claude Code only, started in the project's own folder. Started in a
  folder inside it, such as `knowledge/`, Claude Code does not read the file.
  Neither do other assistants, cloud threads of a Claude Project, or a cloud
  session with several repositories.
- An approval is a line of text in a document. An assistant can still write that
  line without running the command.
- A program that Claude Code starts can still read `.env`. `ksor` itself does.

Where nobody is there to answer, as with `claude -p`, the command is refused.

The lock is a review on GitHub before anything reaches `main`. In the
repository's **Settings → Branches**, add a classic branch protection rule for
`main` with:

1. **Require a pull request before merging**. Under it, **Require approvals** (1),
   **Dismiss stale pull request approvals when new commits are pushed**, and
   **Require review from Code Owners**.
2. **Require status checks to pass**: `Format checker` and `Full build`, by those
   exact names. GitHub offers a check once it has passed in the last seven days,
   so open one pull request first.
3. **Do not allow bypassing the above settings.** Without it, administrators are
   not held to the rule, and you are one.

Then say who the code owners are, in `.github/CODEOWNERS`:

```
/.ksor/    @your-github-name
/.github/  @your-github-name
/.claude/  @your-github-name
```

Those three folders hold who may approve, what is checked, and what Claude Code
asks about. Add `/knowledge/` if the same person must also see every document.

**Nobody can approve their own pull request.** One your assistant opens with your
login counts as yours, so give the assistant a GitHub account of its own. If you
work alone with one login, leave out the approval and the code owners, keep the
rest, and read each pull request yourself before you merge it.

**A free private repository can do none of this.** GitHub offers branch
protection, rulesets and code owners in public repositories on every plan, and in
private ones only on Pro, Team and Enterprise (checked 2026-12-23). Without them
the two checks still run and still turn red, but nothing stops the merge.
