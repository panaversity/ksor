/**
 * A document's footnotes, lifted out of its text so the page lists each source
 * ONCE, in its Sources list, at the end of the page.
 *
 * The record cites a claim with a GFM footnote keyed on a source's id (record
 * spec §2.3). GFM renders the notes as a numbered list inside the text, under
 * a "Footnotes" heading it hides from sight but "On this page" still listed —
 * and the page then printed every source a second time, keyed `[^the-id]`
 * where the text shows "1". Reported from a live project, 2026-12-22.
 *
 * So this rule takes the notes OUT of the text and hands them to the page as
 * data (`export let sourceNotes`, read as `page.data._exports.sourceNotes`).
 * components/governance.tsx renders them numbered to match the superscripts,
 * linked to their source and back to each citation, followed by the sources
 * nothing cites.
 *
 * A note's words are kept as TEXT: a footnote here is a citation, and emphasis
 * inside one is lost. The first link inside one is kept as the note's link.
 *
 * A SUMMARY keeps its footnotes where GFM puts them: it is rendered inside its
 * parent's page, which reads only the parent's export, so lifting them there
 * would lose them.
 *
 * REHYPE, for the reason lib/alert-rule.ts records: `/md/` and `llms-full.txt`
 * keep the author's footnotes exactly as written. A LEAF, with no imports.
 */

/** The export the page reads. */
export const SOURCE_NOTES_EXPORT = "sourceNotes";

/** One note, as the page renders it. */
export interface SourceNote {
  /** Its element id, which the superscript in the text links to. */
  readonly id: string;
  /** The source id its label names, lowercased. */
  readonly label: string;
  /** The author's words, as text. */
  readonly words: string;
  /** The first link inside the note, when it carries one of its own. */
  readonly href: string | null;
  /** Where its back-links return: one per time the text cites it. */
  readonly backlinks: readonly { readonly href: string; readonly label: string }[];
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  data?: unknown;
}

/** GFM's id for a note: `user-content-fn-<label>`. */
const NOTE_ID = /^user-content-fn-(.+)$/;

function isElement(node: HastNode, tagName: string): boolean {
  return node.type === "element" && node.tagName === tagName;
}

function classesOf(node: HastNode): string[] {
  const value = node.properties?.["className"];
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? value.split(/\s+/) : [];
}

function isBackLink(node: HastNode): boolean {
  return (
    isElement(node, "a") &&
    (classesOf(node).includes("data-footnote-backref") ||
      node.properties?.["dataFootnoteBackref"] !== undefined)
  );
}

function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

function firstLink(nodes: readonly HastNode[]): string | null {
  for (const node of nodes) {
    const href = isElement(node, "a") ? node.properties?.["href"] : undefined;
    if (typeof href === "string") return href;
    const inner = firstLink(node.children ?? []);
    if (inner !== null) return inner;
  }
  return null;
}

/** The notes section and where it sits, so it can be taken out. */
function findNotes(node: HastNode): { parent: HastNode; index: number } | null {
  const children = node.children ?? [];
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as HastNode;
    if (isElement(child, "section") && child.properties?.["dataFootnotes"] !== undefined) {
      return { parent: node, index };
    }
    const found = findNotes(child);
    if (found !== null) return found;
  }
  return null;
}

/** One note's data, read from GFM's `<li>`. */
function noteOf(item: HastNode): SourceNote | null {
  const id = item.properties?.["id"];
  if (typeof id !== "string") return null;
  const label = NOTE_ID.exec(id)?.[1]?.toLowerCase();
  if (label === undefined) return null;
  const parts: HastNode[] = [];
  const backlinks: { href: string; label: string }[] = [];
  const visit = (nodes: readonly HastNode[]): void => {
    for (const node of nodes) {
      if (isBackLink(node)) {
        const href = node.properties?.["href"];
        const aria = node.properties?.["ariaLabel"];
        if (typeof href === "string") {
          backlinks.push({ href, label: typeof aria === "string" ? aria : "Back to the text" });
        }
      } else if (isElement(node, "p")) {
        visit(node.children ?? []);
        parts.push({ type: "text", value: " " });
      } else {
        parts.push(node);
      }
    }
  };
  visit(item.children ?? []);
  const words = parts.map(textOf).join("").replace(/\s+/g, " ").trim();
  return { id, label, words, href: firstLink(parts), backlinks };
}

/** A plain value as an ESTree expression, for the export. */
function estreeOf(value: unknown): unknown {
  if (Array.isArray(value)) return { type: "ArrayExpression", elements: value.map(estreeOf) };
  if (value !== null && typeof value === "object") {
    return {
      type: "ObjectExpression",
      properties: Object.entries(value).map(([key, inner]) => ({
        type: "Property",
        kind: "init",
        method: false,
        shorthand: false,
        computed: false,
        key: { type: "Literal", value: key },
        value: estreeOf(inner),
      })),
    };
  }
  return { type: "Literal", value };
}

/** `export let <name> = <value>`, as MDX carries an export through rehype. */
function exportOf(name: string, value: unknown): HastNode {
  return {
    type: "mdxjsEsm",
    value: "",
    data: {
      estree: {
        type: "Program",
        sourceType: "module",
        body: [
          {
            type: "ExportNamedDeclaration",
            attributes: [],
            specifiers: [],
            source: null,
            declaration: {
              type: "VariableDeclaration",
              kind: "let",
              declarations: [
                {
                  type: "VariableDeclarator",
                  id: { type: "Identifier", name },
                  init: estreeOf(value),
                },
              ],
            },
          },
        ],
      },
    },
  };
}

/** Rehype plugin: take a document's footnotes out of its text, for its Sources list. */
export function rehypeFootnoteSources(options?: {
  /** lib/attachment-rule.ts's `isAttachment`, handed in so this stays a leaf. */
  readonly isAttachment?: (baseName: string) => boolean;
}): (tree: HastNode, file?: { readonly path?: string }) => void {
  return (tree, file) => {
    const name = (file?.path ?? "").split(/[/\\]/).pop() ?? "";
    if (options?.isAttachment?.(name) === true) return;
    const found = findNotes(tree);
    if (found === null) return;
    const section = (found.parent.children ?? [])[found.index] as HastNode;
    const notes: SourceNote[] = [];
    for (const child of section.children ?? []) {
      if (!isElement(child, "ol")) continue;
      for (const item of child.children ?? []) {
        if (!isElement(item, "li")) continue;
        const note = noteOf(item);
        if (note !== null) notes.push(note);
      }
    }
    found.parent.children?.splice(found.index, 1);
    tree.children = [...(tree.children ?? []), exportOf(SOURCE_NOTES_EXPORT, notes)];
  };
}
