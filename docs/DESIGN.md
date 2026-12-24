# Site design

The rules for how a scaffolded KSoR site looks and what may appear on it. Read it before
you change anything under `packages/ksor/templates/scaffold/system/site`. How to work on
the site, the traps in it and the review a change must pass are in the `site-design`
skill ([`SKILL.md`](../.agents/skills/site-design/SKILL.md)); the research behind the rules
is in [`site-design.md`](../research/site-design.md), and what the site must serve is in
[`init/spec.md`](../specs/ksor/init/spec.md).

These are the rules for what ksor ships. A project's site belongs to its owner (4), who
may change any of it. A number such as (4) is a decision in [`decisions.md`](decisions.md).

## What the site is

A **system of record**: the copy of the company's knowledge that wins when it and a
spreadsheet disagree. Not a docs site, not a marketing site. Its world is charters,
registers, custody, provenance, supersession — and its vernacular is worth mining, because
that is where distinctive choices come from.

It serves **two audiences from one source**: a person reading pages, and an agent reading
bytes (`llms.txt`, `llms-full.txt`, `/md/<path>.md`). That duality is the product's second
principle ([`PRODUCT.md`](PRODUCT.md#product-principles)) and the richest thing in the
brief — a design that expresses it beats a design that decorates around it.

## Four constraints that are not style opinions

1. **The site never contains authored content** (scaffolded `AGENTS.md`, critical rule 1).
   Every word on a page comes from `instance.md` or from the record. You may write UI
   labels — "Open the record", "For agents" — but never a sentence that describes the
   product. If a design needs copy to work, the design is wrong for this product. Design
   carries the weight instead.
2. **No web fonts.** A Google face is fetched at BUILD time, which breaks the offline build
   and identical rebuilds — and the browser test asserts **zero external requests**, so a
   face fetched by the page fails the suite, not just the principle. System stacks only.
   The one exception is KaTeX's own fonts, for maths, which ship inside the build.
3. **Static export.** `output: "export"`: no runtime, no server components that need one, no
   image optimizer (the lighter copies of pictures are made during the build, 46). A record
   with sign-in on is a server build of the SAME pages, all still made ahead: only
   `*.server.ts` files run there, and no page may depend on one to show what it says (48).
   Interactivity is fine (client components render into the HTML), but anything the BYTES
   must carry — governance, addresses, statuses — has to be in the server-rendered markup,
   not behind a click. A crawler, a reader with JavaScript off, and an agent parsing HTML
   all get what is in the file.
4. **The home page has four jobs and no fifth**: say what the record is authoritative for,
   name the identity citations carry, open the record, and lead agents to what they read.
   It does the last without printing a list of addresses: `/llms.txt` stands where agents
   look, and every document page links to it. A marketing home page is a recorded non-goal.

## The design language as it stands

Change it deliberately, not accidentally — and if you change it, change it everywhere at
once. The values are in the site's
[`global.css`](../packages/ksor/templates/scaffold/system/site/app/global.css), each with its
reason; this page says what they are for.

- **Three voices.** Serif (`--font-display`, system stack) for the record's own words: the
  instance title, document titles and headings. Sans for running text and for the site
  explaining itself. Mono for everything machine-facing: the slug, addresses, owners,
  effective dates, statuses, section labels. Each face marks _who is speaking_, which is why
  it survives contact with new components.
- **Cool ink, not neutral grey.** The text colour carries a trace of blue, in both themes, so
  that it sits with the accent rather than beside it. Hairlines are a little darker than
  shadcn's own, because this design puts weight on them.
- **One accent, spent narrowly.** `--primary` is the whole brand: actions, links, the active
  state, and a thin line that marks structure. A page where the accent is everywhere has no
  accent.
- **Any other colour has one job, and is never the only sign of it.** `--ksor-caution` means
  the opposite of the accent: the record has retired this document (`deprecated`).
  `--ksor-correct` and `--ksor-incorrect` belong to the quiz, `--ksor-code` to inline code,
  and the tool colours to tabs that name a tool.
- **The home page is a cover**: one screen on its own stock (`--ksor-cover`), with the record's
  words on one side and the record itself, as a stack of its first entries, on the other. It
  follows the theme.
- **The record lists as CARDS** — a bordered surface per entry, an icon, the title in the
  record's serif, its metadata in mono, and an arrow. It listed as a hairline register until
  2026-08-22, and the register lost: it was honest about hierarchy and silent about being
  usable, because at rest a row carried no affordance at all — only a hover tint — so on a
  touch screen nothing ever said the row was a link. Four treatments were prototyped on a
  route and the owner chose the card. What did NOT change is the voice: serif for the record's
  own words, mono for what the record says about them, and `stable` staying silent, because a
  label on every row is a label nobody reads.

## What every page must do

- **Work in both themes**, at a wide window and a narrow one. A colour is always written as a
  light and dark pair.
- **Show keyboard focus** on every control, and keep motion behind `motion-safe:` or undo it
  with `motion-reduce:`.
- **Meet WCAG 2.2 AA**: 4.5:1 for text against the surface it is really on, 24px for anything
  pressed, a name for every control. The few failures that stand are listed in
  [`e2e-axe.ts`](../packages/ksor/src/e2e-axe.ts), each with its reason; a new one is fixed,
  not added there.
- **Still render with `site.governance: false`**: the governance keys disappear, and the record
  still lists.
