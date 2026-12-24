---
status: ratified
date: 2026-12-21
claim: a system of record for a STEM subject has to be able to state its subject — an equation the record cannot hold is knowledge that lives somewhere else, unreviewed, and an agent answering from the record cannot cite it
---

# Mathematics in a record

**Why now.** A record cannot hold an equation today. `knowledge/` is CommonMark
plus GFM footnotes (decisions 8 and 27), nothing renders maths, and `$x^2$` is
shown as typed. The first project built on ksor, an O Level Maths textbook,
cannot be written until this is decided, and the notation it picks is baked
into every file afterwards.

## 1 · The grammar: GitHub's two code-shaped forms, and no others

| Form    | Written as                         | Read by a plain CommonMark renderer   |
| ------- | ---------------------------------- | ------------------------------------- |
| display | a fenced block, info string `math` | a code block holding the TeX          |
| inline  | ``$`x^2 + 3x`$``                   | `$`, a code span holding the TeX, `$` |

Both are [GitHub's documented syntax][gh] and both are **already CommonMark**,
so `knowledge/` stays CommonMark and decision 8 is not reversed: this is the
same move `alert-rule.ts` made for callouts. GitHub renders them as maths;
every other viewer shows the author's TeX verbatim in a code span; nobody is
misled and nothing is lost.

**Not supported: bare `$…$` and `$$…$$`.** Three reasons, any one sufficient:

1. **Currency.** `$5 and $10` parses as maths under the common renderer
   ([`remark-math`][rm]'s single-dollar default), and a record that also holds
   prices or fees would silently change meaning.
2. **Mangling.** Outside a code span, TeX's `_` and `*` are markdown emphasis:
   `a_1 * b_2` is damaged by every renderer that does not know maths, including
   the twins and `llms-full.txt` an agent reads.
3. **A dialect.** It needs a grammar extension every reader must learn, which is
   what decision 27 limited to footnotes.

## 2 · What each surface does

| Surface                                      | Behaviour                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| site pages                                   | rendered with KaTeX **at build time**, as HTML + MathML; KaTeX's CSS and fonts ship with the site, so the zero-external-requests assertion holds |
| the website's search                         | the author's TeX in code, without the dollars; invalid TeX has already refused the build                                                         |
| `/md/` twins, `llms-full.txt`                | the author's bytes, unchanged (conversion happens at the rehype stage, after the markdown is serialized, exactly as for alerts)                  |
| the MCP door (`search`, `read`)              | the author's bytes, unchanged — the agent reads TeX, which models read natively                                                                  |
| record checker (`pnpm check`, build, ingest) | nothing new: maths is code, and footnote and link checks already skip code                                                                       |
| chunker                                      | nothing new: a fence is never split except at `HARD_MAX_CHARS`, and chunks still concatenate to the body byte-exact                              |

**Invalid TeX refuses the site build** (`ksor-math-invalid`, naming the file,
line and expression) rather than rendering a red error into a published page.
The record checker does not parse TeX (it would add KaTeX to the kernel); the
gap is disclosed, not hidden — see open question 2.

## 3 · Where the code lives

- A **remark** rule module, `system/site/lib/math-rule.ts`, beside
  `alert-rule.ts`. It only MARKS nodes (`data.hName` and two classes,
  `math-display` and `math-inline`), because fumadocs highlights fences before
  any rehype plugin of the site's own runs, so a rehype step would meet a
  ` ```math ` fence as already-highlighted code. Marking changes nothing about
  the markdown, and the machine surfaces republish the staged bytes regardless.
  `rehypeMath`, in the same module, renders the two classes after the footnote
  rule has run. The module is a leaf: KaTeX arrives as its `validate` and
  `render` options from `source.config.ts`.
- `katex` and `hast-util-from-html-isomorphic` as exact-pinned dependencies of
  the **scaffold's** site package, never of `@panaversity/ksor` (no kernel
  dependency decision). _Revision 2026-12-22: `rehype-katex` is gone. It holds
  KaTeX to 0.16, which GHSA-238p-pmpm-9mq7 covers (fixed in 0.18.2), and two
  KaTeX versions would render HTML the shipped stylesheet does not match._
  KaTeX's stylesheet is imported in `app/layout.tsx` and bundled with its fonts.
- `ksor migrate --write-site` offers the rule module, the `source.config.ts`
  and `app/layout.tsx` changes, and the dependencies merged into the site
  manifest (decision 4; decision 28's lesson that a migration carries the
  adopter's tooling too). Verified on a project scaffolded by 0.0.62.

## 4 · Acceptance (red first)

Held by `packages/ksor/src/math-rule.test.ts` (the rule's table and the
refusal), `packages/content/src/ingest/chunking.test.ts` (6) and the browser
test in `packages/ksor/src/scaffold-e2e.integration.test.ts` (1, 2, 4, 5). Item
3 is held on the real checker by that same fixture, which `pnpm build` checks
before the site is built. The MCP half of 2 has no door test of its own: the
kernel is unchanged, and 6 proves the stored body is the source byte-exact.

1. A fixture document with one display block and three inline expressions
   (including one containing `_`, `*` and `[^1]`) renders as KaTeX on the static
   site, in both themes, with zero external requests.
2. The same document's `/md/` twin, `llms-full.txt` entry and MCP `read` reply
   are byte-identical to the source.
3. `pnpm check` passes it: the `[^1]` inside maths is not a footnote, and a
   `](` inside maths is not a link.
4. A sentence `costs $5 and $10` renders as text, unchanged.
5. `\frac{1}{` (unbalanced) refuses the site build with `ksor-math-invalid`
   naming file and line, and nothing is written.
6. Ingest of the fixture keeps the zero-overlap invariant (chunks concatenate to
   the body byte-exact) and labels its sections `prose`.

## 5 · Out of scope

Chemistry notation (`mhchem`), diagrams and plots, maths in frontmatter
(titles, descriptions), equation numbering and cross-references, interactive
maths, and any conversion of existing `$…$` content.

## 6 · Decided (owner, 2026-12-21)

1. **The grammar in §1 is approved**, including not supporting bare `$…$`.
2. **The record checker does not parse TeX.** Invalid maths is refused by the
   site build only; `pnpm check` and ingest pass it. Closing that gap would put
   KaTeX in the kernel, a guard rule 5 decision, and is left for when a real
   record needs it. The scaffold's AGENTS.md tells authors to run the build.
3. **Retrieval of maths questions is unmeasured.** A maths record calibrates
   its own floor (never copied); whether embeddings of TeX-heavy passages
   separate in-scope from near-miss questions is for the first maths record to
   measure, not something this spec promises.

[gh]: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions
[rm]: https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex
