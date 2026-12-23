/**
 * Is the text of a withdrawn page, gone from its address, in the record again?
 *
 * An entry withdraws an address. Take back the commit that moved a page, or
 * move it once more, and the text is at an address the entry does not name: the
 * build asks for one thing, that the removal is recorded, and with that done it
 * published the text without a word. The page's last committed version says
 * what the text was and which addresses it had.
 */
import { attachmentKindOf } from "./lib/attachment-rule.js";
import { bodyWithoutNotes } from "./record/notes.js";
import { splitFrontmatter } from "./record/frontmatter.js";
import { git } from "./record/git-ledger.js";
import { denies, type Denial } from "./record/ledger.js";
import { movesIn } from "./record/moved.js";
import { conceptIdOf } from "./record/profile.js";

export interface WithdrawnText {
  /** The entry that withdrew the page. */
  readonly entry: string;
  readonly was: string;
  readonly now: string;
  /** The same words, or only an address the page had before. */
  readonly same: "text" | "address";
}

type Entry = Pick<Denial, "id" | "stableId" | "scope">;

const isPage = (path: string): boolean =>
  path.startsWith("knowledge/") && path.endsWith(".md") && attachmentKindOf(path) === null;

const wordsOf = (body: string): string => bodyWithoutNotes(body.replaceAll("\r\n", "\n")).trim();

export function withdrawnElsewhere(
  root: string,
  files: ReadonlyMap<string, string>,
  denials: readonly Entry[],
): WithdrawnText[] {
  /** Every page the website would publish, by its words. */
  const published = new Map<string, string[]>();
  const ids = new Set<string>();
  for (const [path, text] of files) {
    const id = conceptIdOf(path);
    if (!isPage(path) || denies(denials, id)) continue;
    const split = splitFrontmatter(text, path);
    if (!split.ok || split.frontmatter?.["status"] === "draft") continue;
    ids.add(id);
    const words = wordsOf(split.body);
    if (words !== "") published.set(words, [...(published.get(words) ?? []), id]);
  }

  const out: WithdrawnText[] = [];
  for (const [path, text] of lastCommitted(root, files, denials)) {
    const split = splitFrontmatter(text, path);
    const id = conceptIdOf(path);
    const entry = denials.find((d) => denies([d], id));
    if (!split.ok || entry === undefined) continue;
    const was = `knowledge/${id}`;
    const same = published.get(wordsOf(split.body)) ?? [];
    for (const now of same)
      out.push({ entry: entry.id, was, now: `knowledge/${now}`, same: "text" });
    for (const old of movesIn(new Map([[path, text]])).get(id) ?? []) {
      if (!ids.has(old) || same.includes(old)) continue;
      out.push({ entry: entry.id, was, now: `knowledge/${old}`, same: "address" });
    }
  }
  return out;
}

/** The withdrawn pages that are not in the record now, each as history last held it. */
function lastCommitted(
  root: string,
  files: ReadonlyMap<string, string>,
  denials: readonly Entry[],
): Map<string, string> {
  const gone = denials
    .map((d) => (d.scope === "subtree" ? d.stableId.replace(/#section$/, "") : `${d.stableId}.md`))
    .filter((path) => !files.has(path));
  const last = new Map<string, string>();
  if (gone.length === 0) return last;
  const log = git(root, [
    "log",
    "--format=",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--diff-filter=AM",
    "--relative",
    "-z",
    "HEAD",
    "--",
    ...gone.map((path) => `:(literal)${path}`),
  ]);
  for (const [, blob, path] of (log ?? "").matchAll(
    /:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AM]\0([^\0]+)\0/g,
  )) {
    if (last.has(path!) || files.has(path!) || !isPage(path!)) continue;
    const text = git(root, ["cat-file", "blob", blob!]);
    if (text !== null) last.set(path!, text);
  }
  return last;
}

/** For a person at a terminal: what is published again, and both ways to settle it. */
export function withdrawnLines(found: readonly WithdrawnText[]): string {
  return found
    .map(
      ({ entry, was, now, same }) =>
        (same === "text"
          ? `  ${was} was withdrawn, and the same text is published at ${now}\n`
          : `  ${was} was withdrawn, and the website publishes what is at ${now}, an address it had before (an agent server withholds it)\n`) +
        `    if that is not meant: ksor takedown --actor <who> --reason <why> ${now}\n` +
        (same === "text"
          ? `    if it is, lift the entry: ksor takedown --actor <who> --revoke ${entry}\n`
          : "    if another page has that address now, give it an address of its own\n"),
    )
    .join("");
}
