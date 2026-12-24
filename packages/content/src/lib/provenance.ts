/**
 * What a published artefact can say about the commit that produced it — and
 * what it says when it cannot say a commit at all.
 *
 * ONE home, because TWO verbs answer for the same fact. `ksor ingest` explained
 * the gap in full; `ksor build`, on an identical tree, said only `(dirty)` and
 * wrote `"source_commit": null` — a word defined in no human-facing document,
 * for the invariant docs/PRODUCT.md calls load-bearing (first-hour walkthrough,
 * 2026-08-26). Provenance is one guarantee, so it gets one set of sentences and
 * both verbs read them.
 */
import { execFileSync } from "node:child_process";

import { INPUTS } from "../record/git-ledger.js";

/**
 * The commit the corpus was ingested from, resolved from git when the tree is
 * in a repository.
 *
 * `--source-commit` has always existed and the golden path never passed it, so
 * EVERY generation an adopter produced recorded the literal string
 * "unspecified" — product principle 6 requires a build to record the exact
 * corpus that produced it, and a placeholder records nothing (review
 * 2026-08-20). Resolved here rather than in the scaffold script so it is right
 * however the verb is invoked. A tree that is not a repository, or a git that
 * is not installed, still records the honest sentinel rather than failing an
 * ingest over provenance metadata.
 */
/**
 * WHY a generation could not name the commit that produced it.
 *
 * Three different states used to collapse into one word, and the message built
 * from it named only the first: "knowledge/ is not in a git repository". For a
 * freshly scaffolded project that is FALSE — `ksor init` runs `git init`
 * (`init/index.ts:95`), so the repository exists and merely has no commit yet,
 * and `rev-parse HEAD` fails with "unknown revision" rather than because
 * nothing is there. The reader was sent to `git init`, which they had already
 * done, in the one message that governs provenance.
 */
/**
 * The gaps, as a VALUE — the type is derived from it (coding principle 2).
 * A hand-written union plus a hand-written list in the test meant adding a
 * sixth member type-checked while the test that says it covers "EVERY gap"
 * silently kept covering five. Exported so that test enumerates the real set
 * rather than a copy of it.
 *
 * `no-input-commit`: a repository with commits, none of which touch the
 * record's inputs. Only `ksor build` can reach it — it resolves the commit
 * SCOPED to the four inputs, where ingest asks for HEAD — and it is a real
 * state: a repository that holds the record beside other things, none of the
 * record committed.
 */
export const PROVENANCE_GAPS = [
  "no-repo",
  "no-commit",
  "no-git",
  "no-input-commit",
  "not-asked",
] as const;

export type ProvenanceGap = (typeof PROVENANCE_GAPS)[number];

export function provenanceGap(root: string | undefined): ProvenanceGap {
  if (root === undefined) return "not-asked";
  const run = (args: readonly string[]): { ok: boolean; out: string } => {
    try {
      return {
        ok: true,
        out: execFileSync("git", ["-C", root, ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim(),
      };
    } catch {
      return { ok: false, out: "" };
    }
  };
  // `git --version` distinguishes "git is not installed" from "this is not a
  // repository" — `ksor init` already warns about the former and must not be
  // contradicted here.
  if (!run(["--version"]).ok && !run(["rev-parse", "--git-dir"]).ok) return "no-git";
  if (!run(["rev-parse", "--git-dir"]).ok) return "no-repo";
  return "no-commit";
}

/**
 * The remedy for each, because the reader's next command differs.
 *
 * `subject` is the artefact whose provenance is missing. It began as the noun
 * alone — "the only thing that differs between the verbs" — and that was wrong:
 * the ESCAPE HATCH differs too. `--source-commit` is an `ingest` flag
 * (`commands.ts`); `ksor build`'s `parseArgs` refuses it as an unknown argument
 * and exits 1. So a remedy that named it unconditionally told a `build` reader
 * to run `ksor build --source-commit <sha>` and get `error: bad-args` — turning
 * a provenance WARNING into a failed build for anyone who followed it, in the
 * message product principle 4 asks to be documentation. Both are parameterised
 * now, and a verb that gains the flag renders the escape by declaring so here.
 */
export function provenanceNotice(
  gap: ProvenanceGap,
  subject: "generation" | "build" = "generation",
): string {
  const why = `so this ${subject} cannot be traced back to a reviewed commit`;
  const offersSourceCommit = subject === "generation";
  switch (gap) {
    case "no-commit":
      return (
        `source: unspecified — knowledge/ is in a git repository with no commits yet, ${why}.\n` +
        `  next: commit the record (git add -A && git commit). The ${offersSourceCommit ? "publish" : "build"} after that records the commit.`
      );
    case "no-repo":
      // TWO causes, and only one of them is "you never made a repository".
      // The other is a record that IS committed and pushed, on a machine the
      // `.git` directory never reached: an upload-based deploy excludes it,
      // and Vercel's CLI is the one adopters meet (issue #197, hit live on a
      // 205-document record). To that reader "fix: git init" reads as "you
      // forgot to use git" when they did not — in the one message that governs
      // provenance, and on the deploy path that is the ONLY one able to record
      // a commit at all. So both are named, ordered by which the reader can
      // rule out fastest. Deliberately NOT branched on `CI`/`VERCEL`: this
      // suite's own assertions run under `CI=true`, so an environment-shaped
      // message would read one way locally and another way where it matters.
      return (
        `source: unspecified — knowledge/ is not in a git repository, ${why}.\n` +
        "  fix: git init, commit the record, and re-run\n" +
        "  if it IS committed: .git did not reach this machine — an upload-based deploy\n" +
        `    excludes it (Vercel's CLI does). Deploy from the Git connection instead` +
        // Its own line, not appended to the sentence: the ingest reader's
        // remedy used to break here and the shape is part of the message.
        (offersSourceCommit ? ",\n    or pass --source-commit <sha>" : "")
      );
    case "no-git":
      return (
        `source: unspecified — git is not installed, ${why}.\n` +
        `  fix: install git` +
        (offersSourceCommit
          ? ", or pass --source-commit <sha> if the record is versioned elsewhere"
          : "")
      );
    case "no-input-commit":
      return (
        `source: unspecified — no commit touches the record (knowledge/, instance.md, ` +
        `.ksor/governance.yaml, .ksor/takedowns.yaml), ${why}.\n` +
        "  fix: commit the record (git add knowledge instance.md .ksor && git commit) and re-run"
      );
    case "not-asked":
      return `source: unspecified — no knowledge directory was given, ${why}.`;
  }
}

export function detectSourceCommit(root: string): string {
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    // HEAD, and not the last commit that touched the record, which is what the
    // lock holds: a monitor compares this with the branch to see whether
    // publishing has stopped (docs/deploying.md).
    const head = git("rev-parse", "HEAD");
    if (!/^[0-9a-f]{40}$/.test(head)) return "unspecified";
    // A dirty tree did NOT produce that commit; say so rather than citing a
    // commit whose bytes differ from what was just ingested. Only the record's
    // own files count: one elsewhere in the repository says nothing about
    // whether what was ingested matches the commit (review of PR #43).
    const changed = git("status", "--porcelain", "--untracked-files=all", "--", ...INPUTS);
    return changed === "" ? head : `${head}-dirty`;
  } catch {
    return "unspecified";
  }
}

/**
 * What `dirty: true` in `build.lock.json` MEANS, said by `ksor build`.
 *
 * The commit is named, and that is why the rest is owed: a lock naming a commit
 * that does not hold what was published looks like provenance and is not. It is
 * no fault either, because build and then commit is the documented order, so it
 * says what comes next and not what to fix.
 */
export function dirtyNotice(commit: string): string {
  return (
    `source: ${commit} (the last commit that changed the record), plus changes that are not committed yet, so that commit does not hold everything this build published.\n` +
    "  next: commit them with build.lock.json (git add -A && git commit). The build after that records the new commit."
  );
}
