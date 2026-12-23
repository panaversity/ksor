/** Reading and writing an owner's package.json, which is formatted as their repository is. */

/** Some editors on Windows put this first, and npm, pnpm and bun read past it. */
const MARK = "\uFEFF";

type Table = Record<string, unknown>;

const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The object in it, or null when it cannot be read. */
export function parseManifest(text: string): Table | null {
  try {
    const value: unknown = JSON.parse(text.startsWith(MARK) ? text.slice(1) : text);
    return isTable(value) ? value : null;
  } catch {
    return null;
  }
}

/** One table of it, empty when the file or the table is not there to read. */
export function tableIn(manifest: string | null, key: string): Table {
  const table = manifest === null ? undefined : parseManifest(manifest)?.[key];
  return isTable(table) ? table : {};
}

/**
 * The file with this in it, written as it was before: at a fixed indentation the
 * one line that changes arrives as an unreviewable whole-file hunk, and their
 * next formatter run reverts it. Where nothing changes it is the same text: a
 * list they keep on one line would otherwise be spread out by every upgrade.
 */
export function rewritten(before: string, value: Table): string {
  if (JSON.stringify(parseManifest(before)) === JSON.stringify(value)) return before;
  // Only structural newlines are real here: one inside a string is already the
  // two characters `\n`.
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const text = JSON.stringify(value, null, indentOf(before)).replaceAll("\n", eol);
  return `${before.startsWith(MARK) ? MARK : ""}${text}${/\r?\n$/.test(before) ? eol : ""}`;
}

/** The indentation it is written in: their string, or none when it is minified. */
function indentOf(json: string): string | number {
  const indent = /\n([ \t]+)\S/.exec(json)?.[1];
  // No indented member at all: either minified, or one line. Re-indenting it
  // would be the rewrite this exists to avoid, so it stays as it is.
  if (indent === undefined) return json.includes("\n") ? 2 : 0;
  // `JSON.stringify` caps a string indent at 10 characters and ignores one
  // built of anything else, so a value it would not honour is not offered to it.
  return indent.length <= 10 && /^( +|\t+)$/.test(indent) ? indent : 2;
}
