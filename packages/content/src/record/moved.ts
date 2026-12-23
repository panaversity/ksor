/**
 * `ksor.moved_from`: the addresses a document had before
 * (specs/ksor/moved-pages/spec.md). An old address leads to the document and is
 * never a second identity: the id is the path, and nothing here changes it.
 *
 * The rules are about the whole record, not one file, because what they prevent
 * is an address that means two things — or one that was withdrawn, and would
 * lead back to the text.
 */
import { attachmentKindOf } from "../lib/attachment-rule.js";
import { splitFrontmatter } from "./frontmatter.js";
import { nameProblem } from "./hygiene.js";
import { denies, type Denial } from "./ledger.js";
import type { Concept } from "./profile.js";
import type { Refusal } from "./refusal.js";

/** Pages the record generates or refuses, so never an address a document had. */
const NEVER_A_DOCUMENT = new Set(["index", "log", "readme"]);

/** Why this is not the address of a page that was once in the record, or null when it could be. */
export function addressProblem(address: string): string | null {
  if (address.startsWith("knowledge/")) {
    return "it starts with `knowledge/`, and an address is written from inside that folder";
  }
  if (address.includes("#")) return "it names a heading or a folder, and only pages move";
  const steps = address.split("/");
  const last = steps.at(-1) ?? "";
  if (steps.some((s) => s === "" || s === "." || s === "..")) {
    return "it is not a plain path: no slash at either end, no empty step, no `.` or `..`";
  }
  if (last.endsWith(".md")) return "it ends in `.md`, and an address is written without it";
  if (NEVER_A_DOCUMENT.has(last.toLowerCase()) || attachmentKindOf(`${last}.md`) !== null) {
    return "nothing by that name is a document";
  }
  for (const step of steps) {
    const problem = nameProblem(step);
    if (problem !== null) return problem;
  }
  return null;
}

/** The document that says it was once at `address`, however the case is written. */
export function movedTo(concepts: Iterable<Concept>, address: string): Concept | undefined {
  const wanted = address.toLowerCase();
  for (const c of concepts) {
    if (c.movedFrom.some((old) => old.toLowerCase() === wanted)) return c;
  }
  return undefined;
}

/**
 * Every document's old addresses, by its id, read from the files and not from
 * checked concepts: a withdrawal has to cover them even when the document is
 * refused for something else.
 */
export function movesIn(files: ReadonlyMap<string, string>): Map<string, readonly string[]> {
  const moves = new Map<string, readonly string[]>();
  for (const [path, text] of files) {
    if (!path.startsWith("knowledge/") || !path.endsWith(".md")) continue;
    const split = splitFrontmatter(text, path);
    const ksor = split.ok ? split.frontmatter?.["ksor"] : undefined;
    const old =
      typeof ksor === "object" && ksor !== null && "moved_from" in ksor && ksor.moved_from;
    if (!Array.isArray(old)) continue;
    const addresses = old.filter(
      (a): a is string => typeof a === "string" && addressProblem(a) === null,
    );
    if (addresses.length > 0) moves.set(path.slice("knowledge/".length, -".md".length), addresses);
  }
  return moves;
}

export function checkMoved(
  concepts: Iterable<Concept>,
  /** Everything at an address today — documents, folders, files — as bundle-relative ids. */
  present: Iterable<string>,
  inForceDenials: readonly Denial[],
): Refusal[] {
  const refusals: Refusal[] = [];
  const live = new Set([...present].map((id) => id.toLowerCase()));
  const claimed = new Map<string, string>();
  for (const { path, id, movedFrom } of concepts) {
    for (const old of movedFrom) {
      const address = old.toLowerCase();
      const first = claimed.get(address);
      claimed.set(address, first ?? path);
      if (live.has(address)) {
        refusals.push({
          slug: "ksor-moved-from-live",
          path,
          why: `\`ksor.moved_from\` names \`${old}\`, and \`knowledge/${old}\` is still in the record — one address cannot be two pages`,
          fix: `remove \`${old}\` from \`ksor.moved_from\`, or remove what is at \`knowledge/${old}\` if this document replaced it`,
        });
      } else if (first !== undefined) {
        refusals.push({
          slug: "ksor-moved-from-duplicate",
          path,
          why: `\`ksor.moved_from\` names \`${old}\`, and so does \`${first}\`${first === path ? " already" : ""} — an old address leads to one page`,
          fix: "keep it on the document that has the text now, and remove the other one",
        });
      }
      // A document that is itself withdrawn leads nobody anywhere, and refusing
      // it would stop the build that takes a withdrawn folder off the site. The
      // rule holds again the moment the document could be read.
      const denial = inForceDenials.find((d) =>
        denies([{ scope: d.scope, stableId: d.stableId.toLowerCase() }], address),
      );
      if (denial === undefined || denies(inForceDenials, id)) continue;
      refusals.push({
        slug: "ksor-moved-from-denied",
        path,
        why: `\`ksor.moved_from\` names \`${old}\`, which takedown \`${denial.id}\` withdrew — an old address must not lead back to withdrawn text`,
        fix: `if this document holds that text, withdraw it too: \`ksor takedown --actor <who> --reason <why> knowledge/${id}\`. If it does not, remove \`${old}\` from \`ksor.moved_from\`. To publish the text again, lift the takedown in a reviewed change: \`ksor takedown --actor <who> --revoke ${denial.id}\``,
      });
    }
  }
  return refusals;
}
