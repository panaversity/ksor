/**
 * `guard-invariants` enforces mechanical repository rules. This test covers
 * rule 2's symlink comparison specifically: `isSymlinkTo` must accept a
 * symlink target regardless of which path-separator style it was recorded
 * with. Windows' `readlinkSync` returns backslash-separated targets even for
 * a correctly-created symlink, which a naive string-equality check against a
 * forward-slash literal always fails — the symlink is real, but the rule
 * reports it as missing.
 *
 * The fixture uses `symlinkSync` with an explicit backslash-style target
 * string. POSIX symlinks store the target as an opaque string with no
 * separator interpretation, so this reproduces the Windows-observed value on
 * any host OS, making the regression checkable in CI (Linux) too.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const scriptsDir = fileURLToPath(new URL(".", import.meta.url));
const script = path.join(scriptsDir, "guard-invariants.mjs");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * A minimal repository skeleton with just enough for guard's rules 1, 2, 5
 * and 6 to run without throwing: a CLAUDE.md symlink, one .agents/.claude
 * skill pair, and an empty packages/ksor package.json.
 */
function harness(): string {
  const root = mkdtempSync(path.join(tmpdir(), "ksor-guard-"));
  roots.push(root);

  mkdirSync(path.join(root, "scripts", "lib"), { recursive: true });
  copyFileSync(script, path.join(root, "scripts", "guard-invariants.mjs"));
  // Every module the guard imports, or it dies on resolution before a single
  // rule runs — which is how this harness noticed rule 12's new import.
  for (const lib of ["frontmatter.mjs", "db-scratch.ts"]) {
    copyFileSync(path.join(scriptsDir, "lib", lib), path.join(root, "scripts", "lib", lib));
  }
  // Without this, Node emits MODULE_TYPELESS_PACKAGE_JSON on stderr for
  // db-scratch.ts (no package.json with "type": "module" in the tree),
  // which the `stderr === ""` assertions treat as a failure.
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));

  writeFileSync(path.join(root, "AGENTS.md"), "# Agents\n");
  symlinkSync("AGENTS.md", path.join(root, "CLAUDE.md"));

  mkdirSync(path.join(root, ".agents", "skills", "sample-skill"), {
    recursive: true,
  });
  writeFileSync(
    path.join(root, ".agents", "skills", "sample-skill", "SKILL.md"),
    "---\nname: sample-skill\ndescription: fixture\n---\n\nbody\n",
  );
  mkdirSync(path.join(root, ".claude", "skills"), { recursive: true });
  // The Windows-shaped target: backslashes, stored verbatim by POSIX symlink().
  symlinkSync(
    "..\\..\\.agents\\skills\\sample-skill",
    path.join(root, ".claude", "skills", "sample-skill"),
  );

  mkdirSync(path.join(root, "packages", "ksor"), { recursive: true });
  writeFileSync(
    path.join(root, "packages", "ksor", "package.json"),
    JSON.stringify({ name: "@panaversity/ksor", dependencies: {} }),
  );

  const researchRoot = path.join(root, "research");
  mkdirSync(researchRoot, { recursive: true });
  return path.join(root, "scripts", "guard-invariants.mjs");
}

function runGuard(at: string) {
  return spawnSync(process.execPath, [at], { encoding: "utf8" });
}

/** A db-tier suite in the harness that names its scratch database with `expression`. */
function dbSuiteNaming(at: string, expression: string): void {
  const dir = path.join(path.dirname(at), "..", "packages", "content", "src");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "sample.db.test.ts"),
    `import { randomBytes } from "node:crypto";\nconst dbName = ${expression};\n`,
  );
}

function createResearchFile(harnessRoot: string, fileName: string, content: string): string {
  const researchFilePath = path.join(harnessRoot, "research", fileName);
  writeFileSync(researchFilePath, content);
  return researchFilePath;
}

const validFrontmatter = `---
issue: https://github.com/panaversity/ksor/pull/1
status: accepted
last_updated: 2026-08-18
---
`;

const minimalValidContent = `
## Question

## Evidence

## Decision

## Rejected

## Reversal
`;

describe("guard-invariants — rule 4 research file validation", () => {
  it("passes for a valid research file with all required frontmatter and headings", () => {
    const at = harness();
    createResearchFile(
      path.dirname(path.dirname(at)),
      "valid.md",
      validFrontmatter + minimalValidContent + "\n# Other Section\n",
    );
    const result = runGuard(at);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("fails when a research file is missing one required heading", () => {
    const at = harness();
    createResearchFile(
      path.dirname(path.dirname(at)),
      "missing-heading.md",
      validFrontmatter + `## Question\n## Evidence\n## Decision\n## Rejected\n`,
    );
    const result = runGuard(at);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("rule 4");
    expect(result.stderr).toContain("missing research sections: Reversal");
  });

  it("fails when a research file is missing one required frontmatter key", () => {
    const at = harness();
    createResearchFile(
      path.dirname(path.dirname(at)),
      "missing-frontmatter.md",
      `---\nissue: some-issue\nstatus: proposed\n---\n` + minimalValidContent,
    );
    const result = runGuard(at);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("rule 4");
    expect(result.stderr).toContain("missing frontmatter: last_updated");
  });
});

describe("guard-invariants — rule 12 evaluates the suite's own literal", () => {
  const STAMP = "${Date.now().toString(36)}";

  it("accepts the shape the tier uses, in both forms", () => {
    const at = harness();
    dbSuiteNaming(
      at,
      "`ksor_sample_" +
        STAMP +
        '_${randomBytes(3).toString("hex")}`;\n' +
        'const other = ["ksor", "sample", Date.now().toString(36), randomBytes(3).toString("hex")].join("_")',
    );
    const result = runGuard(at);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("refuses randomBytes(2): both halves are present and the reaper would still never drop it", () => {
    // The mutation the text check could not see: `randomBytes(` is there, the
    // stamp is there, and the name mints four hex characters where the grammar
    // wants six. Before the guard evaluated the suite's own expression this
    // passed, and the round trip it ran instead was on a literal it invented.
    const at = harness();
    dbSuiteNaming(at, "`ksor_sample_" + STAMP + '_${randomBytes(2).toString("hex")}`');
    const result = runGuard(at);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("rule 12");
    expect(result.stderr).toContain("packages/content/src/sample.db.test.ts");
    // The refusal shows the NAME it evaluated to, so the reader sees what the
    // reaper would have been handed rather than being told to guess.
    expect(result.stderr).toMatch(/evaluates to ksor_sample_[0-9a-z]+_0123\b/);
  });

  it("refuses a join builder that carries the stamp but not the random field", () => {
    const at = harness();
    dbSuiteNaming(at, '["ksor", "sample", Date.now().toString(36)].join("_")');
    const result = runGuard(at);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("the random suffix");
  });
});

describe("guard-invariants — rule 2 symlink comparison", () => {
  it("accepts a symlink whose stored target uses backslashes", () => {
    const at = harness();
    const result = runGuard(at);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
});

/**
 * The Windows-shape harness: `core.symlinks=false` makes Git record mode
 * 120000 in the index while materialising the path as a plain file
 * containing the target. On Linux CI this reproduces exactly the on-disk
 * shape a Windows contributor sees, so the fallback path is exercised
 * without a Windows runner.
 */
function harnessCoreSymlinksFalse(): string {
  const at = harness();
  const root = path.dirname(path.dirname(at));

  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  const hashStdin = (content: string): string => {
    const r = spawnSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: root,
      input: content,
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error(`hash-object failed: ${r.stderr}`);
    return r.stdout.trim();
  };

  // Remove the real symlinks the base harness created — we want the
  // core.symlinks=false on-disk shape (plain files), not real links.
  rmSync(path.join(root, "CLAUDE.md"), { force: true });
  rmSync(path.join(root, ".claude", "skills", "sample-skill"), { force: true, recursive: true });

  git("init");
  git("config", "core.symlinks", "false");
  git("config", "user.email", "test@test");
  git("config", "user.name", "test");

  const rel = (p: string) => path.relative(root, p).replaceAll("\\", "/");

  // Stage CLAUDE.md as a symlink (mode 120000) and the skill projection.
  git(
    "update-index",
    "--add",
    "--cacheinfo",
    "120000",
    hashStdin("AGENTS.md"),
    rel(path.join(root, "CLAUDE.md")),
  );

  const skillTarget = "..\\..\\.agents\\skills\\sample-skill";
  git(
    "update-index",
    "--add",
    "--cacheinfo",
    "120000",
    hashStdin(skillTarget),
    rel(path.join(root, ".claude", "skills", "sample-skill")),
  );

  // Materialise the on-disk shape core.symlinks=false produces: plain files
  // whose contents are the target path.
  writeFileSync(path.join(root, "CLAUDE.md"), "AGENTS.md");
  writeFileSync(path.join(root, ".claude", "skills", "sample-skill"), skillTarget);

  return at;
}

describe("guard-invariants — core.symlinks=false (the Windows on-disk shape)", () => {
  it("passes: a 120000 index entry materialised as a plain file is accepted", () => {
    const at = harnessCoreSymlinksFalse();
    const result = runGuard(at);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("fails: a 100644 index entry is a real violation", () => {
    const at = harnessCoreSymlinksFalse();
    const root = path.dirname(path.dirname(at));
    // Replace CLAUDE.md's index entry with a regular file.
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: root,
      input: "# not a symlink\n",
      encoding: "utf8",
    }).stdout!.trim();
    spawnSync("git", ["update-index", "--add", "--cacheinfo", "100644", blob, "CLAUDE.md"], {
      cwd: root,
      stdio: "ignore",
    });
    const result = runGuard(at);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("rule 1");
    expect(result.stderr).toContain("CLAUDE.md is not a symlink");
  });

  it("fails: an unstaged retarget of a real symlink is caught on platforms with real symlinks", () => {
    // This pins the maintainer's point 1: on a normal (core.symlinks=true)
    // clone, lstat is primary, so an unstaged change must still fire.
    const at = harness();
    const root = path.dirname(path.dirname(at));
    // Retarget CLAUDE.md at a different file — unstaged.
    rmSync(path.join(root, "CLAUDE.md"));
    symlinkSync("AGENTS.md.bak", path.join(root, "CLAUDE.md"));
    const result = runGuard(at);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("rule 1");
    expect(result.stderr).toContain("CLAUDE.md is not a symlink");
  });
});

/** The harness as a Git repository, with real symlinks recorded as 120000. */
function harnessGit(): string {
  const at = harness();
  const root = path.dirname(path.dirname(at));
  for (const args of [
    ["init", "-q"],
    ["config", "core.symlinks", "true"],
    ["add", "-A"],
  ]) {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  }
  return at;
}

/** Runs every distinct `fix:` line the guard printed, exactly as a reader would. */
function applyPrintedFixes(root: string, stderr: string): void {
  const fixes = [...new Set([...stderr.matchAll(/^ {4}fix: (.*)$/gm)].map((m) => m[1]!))];
  expect(fixes.length, stderr).toBeGreaterThan(0);
  for (const fix of fixes) {
    const viaGit = /^delete (\S+) if it exists, then run: (.*?) {2}and then: (.*)$/.exec(fix);
    const commands = viaGit ? [viaGit[2]!, viaGit[3]!] : [fix.replace(/^run: /, "")];
    if (viaGit) rmSync(path.join(root, viaGit[1]!), { recursive: true, force: true });
    for (const command of commands) {
      // Run git directly instead of through a shell: cmd /c mangles the
      // quotes in `--cacheinfo "120000,<blob>,<path>"`, and sh is absent
      // on Windows. POSIX-only fixes (`rm -rf && ln -s`) still go via sh.
      let r;
      if (/^git /.test(command)) {
        const args = command.match(/(?:[^\s"]+|"[^"]*")+/g)!.map((s) => s.replace(/^"|"$/g, ""));
        r = spawnSync(args[0]!, args.slice(1), { cwd: root, encoding: "utf8" });
      } else if (process.platform === "win32") {
        r = spawnSync("cmd", ["/c", command], { cwd: root, encoding: "utf8" });
      } else {
        r = spawnSync("sh", ["-c", command], { cwd: root, encoding: "utf8" });
      }
      expect(r.status, `${command}\n${r.stderr}`).toBe(0);
    }
  }
}

describe("guard-invariants — the disk is primary, and every printed fix works", () => {
  it("fails: an unstaged retarget of a tracked symlink, even though the index is correct", () => {
    const at = harnessGit();
    const root = path.dirname(path.dirname(at));
    rmSync(path.join(root, "CLAUDE.md"));
    symlinkSync("README.md", path.join(root, "CLAUDE.md"));
    const result = runGuard(at);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("CLAUDE.md is not a symlink");
  });

  const breakages: Record<string, (root: string) => void> = {
    "a projection retargeted at another skill": (root) => {
      mkdirSync(path.join(root, ".agents", "skills", "other-skill"));
      writeFileSync(
        path.join(root, ".agents", "skills", "other-skill", "SKILL.md"),
        "---\nname: other-skill\ndescription: fixture\n---\n",
      );
      symlinkSync(
        "../../.agents/skills/other-skill",
        path.join(root, ".claude", "skills", "other-skill"),
      );
      const link = path.join(root, ".claude", "skills", "sample-skill");
      rmSync(link);
      symlinkSync("../../.agents/skills/other-skill", link);
    },
    "a projection that is a real directory": (root) => {
      const link = path.join(root, ".claude", "skills", "sample-skill");
      rmSync(link);
      mkdirSync(link);
      writeFileSync(path.join(link, "stray"), "x");
    },
    "a new skill with no projection": (root) => {
      mkdirSync(path.join(root, ".agents", "skills", "new-skill"));
      writeFileSync(
        path.join(root, ".agents", "skills", "new-skill", "SKILL.md"),
        "---\nname: new-skill\ndescription: fixture\n---\n",
      );
    },
  };

  for (const [shape, makeHarness] of [
    ["core.symlinks=true", harnessGit],
    ["core.symlinks=false", harnessCoreSymlinksFalse],
  ] as const) {
    for (const [name, breakIt] of Object.entries(breakages)) {
      it(`${shape}: ${name} — the printed fix clears it and touches nothing else`, () => {
        const at = makeHarness();
        const root = path.dirname(path.dirname(at));
        breakIt(root);
        const before = runGuard(at);
        expect(before.status, before.stderr).toBe(1);
        applyPrintedFixes(root, before.stderr);
        const after = runGuard(at);
        expect(after.stderr, after.stderr).toBe("");
        expect(after.status).toBe(0);
        // `ln -sf` onto a link to a directory writes the new link INSIDE the
        // skill it pointed at — so nothing under .agents may be a symlink.
        const links = readdirSync(path.join(root, ".agents"), {
          recursive: true,
          withFileTypes: true,
        })
          .filter((e) => e.isSymbolicLink())
          .map((e) => path.join(e.parentPath, e.name));
        expect(links).toEqual([]);
      });
    }
  }
});
