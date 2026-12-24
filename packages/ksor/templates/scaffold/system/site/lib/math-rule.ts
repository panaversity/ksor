/**
 * What makes maths in the record: GitHub's two code-shaped forms, unchanged.
 *
 *     ```math
 *     x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
 *     ```
 *
 *     so $`x^2 - 5x + 6 = 0`$ has two roots
 *
 * The reason these and not `$x^2$`: both are CommonMark already — a fenced
 * block and a code span — so the record stays CommonMark (critical rule 2) and
 * every reader of it outside this site shows the author's TeX verbatim, in
 * code, where `_` and `*` cannot be mangled into emphasis. GitHub renders both
 * as maths. A bare `$…$` is a dialect, and under the common renderer it turns
 * `costs $5 and $10` into an equation; that is not supported here, on purpose.
 * specs/ksor/math/spec.md is the contract.
 *
 * REMARK rather than rehype, unlike the alert rule, and only by setting
 * `data`: fumadocs runs its highlighter before any rehype plugin of ours, so
 * a ```math fence would already be highlighted code by then. Setting
 * `data.hName` changes what the NODE becomes in hast and nothing about the
 * markdown — and the machine surfaces (`/md/`, `llms-full.txt`) republish the
 * staged bytes anyway (lib/stage-manifest.ts), so an agent reads the author's
 * TeX either way. `rehypeMath` then renders the two classes set here.
 *
 * A LEAF: no imports. KaTeX arrives as the `validate` and `render`
 * options from source.config.ts, so the tests can hold the rule without installing it.
 */

/** The code spans that are maths, and — the larger half — those that are not. */
export const INLINE_MATH_CASES = [
  // GitHub's inline form.
  { source: "so $`x^2`$ grows", math: true },
  { source: "$`a_1 * b_2`$", math: true },
  { source: "roots $`x = \\frac{-b}{2a}`$.", math: true },
  // Ordinary code, which must stay code.
  { source: "run `pnpm build` first", math: false },
  { source: "costs $5 and `x` $10", math: false },
  { source: "costs $`5`", math: false },
  { source: "`5`$ each", math: false },
  // An escaped dollar is a literal dollar beside code, not an opener.
  { source: "\\$`x`$", math: false },
] as const;

/**
 * Whether the code span occupying `source[start, end)` (backticks included)
 * is GitHub inline maths: a `$` hard against each backtick, the opening one
 * not escaped.
 *
 * Read from the SOURCE, not the parsed text: in the tree `\$` and `$` are the
 * same character, and only the bytes say which the author wrote.
 */
export function isInlineMath(source: string, start: number, end: number): boolean {
  return source[start - 1] === "$" && source[end] === "$" && source[start - 2] !== "\\";
}

interface Point {
  line: number;
  offset?: number;
}

/** The slice of mdast this touches, written structurally rather than imported. */
interface MathNode {
  type: string;
  value?: string;
  lang?: string | null;
  children?: MathNode[];
  position?: { start: Point; end: Point };
  data?: Record<string, unknown>;
}

interface MathFile {
  path?: string;
  value?: unknown;
}

export interface MathOptions {
  /** Throws when `tex` is not valid; source.config.ts passes KaTeX here. */
  validate: (tex: string, display: boolean) => void;
}

/** The refusal for TeX KaTeX cannot render. Named so the docs can cite it. */
export const MATH_INVALID = "ksor-math-invalid";

const STAGED = ".staged-knowledge/";

/** The record's own path for a staged file — the one an author can open. */
function recordPath(path: string | undefined): string {
  if (path === undefined) return "an unnamed document";
  const normalized = path.replaceAll("\\", "/");
  const at = normalized.lastIndexOf(STAGED);
  return at === -1 ? normalized : `knowledge/${normalized.slice(at + STAGED.length)}`;
}

function refuse(file: MathFile, node: MathNode, tex: string, cause: unknown): never {
  const where = `${recordPath(file.path)}:${node.position?.start.line ?? "?"}`;
  const reason = cause instanceof Error ? cause.message : String(cause);
  throw new Error(
    `${MATH_INVALID}: ${where} — \`${tex}\` is not valid TeX (${reason})\n` +
      "  why: a page must not publish an equation that renders as an error, and a reader cannot tell a typo from a claim\n" +
      "  fix: correct the expression in the document; GitHub renders the same block, so you can check it there",
  );
}

function asMath(node: MathNode, tex: string, display: boolean): void {
  node.data = {
    ...node.data,
    hName: display ? "div" : "span",
    hProperties: { className: ["math", display ? "math-display" : "math-inline"] },
    hChildren: [{ type: "text", value: tex }],
  };
}

export function remarkGithubMath(options: MathOptions): (tree: MathNode, file: MathFile) => void {
  return (tree, file) => {
    const source = typeof file.value === "string" ? file.value : String(file.value ?? "");

    const visit = (node: MathNode): void => {
      const children = node.children;
      if (children === undefined) return;
      for (const [i, child] of children.entries()) {
        if (child.type === "code" && child.lang === "math") {
          const tex = child.value ?? "";
          try {
            options.validate(tex, true);
          } catch (error) {
            refuse(file, child, tex, error);
          }
          asMath(child, tex, true);
          continue;
        }

        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        const before = children[i - 1];
        const after = children[i + 1];
        if (
          child.type === "inlineCode" &&
          start !== undefined &&
          end !== undefined &&
          isInlineMath(source, start, end) &&
          before?.type === "text" &&
          before.value?.endsWith("$") &&
          after?.type === "text" &&
          after.value?.startsWith("$")
        ) {
          const tex = child.value ?? "";
          try {
            options.validate(tex, false);
          } catch (error) {
            refuse(file, child, tex, error);
          }
          before.value = before.value.slice(0, -1);
          after.value = after.value.slice(1);
          asMath(child, tex, false);
          continue;
        }

        visit(child);
      }
    };

    visit(tree);
  };
}

/** A node of the tree after `remarkGithubMath`, as mdast's own types also describe it. */
type Marked = Pick<MathNode, "type" | "position"> & { value?: string; data?: { hName?: string } };

/** One `$` of a formula in the author's bytes, as an mdast text whose value replaces it. */
export interface MathMark {
  type: "text";
  value: string;
  position: Record<"start" | "end", { line: number; column: number; offset: number }>;
}

/**
 * The two `$` of the formula at `index`, for a surface made from the author's
 * bytes: the marking above takes them out of the tree only. None for any other
 * node. Found from the formula, because GFM can leave the text beside it
 * without a position.
 *
 * A mark gives way to a space, not to nothing, where two code spans would
 * touch: `` `a``b` `` is one span.
 */
export function mathMarks(children: readonly Marked[], index: number): MathMark[] {
  const node = children[index];
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (!isMarkedInline(node) || start === undefined || end === undefined) return [];
  const previous = children.slice(0, index).findLast(isShown);
  const next = children.slice(index + 1).find(isShown);
  // Between two formulas only the first leaves the space.
  const opening = previous?.type === "inlineCode" && !isMarkedInline(previous) ? " " : "";
  const closing = next?.type === "inlineCode" ? " " : "";
  return [mark(start - 1, opening), mark(end, closing)];
}

function mark(offset: number, value: string): MathMark {
  const at = (point: number) => ({ line: 1, column: 1, offset: point });
  return { type: "text", value, position: { start: at(offset), end: at(offset + 1) } };
}

function isMarkedInline(node: Marked | undefined): boolean {
  return node?.type === "inlineCode" && node.data?.hName === "span";
}

/** `mdxJsxFlowElement` is what fumadocs has made of a picture by now: the record itself has no JSX. */
const NOT_SHOWN = new Set([
  "html",
  "footnoteReference",
  "image",
  "imageReference",
  "mdxJsxFlowElement",
]);

/** Whether a search result shows anything of this node. */
function isShown(node: Marked): boolean {
  return node.type === "text" ? node.value !== "" : !NOT_SHOWN.has(node.type);
}

/** The slice of hast this touches, written structurally for the same reason. */
interface HastNode {
  type: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

export interface MathRenderOptions {
  /** The expression as hast. It was validated above, so this does not refuse. */
  render: (tex: string, display: boolean) => unknown[];
}

/** Replaces each element `remarkGithubMath` marked with the drawn expression. */
export function rehypeMath(options: MathRenderOptions): (tree: HastNode) => void {
  const visit = (node: HastNode): void => {
    node.children = node.children?.flatMap((child) => {
      const classes = child.properties?.["className"];
      const display = Array.isArray(classes) && classes.includes("math-display");
      if (display || (Array.isArray(classes) && classes.includes("math-inline"))) {
        const tex = child.children?.map((text) => text.value ?? "").join("") ?? "";
        return options.render(tex, display) as HastNode[];
      }
      visit(child);
      return [child];
    });
  };
  return visit;
}
