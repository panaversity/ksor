/**
 * Does an approval still cover the page that carries it? Two rules, one read
 * of git: KSP R23 for the text, and decision 49 for the rest.
 *
 * A `stable` concept's `generated.at` dates its TEXT, and `ksor.approval.at`
 * ratifies the text of that date. Until now the checker compared the two
 * authored instants and nothing else (`ksor-generated-after-approval`), so
 * whether an edit actually moved `generated.at` was the author's obligation:
 * change a sentence, leave the stamp, and the approval that ratified the old
 * sentence reads as ratifying the new one, with nothing red. This module
 * compares the body in the working tree against every committed version of
 * the same path that was `stable`, and refuses `ksor-generated-stale` when a
 * body differs under a `generated.at` the tree has not ADVANCED past — equal,
 * or moved backward, which changes the stamp without advancing it. Only the
 * body: a frontmatter-only
 * edit — a `verified` entry, a re-approval — is not a change to the text the
 * stamp dates.
 *
 * Decision 49: what readers are told a page is, and who may read it, are
 * approved too. A new title or description, or MORE readers, needs an approval
 * later than the one that covered the old ones (`ksor-approval-outdated`).
 * `generated.at` stays, because the text did not change. Fewer readers need
 * nothing, so that anybody can close a page at once.
 *
 * What it does NOT verify, and says so: who reviewed anything. R22 and R25
 * need an identity the platform can vouch for, and `approval.checked` stays
 * `"policy"` (decision 21). These are the only rules in the record module that
 * read git, so they sit beside `git-ledger.ts` and are run by the two
 * publishing verbs — `ksor build` and `ksor ingest` — each of which SAYS when
 * history could not be read rather than passing a check that did not run. The
 * emitted `check.mjs` does not run them: that is the format gate an agent runs
 * after every edit, and a stamp is verified where the record is published.
 */
import { spawnSync } from "node:child_process";

import { mayReach } from "../lib/audience-rule.js";
import { normalizeText, splitFrontmatter } from "./frontmatter.js";
import { git } from "./git-ledger.js";
import { parseInstant } from "./instant.js";
import type { Concept } from "./profile.js";
import type { Refusal } from "./refusal.js";

export interface CommittedVersion {
  readonly sha: string;
  /** The committer instant, ISO 8601 with an offset (`%cI`). */
  readonly committedAt: string;
  readonly text: string;
}

export interface CommittedHistory {
  /** False outside any repository, and false without a git binary. */
  readonly repository: boolean;
  /** Whether HEAD exists: a fresh `ksor init` is a repository with no commit. */
  readonly born: boolean;
  readonly shallow: boolean;
  /** Record-relative path → its committed versions, newest first; null when history could not be read. */
  readonly versions: ReadonlyMap<string, readonly CommittedVersion[]> | null;
}

/** The record's bundle, and the only pathspec the walk needs (relative to the cwd, which is the record root). */
const BUNDLE = "knowledge/";

/**
 * Objects per `git cat-file --batch` call. One process per object was measured
 * at ~53 ms a call on the machine this was built on against ~0.6 ms an object
 * batched (2026-09-02), so a record with a few hundred committed versions is
 * the difference between a build that finishes and one that does not. Chunked
 * so the reply stays under the buffer ceiling `git-ledger.ts` explains.
 */
const BATCH = 256;
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Every committed version of each path, read in three git calls plus one
 * `cat-file --batch` per chunk. `--full-history`, for the reason the ledger
 * walk gives: default simplification follows a merge through the parent it is
 * TREESAME to, so a version that lived only on a branch never enters the set.
 * `-m`, because without a diff-merges option a merge commit lists NO paths at
 * all — verified against git 2.50 — and a conflict resolved by hand is a body
 * that is in neither parent; the same commit then prints once per parent, so
 * versions are keyed by (commit, path). That flag is held by the merge case in
 * `build.integration.test.ts`'s KSP R23 describe: drop `-m` here and the build
 * it expects to refuse exits 0 instead.
 */
export function committedVersions(root: string, paths: readonly string[]): CommittedHistory {
  const inside = git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (inside === null || inside.trim() !== "true") {
    return { repository: false, born: false, shallow: false, versions: null };
  }
  const shallow = (git(root, ["rev-parse", "--is-shallow-repository"]) ?? "").trim() === "true";
  const born = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
  const versions = new Map<string, CommittedVersion[]>();
  if (!born || paths.length === 0) return { repository: true, born, shallow, versions };

  // `--name-only` prints paths from the REPOSITORY root, and the record may
  // sit below it (`docs-sor/knowledge/x.md`) — the same two meanings of "path"
  // `git-ledger.ts` records. The pathspec is cwd-relative; the names are not.
  const prefix = (git(root, ["rev-parse", "--show-prefix"]) ?? "").trim();
  const log = git(root, [
    // A setting that cuts names short would leave no page with a history.
    "-c",
    "diff.relative=false",
    "log",
    "--full-history",
    // By descent, not by the clocks of the machines that committed.
    "--topo-order",
    "-m",
    "--format=%x1e%H %cI",
    "--name-only",
    "--",
    BUNDLE,
  ]);
  if (log === null) return { repository: true, born, shallow, versions: null };

  const wanted = new Set(paths);
  const refs: { readonly sha: string; readonly committedAt: string; readonly path: string }[] = [];
  const seen = new Set<string>();
  for (const block of log.split("\x1e")) {
    const [header = "", ...names] = block.split("\n");
    const [sha = "", committedAt = ""] = header.trim().split(" ");
    if (sha === "") continue;
    for (const name of names) {
      // Names the profile admits are plain ASCII (`ksor-name-unportable`), so
      // git never C-quotes one here; a quoted stray matches no wanted path.
      const trimmed = name.trim();
      if (trimmed === "" || !trimmed.startsWith(prefix)) continue;
      const rel = trimmed.slice(prefix.length);
      if (!wanted.has(rel) || seen.has(`${sha} ${rel}`)) continue;
      seen.add(`${sha} ${rel}`);
      refs.push({ sha, committedAt, path: rel });
    }
  }
  const blobs = readBlobs(
    root,
    refs.map((r) => `${r.sha}:${prefix}${r.path}`),
  );
  if (blobs === null) return { repository: true, born, shallow, versions: null };
  refs.forEach((ref, i) => {
    const text = blobs[i];
    // Absent in that commit: the commit DELETED the path (a rename's old name).
    if (text === null || text === undefined) return;
    const list = versions.get(ref.path) ?? [];
    list.push({ sha: ref.sha, committedAt: ref.committedAt, text });
    versions.set(ref.path, list);
  });
  return { repository: true, born, shallow, versions };
}

/** What HEAD holds at each path. One it does not hold, or git could not read, is not in the map. */
export function committedNow(root: string, paths: readonly string[]): ReadonlyMap<string, string> {
  const blobs = readBlobs(
    root,
    paths.map((path) => `HEAD:./${path}`),
  );
  const now = new Map<string, string>();
  paths.forEach((path, i) => {
    const text = blobs?.[i];
    if (text !== null && text !== undefined) now.set(path, text);
  });
  return now;
}

/**
 * `<rev>:<path>` specs → text, in order; null for a spec that names nothing,
 * and null for the WHOLE read when git failed — a version dropped in silence
 * would read as verified.
 */
function readBlobs(root: string, specs: readonly string[]): readonly (string | null)[] | null {
  const out: (string | null)[] = [];
  for (let i = 0; i < specs.length; i += BATCH) {
    const chunk = specs.slice(i, i + BATCH);
    const r = spawnSync("git", ["cat-file", "--batch"], {
      cwd: root,
      input: `${chunk.join("\n")}\n`,
      maxBuffer: MAX_BUFFER,
    });
    if (r.status !== 0) return null;
    const buf: Buffer = r.stdout;
    let at = 0;
    for (let k = 0; k < chunk.length; k += 1) {
      const nl = buf.indexOf(0x0a, at);
      if (nl === -1) return null;
      const header = buf.subarray(at, nl).toString("utf8");
      at = nl + 1;
      if (header.endsWith(" missing")) {
        out.push(null);
        continue;
      }
      const [, type, sizeText] = header.split(" ");
      const size = Number(sizeText);
      if (type !== "blob" || !Number.isInteger(size) || at + size > buf.length) return null;
      out.push(buf.subarray(at, at + size).toString("utf8"));
      at += size + 1;
    }
  }
  return out;
}

/** What an approval covers besides the text, as one version of a page says it. */
interface Told {
  readonly title: string | null;
  readonly description: string | null;
  readonly audience: readonly string[] | null;
  /** Null where that version carries no approval, so there is nothing a later one must follow. */
  readonly approvedAt: number | null;
}

interface StableVersion extends Told {
  readonly sha: string;
  readonly committedAt: string;
  readonly generatedAt: number;
  /** The stamp as that version spelled it, so the refusal quotes the file rather than a re-rendering. */
  readonly stamp: string;
  readonly body: string;
}

/** Line endings are the checkout's and a trailing blank line is nobody's edit; everything else is the text. */
function comparable(body: string): string {
  return normalizeText(body).trimEnd();
}

/** A title as a reader sees it: how the YAML breaks the line is not part of it. */
function oneLine(value: unknown): string | null {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : null;
}

function mapping(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function instantOf(value: unknown): number | null {
  return typeof value === "string" ? parseInstant(value) : null;
}

function toldIn(frontmatter: Readonly<Record<string, unknown>>): Told {
  const ksor = mapping(frontmatter["ksor"]);
  const audience = ksor["audience"];
  return {
    title: oneLine(frontmatter["title"]),
    description: oneLine(frontmatter["description"]),
    audience: Array.isArray(audience) ? audience.map(String) : null,
    approvedAt: instantOf(mapping(ksor["approval"])["at"]),
  };
}

/**
 * A committed version as a stable, stamped text — or null: a draft's body is
 * free, and a version the profile cannot read (no fence, broken YAML, no
 * `generated.at`) was never a stable version under the profile.
 */
function stableVersionOf(version: CommittedVersion, path: string): StableVersion | null {
  const split = splitFrontmatter(version.text, path);
  if (!split.ok || split.frontmatter === null || split.frontmatter["status"] !== "stable") {
    return null;
  }
  const stamp = mapping(split.frontmatter["generated"])["at"];
  const generatedAt = instantOf(stamp);
  if (generatedAt === null) return null;
  return {
    ...toldIn(split.frontmatter),
    sha: version.sha,
    committedAt: version.committedAt,
    generatedAt,
    stamp: String(stamp),
    body: comparable(split.body),
  };
}

/**
 * The stable versions, newest first. A text is read once, where it was first
 * committed: a merge lists its files once per parent, and on a 724-page book
 * with 5,724 commits more than half of the 26,297 versions are repeats
 * (2026-12-23).
 */
function stableVersionsOf(versions: readonly CommittedVersion[], path: string): StableVersion[] {
  const oldest = new Map<string, CommittedVersion>();
  for (const version of versions) oldest.set(version.text, version);
  return versions.flatMap((version) =>
    oldest.get(version.text) === version ? (stableVersionOf(version, path) ?? []) : [],
  );
}

/**
 * Is `at` a later act than `then`, which `version` holds? An act cannot be
 * later than the commit that holds it, so one dated in the future counts from
 * that commit. Otherwise nothing done today could follow it, and the refusal
 * would name a command that cannot settle it.
 */
function follows(at: number, then: number, version: StableVersion): boolean {
  const held = Date.parse(version.committedAt);
  return at !== then && at > (held < then ? held : then);
}

/** The words for an audience list: `public` is everyone, whoever else is named. */
export function readers(audience: readonly string[]): string {
  if (audience.includes("public")) return "everyone";
  return audience.length < 2
    ? audience.join("")
    : `${audience.slice(0, -1).join(", ")} and ${audience.at(-1)}`;
}

/**
 * What the approval in this frontmatter does not cover, in words, from what to
 * what. Empty when it covers everything, or when there is no approval at all.
 */
export function changedSinceApproval(
  path: string,
  frontmatter: Readonly<Record<string, unknown>>,
  versions: readonly CommittedVersion[],
): string[] {
  return uncovered(toldIn(frontmatter), stableVersionsOf(versions, path));
}

function uncovered(page: Told, versions: readonly StableVersion[]): string[] {
  const { approvedAt, audience } = page;
  if (approvedAt === null) return [];
  // Of the versions that differ, the one that was approved last, and within one
  // approval the first commit of it: what somebody approved, and not a step
  // that nobody did.
  const approved = (differs: (version: StableVersion) => boolean): StableVersion | null => {
    let found: StableVersion | null = null;
    for (const version of versions) {
      if (version.approvedAt === null || follows(approvedAt, version.approvedAt, version)) continue;
      if (found !== null && version.approvedAt < (found.approvedAt ?? 0)) continue;
      if (differs(version)) found = version;
    }
    return found;
  };
  const changes: string[] = [];
  // Taking back a change that nobody approved asks nothing of anybody: the page
  // says again what this approval covered when it was first committed. Not so
  // for readers, because opening a closed page is a decision.
  const first = versions.findLast((v) => v.approvedAt === approvedAt);
  for (const key of ["title", "description"] as const) {
    const now = page[key];
    const then = approved(
      (v) =>
        v[key] !== null && v[key] !== now && !(v.approvedAt === approvedAt && first?.[key] === now),
    );
    if (then === null) continue;
    changes.push(
      `the ${key} was ${JSON.stringify(then[key])} in commit ${then.sha.slice(0, 7)} and is ${JSON.stringify(now)} now`,
    );
  }
  const fewer = audience && approved((v) => v.audience !== null && !mayReach(audience, v.audience));
  if (fewer) {
    changes.push(
      `in commit ${fewer.sha.slice(0, 7)} it was for ${readers(fewer.audience ?? [])}, and now it is for ${readers(audience)}`,
    );
  }
  return changes;
}

/**
 * The rules, pure. For every `stable` concept whose body differs from a
 * committed version that was `stable`, the tree's `generated.at` must be
 * strictly LATER than that version's. Equal is the defect this rule exists to
 * catch — edit the sentence, leave the stamp — and EARLIER is the same defect
 * with one more keystroke: backdating the stamp changes it without advancing
 * it, so the approval that ratified the old text still post-dates the new one.
 * Only strictly-later clears a version, which is exactly what the refusal's
 * own `fix` prints. The same holds for `ksor.approval.at` when the title or the
 * description differs or more readers are let in. All of history, not only
 * HEAD's version — an edit committed without a bump matches HEAD exactly, and
 * it is the version BEHIND it that tells (the shape CI sees). A path with no
 * committed stable version passes: stable for the first time, or renamed,
 * since path is identity.
 * Instants are compared as instants, so two spellings of one moment are one
 * stamp.
 *
 * One refusal for a page, whatever changed on it: one approval settles it all.
 */
export function checkStillApproved(
  concepts: readonly Concept[],
  files: ReadonlyMap<string, string>,
  versions: ReadonlyMap<string, readonly CommittedVersion[]>,
): Refusal[] {
  const refusals: Refusal[] = [];
  for (const concept of concepts) {
    const { path, generatedAt, approval } = concept;
    if (concept.status !== "stable" || generatedAt === null) continue;
    const text = files.get(path);
    if (text === undefined) continue;
    const split = splitFrontmatter(text, path);
    if (!split.ok) continue;
    const body = comparable(split.body);
    const committed = stableVersionsOf(versions.get(path) ?? [], path);
    const changes = uncovered(toldIn(concept.frontmatter), committed).join("; ");
    // Behind a future date, only a new approval says that this is a later text.
    const later = (v: StableVersion): boolean =>
      generatedAt > v.generatedAt ||
      (follows(generatedAt, v.generatedAt, v) &&
        approval !== null &&
        (v.approvedAt === null || follows(approval.at, v.approvedAt, v)));
    const stable = committed.find((v) => v.body !== body && !later(v));
    if (stable === undefined) {
      if (changes === "" || approval === null) continue;
      refusals.push({
        slug: "ksor-approval-outdated",
        path,
        why:
          `${changes}. Its approval is still the one of ${iso(approval.at)}, and an approval covers the ` +
          "title, the description and who may read the page, not only the text",
        fix:
          `if this is right, have it approved: \`ksor approve ${path} --by human:<you>\`. ` +
          "If it is not, correct it first, then run the same command",
      });
      continue;
    }
    const authored = mapping(concept.frontmatter["generated"])["at"];
    const stamp = typeof authored === "string" ? authored : iso(generatedAt);
    const under =
      stable.generatedAt === generatedAt
        ? `under the same \`generated.at\` (${stamp})`
        : `under \`generated.at\` ${stable.stamp}, LATER than the ${stamp} this file now carries ` +
          "(the stamp was moved backward, which changes it without advancing it)";
    const { approvedAt } = stable;
    const sinceWhen =
      approvedAt === null
        ? `commit ${stable.sha.slice(0, 7)}`
        : `it was approved on ${iso(approvedAt).slice(0, 10)}`;
    const approvedSince =
      approval !== null && (approvedAt === null || follows(approval.at, approvedAt, stable));
    refusals.push({
      slug: "ksor-generated-stale",
      path,
      why:
        `the text changed after ${sinceWhen}, and ` +
        (approvedSince
          ? "`generated.at` still dates the old text. "
          : "nobody has approved the new text since. ") +
        `The body differs from the one committed at ${stable.sha.slice(0, 7)} (${stable.committedAt}), ` +
        `where this concept was \`stable\` ${under}: that instant dates ` +
        "the text, so an edit to a stable concept must advance it, or the approval that ratified the old " +
        `text reads as ratifying the new one (KSP R23)${changes === "" ? "" : `. Nor does the approval cover this: ${changes}`}`,
      fix:
        `have the new text approved, then run \`ksor approve ${path} --by human:<you>\`: it dates ` +
        "the text now and approves it again, so type neither `generated.at` nor `ksor.approval.at` in by hand",
    });
  }
  return refusals;
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");

/**
 * One command for every page that only an approval is missing on, or `""` when
 * that is one page or none: a single refusal names its own. Whether an approval
 * is the answer is for each refusal's `fix` to say: `ksor approve` makes a draft
 * `stable`, so a list drawn from the slugs alone published one (2026-12-23). A
 * page with another problem is left out, because `ksor approve` writes nothing
 * until all of the pages it is given pass.
 */
export function approveTogether(
  refusals: readonly { readonly path: string; readonly fix: string }[],
  /** How this person types `ksor`. */
  command: string,
): string {
  const other = new Set(
    refusals.filter((r) => !r.fix.includes(`ksor approve ${r.path} `)).map((r) => r.path),
  );
  const pages = [...new Set(refusals.map((r) => r.path))].filter((path) => !other.has(path));
  if (pages.length < 2) return "";
  return (
    `  ${pages.length} pages need nothing but a new approval. Read what changed on each, then approve them together:\n` +
    `    ${command} approve ${pages.join(" ")} --by human:<you>\n`
  );
}

export interface ChangeControl {
  readonly refusals: readonly Refusal[];
  /**
   * Why the check could not run, or ran short — printed beside the verdict,
   * never swallowed. Null when every committed version was read.
   */
  readonly notice: string | null;
}

/** The two callers' one entry: read history for the stable concepts, judge, and say what could not be read. */
export function checkChangeControl(
  root: string,
  concepts: readonly Concept[],
  files: ReadonlyMap<string, string>,
): ChangeControl {
  const paths = concepts.filter((c) => c.status === "stable").map((c) => c.path);
  const history = committedVersions(root, paths);
  const refusals =
    history.versions === null ? [] : checkStillApproved(concepts, files, history.versions);
  return { refusals, notice: changeControlNotice(history) };
}

/**
 * Honest absence in the build's own idiom — the `source: unspecified` line
 * already says the commit is unknown; this says the same of the check that
 * needs one. A check that could not run is never a check that passed.
 */
function changeControlNotice(history: CommittedHistory): string | null {
  const what =
    "so ksor cannot tell whether an approved page's text, title, description or readers changed without a new approval";
  if (!history.repository) {
    return `change-control: not checked — knowledge/ is not in a git repository (or git is not installed), ${what}`;
  }
  if (!history.born) {
    return `change-control: not checked — the repository has no commits yet, ${what}`;
  }
  if (history.versions === null) {
    return `change-control: not checked — git could not read the history of knowledge/ (\`git log -- knowledge/\` or \`git cat-file --batch\` failed), ${what}`;
  }
  if (history.shallow) {
    const read = [...history.versions.values()].reduce((n, list) => n + list.length, 0);
    return (
      `change-control: checked against the ${read} committed version(s) this shallow clone holds — an ` +
      "approved version older than those was not read, so a change to the text, the title, the description or " +
      "the readers since then is not seen; fetch full history (`git fetch --unshallow`; in CI, " +
      "`fetch-depth: 0`) to check all of it"
    );
  }
  return null;
}
