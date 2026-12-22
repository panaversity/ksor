/**
 * A diagram the document draws, as a DIAGRAM: an ordinary fenced block whose
 * language is `mermaid`.
 *
 * Chosen the way the maths and alert forms were, for what it does everywhere
 * the record is read that is NOT this site. GitHub draws the same block.
 * `/md/`, `llms-full.txt` and the agent server carry the author's source, which
 * an agent reads better than any picture of it. Every other viewer shows a code
 * block. No grammar is added to `knowledge/`.
 *
 * Drawn at BUILD time, so a reader downloads a picture and no drawing library.
 * A diagram that cannot be drawn stays the code block it is everywhere else,
 * and the build says which one and why: unlike bad maths, its source is still
 * readable, and a diagram GitHub accepts must not take the whole site down.
 *
 * REHYPE, for the reason lib/alert-rule.ts records, and BEFORE the highlighter:
 * after it the fence is coloured spans and the source is gone. A LEAF: the
 * drawing arrives as an option from source.config.ts.
 */
import { createHash } from "node:crypto";

/** The slice of hast this touches, written structurally: see alert-rule.ts. */
interface MermaidNode {
  type: string;
  tagName?: string;
  properties?: { className?: unknown };
  children?: MermaidNode[];
  value?: string;
  name?: string;
  attributes?: { type: "mdxJsxAttribute"; name: string; value: string }[];
  position?: { readonly start: { readonly line: number } };
}

export interface MermaidOptions {
  /** Draw one diagram as SVG markup, or throw saying why it cannot be drawn. */
  readonly draw: (id: string, source: string, theme: "default" | "dark") => Promise<string>;
  readonly warn: (message: string) => void;
}

function textOf(node: MermaidNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

/** The source of a diagram fence, or null for any other node. An empty fence is a slip, not a diagram. */
function sourceOf(node: MermaidNode): string | null {
  if (node.type !== "element" || node.tagName !== "pre") return null;
  const code = node.children?.find((child) => child.type === "element");
  const classes = code?.tagName === "code" ? code.properties?.className : undefined;
  if (code === undefined || !Array.isArray(classes) || !classes.includes("language-mermaid")) {
    return null;
  }
  const source = textOf(code).trim();
  return source === "" ? null : source;
}

/**
 * Anything the reader's browser would fetch when the picture is shown. A link
 * is not: nothing is requested until it is clicked. This site makes no request
 * to another host on its own, and a diagram is not where that changes.
 */
const FETCHES = /<image\b|<foreignObject\b|<script\b|@import|url\(\s*["']?(?!#)/i;

/** Depth-first, so a diagram inside a list item or an alert is found too. */
function fencesOf(node: MermaidNode, found: { parent: MermaidNode[]; at: number }[] = []) {
  const children = node.children ?? [];
  for (const [at, child] of children.entries()) {
    if (sourceOf(child) !== null) found.push({ parent: children, at });
    else fencesOf(child, found);
  }
  return found;
}

export function rehypeMermaid({
  draw,
  warn,
}: MermaidOptions): (tree: MermaidNode, file: { readonly path?: string }) => Promise<void> {
  return async (tree, file) => {
    for (const [index, { parent, at }] of fencesOf(tree).entries()) {
      const fence = parent[at];
      const source = fence === undefined ? null : sourceOf(fence);
      if (fence === undefined || source === null) continue;
      // Unique on the page, which can hold a document and its summary, and the
      // same on every build of the same file.
      const seed = `${file.path ?? ""}#${index}`.split(/[\\/]/).at(-1) ?? "";
      const id = `diagram-${createHash("sha256").update(`${seed}\n${source}`).digest("hex").slice(0, 10)}`;
      try {
        const light = await draw(`${id}-light`, source, "default");
        const dark = await draw(`${id}-dark`, source, "dark");
        if (FETCHES.test(light + dark)) throw new Error("it loads something from another address");
        parent[at] = {
          type: "mdxJsxFlowElement",
          name: "Diagram",
          attributes: [
            { type: "mdxJsxAttribute", name: "light", value: light },
            { type: "mdxJsxAttribute", name: "dark", value: dark },
            { type: "mdxJsxAttribute", name: "source", value: source },
          ],
          children: [],
        };
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        // The staged copy is what is compiled; the author's file is what to fix.
        const where = (file.path ?? "a document").replace(
          /^.*[\\/]\.staged-knowledge[\\/]/,
          "knowledge/",
        );
        warn(
          `[ksor] diagram not drawn, shown as its source: ${where}` +
            `${fence.position ? `:${fence.position.start.line}` : ""}\n  ${why.replaceAll("\n", "\n  ")}`,
        );
      }
    }
  };
}
