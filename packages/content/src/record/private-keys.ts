/**
 * What a record keeps to itself (record spec §4): the notes in a document, and
 * the frontmatter keys its policy names in `private_keys`. Both are taken out
 * before any surface holds the document.
 *
 * Every surface serves a document's frontmatter whole, because §2.7 preserves
 * the keys the profile does not know — so an internal key such as `editors:`
 * is published with the rest unless the policy names it.
 *
 * It runs where a publication is MADE, not where it is read: site staging,
 * the bundles, and ingest. After those three nothing downstream holds the
 * value, so no route and no query has to remember to hide it.
 */
import { isDeepStrictEqual } from "node:util";

import { parseDocument, stringify, isMap, isScalar } from "yaml";

import { splitFrontmatter, type Page } from "./frontmatter.js";
import { WITHHELD, bodyWithoutNotes, yamlWithoutNotes } from "./notes.js";

/** The line left in place, so a reader of the document knows something was withheld. */
function notice(keys: readonly string[]): string {
  return `${WITHHELD}${keys.join(", ")}`;
}

/** The keys a published block says it is without. */
export function withheldKeys(block: string): string[] {
  const line = block.split("\n").find((l) => l.startsWith(WITHHELD));
  return line === undefined ? [] : line.slice(WITHHELD.length).split(", ");
}

function read(block: string): Record<string, unknown> | null {
  const split = splitFrontmatter(`---\n${block}\n---\n`, "(withheld)");
  return split.ok ? split.frontmatter : null;
}

/**
 * The block without `keys`, every other byte the author's own.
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
    });
    const text = lines.filter((_, i) => !cut.has(i)).join("\n");
    const again = read(text);
    if (again !== null && isDeepStrictEqual(again, kept)) return text;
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
 * A whole document as a publication carries it: the author's bytes, less the
 * notes and the private keys. Returned untouched when it holds neither. A
 * private value also written in the prose is the author's to remove.
 */
export function publishedText(text: string, privateKeys: readonly string[]): string {
  const split = splitFrontmatter(text, "(published)");
  return split.ok ? publishedPage(text, split, privateKeys).text : text;
}

/** The same of a document already taken apart, and the body it is published with. */
export function publishedPage(
  text: string,
  page: Page,
  privateKeys: readonly string[],
): { readonly text: string; readonly body: string } {
  const body = bodyWithoutNotes(page.body);
  if (page.frontmatter === null) return { text: body === page.body ? text : body, body };
  const block = publishedBlock(yamlWithoutNotes(page.block), privateKeys);
  if (block === page.block && body === page.body) return { text, body };
  return { text: `---\n${block}\n---\n${body}`, body };
}
