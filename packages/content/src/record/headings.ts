/**
 * Links to a heading, the `#…` of a link: refused when the page it opens has
 * no such heading (record spec §2.3).
 *
 * The SITE makes a heading's address (fumadocs' `remark-heading`, which numbers
 * repeats with github-slugger), so this is that rule written out again, and a
 * built page is what holds the two together (`scaffold-e2e.integration.test.ts`).
 *
 * A refusal here stops both surfaces, so a correct link must never earn one. A
 * quick look at the text answers almost every link; before one is refused, the
 * parser the page is built with reads both ends of it. It is not asked first
 * because it is slow: about five seconds on a record of 723 documents.
 */
import { destinations, resolveLink, staysInside, withoutCodeBlocks } from "./citations.js";
import { distance } from "./near-miss.js";
import { bodyWithoutNotes, parseBody, type MarkdownNode } from "./notes.js";
import type { Refusal } from "./refusal.js";

const NOT_IN_AN_ADDRESS = /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc} -]/gu;

/**
 * Letters added to Unicode after github-slugger's table was made. It drops them
 * and Node keeps them, so nothing certain can be said of a heading that has one.
 */
export const NEWER_LETTERS: RegExp = new RegExp(
  `[${[
    "870-887 889-88f 897-89f 8b5 8c8-8d2 c3c c5c-c5d cdc-cdd cf3 ece 170d 1715 171f 180f 1ac1-1add",
    "1ae0-1aeb 1b4c 1c89-1c8a 1dfa 2c2f 2c5f 9ffd-9fff a7c0-a7c1 a7cc-a7db a7f1-a7f4 10570-1057a",
    "1057c-1058a 1058c-10592 10594-10595 10597-105a1 105a3-105b1 105b3-105b9 105bb-105bc",
    "105c0-105f3 10780-10785 10787-107b0 107b2-107ba 10940-10959 10d40-10d65 10d69-10d6d",
    "10d6f-10d85 10ec2-10ec7 10efa-10eff 10f70-10f85 11070-11075 110c2 1123f-11241 11380-11389",
    "1138b 1138e 11390-113b5 113b7-113c0 113c2 113c5 113c7-113ca 113cc-113d3 113e1-113e2",
    "116d0-116e3 11740-11746 11ab0-11abf 11b60-11b67 11bc0-11be0 11bf0-11bf9 11db0-11ddb",
    "11de0-11de9 11f00-11f10 11f12-11f3a 11f3e-11f42 11f50-11f5a 12f90-12ff0 1342f 13440-13455",
    "13460-143fa 16100-16139 16a70-16abe 16ac0-16ac9 16d40-16d6c 16d70-16d79 16ea0-16eb8",
    "16ebb-16ed3 16ff2-16ff6 187f8-187ff 18cff 18d09-18d1e 18d80-18df2 1aff0-1aff3 1aff5-1affb",
    "1affd-1affe 1b11f-1b122 1b132 1b155 1ccf0-1ccf9 1cf00-1cf2d 1cf30-1cf46 1df00-1df1e",
    "1df25-1df2a 1e030-1e06d 1e08f 1e290-1e2ae 1e4d0-1e4f9 1e5d0-1e5fa 1e6c0-1e6de 1e6e0-1e6f5",
    "1e6fe-1e6ff 1e7e0-1e7e6 1e7e8-1e7eb 1e7ed-1e7ee 1e7f0-1e7fe 2a6de-2a6df 2b735-2b73f",
    "2cea2-2cead 2ebf0-2ee5d 31350-33479",
  ]
    .join(" ")
    .replace(/[0-9a-f]+/g, "\\u{$&}")
    .replaceAll(" ", "")}]`,
  "u",
);

/** A heading's words as an address, before repeats are numbered. */
export function slugOf(words: string): string {
  return words.toLowerCase().replace(NOT_IN_AN_ADDRESS, "").replaceAll(" ", "-");
}

/** Numbers repeats: `same`, `same-1`, and `same-1-1` for a heading called "Same 1". */
function numbered(): (words: string) => string {
  const used = new Map<string, number>();
  return (words) => {
    const slug = slugOf(words);
    let id = slug;
    while (used.has(id)) {
      const n = (used.get(slug) ?? 0) + 1;
      used.set(slug, n);
      id = `${slug}-${n}`;
    }
    used.set(id, 0);
    return id;
  };
}

/** The words a reader sees; a picture has none, and neither has a footnote mark. */
function wordsOf(node: MarkdownNode): string {
  return node.children === undefined ? (node.value ?? "") : node.children.map(wordsOf).join("");
}

function nodesOf(root: MarkdownNode, type: string): MarkdownNode[] {
  if (root.type === type) return [root];
  return (root.children ?? []).flatMap((child) => nodesOf(child, type));
}

/** An address the author chose: `## Returns [#our-returns]`. */
const OWN_ADDRESS = /\s*\[#([^]+?)\]\s*$/;

export interface HeadingIds {
  /** Every heading's address, in the document's order. */
  readonly ids: readonly string[];
  /** False when a heading holds one of `NEWER_LETTERS`. */
  readonly certain: boolean;
}

/** Every heading of a body, as the parser that builds the page finds them. */
export function headingIds(body: string): HeadingIds {
  const number = numbered();
  let certain = true;
  const ids = nodesOf(parseBody(bodyWithoutNotes(body)), "heading").map((heading) => {
    const last = heading.children?.at(-1);
    const own = last?.type === "text" ? OWN_ADDRESS.exec(last.value ?? "")?.[1] : undefined;
    if (own !== undefined) return own;
    const words = wordsOf(heading);
    if (NEWER_LETTERS.test(words)) certain = false;
    return number(words);
  });
  return { ids, certain };
}

const PLAIN_HEADING = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
/** Marks that change which words a heading has; those are left to the parser. */
const NOT_PLAIN = /[[\]<&\\]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;
/** Raw HTML can swallow a line that looks like a heading. */
const HOLDS_HTML = /^ {0,3}</m;

/** The headings anybody can read off the text. The others are the parser's to find. */
function plainHeadingIds(body: string): readonly string[] {
  const text = withoutCodeBlocks(body).replace(/<!--[\s\S]*?-->/g, "");
  if (HOLDS_HTML.test(text)) return [];
  const number = numbered();
  return text.split("\n").flatMap((line) => {
    const words = PLAIN_HEADING.exec(line)?.[1];
    return words === undefined || NOT_PLAIN.test(words) ? [] : [number(words)];
  });
}

/** The text of a page: its document, and its summary when it has one. */
export interface PageText {
  readonly body: string;
  readonly summary: string | null;
}

/** The headings of every page a link names, each page read once. */
export interface PageHeadings {
  readonly plain: (id: string) => ReadonlySet<string>;
  readonly parsed: (id: string) => HeadingIds;
}

export function pageHeadings(pageOf: (id: string) => PageText): PageHeadings {
  const textsOf = (id: string): string[] => {
    const { body, summary } = pageOf(id);
    return summary === null ? [body] : [body, summary];
  };
  /** What the page itself answers to beside its headings: its Summary tab. */
  const tabsOf = (id: string): string[] => (pageOf(id).summary === null ? [] : ["summary"]);
  return {
    plain: once((id) => new Set([...tabsOf(id), ...textsOf(id).flatMap(plainHeadingIds)])),
    parsed: once((id) => {
      const read = textsOf(id).map(headingIds);
      return {
        ids: [...new Set([...tabsOf(id), ...read.flatMap((r) => r.ids)])],
        certain: read.every((r) => r.certain),
      };
    }),
  };
}

function once<T>(read: (id: string) => T): (id: string) => T {
  const known = new Map<string, T>();
  return (id) => {
    if (!known.has(id)) known.set(id, read(id));
    return known.get(id)!;
  };
}

/** The addresses the site gives a footnote and its return link, which are no headings. */
const FOOTNOTE = /^(?:user-content-fn(?:ref)?-|footnote-label$)/;

/** The heading a link names, or null when it names none: `#`, `#top`, a text mark. */
function headingOf(target: string): string | null {
  const at = target.indexOf("#");
  if (at === -1) return null;
  const raw = target.slice(at + 1).split(":~:")[0] ?? "";
  let heading = raw;
  try {
    heading = decodeURIComponent(raw);
  } catch {
    // A malformed %-escape is the text it is written as.
  }
  return heading === "" || /^top$/i.test(heading) || FOOTNOTE.test(heading) ? null : heading;
}

/** Where a link goes: the document, and the heading on it. */
function headingLink(
  sourceId: string,
  target: string,
): { readonly id: string; readonly heading: string } | null {
  const heading = headingOf(target);
  const id = target.startsWith("#") ? sourceId : resolveLink(sourceId, target);
  return heading === null || id === null ? null : { id, heading };
}

/**
 * The dead heading links of one body. `opens` says which documents to look at:
 * the ones this body's readers may open. The others are refused as
 * `ksor-link-dead` or `ksor-link-widens`, and are nobody's headings to list.
 */
export function checkHeadingLinks(
  path: string,
  body: string,
  sourceId: string,
  opens: (id: string) => boolean,
  headings: PageHeadings,
): Refusal[] {
  const inDoubt = destinations(body).some((target) => {
    const link = headingLink(sourceId, target);
    return link !== null && opens(link.id) && !headings.plain(link.id).has(link.heading);
  });
  if (!inDoubt) return [];

  // The parser's own links: none in code or in a note, and every escape undone.
  const read = parseBody(bodyWithoutNotes(body));
  const urls = [...nodesOf(read, "link"), ...nodesOf(read, "definition")].map((n) => n.url ?? "");
  const refusals = new Map<string, Refusal>();
  for (const url of urls) {
    const link = staysInside(url) ? headingLink(sourceId, url) : null;
    if (link === null || !opens(link.id)) continue;
    const { ids, certain } = headings.parsed(link.id);
    if (!certain || ids.includes(link.heading)) continue;
    const here = link.id === sourceId;
    refusals.set(`${link.id}#${link.heading}`, {
      slug: "ksor-link-heading-missing",
      path,
      why: `links to the heading \`#${link.heading}\`, and ${here ? "this page" : `\`knowledge/${link.id}.md\``} has no such heading — the link opens the page at the top, and the reader is left to find what you meant`,
      fix:
        ids.length === 0
          ? "that page has no headings: remove the `#` and what follows it"
          : `change it to the heading you mean — the closest there: ${closest(link.heading, ids)}`,
    });
  }
  return [...refusals.values()];
}

/** The three likeliest headings: most words in common, then fewest letters apart. */
function closest(heading: string, ids: readonly string[]): string {
  const words = new Set(heading.split("-").filter((w) => w !== ""));
  const ranked = ids.map((id) => ({
    id,
    shared: new Set(id.split("-").filter((w) => words.has(w))).size,
    apart: distance(id, heading),
  }));
  ranked.sort((a, b) => b.shared - a.shared || a.apart - b.apart);
  return ranked
    .slice(0, 3)
    .map(({ id }) => `\`#${id}\``)
    .join(", ");
}
