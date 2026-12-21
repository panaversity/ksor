---
"@panaversity/ksor": patch
---

A record can now hold maths, in GitHub's two code-shaped forms: a fence whose language is `math` for a displayed equation, and ``$`x^2`$`` inline. Both are already CommonMark (a code block and a code span), so `knowledge/` stays CommonMark: GitHub renders them as maths, and every other reader, including `/md/`, `llms-full.txt` and the MCP door, shows the author's TeX verbatim in code. The scaffolded site renders them with KaTeX at build time, with KaTeX's stylesheet and fonts bundled, so a page with maths makes no external request.

Bare `$…$` is not supported, on purpose: `costs $5 and $10` would otherwise become an equation. A malformed expression refuses the site build with `ksor-math-invalid`, naming the document's path and line; `pnpm check` does not parse TeX. Existing projects receive the new `system/site/lib/math-rule.ts`, the `source.config.ts` and `app/layout.tsx` changes, and three new site dependencies (`katex`, `rehype-katex`, `@types/katex`) through `ksor migrate --write-site`; run `pnpm install` afterwards. Contract: `specs/ksor/math/spec.md`.
