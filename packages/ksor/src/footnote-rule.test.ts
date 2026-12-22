/** Footnotes lifted out of the text, for the page's one Sources list. */
import { describe, expect, it } from "vitest";

import {
  rehypeFootnoteSources,
  type SourceNote,
} from "../templates/scaffold/system/site/lib/footnote-rule.js";

type Tree = Parameters<ReturnType<typeof rehypeFootnoteSources>>[0];

const text = (value: string): Tree => ({ type: "text", value });
const element = (
  tagName: string,
  properties: Record<string, unknown>,
  ...children: Tree[]
): Tree => ({
  type: "element",
  tagName,
  properties,
  children,
});
const back = (href: string): Tree =>
  element("a", { href, dataFootnoteBackref: "", ariaLabel: "Back to reference 1" }, text("↩"));
const page = (): Tree => ({
  type: "root",
  children: [
    element("p", {}, text("A claim.")),
    element(
      "section",
      { dataFootnotes: true },
      element("h2", { id: "footnote-label" }, text("Footnotes")),
      element(
        "ol",
        {},
        element(
          "li",
          { id: "user-content-fn-src-one" },
          element(
            "p",
            {},
            text("Source "),
            element("em", {}, text("One")),
            text(", 2026. "),
            back("#r1"),
            back("#r2"),
          ),
        ),
        element(
          "li",
          { id: "user-content-fn-src-two" },
          element(
            "p",
            {},
            element("a", { href: "https://example.com/b" }, text("Two")),
            back("#r3"),
          ),
        ),
      ),
    ),
  ],
});

/** The value the rule exports, read back out of its ESTree. */
function exported(tree: Tree): SourceNote[] {
  type Estree = {
    type: string;
    value?: unknown;
    elements: Estree[];
    properties: { key: Estree; value: Estree }[];
  };
  const valueOf = (node: Estree): unknown =>
    node.type === "ArrayExpression"
      ? node.elements.map(valueOf)
      : node.type === "ObjectExpression"
        ? Object.fromEntries(node.properties.map((p) => [String(p.key.value), valueOf(p.value)]))
        : node.value;
  const esm = tree.children?.find((child) => child.type === "mdxjsEsm") as unknown as {
    data: { estree: { body: { declaration: { declarations: { init: Estree }[] } }[] } };
  };
  return valueOf(esm.data.estree.body[0]!.declaration.declarations[0]!.init) as SourceNote[];
}

describe("rehypeFootnoteSources", () => {
  it("takes the notes out of the text and hands them over in order, with every way back", () => {
    const tree = page();
    rehypeFootnoteSources()(tree);
    expect(JSON.stringify(tree.children?.slice(0, -1))).not.toContain("Footnotes");
    expect(exported(tree)).toEqual([
      {
        id: "user-content-fn-src-one",
        label: "src-one",
        words: "Source One, 2026.",
        href: null,
        backlinks: [
          { href: "#r1", label: "Back to reference 1" },
          { href: "#r2", label: "Back to reference 1" },
        ],
      },
      {
        id: "user-content-fn-src-two",
        label: "src-two",
        words: "Two",
        href: "https://example.com/b",
        backlinks: [{ href: "#r3", label: "Back to reference 1" }],
      },
    ]);
  });

  it("leaves a document with no footnotes untouched", () => {
    const tree: Tree = { type: "root", children: [element("p", {}, text("Plain."))] };
    const before = structuredClone(tree);
    rehypeFootnoteSources()(tree);
    expect(tree).toEqual(before);
  });

  it("leaves a SUMMARY's notes in place: its page reads only the parent's", () => {
    const tree = page();
    const before = structuredClone(tree);
    rehypeFootnoteSources({ isAttachment: (name) => name.endsWith(".summary.md") })(tree, {
      path: "/stage/policies/refunds.summary.md",
    });
    expect(tree).toEqual(before);
  });
});
