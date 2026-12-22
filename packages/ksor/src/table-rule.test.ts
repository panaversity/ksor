import { describe, expect, it } from "vitest";

import { rehypeStackedTables } from "../templates/scaffold/system/site/lib/table-rule.js";

type Node = Parameters<ReturnType<typeof rehypeStackedTables>>[0];
const el = (tagName: string, ...children: readonly (Node | string)[]): Node => ({
  type: "element",
  tagName,
  children: children.map((c) => (typeof c === "string" ? { type: "text", value: c } : c)),
});
const table = (head: readonly string[], ...rows: readonly (readonly string[])[]): Node =>
  el(
    "table",
    el("thead", el("tr", ...head.map((h) => el("th", h)))),
    el("tbody", ...rows.map((r) => el("tr", ...r.map((c) => el("td", ...(c === "" ? [] : [c])))))),
  );
const cells = (node: Node): Node[] =>
  node.tagName === "td" ? [node] : (node.children ?? []).flatMap(cells);

describe("rehypeStackedTables", () => {
  it("names every cell's column on a table of three columns, wherever it sits", () => {
    const wide = table(["Role", " Approves\n up to ", "Notes"], ["Manager", "5,000", ""]);
    rehypeStackedTables()({ type: "root", children: [el("blockquote", wide)] });
    expect(wide.properties).toMatchObject({ dataStack: "", role: "table" });
    expect(cells(wide).map((c) => c.properties?.["dataLabel"])).toEqual([
      "Role",
      "Approves up to",
      "Notes",
    ]);
  });

  it("gives no label to a cell whose column has no name", () => {
    const wide = table(["", "A", "B"], ["x", "1", "2"]);
    rehypeStackedTables()(wide);
    expect(cells(wide)[0]?.properties).toEqual({ role: "cell" });
  });

  it("leaves a two-column table exactly as it was", () => {
    const narrow = table(["Word", "Means"], ["Floor", "The minimum."]);
    const before = structuredClone(narrow);
    rehypeStackedTables()(narrow);
    expect(narrow).toEqual(before);
  });
});
