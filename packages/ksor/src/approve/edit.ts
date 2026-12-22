/**
 * Set a value in a frontmatter block and leave every other byte alone, so an
 * approval reads as the two or three lines it changed. `yaml` can render an
 * edited document, but not in the author's own spacing: it pads `{ }` and
 * `[ ]` alike or neither.
 */
import { isCollection, isMap, isScalar, parseDocument, type YAMLMap } from "yaml";

const PARSE = { schema: "core", uniqueKeys: true, logLevel: "silent" } as const;

/** An inline actor stamp, as the profile's own examples write one. */
export function stampText(by: string, at: string): string {
  return `{ by: ${JSON.stringify(by)}, at: ${at} }`;
}

/** Where a new last key of a block mapping goes: the end of its last value's line. */
function endOf(block: string, map: YAMLMap): number {
  const last = map.items.at(-1);
  const value = last?.value;
  const range =
    (isScalar(value) || isCollection(value) ? value.range : null) ??
    (isScalar(last?.key) ? last.key.range : null);
  const end = block.slice(0, range?.[1] ?? block.length).trimEnd().length;
  const newline = block.indexOf("\n", end);
  return newline === -1 ? block.length : newline;
}

/** `text` is YAML source for the value at `at`. The caller checks the result. */
export function setIn(block: string, at: readonly string[], text: string): string {
  const doc = parseDocument(block, PARSE);
  const node: unknown = doc.getIn(at, true);
  if ((isScalar(node) || isCollection(node)) && node.range != null) {
    const [start] = node.range;
    const end = start + block.slice(start, node.range[1]).trimEnd().length;
    return block.slice(0, start) + text + block.slice(end);
  }
  const key = at.at(-1) ?? "";
  const parent: unknown = at.length === 1 ? doc.contents : doc.getIn(at.slice(0, -1), true);
  if (!isMap(parent) || parent.items.length === 0) {
    // No parent to add to: write the whole path, one key per line.
    const lines = at.map((name, depth) => `${"  ".repeat(depth)}${name}:`).join("\n");
    return `${block.trimEnd()}\n${lines} ${text}`;
  }
  if (parent.flow === true) {
    const end = block.lastIndexOf("}", (parent.range?.[1] ?? 0) - 1);
    const before = block.slice(0, end).trimEnd();
    return `${before}${before.endsWith(",") ? "" : ","} ${key}: ${text}${block.slice(before.length)}`;
  }
  const first = parent.items[0]?.key;
  const keyAt = isScalar(first) ? (first.range?.[0] ?? 0) : 0;
  const indent = block.slice(block.lastIndexOf("\n", keyAt - 1) + 1, keyAt);
  const end = endOf(block, parent);
  return `${block.slice(0, end)}\n${indent}${key}: ${text}${block.slice(end)}`;
}
