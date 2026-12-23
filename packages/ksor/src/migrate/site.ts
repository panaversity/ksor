/**
 * `ksor migrate --write-site`: bring an adopter's `system/site` up to this ksor
 * without taking their changes away.
 *
 * The adopter owns that directory (decision 4), so an update is a three-way
 * merge: what ksor shipped THEN, what it ships NOW, and what is in the
 * repository. A file ksor did not change is never touched; one only ksor changed
 * is updated; where both did, `git merge-file` merges, and the lines both
 * changed are left marked for a person. Overwriting whole files, which is what
 * this did before, offered a real project 80 files to pick its own work back
 * out of.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { applyProse, isSkippedFor, type PackageManager } from "../init/manager.js";
import { emittedName } from "../init/materialize.js";
import type { FileChange } from "./diff.js";

export interface Stamps {
  readonly name: string;
  readonly version: string;
}

/** The templates an older ksor shipped. */
export interface SiteBase {
  readonly version: string;
  readonly templatesDir: string;
  readonly dispose: () => void;
}

export interface SiteUpdate {
  readonly changes: readonly FileChange[];
  /** Files left with conflict markers in them. */
  readonly conflicts: readonly string[];
  /** What happened, by file, for a person to read. */
  readonly summary: string;
  /** This ksor's project has a `start` script, and the one this site came from had none. */
  readonly startIsNew: boolean;
}

/** The old version could not be had: an environment problem, never a refusal of the record. */
export class SiteBaseError extends Error {}

/** Exact versions only: this reaches a command line and a registry. */
export function isVersion(value: string): boolean {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value);
}

const SITE = "system/site";
/**
 * Not part of the site, and offered with it: `--write-site` is the one flag an
 * owner is told to pass on every upgrade, and an older project has no other way
 * to learn that Claude Code can ask before it approves (decision 47).
 */
const GUARD = ".claude/settings.json";

/**
 * Files outside the site that this may add, because each only sits there until
 * somebody uses it. Not here: a workflow that would start to run, a list of
 * servers an assistant would connect to, a file a host builds from.
 */
const SAFE_TO_ADD: ReadonlySet<string> = new Set([
  ".gemini/settings.json",
  ".ksor/people.yaml",
  ".agents/skills/add-sources/verify.mjs",
  ".claude/skills/add-sources/verify.mjs",
]);

/** The record itself, and what the rest of `migrate` already carries. */
function isCarriedElsewhere(rel: string): boolean {
  return (
    rel.startsWith("knowledge/") ||
    rel.includes("/format-checker/") ||
    ["instance.md", "package.json", "pnpm-lock.yaml", ".ksor/governance.yaml"].includes(rel)
  );
}

/**
 * The version the site itself says it is at. Asked before `instance.md`, whose
 * `scaffolded` is where the PROJECT began and does not move when the site does.
 */
export function siteVersion(root: string): string | null {
  const file = path.join(root, ...SITE.split("/"), "lib", "rules-version.ts");
  if (!existsSync(file)) return null;
  const version = /"([^"]+)"/.exec(
    readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""),
  )?.[1];
  return version !== undefined && isVersion(version) ? version : null;
}

/** Every text file of a template, as `ksor init` would write it here. */
function rendered(
  templatesDir: string,
  stamps: Stamps,
  manager: PackageManager,
): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      // next-env.d.ts is written by Next itself, and no repository keeps it.
      if (entry.name === "node_modules" || entry.name === "next-env.d.ts") continue;
      if (prefix === "" && isSkippedFor(entry.name, manager)) continue;
      const abs = path.join(dir, entry.name);
      const child = `${prefix}${emittedName(entry.name)}`;
      if (entry.isDirectory()) walk(abs, `${child}/`);
      else {
        const bytes = readFileSync(abs);
        // The site's icon has no diff to review. Asked of the bytes, not of a
        // list of extensions: a list left `public-env.d.mts` out of every
        // upgrade, silently (found by scripts/upgrade-acceptance.mjs).
        if (bytes.includes(0)) continue;
        out.set(
          child,
          applyProse(
            bytes
              .toString("utf8")
              .replaceAll("KSOR-STAMP-NAME", stamps.name)
              .replaceAll("KSOR-STAMP-VERSION", stamps.version),
            manager,
          ),
        );
      }
    }
  };
  walk(templatesDir, "");
  return out;
}

/**
 * The templates of the version this site came from. This ksor's own when they
 * are the same version; otherwise the published package, through the owner's own
 * npm so their registry and proxy settings apply. Nothing in it is run.
 */
export function baseTemplates(
  version: string,
  current: { readonly version: string; readonly templatesDir: string },
): SiteBase {
  if (version === current.version) {
    return { version, templatesDir: current.templatesDir, dispose: () => undefined };
  }
  const dir = mkdtempSync(path.join(tmpdir(), "ksor-site-"));
  const dispose = (): void => rmSync(dir, { recursive: true, force: true });
  const step = (command: string, args: readonly string[]): void => {
    // npm is a `.cmd` on Windows, which only a shell can start. Every argument
    // is a constant, a version `isVersion` accepted, or a name npm just wrote.
    const r = spawnSync(command, args, {
      cwd: dir,
      encoding: "utf8",
      shell: process.platform === "win32",
    });
    if (r.status === 0) return;
    dispose();
    const said = (r.error?.message ?? r.stderr ?? "")
      .trim()
      .split("\n")
      .slice(0, 3)
      .join("\n       ");
    throw new SiteBaseError(
      `ksor ${version}, which this site came from, could not be fetched (${command}): ${said}\n` +
        "  why: your changes can only be told from ksor's by comparing with the version you started from\n" +
        "  fix: run this where npm can reach the registry, or name the right version with --site-from",
    );
  };
  step("npm", ["pack", `@panaversity/ksor@${version}`, "--loglevel=error"]);
  const tarball = readdirSync(dir).find((f) => f.endsWith(".tgz")) ?? "missing.tgz";
  step("tar", ["-xzf", tarball]);
  const templatesDir = path.join(dir, "package", "templates", "scaffold");
  if (!existsSync(path.join(templatesDir, "system", "site"))) {
    dispose();
    throw new SiteBaseError(`ksor ${version} carries no system/site to compare with`);
  }
  return { version, templatesDir, dispose };
}

/** Files under system/site that git has not got a copy of. Empty outside a repository. */
export function uncommittedSite(root: string): string[] {
  const r = spawnSync("git", ["status", "--porcelain", "--", SITE], {
    cwd: root,
    encoding: "utf8",
  });
  if (r.status !== 0) return [];
  return r.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(3));
}

function threeWay(
  yours: string,
  base: string,
  ours: string,
  labels: readonly [string, string],
): { text: string; conflicted: boolean } {
  const dir = mkdtempSync(path.join(tmpdir(), "ksor-merge-"));
  try {
    for (const [file, text] of [
      ["yours", yours],
      ["base", base],
      ["ours", ours],
    ] as const) {
      writeFileSync(path.join(dir, file), text);
    }
    const r = spawnSync(
      "git",
      [
        "merge-file",
        "-p",
        "-L",
        "yours",
        "-L",
        labels[0],
        "-L",
        labels[1],
        "yours",
        "base",
        "ours",
      ],
      { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    // The exit code is the number of conflicts; a real failure is 255 or a signal.
    if (r.error !== undefined || r.status === null || r.status > 127) {
      throw new SiteBaseError(
        `git could not merge: ${r.error?.message ?? r.stderr}\n  fix: install git, then run this again`,
      );
    }
    return { text: r.stdout, conflicted: r.status > 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether git has a copy, so that what is removed here can be had back. */
function tracked(root: string, child: string): boolean {
  const r = spawnSync("git", ["ls-files", "--error-unmatch", "--", child], { cwd: root });
  return r.error === undefined && r.status === 0;
}

/**
 * Whether this project has never had the file, so nobody can have deleted it.
 * An update before 0.0.74 left out a file whose extension it did not know, and
 * only git can tell that from an owner's deletion. A shallow or missing history
 * cannot, and then it counts as theirs.
 */
function neverHeld(root: string, child: string): boolean {
  const git = (...args: string[]): string | null => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return r.error === undefined && r.status === 0 ? r.stdout.trim() : null;
  };
  if (git("rev-parse", "--is-shallow-repository") !== "false") return false;
  return git("log", "-1", "--format=%h", "--", child) === "";
}

/** Versions the owner had set themselves and this update replaces, so none moves unannounced. */
function replacedVersions(before: string, base: string, after: string): string[] {
  const entries = (text: string): Map<string, unknown> => {
    const out = new Map<string, unknown>();
    try {
      const manifest = JSON.parse(text) as Record<string, Record<string, unknown> | undefined>;
      for (const key of ["dependencies", "devDependencies", "scripts"]) {
        for (const [name, value] of Object.entries(manifest[key] ?? {})) {
          out.set(`${key}.${name}`, value);
        }
      }
    } catch {
      // Unreadable: the merge has already offered the whole file instead.
    }
    return out;
  };
  const [mine, was, now] = [entries(before), entries(base), entries(after)];
  return [...mine]
    .filter(([key, value]) => value !== was.get(key) && value !== now.get(key))
    .map(([key, value]) => `${key}: ${String(value)} -> ${String(now.get(key) ?? "removed")}`);
}

/**
 * What to change in `system/site`, and the guard beside it. The site is WALKED,
 * not listed, so a file added to the template later is offered without anyone
 * remembering to.
 *
 * With no `base` — nothing in the project says which ksor it came from — every
 * file is offered whole and the summary says why.
 */
export function siteUpdate(
  root: string,
  templatesDir: string,
  stamps: Stamps,
  base: SiteBase | null,
): SiteUpdate {
  // Only ever an UPDATE. A record with no site of its own is not one that
  // wants a `system/site` conjured into it by a migration.
  if (!existsSync(path.join(root, ...SITE.split("/")))) {
    return { changes: [], conflicts: [], summary: "", startIsNew: false };
  }
  const manager = managerOf(root);
  const now = rendered(templatesDir, stamps, manager);
  const then =
    base === null
      ? null
      : rendered(base.templatesDir, { ...stamps, version: base.version }, manager);
  const changes: FileChange[] = [];
  const did: Record<
    "updated" | "merged" | "added" | "conflict" | "deleted" | "removed" | "kept" | "dropped",
    string[]
  > = {
    updated: [],
    merged: [],
    added: [],
    conflict: [],
    deleted: [],
    removed: [],
    kept: [],
    dropped: [],
  };

  const replaced: string[] = [];

  const inSite = (child: string): boolean => child.startsWith(`${SITE}/`) || child === GUARD;

  for (const [child, ours] of now) {
    if (!inSite(child)) continue;
    const target = path.join(root, child);
    const before = existsSync(target) ? readFileSync(target, "utf8") : null;
    // One the owner has is theirs whatever is in it: never merged, never updated.
    if (child === GUARD && before !== null) continue;
    const was = then?.get(child) ?? null;
    const offer = (after: string, as: keyof typeof did): void => {
      if (after === before) return;
      changes.push({ path: child, before, after });
      did[as].push(child);
    };
    // The site's MANIFEST is merged by entry, never by line and never replaced:
    // it is a register the adopter also writes in, and byte-copying it deleted
    // whatever they had added.
    if (child === `${SITE}/package.json` && before !== null) {
      const after = mergeSiteManifest(before, ours, was);
      if (was !== null) replaced.push(...replacedVersions(before, was, after));
      offer(after, "merged");
      continue;
    }
    if (then === null) {
      offer(ours, before === null ? "added" : "updated");
      continue;
    }
    if (was === ours) continue;
    if (before === null) {
      // Theirs to delete, so it is said and never put back.
      if (was === null || neverHeld(root, child)) offer(ours, "added");
      else did.deleted.push(child);
      continue;
    }
    // A Windows checkout has CRLF; compare and merge the text, then put it back.
    const crlf = before.includes("\r\n");
    const yours = before.replaceAll("\r\n", "\n");
    const restore = (text: string): string => (crlf ? text.replaceAll("\n", "\r\n") : text);
    if (yours === ours) continue;
    if (yours === was) {
      offer(restore(ours), "updated");
      continue;
    }
    const merged = threeWay(yours, was ?? "", ours, [
      `ksor ${base?.version ?? ""}`,
      `ksor ${stamps.version}`,
    ]);
    offer(restore(merged.text), merged.conflicted ? "conflict" : "merged");
  }
  // A site file ksor no longer ships goes, when it is exactly what ksor shipped
  // and git has it. Left behind it is not harmless: a retired page beside the
  // route that replaced it is a build error. Outside the site it is only named.
  for (const [child, was] of then ?? []) {
    const target = path.join(root, child);
    if (now.has(child) || isCarriedElsewhere(child) || !existsSync(target)) continue;
    if (!inSite(child)) {
      did.dropped.push(child);
      continue;
    }
    const before = readFileSync(target, "utf8");
    if (before.replaceAll("\r\n", "\n") === was && tracked(root, child)) {
      changes.push({ path: child, before, after: null });
      did.removed.push(child);
    } else did.kept.push(child);
  }

  // Outside the site ksor changes nothing of theirs, so what it changed is NAMED:
  // an owner who came from 0.0.41 found eleven kinds of file by comparing with a
  // new project, and the tool had mentioned none.
  // Both stamped with this version, which is not a change to the file.
  const wasStampedNow = base === null ? null : rendered(base.templatesDir, stamps, manager);
  const yoursToTake: string[] = [];
  for (const [child, ours] of now) {
    if (wasStampedNow === null || inSite(child) || isCarriedElsewhere(child)) continue;
    if (wasStampedNow.get(child) === ours) continue;
    const target = path.join(root, child);
    if (!existsSync(target)) {
      if (SAFE_TO_ADD.has(child) && neverHeld(root, child)) {
        changes.push({ path: child, before: null, after: ours });
        did.added.push(child);
      } else yoursToTake.push(`${child} (you have none)`);
      continue;
    }
    const yours = readFileSync(target, "utf8").replaceAll("\r\n", "\n");
    if (yours === ours) continue;
    yoursToTake.push(yours === then?.get(child) ? `${child} (yours is unchanged)` : child);
  }

  const line = (label: string, files: readonly string[]): string =>
    files.length === 0 ? "" : `  ${label}\n${files.map((f) => `    ${f}\n`).join("")}`;
  const summary =
    then === null
      ? "\nsystem/site: nothing here says which ksor this site came from, so whole files are\n" +
        "offered and your own edits to them are in the diff as removals. Name it with --site-from.\n"
      : `\nsystem/site: ksor ${base?.version} -> ${stamps.version}\n` +
        line("needs you (marked in the file):", did.conflict) +
        line("your changes and ksor's, merged:", did.merged) +
        line("package.json versions you had chosen, now ksor's:", replaced) +
        line("updated (you had not changed it):", did.updated) +
        line("added:", did.added) +
        line("changed by ksor, and you deleted it, so it was left out:", did.deleted) +
        line("removed: no longer part of ksor, and you had not changed it:", did.removed) +
        line(
          "no longer part of ksor, and kept because you changed it or git has no copy " +
            "(delete it if nothing of yours uses it):",
          did.kept,
        ) +
        line("no longer part of ksor; delete it if nothing of yours uses it:", did.dropped) +
        line("ksor changed these too, and migrate leaves them to you:", yoursToTake.toSorted()) +
        (yoursToTake.length === 0
          ? ""
          : '    how to compare them: "What `migrate` does not carry" in\n' +
            "    node_modules/@panaversity/ksor/docs/upgrading.md\n");
  const startIsNew = hasStart(templatesDir) && (base === null || !hasStart(base.templatesDir));
  return { changes, conflicts: did.conflict, summary, startIsNew };
}

function hasStart(templatesDir: string): boolean {
  const file = path.join(templatesDir, "package.json");
  if (!existsSync(file)) return false;
  return "start" in (JSON.parse(readFileSync(file, "utf8")) as { scripts: object }).scripts;
}

/** Packages the emitted site used to pin, at the version it pinned them. */
const RETIRED: Readonly<Record<string, string>> = {
  // Held KaTeX to a line under GHSA-238p-pmpm-9mq7; lib/math-rule.ts renders.
  "rehype-katex": "7.0.1",
  "@types/katex": "0.16.8",
};

/**
 * The site manifest, merged: what ksor pins wins, what the adopter added stays.
 *
 * Applied per SECTION rather than per file. `dependencies`, `devDependencies`
 * and `scripts` are registers with two authors — ksor owns the entries it ships
 * (they are what the emitted site is built and tested against, and a security
 * bump reaches an existing project through exactly this path), and the adopter
 * owns everything else in them. A key ksor no longer ships is left alone rather
 * than deleted, except a `RETIRED` one still at the exact version ksor pinned:
 * that one ksor added and only ksor's own reissued files used.
 *
 * With the BASE — what ksor shipped when this site was last updated — an entry
 * ksor did not touch since is the adopter's, whatever they did to it, and one
 * ksor dropped goes when the adopter left it alone. Without it, ksor's entry
 * always wins, because nothing says who changed it.
 *
 * Unparseable on either side falls back to the template, which is the same
 * whole-file offer every other site file gets — a diff, gated on `--write`.
 */
function mergeSiteManifest(before: string, template: string, base: string | null): string {
  const parse = (text: string): Record<string, unknown> | null => {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const mine = parse(before);
  const theirs = parse(template);
  if (mine === null || theirs === null) return template;
  const old = base === null ? null : parse(base);

  const section = (key: string): Record<string, unknown> | undefined => {
    const a = mine[key];
    const b = theirs[key];
    const table = (v: unknown): Record<string, unknown> | null =>
      typeof v === "object" && v !== null && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    const ours = table(b);
    const adopters = table(a);
    const was = table(old?.[key]);
    if (ours === null) return adopters ?? undefined;
    if (adopters === null) return ours;
    // Adopter's ORDER first, so the diff shows the versions that moved rather
    // than reordering every line around them.
    const merged: Record<string, unknown> = {};
    for (const [name, version] of Object.entries(adopters)) {
      if (!(name in ours) && (RETIRED[name] === version || was?.[name] === version)) continue;
      merged[name] = name in ours && was?.[name] !== ours[name] ? ours[name] : version;
    }
    for (const [name, version] of Object.entries(ours)) {
      // One the adopter took out, and ksor has not touched since, stays out.
      if (!(name in merged) && was?.[name] !== version) merged[name] = version;
    }
    return merged;
  };

  const MERGED = ["dependencies", "devDependencies", "scripts"] as const;
  const out: Record<string, unknown> = { ...mine };
  for (const [key, value] of Object.entries(theirs)) {
    if (old === null || JSON.stringify(old[key]) !== JSON.stringify(value)) out[key] = value;
  }
  for (const key of MERGED) {
    const value = section(key);
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  // The adopter's own formatting, for the reason the root manifest gives: a
  // re-indented file arrives as an unreviewable whole-file hunk and their next
  // formatter run reverts it.
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const rendered = JSON.stringify(out, null, indentOf(before)).replaceAll("\n", eol);
  return `${rendered}${/\r?\n$/.test(before) ? eol : ""}`;
}

/**
 * Which manager this repository was scaffolded for, from what it committed.
 * `ksor init` reads `npm_config_user_agent` — the run that scaffolds is the
 * run that knows — but a migration is a different run, so it reads the tree.
 * An unrecognized tree falls back to pnpm, exactly as init does.
 */
export function managerOf(root: string): PackageManager {
  if (existsSync(path.join(root, "pnpm-workspace.yaml"))) return "pnpm";
  if (existsSync(path.join(root, "bun.lock")) || existsSync(path.join(root, "bun.lockb"))) {
    return "bun";
  }
  if (existsSync(path.join(root, "package-lock.json")) || existsSync(path.join(root, ".npmrc"))) {
    return "npm";
  }
  return "pnpm";
}

/** The indentation the adopter's manifest is written in: their string, or none when it is minified. */
export function indentOf(json: string): string | number {
  const indent = /\n([ \t]+)\S/.exec(json)?.[1];
  // No indented member at all: either minified, or one line. Re-indenting it
  // would be the rewrite this exists to avoid, so it stays as it is.
  if (indent === undefined) return json.includes("\n") ? 2 : 0;
  // `JSON.stringify` caps a string indent at 10 characters and ignores one
  // built of anything else, so a value it would not honour is not offered to it.
  return indent.length <= 10 && /^( +|\t+)$/.test(indent) ? indent : 2;
}
