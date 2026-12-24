/**
 * The files outside `system/site`, on an upgrade.
 *
 * They are the owner's (decision 4). One that is still, byte for byte, what
 * ksor wrote for this project holds nothing of theirs, so the new version takes
 * its place. Any other is named with the reason, and left. The tool knew which
 * were unchanged and still left thirteen copies to a person, out of a second
 * project whose name and starter approver were then wrong in three of them
 * (a walk of 0.0.60 and 0.0.75, 2026-12-23).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import type { FileChange } from "./diff.js";
import { tableIn } from "./manifest.js";

/** Every text file a version of ksor writes for one project, by its path there. */
export type Written = ReadonlyMap<string, string>;

export interface OutsideUpdate {
  readonly changes: readonly FileChange[];
  readonly updated: readonly string[];
  readonly added: readonly string[];
  /** Each with the reason it was left. */
  readonly left: readonly string[];
}

/**
 * Files this may ADD, because each only sits there until somebody uses it. Not
 * here: a workflow that would start to run, a list of servers an assistant
 * would connect to, a file a host builds from.
 */
const SAFE_TO_ADD: ReadonlySet<string> = new Set([
  ".gemini/settings.json",
  ".ksor/people.yaml",
  ".agents/skills/add-sources/verify.mjs",
  ".claude/skills/add-sources/verify.mjs",
]);

/** The record itself, and what the rest of `migrate` already carries. */
export function isCarriedElsewhere(rel: string): boolean {
  return (
    rel.startsWith("knowledge/") ||
    rel.endsWith("/format-checker/check.mjs") ||
    ["instance.md", "package.json", "pnpm-lock.yaml", ".ksor/governance.yaml"].includes(rel)
  );
}

const lf = (text: string): string => text.replaceAll("\r\n", "\n");

/** The reason for a file that is a link: written through it, the new text lands somewhere else. */
export const A_LINK = "yours is a link to another file";

/**
 * Equal, whichever starter approver each names. That version is a stamp, and a
 * project's is the one in its own policy: an owner who corrected it by hand has
 * not made the file theirs.
 */
function same(a: string | undefined, b: string | undefined): boolean {
  const plain = (text: string): string =>
    text.replaceAll(/ksor-starter\/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g, "ksor-starter/*");
  return a !== undefined && b !== undefined && plain(a) === plain(b);
}

/**
 * Whether this project has never had the file, so nobody can have deleted it.
 * An update before 0.0.74 left out a file whose extension it did not know, and
 * only git can tell that from an owner's deletion. A shallow or missing history
 * cannot, and then it counts as theirs. The whole history: without `--full-history`
 * git leaves out a branch that added a file and deleted it again.
 */
export function neverHeld(root: string, child: string): boolean {
  const git = (...args: string[]): string | null => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return r.error === undefined && r.status === 0 ? r.stdout.trim() : null;
  };
  if (git("rev-parse", "--is-shallow-repository") !== "false") return false;
  return git("log", "--full-history", "-1", "--format=%h", "--", child) === "";
}

/**
 * @param now What this ksor writes for this project.
 * @param wrote What earlier ones wrote for it: the version its site is at first,
 *   then the one it began with. Its files are still here where nobody copied
 *   newer ones after an earlier upgrade.
 */
export function outsideUpdate(
  root: string,
  now: Written,
  wrote: readonly Written[],
  inSite: (child: string) => boolean,
): OutsideUpdate {
  const changes: FileChange[] = [];
  const updated: string[] = [];
  const added: string[] = [];
  const left: string[] = [];

  const onDisk = (child: string): string | null => {
    const file = path.join(root, child);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const written = [now, ...wrote];
  /** As ksor wrote it, then or now. */
  const isKsors = (child: string): boolean => {
    const text = onDisk(child);
    return text !== null && written.some((w) => same(lf(text), w.get(child)));
  };

  for (const [child, ours] of now) {
    if (inSite(child) || isCarriedElsewhere(child)) continue;
    const isNew = !same(wrote[0]?.get(child), ours);
    const before = onDisk(child);
    if (before === null) {
      if (!isNew) continue;
      // The checker of a skill belongs to that skill, and they may have none.
      const alone = child.endsWith("/verify.mjs") && onDisk(besideIt(child)) === null;
      if (SAFE_TO_ADD.has(child) && !alone && neverHeld(root, child)) {
        changes.push({ path: child, before, after: ours });
        added.push(child);
      } else left.push(`${child} (you have none)`);
      continue;
    }
    // The record's own: what ksor changed in its example is no news to them.
    if (child.startsWith(".ksor/") || same(lf(before), ours)) continue;
    if (!isKsors(child)) {
      if (isNew) left.push(`${child} (you changed it)`);
      continue;
    }
    // A link to a file of this list is updated there.
    const at = realFile(root, child);
    if (at !== child) {
      if (!now.has(at)) left.push(`${child} (${A_LINK})`);
      continue;
    }
    const why = whyLeft(child, before, ours, isKsors, onDisk, written);
    if (why !== null) {
      left.push(`${child} (yours is unchanged, but ${why})`);
      continue;
    }
    const after = before.includes("\r\n") ? ours.replaceAll("\n", "\r\n") : ours;
    changes.push({ path: child, before, after });
    updated.push(child);
  }
  return { changes, updated, added, left: left.toSorted() };
}

const besideIt = (program: string): string => program.replace(/[^/]+$/, "SKILL.md");

/** Where a file of the project really is, by its path from the root. */
export function realFile(root: string, child: string): string {
  const real = realpathSync(path.join(root, child));
  return path.relative(realpathSync(root), real).split(path.sep).join("/");
}

/** Why a file nobody changed is still not replaced, or null when it is safe to. */
function whyLeft(
  child: string,
  before: string,
  ours: string,
  isKsors: (child: string) => boolean,
  onDisk: (child: string) => string | null,
  written: readonly Written[],
): string | null {
  if (child.startsWith(".github/")) {
    const acts = (text: string): string => lf(text).replaceAll(/^[ \t]*#.*\n/gm, "");
    return acts(before) === acts(ours) ? null : "GitHub acts on the new one by itself";
  }
  if (child === ".mcp.json") return "it says which servers your assistant connects to";
  // The rule in it reaches a file only when git next writes that file.
  if (child === ".gitattributes" && before.includes("\r\n")) {
    return 'it takes one more step on Windows: "Line endings" in upgrading.md';
  }
  if (child === "Dockerfile" || child === ".dockerignore") {
    const other = child === "Dockerfile" ? ".dockerignore" : "Dockerfile";
    if (!isKsors(other)) return `it goes with ${other}, which you changed or deleted`;
    // One that only names a variable holds no secret.
    if (/_(?:auth|authToken|password)\s*=\s*(?!["']?\$\{)\S/i.test(onDisk(".npmrc") ?? "")) {
      return "it copies your .npmrc into the image, and there is a password in that";
    }
    // The new one installs from the lock file, which then names files the image has not got.
    if (
      ["pnpm-workspace.yaml", "package.json"].some((f) =>
        /patchedDependencies/.test(onDisk(f) ?? ""),
      )
    ) {
      return "it needs two lines for your pnpm patches: upgrading.md has them";
    }
  }
  if (child === "vercel.json" && ownBuildSteps(onDisk("package.json"), written)) {
    return "the new one does not run your own `build` script";
  }
  return null;
}

/** Whether `build` in the root package.json is other than any ksor wrote. */
function ownBuildSteps(manifest: string | null, written: readonly Written[]): boolean {
  const scripts = tableIn(manifest, "scripts");
  return (
    "prebuild" in scripts ||
    "postbuild" in scripts ||
    !written.some(
      (w) => tableIn(w.get("package.json") ?? null, "scripts")["build"] === scripts["build"],
    )
  );
}

/**
 * What to say of a `vercel.json` whose build runs `ksor build` with nothing
 * more. From a Git repository Vercel copies the last ten commits, and `ksor
 * build` refuses a history that short unless it is told to go on. An upload has
 * no history at all, and is not refused.
 */
export function vercelAdvice(vercel: string | null, manifest: string | null, now: Written): string {
  const goesOn = (command: unknown): boolean =>
    String(command).includes("--allow-unverifiable-ledger");
  const script = tableIn(manifest, "scripts")["build"];
  const commands = [...(vercel ?? "").matchAll(/"buildCommand"\s*:\s*"([^"]*)"/g)].map(
    (m) => m[1]!,
  );
  const old = commands.find(
    (c) =>
      !goesOn(c) &&
      (/\bksor build\b/.test(c) ||
        (/\b(?:pnpm(?: run)?|npm run|bun run) build(?![\w:-])/.test(c) &&
          !c.includes("system/site") &&
          !goesOn(script))),
  );
  const good = /"buildCommand"\s*:\s*("[^"]*")/.exec(now.get("vercel.json") ?? "")?.[1];
  if (old === undefined || good === undefined) return "";
  return (
    `  vercel.json: "${old}" stops on Vercel (ksor-ledger-unverifiable) when it builds from your Git\n` +
    "  repository: it copies only your last ten commits. An upload with Vercel's own command is not\n" +
    "  affected. Put this in its buildCommand, and any step of your own with it:\n" +
    `    ${good}\n`
  );
}
