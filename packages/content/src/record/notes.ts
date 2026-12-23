/**
 * The notes an editor leaves beside the words they are about: `<!-- … -->` and
 * `[//]: # (…)` in a body, `# …` in YAML. The page shows none of them, so no
 * publication carries them (record spec §4) — an agent that read an editor's
 * open question could pass it on as the record's word.
 *
 * A note is EMPTIED and its mark kept, because a mark does work: it keeps two
 * lists apart, and it stops the code after a list from joining it. Only in a
 * heading does it go whole, where any comment at all stops the site build.
 *
 * Notes are found by the parsers that read the page and the frontmatter, never
 * by a pattern over the text: a comment inside a code sample is the document's
 * own words, and it stays.
 */
import { isDeepStrictEqual } from "node:util";

import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { CST, Lexer, parseAllDocuments } from "yaml";

/** The line ksor leaves where a key was withheld. A comment, and not a note. */
export const WITHHELD = "# withheld by .ksor/governance.yaml: ";

/** Text to put in place of `start`…`end`. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface MarkdownNode {
  readonly type: string;
  readonly value?: string;
  readonly identifier?: string;
  readonly url?: string;
  readonly position?: {
    readonly start: { readonly offset?: number | undefined };
    readonly end: { readonly offset?: number | undefined };
  };
  readonly children?: readonly MarkdownNode[];
}

const EMPTY_COMMENT = "<!-- -->";

/** Everything a note can start with; most documents hold none and are never parsed. */
const MAYBE = /<!--|\[\s*\/\/\s*\]:|\]:[\s>]*(?:#|<#?>)/;

/** To its `-->`, or to the last word of the HTML it is in when nothing closes it. */
const COMMENT = /<!--[\s\S]*?(?:-->|(?=\s*$))/g;

/** HTML that runs to a closing mark of its own, wherever that is. */
const RUNS_TO_ITS_MARK = /^\s*<(?:script|pre|style|textarea|\?|!(?!--))/i;
const A_CLOSING_MARK = /<\/|\?>|\]\]>/;

function splice(text: string, edits: readonly Edit[]): string {
  let out = "";
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/** The comments in one piece of HTML, emptied. */
function emptied(html: string, start: number): Edit[] {
  const marked = RUNS_TO_ITS_MARK.test(html);
  return [...html.matchAll(COMMENT)].flatMap((m) => {
    const note = m[0];
    // Emptying this one would take the mark that ends its block, and the page
    // after it would be read as part of the block.
    if (marked && (!note.endsWith("-->") || A_CLOSING_MARK.test(note))) return [];
    const at = start + m.index;
    return [{ start: at, end: at + note.length, text: EMPTY_COMMENT }];
  });
}

/**
 * A comment in a heading, with the space on one side of it, so that the words
 * around it are as far apart as they would be had it never been written.
 */
function taken(text: string, start: number, end: number, first: boolean, last: boolean): Edit {
  let from = start;
  let to = end;
  if (last || /\s/.test(text[end] ?? "")) while (/\s/.test(text[from - 1] ?? "")) from -= 1;
  if (first && from === start) while (/[ \t]/.test(text[to] ?? "")) to += 1;
  return { start: from, end: to, text: "" };
}

/** A body as the page's own parser reads it. */
export function parseBody(body: string): MarkdownNode {
  return fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

/** A body without its notes. Returned as it is when it holds none. */
export function bodyWithoutNotes(body: string): string {
  if (!MAYBE.test(body)) return body;
  // The parser drops a byte-order mark and counts from the character after it.
  const lead = body.startsWith("\uFEFF") ? 1 : 0;
  const edits: Edit[] = [];
  const definitions: {
    readonly identifier: string;
    readonly start: number;
    readonly end: number;
  }[] = [];
  const used = new Set<string>();

  const walk = (node: MarkdownNode, inHeading: boolean, first: boolean, last: boolean): void => {
    const start = (node.position?.start.offset ?? 0) + lead;
    const end = (node.position?.end.offset ?? 0) + lead;
    const identifier = node.identifier ?? "";
    if (node.type === "html") {
      const html = body.slice(start, end);
      if (!inHeading) edits.push(...emptied(html, start));
      else if (html.startsWith("<!--")) edits.push(taken(body, start, end, first, last));
    } else if (node.type === "definition") {
      if (identifier === "//" || node.url === "" || node.url === "#")
        definitions.push({ identifier, start, end });
    } else if (node.type === "linkReference" || node.type === "imageReference") {
      used.add(identifier);
    }
    const children = node.children ?? [];
    children.forEach((child, i) =>
      walk(child, inHeading || node.type === "heading", i === 0, i === children.length - 1),
    );
  };
  walk(parseBody(body), false, true, true);
  // A definition something links through is a link, wherever it goes. The others
  // stay definitions, emptied, so the lines after them read as they did — under
  // a label that no words on the page can turn out to be a link through.
  const free =
    !used.has("//") && (definitions.some((d) => d.identifier === "//") || !body.includes("[//]"));
  for (const { identifier, start, end } of definitions)
    if (!used.has(identifier)) edits.push({ start, end, text: `[//${free ? "" : "/"}]: # ()` });
  return splice(body, edits);
}

/** Where the comments are in a YAML text, as its own lexer reads it. */
function yamlNotes(text: string): { readonly start: number; readonly end: number }[] {
  const notes: { start: number; end: number }[] = [];
  let at = 0;
  let isValue = false;
  for (const token of new Lexer().lex(text)) {
    // The lexer's own marks are not in the text. One of them says that the next
    // token is a value, so a block of text opening with `#` is never a comment.
    if (token === CST.DOCUMENT || token === CST.FLOW_END) continue;
    if (token === CST.SCALAR) {
      isValue = true;
      continue;
    }
    if (!isValue && token.startsWith("#") && !token.startsWith(WITHHELD))
      notes.push({ start: at, end: at + token.length });
    at += token.length;
    isValue = false;
  }
  return notes;
}

function dataOf(yaml: string): unknown {
  try {
    return parseAllDocuments(yaml, { schema: "core", logLevel: "silent" }).map((d) => d.toJS());
  } catch {
    return null;
  }
}

/**
 * YAML without its notes: a document's frontmatter, or a whole companion file.
 * A comment alone on its line takes the line with it, except where that would
 * change a value (a block of text that keeps its last blank lines); there a
 * bare `#` stays.
 */
export function yamlWithoutNotes(text: string): string {
  if (!text.includes("#")) return text;
  const notes = yamlNotes(text);
  if (notes.length === 0) return text;
  const cut = splice(
    text,
    notes.map(({ start, end }) => {
      let from = start;
      while (/[ \t]/.test(text[from - 1] ?? "")) from -= 1;
      const alone = from === 0 || text[from - 1] === "\n";
      const lineBreak = /^\r?\n/.exec(text.slice(end, end + 2))?.[0] ?? "";
      if (alone && lineBreak !== "") return { start: from, end: end + lineBreak.length, text: "" };
      return { start: from, end, text: "" };
    }),
  );
  // The last line of a block has no break after it to take, so its own goes.
  const trimmed = text.endsWith("\n") ? cut : cut.replace(/\r?\n$/, "");
  if (isDeepStrictEqual(dataOf(trimmed), dataOf(text))) return trimmed;
  return splice(
    text,
    notes.map((note) => ({ ...note, text: "#" })),
  );
}
