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

import { isSkippedFor, type PackageManager } from "../init/manager.js";
import { emittedName, stampedText, type Stamps } from "../init/materialize.js";
import type { FileChange } from "./diff.js";
import { doubled } from "./doubled.js";
import { parseManifest, rewritten, tableIn } from "./manifest.js";
import {
  A_LINK,
  isCarriedElsewhere,
  neverHeld,
  outsideUpdate,
  realFile,
  vercelAdvice,
  type Written,
} from "./outside.js";

/** The templates an older ksor shipped. */
export interface SiteBase {
  readonly version: string;
  readonly templatesDir: string;
  readonly dispose: () => void;
}

export interface SiteUpdate {
  readonly changes: readonly FileChange[];
  /** Files a person has to settle: conflict markers in them, or a thing given twice. */
  readonly conflicts: readonly string[];
  /** What happened, by file, for a person to read. */
  readonly summary: string;
  /** What the owner has still to do, said even when there is nothing to update. */
  readonly advice: string;
  /** Code of theirs and of ksor's meets for the first time, and only the type check can judge it. */
  readonly checkTypes: boolean;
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
 * ksor's sign-in, old and new. Beside another one these do not compile, and a
 * site that signs its readers in already has no use for them. Not here:
 * `site-env` and `base-path`, which next.config.mjs reads in every site.
 */
const SIGN_IN =
  /^system\/site\/(?:app\/(?:auth|api\/me)\/|lib\/(?:auth\/|server\/|session-hint\.ts$)|components\/sign-in(?:-menu)?\.tsx$|instrumentation\.server\.ts$)/;
/** Runs a carried page apart from the site (decision 41). Older sites have none. */
const ISOLATES = `${SITE}/lib/sim-page.ts`;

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
function rendered(templatesDir: string, stamps: Stamps, manager: PackageManager): Written {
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
        out.set(child, stampedText(abs, prefix === "", stamps, manager) ?? bytes.toString("utf8"));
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

/**
 * Files under system/site, and any of these, that git has not got a copy of.
 * Null outside a repository.
 */
export function uncommitted(root: string, also: readonly string[]): string[] | null {
  const r = spawnSync("git", ["status", "--porcelain", "--", SITE, ...also], {
    cwd: root,
    encoding: "utf8",
  });
  if (r.status !== 0) return null;
  return r.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(3));
}

interface Merged {
  readonly text: string;
  readonly conflicted: boolean;
  /**
   * The file with every block settled as the owner had it. When that is not
   * their old file, something of ksor's went in outside the blocks as well.
   */
  readonly settled: string;
}

function threeWay(
  yours: string,
  base: string,
  ours: string,
  labels: readonly [string, string],
): Merged {
  const dir = mkdtempSync(path.join(tmpdir(), "ksor-merge-"));
  try {
    for (const [file, text] of [
      ["yours", yours],
      ["base", base],
      ["ours", ours],
    ] as const) {
      writeFileSync(path.join(dir, file), text);
    }
    const merge = (...options: readonly string[]): { text: string; conflicted: boolean } => {
      const r = spawnSync("git", ["merge-file", "-p", ...options, "yours", "base", "ours"], {
        cwd: dir,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
      // The exit code is the number of conflicts; a real failure is 255 or a signal.
      if (r.error !== undefined || r.status === null || r.status > 127) {
        throw new SiteBaseError(
          `git could not merge: ${r.error?.message ?? r.stderr}\n  fix: install git, then run this again`,
        );
      }
      return { text: r.stdout, conflicted: r.status > 0 };
    };
    const merged = merge("-L", "yours", "-L", labels[0], "-L", labels[1]);
    // git's "ours" is the first file, which here is theirs.
    return { ...merged, settled: merged.conflicted ? merge("--ours").text : merged.text };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * What an owner adds, they add at the end, and so does ksor. To git that is one
 * place with two versions; there is nothing to choose, so theirs goes last.
 */
function mergeSiteFile(...[yours, base, ours, labels]: Parameters<typeof threeWay>): Merged {
  const merged = threeWay(yours, base, ours, labels);
  if (!merged.conflicted || base.trim() === "") return merged;
  // As many last lines as it takes to be found nowhere else in the file.
  const all = `${base.trimEnd()}\n`;
  const lines = all.split("\n");
  const last = (count: number): string => lines.slice(-count).join("\n");
  let count = 4;
  while (count < lines.length && all.indexOf(last(count)) !== all.lastIndexOf(last(count))) {
    count += 1;
  }
  const end = last(count);
  const at = yours.indexOf(end);
  if (at === -1) return merged;
  let theirs = yours.slice(at + end.length);
  // An update that was interrupted has put ksor's there already.
  const added = ours.includes(end) ? ours.slice(ours.indexOf(end) + end.length) : "";
  if (theirs.startsWith(added)) theirs = theirs.slice(added.length);
  if (theirs.trim() === "" || ours.includes(theirs.trim())) return merged;
  const rest = threeWay(yours.slice(0, -theirs.length), base, ours, labels);
  return { ...rest, text: rest.text + theirs, settled: rest.settled + theirs };
}

/** Whether git has a copy, so that what is removed here can be had back. */
function tracked(root: string, child: string): boolean {
  const r = spawnSync("git", ["ls-files", "--error-unmatch", "--", child], { cwd: root });
  return r.error === undefined && r.status === 0;
}

/** Every version and script of a site manifest, by section and name. */
function entriesOf(manifest: string): Map<string, unknown> {
  return new Map(
    ["dependencies", "devDependencies", "scripts"].flatMap((key) =>
      Object.entries(tableIn(manifest, key)).map(([name, value]) => [`${key}.${name}`, value]),
    ),
  );
}

/** Versions the owner had set themselves and this update replaces, so none moves unannounced. */
function replacedVersions(before: string, base: string, after: string): string[] {
  const [mine, was, now] = [entriesOf(before), entriesOf(base), entriesOf(after)];
  return [...mine]
    .filter(([key, value]) => value !== was.get(key) && value !== now.get(key))
    .map(([key, value]) => `${key}: ${String(value)} -> ${String(now.get(key) ?? "removed")}`);
}

/** The ones it did not replace, because theirs is the later release. */
function raisedVersions(before: string, base: string, ours: string): string[] {
  const [mine, was, now] = [entriesOf(before), entriesOf(base), entriesOf(ours)];
  return [...mine]
    .filter(([key, value]) => was.get(key) !== now.get(key) && isLater(value, now.get(key)))
    .map(([key, value]) => `${key}: ${String(value)} (ksor has ${String(now.get(key))})`);
}

/** Whether one version is a later release than another. A range counts as where it begins. */
function isLater(version: unknown, than: unknown): boolean {
  const numbers = (value: unknown): readonly number[] | null => {
    const at = /^[~^]?(\d+)\.(\d+)\.(\d+)(-)?/.exec(typeof value === "string" ? value : "");
    // `1.2.3-beta` comes before `1.2.3`.
    return at === null ? null : [...at.slice(1, 4).map(Number), at[4] === undefined ? 1 : 0];
  };
  const [a, b] = [numbers(version), numbers(than)];
  if (a === null || b === null) return false;
  const first = a.findIndex((n, i) => n !== b[i]);
  return first !== -1 && a[first]! > b[first]!;
}

/** The route a sign-in of the owner's own answers at, or null when the site has ksor's or none. */
function ownSignIn(root: string): string | null {
  const app = path.join(root, ...SITE.split("/"), "app");
  if (!existsSync(app)) return null;
  const files = readdirSync(app, { recursive: true, encoding: "utf8" }).map((file) =>
    file.split(path.sep).join("/"),
  );
  // ksor's are `route.server.ts`.
  if (files.some((file) => /^auth\/[^/]+\/route\.server\.ts$/.test(file))) return null;
  const own = /^(?:\([^/]+\)\/)*(?:api\/)?auth\/(?:.*\/)?route\.[cm]?[jt]s$/;
  return files.find((file) => own.test(file)) ?? null;
}

/**
 * The carried pages that will stop talking to the site they are in. Neither the
 * build nor the type check can see it: a real site's sample exams stood at
 * "Loading your attempts" with every check green (2026-12-23).
 */
function pagesThatTalk(root: string): string[] {
  const holding = (dir: string, name: RegExp, text: RegExp): string[] =>
    !existsSync(path.join(root, dir))
      ? []
      : readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
          .map((file) => `${dir}/${file.split(path.sep).join("/")}`)
          .filter(
            (file) =>
              name.test(file) &&
              !/\/(?:node_modules|\.next|out)\//.test(file) &&
              text.test(readFileSync(path.join(root, file), "utf8")),
          );
  const listens = /addEventListener\(\s*["'`]message|\bonmessage\b|\bpostMessage\b/;
  return holding(SITE, /\.[jt]sx?$/, listens).length === 0
    ? []
    : holding("knowledge", /\.sim\.html$/, listens).toSorted();
}

/**
 * The owner's scripts and workflows that look for `ksor-generated-stale` by name
 * and not for `ksor-approval-outdated`, which refuses the same thing of a title,
 * a description or readers. A real project's approving script met the second and
 * stopped (2026-12-23). A page of text that names only the first is not named, and
 * neither is a script that does so in a comment: there is nothing in it to change.
 */
function scriptsThatStop(root: string, isOurs: (rel: string) => boolean): string[] {
  const out: string[] = [];
  // A project can hold what its owner may not read, such as a database's folder.
  // This is advice, so it goes past that and the upgrade goes on.
  const orNull = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  const walk = (dir: string): void => {
    const entries = orNull(() => readdirSync(path.join(root, dir), { withFileTypes: true }));
    for (const entry of entries ?? []) {
      const rel = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (/^(?:node_modules|\.git|\.next|\.staged-knowledge|out)$/.test(entry.name)) continue;
        if (rel !== "knowledge") walk(rel);
      } else if (
        entry.isFile() &&
        /\.(?:[cm]?[jt]s|sh|ps1|py|ya?ml)$/.test(entry.name) &&
        !isOurs(rel)
      ) {
        const text = orNull(() => readFileSync(path.join(root, rel), "utf8")) ?? "";
        const looks = text
          .split("\n")
          .some(
            (line) => line.includes("ksor-generated-stale") && !/^\s*(?:\/\/|\/?\*|#)/.test(line),
          );
        if (looks && !text.includes("ksor-approval-outdated")) out.push(rel);
      }
    }
  };
  walk("");
  return out.toSorted();
}

/**
 * What to change in `system/site`, the guard beside it, and the files outside
 * it that nobody changed. The template is WALKED, not listed, so a file added
 * to it later is offered without anyone remembering to.
 *
 * With no `base` — nothing in the project says which ksor it came from — every
 * site file is offered whole and the summary says why.
 *
 * `began` is the version the project was made with, when the site is at a later
 * one; `starter` the approver of the samples, as its policy names it; `checkers`
 * the copies of the checker program this run replaces, which only the diff showed.
 */
export function siteUpdate(
  root: string,
  templatesDir: string,
  stamps: Stamps,
  base: SiteBase | null,
  {
    began,
    starter,
    checkers,
  }: {
    readonly began: SiteBase | null;
    readonly starter: string;
    readonly checkers: readonly string[];
  },
): SiteUpdate {
  // Only ever an UPDATE. A record with no site of its own is not one that
  // wants a `system/site` conjured into it by a migration.
  if (!existsSync(path.join(root, ...SITE.split("/")))) {
    return {
      changes: [],
      conflicts: [],
      summary: "",
      advice: "",
      checkTypes: false,
      startIsNew: false,
    };
  }
  const manager = managerOf(root);
  const now = rendered(templatesDir, stamps, manager);
  const wrote = (by: SiteBase): Written =>
    rendered(by.templatesDir, { ...stamps, version: by.version }, manager);
  const then = base === null ? null : wrote(base);
  const changes: FileChange[] = [];
  const did: Record<
    | "updated"
    | "merged"
    | "added"
    | "conflict"
    | "twice"
    | "deleted"
    | "removed"
    | "kept"
    | "dropped",
    string[]
  > = {
    updated: [],
    merged: [],
    added: [],
    conflict: [],
    twice: [],
    deleted: [],
    removed: [],
    kept: [],
    dropped: [],
  };

  const replaced: string[] = [];
  const raised: string[] = [];
  /** The files with marks in them, and what to know about each. */
  const marked: string[] = [];
  const signIn = ownSignIn(root);
  /** ksor's files this site has no place for, by the reason. */
  const leftOut = new Map<string, string[]>();
  /** Why a file of ksor's has no place in this site, or null when it does. */
  const noPlace = (child: string): string | null =>
    signIn !== null && SIGN_IN.test(child)
      ? `your site has its own sign-in (app/${signIn})`
      : child === `${SITE}/app/not-found.tsx` &&
          existsSync(path.join(root, SITE, "app/global-not-found.tsx"))
        ? "you have app/global-not-found.tsx"
        : null;

  const inSite = (child: string): boolean => child.startsWith(`${SITE}/`) || child === GUARD;
  // It, or the folder it goes into. Asked from the site down: the site itself
  // may be a link, and then all of it is in one place.
  const isLink = (child: string): boolean => {
    const site = path.join(root, SITE);
    let rel = child.slice(SITE.length + 1);
    while (rel !== "." && !existsSync(path.join(site, rel))) rel = path.posix.dirname(rel);
    return rel !== "." && realFile(site, rel) !== rel;
  };
  /** The site's own files this leaves as they are, because each is a link. */
  const links: string[] = [];
  // Since 0.0.74 an update brings every file, so one that is missing now was
  // deleted: after a squash merge git cannot say so.
  const wasWhole = base !== null && isLater(base.version, "0.0.73");

  for (const [child, ours] of now) {
    if (!inSite(child)) continue;
    const target = path.join(root, child);
    const before = existsSync(target) ? readFileSync(target, "utf8") : null;
    // One the owner has is theirs whatever is in it: never merged, never updated.
    if (child === GUARD && before !== null) continue;
    const was = then?.get(child) ?? null;
    if (child !== GUARD && isLink(child)) {
      if (was !== ours) links.push(`${child} (${A_LINK})`);
      continue;
    }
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
      if (was !== null) {
        replaced.push(...replacedVersions(before, was, after));
        raised.push(...raisedVersions(before, was, ours));
      }
      offer(after, before.replaceAll("\r\n", "\n") === was ? "updated" : "merged");
      continue;
    }
    const why = noPlace(child);
    if (why !== null) {
      if (was !== ours) leftOut.set(why, [...(leftOut.get(why) ?? []), child]);
      continue;
    }
    if (then === null) {
      offer(ours, before === null ? "added" : "updated");
      continue;
    }
    if (was === ours) continue;
    if (before === null) {
      // Theirs to delete, so it is said and never put back.
      if (was === null || (!wasWhole && neverHeld(root, child))) offer(ours, "added");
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
    const merged = mergeSiteFile(yours, was ?? "", ours, [
      `ksor ${base?.version ?? ""}`,
      `ksor ${stamps.version}`,
    ]);
    const twice = /\.(?:tsx?|m?js)$/.test(child) ? doubled(merged.settled, yours, ours) : [];
    if (merged.conflicted) {
      const outside =
        merged.settled === yours ? "" : " (more of ksor's changes are in it, outside the marks)";
      marked.push(`${child}${outside}`);
      if (twice.length > 0) {
        marked.push(`  keep your lines there, and it has this twice: ${twice.join(", ")}`);
      }
    } else if (twice.length > 0) did.twice.push(`${child}: ${twice.join(", ")}`);
    offer(restore(merged.text), merged.conflicted || twice.length > 0 ? "conflict" : "merged");
  }
  // A site file ksor no longer ships goes, when it is exactly what ksor shipped
  // and git has it. Left behind it is not harmless: a retired page beside the
  // route that replaced it is a build error. Outside the site it is only named.
  for (const [child, was] of then ?? []) {
    const target = path.join(root, child);
    if (now.has(child) || isCarriedElsewhere(child) || !existsSync(target)) continue;
    if (noPlace(child) !== null) continue;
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

  const forThem = new Map(
    [...now].map(([child, text]) => [
      child,
      text.replaceAll(`ksor-starter/${stamps.version}`, starter),
    ]),
  );
  const outside =
    then === null
      ? { changes: [], updated: [], added: [], left: [] }
      : outsideUpdate(root, forThem, [then, ...(began === null ? [] : [wrote(began)])], inSite);
  changes.push(...outside.changes);
  did.added.push(...outside.added);
  const vercel = outside.changes.find((c) => c.path === "vercel.json")?.after ?? null;
  const onDisk = (rel: string): string | null => {
    const file = path.join(root, rel);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const advice = vercelAdvice(vercel ?? onDisk("vercel.json"), onDisk("package.json"), now);

  const line = (label: string, files: readonly string[], then = ""): string =>
    files.length === 0 ? "" : `  ${label}\n${files.map((f) => `    ${f}\n`).join("")}${then}`;
  const talk =
    now.has(ISOLATES) && then?.has(ISOLATES) !== true && !existsSync(path.join(root, ISOLATES))
      ? line(
          "these pages exchange messages with your site, and stop when they run apart from it:",
          pagesThatTalk(root),
          '    no build or check will say so. What to change: "Pages that exchange messages with your\n' +
            '    site" in node_modules/@panaversity/ksor/docs/upgrading.md\n',
        )
      : "";
  const stops = line(
    "these of yours look for `ksor-generated-stale` and not for `ksor-approval-outdated`, so they\n" +
      "  stop at a page whose title alone changed. Look for both:",
    scriptsThatStop(
      root,
      (rel) =>
        (inSite(rel) && (now.has(rel) || then?.has(rel) === true)) ||
        isCarriedElsewhere(rel) ||
        outside.updated.includes(rel),
    ),
  );
  const left = line(
    "ksor changed these too, and migrate leaves them to you:",
    [...links, ...outside.left],
    '    how to take one: "What `migrate` does not carry" in\n' +
      "    node_modules/@panaversity/ksor/docs/upgrading.md\n",
  );
  const summary =
    then === null
      ? "\nsystem/site: nothing here says which ksor this site came from, so whole files take the place\n" +
        "of yours, and your own edits to them go: the diff shows them as removals. To keep them, name\n" +
        `that version with --site-from. Files outside the site are not looked at.\n${stops}${left}`
      : `\nsystem/site: ksor ${base?.version} -> ${stamps.version}\n` +
        line("needs you (marked in the file):", marked) +
        line(
          "needs you (in the file twice, once from you and once from ksor: keep one):",
          did.twice,
        ) +
        talk +
        stops +
        line("your changes and ksor's, merged:", did.merged) +
        line("package.json versions you had chosen, now ksor's:", replaced) +
        line("package.json versions of yours that are newer than ksor's, kept:", raised) +
        line("updated (you had not changed it):", did.updated) +
        line("updated outside the site (you had not changed it):", [
          ...outside.updated,
          ...checkers.map((rel) => `${rel} (built from ksor's rules, and always replaced)`),
        ]) +
        line("added:", did.added) +
        [...leftOut].map(([why, files]) => line(`left out, because ${why}:`, files)).join("") +
        line(
          "changed by ksor, and you deleted it, so it was left out:",
          did.deleted,
          "    if you moved one, make ksor's change in yours. This shows the change to each:\n" +
            did.deleted
              .map(
                (rel) =>
                  `    npm diff --diff=@panaversity/ksor@${base?.version} ` +
                  `--diff=@panaversity/ksor@${stamps.version} "templates/scaffold/${rel}"\n`,
              )
              .join(""),
        ) +
        line("removed: no longer part of ksor, and you had not changed it:", did.removed) +
        line(
          "no longer part of ksor, and kept because you changed it or git has no copy " +
            "(delete it if nothing of yours uses it):",
          did.kept,
        ) +
        line("no longer part of ksor; delete it if nothing of yours uses it:", did.dropped) +
        left;
  const startIsNew = hasStart(templatesDir) && (base === null || !hasStart(base.templatesDir));
  const checkTypes =
    did.merged.some((child) => /\.tsx?$/.test(child)) ||
    did.conflict.length + leftOut.size + did.deleted.length + links.length > 0;
  return { changes, conflicts: did.conflict, summary, advice, checkTypes, startIsNew };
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
 * bump reaches an existing project through exactly this path) unless the
 * adopter's is a later release, and the adopter owns everything else in them. A key ksor no longer ships is left alone rather
 * than deleted, except a `RETIRED` one still at the exact version ksor pinned:
 * that one ksor added and only ksor's own reissued files used.
 *
 * With the BASE — what ksor shipped when this site was last updated — an entry
 * ksor did not touch since is the adopter's, whatever they did to it, and one
 * ksor dropped goes when the adopter left it alone. Without it, ksor's entry
 * always wins, because nothing says who changed it.
 *
 * One that cannot be read is left alone, and `migrate` refuses it.
 */
function mergeSiteManifest(before: string, template: string, base: string | null): string {
  const mine = parseManifest(before);
  const theirs = parseManifest(template);
  if (mine === null || theirs === null) return before;
  const old = base === null ? null : parseManifest(base);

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
      const moved = name in ours && was?.[name] !== ours[name];
      // Never lower than the owner's: a security fix they took first was undone here. And a
      // script is only a name, so one of theirs that ksor has started to use stays theirs.
      const keep =
        isLater(version, ours[name]) || (key === "scripts" && was !== null && !(name in was));
      merged[name] = moved && !keep ? ours[name] : version;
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
  return rewritten(before, out);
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
