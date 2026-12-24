import path from "node:path";

import { defineConfig } from "fumadocs-mdx/config";
import { rehypeCodeDefaultOptions } from "fumadocs-core/mdx-plugins";
import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";
import { remarkCodeTab } from "fumadocs-core/mdx-plugins/remark-code-tab";
import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";
import katex from "katex";
import { rehypeGithubAlerts } from "./lib/alert-rule";
import { rehypeEmbeds } from "./lib/embed-rule";
import { rehypeFootnoteSources } from "./lib/footnote-rule";
import { mathMarks, rehypeMath, remarkGithubMath } from "./lib/math-rule";
import { rehypeMermaid } from "./lib/mermaid-rule";
import { remarkPictureReferences, remarkPictures } from "./lib/picture-rule";
import { rehypeStackedTables } from "./lib/table-rule";
import { isAttachment } from "./lib/attachment-rule";
import { rehypeTeachingAid } from "./lib/teaching-aid-rule";
import { STAGE_DIR } from "./lib/stage-manifest";

type Page = Parameters<typeof replaceSource>[0];
type Nodes = Parameters<typeof replaceSource>[1];

/**
 * `## Fees [#fees]`: fumadocs takes the name out itself, but keeps the words as
 * they were before a formula beside them lost its dollar. So take them again.
 */
function withoutItsName(file: Page, heading: Extract<Nodes, { type: "heading" }>): void {
  const last = heading.children.at(-1);
  if (last?.type !== "text") return;
  const written = String(file).slice(last.position?.start.offset, last.position?.end.offset);
  if (written.trimEnd().endsWith(`[#${String(heading.data?.hProperties?.["id"])}]`))
    replaceSource(file, last, last.value, "search");
}

/**
 * A search result shows the page's words, not its code: the page drops raw
 * HTML (`<!-- -->`), shows `[^the-id]` as a small number, and draws a formula
 * without its dollars. What the footnote says is a paragraph of its own, and
 * stays findable.
 */
function remarkSearchWords() {
  return (tree: Nodes, file: Page): void => {
    const walk = (node: Nodes): void => {
      if (node.type === "html" || node.type === "footnoteReference")
        replaceSource(file, node, "", "search");
      if (node.type === "heading") withoutItsName(file, node);
      if (!("children" in node)) return;
      for (const [i, child] of node.children.entries()) {
        for (const mark of mathMarks(node.children, i))
          replaceSource(file, mark, mark.value, "search");
        walk(child);
      }
    };
    walk(tree);
  };
}

/**
 * Draw one diagram, at build time. Imported on the first one, so a record
 * without a diagram never loads the library. Exact-pinned like KaTeX: its
 * output is part of the page. `strict` is not the record's to loosen, and
 * mermaid ignores a diagram that tries.
 *
 * One instance per theme, because settings belong to the instance and pages
 * are compiled at the same time.
 */
const drawers = new Map<string, ReturnType<typeof import("mermaid").createMermaid>>();
async function drawDiagram(id: string, source: string, theme: "default" | "dark"): Promise<string> {
  let drawer = drawers.get(theme);
  if (drawer === undefined) {
    drawer = (await import("mermaid")).createMermaid();
    drawer.initialize({ startOnLoad: false, securityLevel: "strict", theme });
    drawers.set(theme, drawer);
  }
  return (await drawer.render(id, source)).svg;
}

export default defineConfig({
  mdxOptions: {
    /**
     * A bundle-absolute image (`![chart](/chart.png)`) resolves against the
     * STAGE, which is where `/`-rooted links resolve everywhere else in the
     * record.
     *
     * OKF §6.1 allows both link forms and record spec §2.3 says the record
     * carries both, so the checker accepts `/chart.png` and staging copies the
     * file to `.staged-knowledge/chart.png`. fumadocs' `remarkImage` is applied
     * by default and resolves a `/`-rooted src against `<cwd>/public` — a
     * directory this scaffold does not have — so it emitted
     * `import __img0 from "../../public/chart.png"` and the export died with
     * "Module not found" naming a path that exists nowhere in the record. Two
     * halves of one pipeline resolving the same string against two roots; this
     * gives them one root. Absolute, because `remarkImage` joins it with the
     * src and then takes a path RELATIVE to the document's directory.
     */
    remarkImageOptions: { publicDir: path.resolve(process.cwd(), STAGE_DIR) },
    /**
     * A fence in a language the highlighter does not carry renders as PLAIN
     * TEXT rather than failing the build.
     *
     * A record is not a code project: an author writing ```promql, ```logql or
     * ```gotemplate is describing their own stack, and the highlighter throws on a
     * language it has no grammar for. Without this, one fence anywhere in the
     * record takes the whole site down with a stack trace naming a file in
     * node_modules — found live on a real 187-document handbook, where three
     * such languages appeared across 3,000 fences.
     *
     * The defaults are SPREAD, not replaced: `RehypeCodeOptions` is a full
     * options object (it requires `themes`), so passing the two keys alone
     * type-errors on a manager that resolves fumadocs fresh rather than from
     * the pinned lockfile — found in CI on the npm and bun scaffolds, which
     * ship no lockfile by design (decision 25).
     */
    rehypeCodeOptions: {
      ...rehypeCodeDefaultOptions,
      // The defaults' own palettes, `github-light` and `github-dark`, are drawn
      // for a white page and a black one. A code block here sits on `--muted`
      // (app/global.css), where their comments and keywords fall under the
      // 4.5:1 a reader needs. This pair is GitHub's newer one and clears it.
      themes: { light: "github-light-default", dark: "github-dark-default" },
      fallbackLanguage: "text",
      // `language-text` on every block that is not code, which app/global.css
      // sets as a passage: one with no language, with a plain one by any of its
      // names, or with one the highlighter does not carry.
      addLanguageClass: true,
      defaultLanguage: "text",
      langAlias: { txt: "text", plain: "text", plaintext: "text" },
    },
    /**
     * WHERE the teaching aid sits: after the document's introduction, which
     * is everything before its first `##` section. The plugin only marks the
     * place; the page decides whether there is a deck to put there. See
     * lib/teaching-aid-rule.ts.
     */
    // The function form, because one plugin has to run before fumadocs' own
    // highlighter. The rest keep the order the array form gave them: after the
    // highlighter and before the table of contents.
    rehypePlugins: ([highlight, toc]) => [
      /** A `mermaid` fence, as the diagram it describes. See lib/mermaid-rule.ts. */
      [rehypeMermaid, { draw: drawDiagram, warn: (message: string) => console.warn(message) }],
      highlight,
      [rehypeTeachingAid, { isAttachment }],
      /**
       * A passage the reader must not miss, as a CALLOUT.
       *
       * GitHub's alert syntax: a blockquote whose first line is `[!WARNING]`.
       * GitHub renders it as a styled alert, every other viewer renders an
       * ordinary blockquote carrying a visible label, and it reaches `/md/`
       * and `llms-full.txt` as the author's blockquote rather than as markup.
       *
       * Not `:::warning`. fumadocs ships `remarkAdmonition` for that form and
       * deprecates it in favour of a `remark-directive` setup — but the deeper
       * objection is that `:::` is a dialect, and a record written in one
       * renders as literal punctuation everywhere it is read outside this site.
       *
       * REHYPE rather than remark, and lib/alert-rule.ts records why: the
       * record's markdown is serialized from the mdast, so converting there
       * publishes this site's React component to the agent surface.
       */
      rehypeGithubAlerts,
      /**
       * An interactive page the document points at, as a click-to-load
       * frame. Authored as an ordinary link titled `embed`, so the record
       * stays CommonMark and every other reader of it sees a link.
       *
       * REHYPE, so `/md/` and `llms-full.txt` keep the author's link
       * rather than this site's component. See lib/embed-rule.ts.
       */
      rehypeEmbeds,
      /**
       * Footnotes, taken out of the text for the page's one Sources list.
       * Before `rehypeMath`, so maths in a note is still its TeX rather than
       * KaTeX's markup read back as words. See lib/footnote-rule.ts.
       */
      [rehypeFootnoteSources, { isAttachment }],
      /**
       * Renders the maths `remarkGithubMath` marked, below. It only ever sees
       * the two classes that rule sets, so a fence in any other language is
       * left to the highlighter exactly as before.
       */
      [
        rehypeMath,
        {
          render: (tex: string, displayMode: boolean) =>
            fromHtmlIsomorphic(katex.renderToString(tex, { displayMode }), { fragment: true })
              .children,
        },
      ],
      /** Tables of three or more columns, as cards in a narrow column. See lib/table-rule.ts. */
      rehypeStackedTables,
      toc,
    ],
    /**
     * Alternative versions of the same instruction, as TABS.
     *
     * A record often has to say the same thing twice — one way for one tool,
     * one for another — and stacking both is how a reader follows the wrong
     * one. `remarkCodeTab` turns consecutive fenced blocks that declare a
     * `tab="…"` into a tab group.
     *
     * The reason this works HERE, where a JSX `<Tabs>` cannot: a fence's info
     * string is free text in CommonMark. `\`\`\`bash tab="Claude Code"` is a
     * perfectly ordinary bash block to every other markdown reader, which sees
     * both blocks one after another and is not misled — it just does not get
     * to pick. So the record stays framework-free (critical rule 2) and the
     * site still renders the affordance.
     *
     * `CodeBlockTabs` rather than `Tabs`, and the difference is not cosmetic:
     * only that branch honours `tab-group`, which is what makes ONE choice
     * apply to every group on the page and persist to the next visit. The
     * `Tabs` branch drops the attribute silently, so a reader with a
     * ten-section document would pick their tool ten times (verified against
     * fumadocs-core 16.15.4, remark-code-tab.js).
     */
    remarkPlugins: [
      [remarkCodeTab, { Tabs: "CodeBlockTabs" }],
      /**
       * Maths, in GitHub's two code-shaped forms: a fence whose info string is
       * `math`, and `$`…`$` inline. Both are CommonMark already, so every other
       * reader shows the author's TeX in code; this site renders it.
       *
       * REMARK, and only by marking nodes: fumadocs highlights fences before
       * any rehype plugin of ours runs. Invalid TeX refuses the build
       * (`ksor-math-invalid`) rather than publishing an error box. See
       * lib/math-rule.ts and specs/ksor/math/spec.md.
       */
      [
        remarkGithubMath,
        {
          validate: (tex: string, display: boolean) => {
            katex.renderToString(tex, { displayMode: display, throwOnError: true });
          },
        },
      ],
      /** `![alt][ref]`, as the picture it stands for. See lib/picture-rule.ts. */
      remarkPictureReferences,
      /** A picture's light copy, beside the author's own. See lib/picture-rule.ts. */
      remarkPictures,
      remarkSearchWords,
    ],
  },
});
