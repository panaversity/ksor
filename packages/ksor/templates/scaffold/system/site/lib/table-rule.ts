/**
 * A wide table, readable on a phone.
 *
 * In a narrow column a table of three or more columns either scrolls its last
 * columns out of sight or squeezes every cell into a strip. `app/global.css`
 * shows such a table as one card per row there, each value under its column's
 * name. This rule gives the CSS what it needs: it marks the table
 * (`data-stack`) and gives each body cell the name of its column
 * (`data-label`). Two columns read well at any width and are left alone.
 *
 * The roles are explicit because a table drawn with `display: block` loses its
 * table semantics in some browsers, and a screen reader then reads its cells
 * as loose text.
 *
 * REHYPE, for the reason lib/alert-rule.ts records: `/md/` and `llms-full.txt`
 * keep the author's table. A LEAF, with no imports.
 */

/** A table with at least this many columns becomes cards in a narrow column. */
export const STACK_FROM_COLUMNS = 3;

interface TableNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TableNode[];
}

function elements(node: TableNode | undefined, tagName: string): TableNode[] {
  return (node?.children ?? []).filter((child) => child.tagName === tagName);
}

function textOf(node: TableNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

function set(node: TableNode, properties: Record<string, unknown>): void {
  node.properties = { ...node.properties, ...properties };
}

function stack(table: TableNode): void {
  const labels = elements(elements(elements(table, "thead")[0], "tr")[0], "th").map((cell) =>
    textOf(cell).replace(/\s+/g, " ").trim(),
  );
  if (labels.length < STACK_FROM_COLUMNS) return;

  set(table, { dataStack: "", role: "table" });
  for (const group of [...elements(table, "thead"), ...elements(table, "tbody")]) {
    set(group, { role: "rowgroup" });
    for (const row of elements(group, "tr")) {
      set(row, { role: "row" });
      for (const cell of elements(row, "th")) set(cell, { role: "columnheader" });
      for (const [index, cell] of elements(row, "td").entries()) {
        const label = labels[index] ?? "";
        set(cell, { role: "cell", ...(label === "" ? {} : { dataLabel: label }) });
      }
    }
  }
}

function visit(node: TableNode): void {
  if (node.tagName === "table") stack(node);
  for (const child of node.children ?? []) visit(child);
}

export function rehypeStackedTables(): (tree: TableNode) => void {
  return visit;
}
