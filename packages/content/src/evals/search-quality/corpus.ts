/**
 * The record the search check asks its questions of: ksor's own public
 * documents, as they stood at ONE commit.
 *
 * Pinned by commit and not copied into the tree. The commit's id fixes every
 * byte, so a later edit to a document cannot move the score, and there is no
 * second copy of 90 pages for a reader to mistake for the current ones. When
 * the pin moves, the questions are checked against the new text and the
 * baseline is measured again.
 *
 * Pure: the caller reads the files out of git and hands them in.
 */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

export const CORPUS_COMMIT = "b6878cba9a2d2fd65222ad6b01a6cb9a3c37f296";

/** Where a link out of a page goes: the same file, at the same commit. */
const FILE_URL = `https://github.com/panaversity/ksor/blob/${CORPUS_COMMIT}/`;

export interface CorpusPage {
  /** The document's id in the record, without `knowledge/`. */
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

const DECISIONS = "docs/decisions.md";

/** A repository path → the id its page has here, or null when it is left out. */
export function pageIdOf(path: string): string | null {
  const guide = /^packages\/ksor\/docs\/([a-z-]+)\.md$/.exec(path)?.[1];
  // `index.md` and `README.md` are names a record keeps for itself.
  if (guide !== undefined) return `guide/${guide === "index" ? "overview" : guide}`;
  const tutorial = /^docs\/tutorials\/([A-Za-z0-9-]+)\.md$/.exec(path)?.[1];
  if (tutorial !== undefined) {
    return `tutorials/${tutorial === "README" ? "overview" : tutorial}`;
  }
  const product = /^docs\/(DESIGN|PRODUCT|THREAT-MODEL)\.md$/.exec(path)?.[1];
  if (product !== undefined) return `product/${product.toLowerCase()}`;
  const spec = /^specs\/(?:ksor\/)?([a-z-]+)\/spec\.md$/.exec(path)?.[1];
  if (spec !== undefined) return `specs/${spec}`;
  // Left out: `docs/status.md`, a changelog that repeats every other page, and
  // `okf-SPEC.md`, which is somebody else's document.
  return null;
}

/** Whether the corpus is built from this file. */
export function isCorpusFile(path: string): boolean {
  return path === DECISIONS || pageIdOf(path) !== null;
}

function withoutFrontmatter(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n/, "");
}

/** Every link target inside `body`, with the offsets of its text. */
function linksOf(body: string): { start: number; end: number; url: string }[] {
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const found: { start: number; end: number; url: string }[] = [];
  const visit = (node: unknown): void => {
    const n = node as {
      type: string;
      url?: string;
      children?: unknown[];
      position?: { start: { offset?: number }; end: { offset?: number } };
    };
    if (n.type === "link" || n.type === "image" || n.type === "definition") {
      const start = n.position?.start.offset;
      const end = n.position?.end.offset;
      if (n.url !== undefined && start !== undefined && end !== undefined) {
        found.push({ start, end, url: n.url });
      }
    }
    for (const child of n.children ?? []) visit(child);
  };
  visit(tree);
  return found;
}

/**
 * Links point at the file on GitHub. The record refuses a link that leaves it,
 * and half of these files link to source code. Links in code samples stay as
 * written, which is why the parser finds them and not a pattern.
 */
export function withAbsoluteLinks(path: string, body: string): string {
  let out = body;
  const inner = linksOf(body)
    .filter((l) => !/^[a-z][a-z0-9+.-]*:/i.test(l.url))
    .sort((a, b) => b.start - a.start);
  for (const link of inner) {
    const target = new URL(link.url, FILE_URL + path).toString();
    const text = out.slice(link.start, link.end);
    const at = text.lastIndexOf(link.url);
    if (at === -1) throw new Error(`${path}: cannot find the target of ${text}`);
    out = out.slice(0, link.start + at) + target + out.slice(link.start + at + link.url.length);
  }
  return out;
}

function pageFrom(id: string, path: string, text: string): CorpusPage {
  const heading = /^#{1,2} (.+)$/m.exec(text);
  if (heading === null) throw new Error(`${path}: no heading to take a title from`);
  const title = heading[1]!.replaceAll("`", "").trim();
  const body = text.slice(0, heading.index) + text.slice(heading.index + heading[0].length);
  return { id, title, body: withAbsoluteLinks(path, body).trim() };
}

/** One page per decision: 52 in one file would make one page answer everything. */
function decisionPages(text: string): CorpusPage[] {
  const parts = text.split(/^(?=## )/m);
  return parts.flatMap((part) => {
    const number = /^## (\d+)\. /.exec(part)?.[1];
    return number === undefined ? [] : [pageFrom(`decisions/${number}`, DECISIONS, part)];
  });
}

/** The pages of the record, from the repository's files (path → text), by id. */
export function corpusPages(files: ReadonlyMap<string, string>): CorpusPage[] {
  const pages: CorpusPage[] = [];
  for (const [path, raw] of files) {
    const text = withoutFrontmatter(raw.replaceAll("\r\n", "\n"));
    if (path === DECISIONS) {
      pages.push(...decisionPages(text));
      continue;
    }
    const id = pageIdOf(path);
    if (id !== null) pages.push(pageFrom(id, path, text));
  }
  return pages.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Text as a quotation is compared: a line break in the source is a space. */
export function flat(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
