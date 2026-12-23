/**
 * The frontmatter keys a record keeps to itself (record spec §4,
 * `private_keys`): taken out of a document before any surface holds it.
 *
 * Every surface serves a document's frontmatter whole, because §2.7 preserves
 * the keys the profile does not know — so an internal key such as `editors:`
 * is published with the rest unless the policy names it.
 *
 * It runs where a publication is MADE, not where it is read: site staging,
 * the bundles, and ingest. After those three nothing downstream holds the
 * value, so no route and no query has to remember to hide it.
 */
import { parseDocument, stringify, isMap, isScalar } from "yaml";

import { splitFrontmatter } from "./frontmatter.js";

const NOTICE = "# withheld by .ksor/governance.yaml: ";

/** The line left in place, so a reader of the document knows something was withheld. */
function notice(keys: readonly string[]): string {
  return `${NOTICE}${keys.join(", ")}`;
}

/** The keys a published block says it is without. */
export function withheldKeys(block: string): string[] {
  const line = block.split("\n").find((l) => l.startsWith(NOTICE));
  return line === undefined ? [] : line.slice(NOTICE.length).split(", ");
}

/** Deep equality over plain YAML data, blind to key order. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a);
  return (
    left.length === Object.keys(b).length &&
    left.every(([key, value]) => key in b && same(value, (b as Record<string, unknown>)[key]))
  );
}

function read(block: string): Record<string, unknown> | null {
  const split = splitFrontmatter(`---\n${block}\n---\n`, "(withheld)");
  return split.ok ? split.frontmatter : null;
}

/**
 * The block without `keys`, every other byte the author's own. A comment
 * touching a withheld key goes with it, on either side: it may well say the
 * thing the key says, and a lost comment is the cheaper mistake.
 *
 * The cut is CHECKED — what remains must parse to exactly the other keys and
 * values. A shape it cannot cut (a mapping written on one line, an anchor
 * another key refers to) is written out again from its data instead.
 */
function withoutKeys(
  block: string,
  data: Record<string, unknown>,
  keys: readonly string[],
): string {
  const kept = Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)));
  const root = parseDocument(block, { schema: "core", logLevel: "silent" }).contents;
  if (isMap(root) && root.flow !== true) {
    const lines = block.split("\n");
    const starts = root.items.map((item) => {
      const at = isScalar(item.key) ? (item.key.range?.[0] ?? 0) : 0;
      return {
        key: isScalar(item.key) ? String(item.key.value) : "",
        line: block.slice(0, at).split("\n").length - 1,
      };
    });
    const cut = new Set<number>();
    starts.forEach(({ key, line }, index) => {
      if (!keys.includes(key)) return;
      const end = starts[index + 1]?.line ?? lines.length;
      for (let i = line; i < end; i += 1) cut.add(i);
      for (let i = line - 1; i >= 0 && /^\s*#/.test(lines[i] ?? ""); i -= 1) cut.add(i);
    });
    const text = lines.filter((_, i) => !cut.has(i)).join("\n");
    const again = read(text);
    if (again !== null && same(again, kept)) return text;
  }
  return Object.keys(kept).length === 0 ? "" : stringify(kept).trimEnd();
}

/**
 * A frontmatter block with the private keys taken out and a note saying so.
 * Returned untouched when it holds none of them.
 */
export function publishedBlock(block: string, privateKeys: readonly string[]): string {
  if (privateKeys.length === 0) return block;
  const data = read(block);
  if (data === null) return block;
  const held = privateKeys.filter((key) => key in data);
  if (held.length === 0) return block;
  const rest = withoutKeys(block, data, held).replace(/\n+$/, "");
  return rest === "" ? notice(held) : `${rest}\n${notice(held)}`;
}

/**
 * A whole document as a publication carries it: the same bytes, less the
 * private keys. The body is never touched — a value also written in the prose
 * is the author's to remove.
 */
export function publishedText(text: string, privateKeys: readonly string[]): string {
  if (privateKeys.length === 0) return text;
  const split = splitFrontmatter(text, "(published)");
  if (!split.ok || split.frontmatter === null) return text;
  const block = publishedBlock(split.block, privateKeys);
  return block === split.block ? text : `---\n${block}\n---\n${split.body}`;
}
