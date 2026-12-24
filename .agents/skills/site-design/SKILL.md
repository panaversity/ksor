---
name: site-design
description: How to design or restyle the scaffolded KSoR site — its home page, document pages, theme tokens, typography and components. Use it before changing anything under packages/ksor/templates/scaffold/system/site, whenever the task mentions the site, the home page, the theme, dark mode, layout, spacing, a component's look, "make it modern/professional", or a screenshot of the site. It carries the traps this shell has already sprung, how to work on it, and the review a design change must pass before it ships; the design language and the constraints that are not negotiable (no web fonts, no authored content, static export) are in docs/DESIGN.md, which it sends you to first.
metadata:
  version: "1.3.0"
  origin: written 2026-08-22 from a full redesign pass — every trap below was hit live
---

# Designing the KSoR site

The general craft of visual design is not here — load the `frontend-design` skill for that (aesthetic
direction, type pairing, avoiding templated defaults). **The rules for this site are in
[`docs/DESIGN.md`](../../../docs/DESIGN.md): read that first.** It says what the site is, what it may
not do, and the design language. This skill is the rest of what is specific to this product: what has
already gone wrong, how to work, and how a change proves itself.

## Traps this shell has already sprung

Every one cost a live debugging round. Check them before you ship.

| Trap                                                      | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--card` is **white** in shadcn's light theme             | A "surface" painted with `bg-fd-card` is invisible on the page. Use `--muted` for a band or panel. **Fumadocs paints its own code block with `bg-fd-card`**, so fenced code read as loose monospace text with a faint outline until `.prose figure.shiki` was given `--muted` — measured 2026-08-22 at under 2% lightness between the block and the page. **It paints the CALLOUT with it too**, so a Note and a Warning both arrived as a white box with a coloured hair down one edge and the kind was legible only in the icon (2026-08-25). |
| A colour override on bare `:root`                         | Leaks into dark mode — `.dark` and `:root` have equal specificity and yours comes later. Always write the pair.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| The docs grid is `offset │ sidebar │ main │ toc │ offset` | The sidebar panel spans the offset too, so above `--fd-layout-width` (97rem default) its surface runs to the window edge while its contents sit inside. `--fd-layout-width: 100%` zeroes the offsets.                                                                                                                                                                                                                                                                                                                                           |
| The article is `max-w-[900px] mx-auto` inside `main`      | Centred in a column whose width changes with the TOC, so the prose _moves_ between documents. Cap the measure (`#nd-page:not([data-full="true"])`) and keep the TOC column held.                                                                                                                                                                                                                                                                                                                                                                |
| `DocsPage` `full`                                         | Widens the article to 1168px AND drops the TOC column — the escape hatch when a page needs the width. Our measure cap exempts `data-full="true"`.                                                                                                                                                                                                                                                                                                                                                                                               |
| Fumadocs' pager prints "Next Page"                        | Only when the neighbour has no `description`. Do not design around the label appearing.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| React splits `For {value}`                                | The server HTML contains `For <!-- -->humans`. Never assert on text that spans an interpolation.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `next/font/google`                                        | See `docs/DESIGN.md`, constraint 2. `shadcn init` adds it on its own, and it comes back every time the shadcn CLI touches the project: revert it.                                                                                                                                                                                                                                                                                                                                                                                               |
| The repo's `typecheck` does NOT cover the template's site | `packages/ksor` does not typecheck `templates/scaffold/system/site`, so a prop added to a component's TYPE but not to its destructuring passes lint, typecheck, guard, unit and integration — and fails only when a scaffold is actually built (2026-08-25). The sharpest reason the "verify on a built scaffold" rule below is not optional.                                                                                                                                                                                                   |

## How to work

**Prototype on a route, not in the shipped page.** Build variants under
`system/site/app/(home)/proto/<name>/page.tsx` in an emitted scaffold, show them side by side, let
the owner pick, then port the winner into the template and delete the prototypes. Three cheap
routes beat three rounds of describing.

**Measure, do not squint.** Read real numbers out of the browser — grid tracks, computed colours,
element positions, characters per line. "The prose jumped 134px between documents" is a finding;
"it feels off" is not. Screenshots are for judging composition; measurements are for claims.

**Verify on shipped bytes.** `pnpm build` and serve `system/site/out` statically. The dev server
hides things: the Next dev-tools badge, un-minified CSS, hot-reload state.

**Both themes, every time.** Not "and dark mode works too" — flip it and look.

## Before you call it done

- Everything under "What every page must do" in `docs/DESIGN.md` holds: look at both themes, at a
  wide window and a narrow one, and build once with `site.governance: false`.
- The browser suite below runs axe over the home page, a document with every attachment, search and
  the 404 page, and prints the rule, the element and the measured value. A program sees only part of
  what a reader meets, so go through the page with the Tab key as well.
- The static export carries what you designed: `grep` the built HTML for the thing you added.
- `pnpm fmt lint guard check:corpus typecheck test:unit test:integration` — and for anything the
  browser can see, `KSOR_E2E=1 pnpm exec vitest run --config vitest.integration.config.ts
packages/ksor/src/scaffold-e2e.integration.test.ts`, which is the ONLY suite that opens a page.
  A design change that greens the fast gates and reddens that one has not been tested.
- Any document the change made false — `docs/DESIGN.md`, `research/site-design.md`, `specs/ksor/init/spec.md`, the
  scaffolded `AGENTS.md` "Customizing the site" seams — corrected in the same commit.
- A changeset entry, because the template ships inside the npm package.
