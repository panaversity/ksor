import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

/**
 * Issue #28: the scaffold meets the adopter's package manager instead of
 * conscripting one. `ksor init` reads npm_config_user_agent — set by every
 * manager for the process it spawns, so the run that scaffolds is the run
 * that knows the toolchain — and emits that manager's scaffold. Unrecognized
 * or absent, it emits pnpm, the most-protected posture and the one every
 * scaffold got before this existed.
 *
 * All three shapes were proven END TO END against the published 0.0.35
 * before this landed: install, `ksor` bin resolution, and a full static
 * site build under pnpm, npm (341 packages, scripts denied), and bun
 * (bun's own default-deny lifecycle posture). What this suite holds cheaply
 * is the EMITTED BYTES per manager; the install walks live in the gated e2e.
 */

const distCli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");

const AGENTS = {
  pnpm: "pnpm/11.22.0 npm/? node/v24.5.0 darwin arm64",
  npm: "npm/11.6.0 node/v24.5.0 darwin arm64 workspaces/false",
  bun: "bun/1.3.6 npm/? node/v24.3.0 darwin arm64",
} as const;

let workDirs: string[] = [];
afterEach(() => {
  for (const dir of workDirs) rmSync(dir, { recursive: true, force: true });
  workDirs = [];
});

function scaffold(userAgent: string | undefined): { root: string; stdout: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "ksor-mgr-"));
  workDirs.push(dir);
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Child environments are case-insensitive on Windows; remove every spelling
  // before selecting the manager this case intends to exercise.
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "npm_config_user_agent") delete env[key];
  }
  if (userAgent !== undefined) env.npm_config_user_agent = userAgent;
  const result = spawnSync(process.execPath, [distCli, "init", "demo"], {
    cwd: dir,
    encoding: "utf8",
    env,
  });
  expect(result.status, result.stderr).toBe(0);
  return { root: path.join(dir, "demo"), stdout: result.stdout };
}

function manifest(root: string): {
  scripts: Record<string, string>;
  workspaces?: string[];
  packageManager?: string;
  overrides?: Record<string, string>;
} {
  return JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as never;
}

/**
 * Every text file of a scaffold, joined — the surface an adopter and their
 * agent actually read. Used to assert the OTHER managers' names are gone.
 */
function allProse(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== ".git") stack.push(p);
      } else if (
        /\.(md|json|yaml|yml|ts|tsx|mjs|js|txt)$/.test(entry.name) ||
        entry.name === ".npmrc"
      ) {
        out.set(path.relative(root, p), readFileSync(p, "utf8"));
      }
    }
  }
  return out;
}

/**
 * No instruction the adopter cannot run: outside the canonical quarantine
 * disclosure (which NAMES pnpm on purpose — owner decision, 2026-08-24) and
 * `.npmrc` (checked structurally below), "pnpm" must not survive translation.
 */
function assertNoForeignManager(root: string): void {
  for (const [file, text] of allProse(root)) {
    if (file === ".npmrc") continue;
    const stripped = text.replaceAll(
      /One honest difference from the pnpm scaffold[\s\S]*?\n\n/g,
      "",
    );
    expect(stripped.includes("pnpm"), `${file} still says pnpm`).toBe(false);
  }
}

describe("ksor init meets the invoking package manager", () => {
  it("emits the pnpm scaffold when pnpm ran it — and when nothing recognizable did", () => {
    for (const agent of [AGENTS.pnpm, undefined, "yarn/4.5.0 npm/? node/v24"]) {
      const { root } = scaffold(agent);
      expect(existsSync(path.join(root, "pnpm-workspace.yaml")), String(agent)).toBe(true);
      expect(existsSync(path.join(root, "pnpm-lock.yaml")), String(agent)).toBe(true);
      expect(existsSync(path.join(root, ".npmrc")), String(agent)).toBe(false);
      const m = manifest(root);
      expect(m.packageManager).toMatch(/^pnpm@/);
      expect(m.scripts.dev).toBe("pnpm -C system/site dev");
    }
  });

  /**
   * One rule, three shapes, asserted on the EMITTED manifest rather than a
   * fixture. `ingest` publishes only a tree `ksor build` has checked, so a
   * `refresh` that does not build dies at step two of the README's own ordered
   * path (`provision` → `refresh` → `serve`) with `ksor-lock-missing` — walked
   * live on a real scaffold, 2026-08-25.
   *
   * It was fixed in the pnpm template first, and npm and bun stayed broken:
   * `SCRIPT_BODIES` REPLACES the manager-owned scripts rather than extending
   * them, so a fix to the template reaches exactly one of the three. That is
   * the divergence `manager.ts` exists to prevent, and it is why this asserts
   * every manager instead of the one that was reported.
   *
   * The ORDER is the assertion: a build after the ingest would not have helped.
   */
  it.each([
    ["pnpm", AGENTS.pnpm],
    ["npm", AGENTS.npm],
    ["bun", AGENTS.bun],
  ] as const)("%s: the emitted refresh builds before it ingests", (name, agent) => {
    const { root } = scaffold(agent);
    const refresh = manifest(root).scripts["refresh"] ?? "";
    expect(refresh, `${name} refresh: ${refresh}`).toMatch(/ksor build[\s\S]*ingest/);
  });

  it("emits an npm scaffold under npx: workspaces field, script denial, no pnpm anywhere", () => {
    const { root, stdout } = scaffold(AGENTS.npm);

    // pnpm's machinery must be absent, not inert.
    expect(existsSync(path.join(root, "pnpm-workspace.yaml"))).toBe(false);
    expect(existsSync(path.join(root, "pnpm-lock.yaml"))).toBe(false);

    const m = manifest(root);
    expect(m.workspaces).toEqual(["system/site", "system/gateways/*", "system/packages/*"]);
    expect(m.packageManager).toBeUndefined();
    expect(m.scripts.dev).toBe("npm --prefix system/site run dev");
    expect(m.scripts.build).toBe("ksor build && npm --prefix system/site run build");
    expect(m.scripts.provision).toBe("npm run schema && npm run grant");

    // The denial half of the supply-chain posture translates; the emitted file
    // must also DISCLOSE the half that does not (pnpm's 48h quarantine).
    const npmrc = readFileSync(path.join(root, ".npmrc"), "utf8");
    expect(npmrc.toLowerCase()).toContain("48-hour");
    // Structural, not textual: comments may say anything (they carry the
    // disclosure); the DIRECTIVES must be exactly the script denial.
    const directives = npmrc
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"));
    expect(directives).toEqual(["ignore-scripts=true"]);

    // The whole scaffold — README, AGENTS.md, the agent kit, seed content —
    // speaks npm. A surviving "pnpm" is an instruction the adopter cannot run.
    assertNoForeignManager(root);

    // The handoff the CLI prints is the first thing an adopter runs.
    expect(stdout).toContain("npm install");
    expect(stdout).not.toContain("pnpm");
  });

  it("emits a bun scaffold under bunx: workspaces field, cd-chain scripts, no pnpm anywhere", () => {
    const { root, stdout } = scaffold(AGENTS.bun);

    expect(existsSync(path.join(root, "pnpm-workspace.yaml"))).toBe(false);
    expect(existsSync(path.join(root, "pnpm-lock.yaml"))).toBe(false);

    const m = manifest(root);
    expect(m.workspaces).toEqual(["system/site", "system/gateways/*", "system/packages/*"]);
    expect(m.packageManager).toBeUndefined();
    // `bun --cwd <dir> run <script>` ran the WRONG script inside a workspace
    // (observed live on bun 1.3.6: `run build` executed `dev`), so bun scripts
    // are cd-chains, which bun's own cross-platform shell executes on Windows.
    expect(m.scripts.dev).toBe("cd system/site && bun run dev");
    expect(m.scripts.build).toBe("ksor build && cd system/site && bun run build");

    assertNoForeignManager(root);
    // The quarantine disclosure must survive into the bun README too — bun has
    // no .npmrc to carry it.
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("48 hours");
    expect(stdout).toContain("bun install");
    expect(stdout).not.toContain("pnpm");
  });

  /**
   * Issue #276. mdast-util-to-markdown 2.1.3 writes bold and italic only
   * through a handler's `attention`, and the MDX stringifier of the
   * fumadocs-core the site pins wraps every handler without it, so the site
   * build recursed until the stack overflowed (fuma-nama/fumadocs#3604). The
   * pnpm lockfile already holds 2.1.2, but npm and bun ship no lockfile, so
   * their manifests hold it. Once the site moves to fumadocs-core 16.15.15 or
   * later, which has the fix, the bound only keeps adopters on an old release.
   * This test then fails until the bound is removed in the same change.
   */
  it("holds mdast-util-to-markdown at 2.1.2 where no lockfile does, only while Fumadocs needs it", () => {
    const pnpm = scaffold(AGENTS.pnpm).root;
    expect(manifest(pnpm).overrides).toBeUndefined();
    const locked = readFileSync(path.join(pnpm, "pnpm-lock.yaml"), "utf8").match(
      /mdast-util-to-markdown@\d+\.\d+\.\d+/g,
    );
    expect([...new Set(locked)]).toEqual(["mdast-util-to-markdown@2.1.2"]);

    for (const name of ["npm", "bun"] as const) {
      const root = scaffold(AGENTS[name]).root;
      expect(manifest(root).overrides, name).toEqual({ "mdast-util-to-markdown": "2.1.2" });
      // JSON carries no comment, so the README is where the adopter learns why.
      const readme = readFileSync(path.join(root, "README.md"), "utf8");
      expect(readme, name).toContain("keeps `mdast-util-to-markdown` at 2.1.2");
    }

    const site = JSON.parse(
      readFileSync(path.join(pnpm, "system", "site", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    const core = site.dependencies["fumadocs-core"] ?? "";
    const [major = 0, minor = 0, patch = 0] = core.split(".").map(Number);
    const hasFix = major * 1e6 + minor * 1e3 + patch >= 16_015_015;
    expect(
      hasFix,
      `fumadocs-core ${core} has the fix: drop the bound in manager.ts and its README paragraph`,
    ).toBe(false);
  });

  /**
   * The publishing job (decision 36). It holds the database credential, so what
   * is asserted is who can start it, what it publishes, and that a project with
   * no database gets a green run saying nothing happened.
   */
  it.each([
    ["pnpm", ["npm install --global", "pnpm install --no-frozen-lockfile"], "pnpm refresh"],
    ["npm", ["npm install"], "npm run refresh"],
    ["bun", ["bun install"], "bun run refresh"],
  ] as const)("emits a publishing job a %s project can run", (manager, install, refresh) => {
    const { root } = scaffold(AGENTS[manager]);
    const text = readFileSync(path.join(root, ".github/workflows/publish.yml"), "utf8");
    expect(text).not.toContain("ksor:pm");
    const wf = parseYaml(text);
    expect(Object.keys(wf.on).sort()).toEqual(["push", "schedule", "workflow_dispatch"]);
    expect(wf.on.push.branches).toEqual(["main"]);
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(wf.concurrency["cancel-in-progress"]).toBe(false);

    const { agents, website } = wf.jobs;
    for (const job of [agents, website]) expect(job.if).toContain("refs/heads/main");
    // An owner may start this after another workflow instead (docs/ingesting.md):
    // that event arrives whether the first one passed or failed, and the site's
    // deploy hook is for days without a push, never for the workflow just run.
    expect(agents.if).toContain("github.event_name != 'workflow_run'");
    expect(agents.if).toContain("github.event.workflow_run.conclusion == 'success'");
    for (const event of ["push", "workflow_run"]) expect(website.if).not.toContain(event);
    // The commented trigger is the one the docs give, and it parses.
    const commented = text.match(/^ {2}# (workflow_run:\n(?: {2}# {3}.*\n)+)/m)?.[1] ?? "";
    expect(parseYaml(commented.replace(/^ {2}# /gm, ""))).toEqual({
      workflow_run: { workflows: ["Deploy the site"], types: ["completed"], branches: ["main"] },
    });
    const steps: {
      id?: string;
      name?: string;
      if?: string;
      uses?: string;
      run?: string;
      with?: Record<string, unknown>;
      env?: Record<string, string>;
    }[] = agents.steps;
    // Re-running an old job publishes main as it is now, not as it was then.
    expect(steps.find((s) => s.uses?.startsWith("actions/checkout"))?.with).toEqual({
      ref: "main",
      "persist-credentials": false,
      "fetch-depth": 0,
    });
    for (const s of steps) if (s.uses !== undefined) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(steps.some((s) => s.uses?.startsWith("oven-sh/setup-bun"))).toBe(manager === "bun");

    // No database configured: every step after the check is skipped.
    expect(steps[0]?.id).toBe("secrets");
    for (const s of steps.slice(1)) expect(s.if).toBe("steps.secrets.outputs.ready == 'true'");
    // Installing third-party packages never sees a credential.
    const installing = steps.find((s) => s.name === "Install");
    expect(installing?.env).toBeUndefined();
    for (const line of install) expect(installing?.run).toContain(line);
    expect(steps.at(-1)?.run).toBe(refresh);
    expect(manifest(root).scripts["refresh"]).toBeDefined();

    // A large removal needs somebody's yes, and that yes is for one run: not for
    // the next merge, the daily run, or an old run repeated.
    const { inputs } = wf.on.workflow_dispatch;
    expect(Object.keys(inputs)).toEqual(["allow_large_removal"]);
    expect(inputs.allow_large_removal).toMatchObject({ type: "boolean", default: false });
    expect(steps.filter((s) => s.env?.["KSOR_ALLOW_SHRINK"] !== undefined)).toEqual([steps.at(-1)]);
    expect(steps.at(-1)?.env?.["KSOR_ALLOW_SHRINK"]).toBe(
      "${{ inputs.allow_large_removal && github.run_attempt == 1 && '1' || '' }}",
    );
  });

  /**
   * What a pull request is checked by. The format checker cannot see an approved
   * text edited without a new approval, nor a quiz the site refuses, so a second
   * job runs the project's own build. The first job keeps its name and its one
   * command: owners make that name a required check, and it alone refuses a
   * committed index that is out of date, because `ksor build` rewrites one.
   */
  it.each([
    ["pnpm", ["npm install --global", "pnpm install --no-frozen-lockfile"], "pnpm build"],
    ["npm", ["npm install"], "npm run build"],
    ["bun", ["bun install"], "bun run build"],
  ] as const)("emits a pull request check that builds a %s project", (manager, install, build) => {
    const { root } = scaffold(AGENTS[manager]);
    const text = readFileSync(path.join(root, ".github/workflows/validate.yml"), "utf8");
    expect(text).not.toContain("ksor:pm");
    // A pull request may come from a stranger's fork, and this job runs its code.
    expect(text).not.toContain("secrets.");
    const wf = parseYaml(text);
    expect(wf.on).toEqual({ push: { branches: ["main"] }, pull_request: null });
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(Object.keys(wf.jobs)).toEqual(["check", "build"]);

    type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
    const { check, build: full } = wf.jobs;
    for (const job of [check, full]) {
      expect(job.permissions, job.name).toBeUndefined();
      const checkout = (job.steps as Step[]).find((s) => s.uses?.startsWith("actions/checkout"));
      expect(checkout?.with, job.name).toEqual({ "persist-credentials": false, "fetch-depth": 0 });
    }

    expect(check.name).toBe("Format checker");
    expect(check.if).toBeUndefined();
    expect((check.steps as Step[]).flatMap((s) => s.run ?? [])).toEqual([
      "node .agents/skills/format-checker/check.mjs",
    ]);

    expect(full.name).toBe("Full build");
    // The website's host already builds a push to main.
    expect(full.if).toBe("github.event_name == 'pull_request'");
    expect(full["timeout-minutes"]).toBe(30);
    expect(full.concurrency["cancel-in-progress"]).toBe(true);
    expect(full.concurrency.group).toContain("github.ref");
    const steps = full.steps as Step[];
    expect(steps.some((s) => s.uses?.startsWith("oven-sh/setup-bun"))).toBe(manager === "bun");
    const runs = steps.flatMap((s) => s.run ?? []);
    expect(runs).toHaveLength(2);
    for (const line of install) expect(runs[0]).toContain(line);
    expect(runs[1]).toBe(build);
    expect(manifest(root).scripts["build"]).toBeDefined();
  });

  /**
   * Nothing else moves the pinned actions. Packages are different: the site's
   * versions arrive through `ksor migrate --write-site`, so Dependabot is asked
   * for security fixes there and nothing more.
   */
  it.each(["pnpm", "npm", "bun"] as const)(
    "emits a Dependabot file for a %s project",
    (manager) => {
      const { root } = scaffold(AGENTS[manager]);
      const text = readFileSync(path.join(root, ".github/dependabot.yml"), "utf8");
      expect(text).not.toContain("ksor:pm");
      const file = parseYaml(text);
      expect(file.version).toBe(2);
      const actions = {
        "package-ecosystem": "github-actions",
        directory: "/",
        schedule: { interval: "monthly" },
      };
      if (manager === "bun") {
        // GitHub offers no security updates for bun: the gap is said, not left silent.
        expect(file.updates).toEqual([actions]);
        expect(text).toMatch(/no security updates for bun/i);
        return;
      }
      // Dependabot applies an entry to a security fix only when it names the folder
      // of the manifest at fault. The site's packages are in the site's folder, so
      // `/` alone would leave `next` out of the group.
      const manifests = (readdirSync(root, { recursive: true }) as string[])
        .filter((file) => path.basename(file) === "package.json")
        .map((file) => path.posix.join("/", path.dirname(file).split(path.sep).join("/")))
        .toSorted();
      expect(manifests).toContain("/system/site");
      expect(file.updates).toEqual([
        actions,
        {
          "package-ecosystem": "npm",
          directories: manifests,
          schedule: { interval: "monthly" },
          // No routine version updates; security updates are not counted here.
          "open-pull-requests-limit": 0,
          groups: { security: { "applies-to": "security-updates", patterns: ["*"] } },
        },
      ]);
    },
  );

  it("pins every action so Dependabot can move it, and tries each one on a pull request", () => {
    const { root } = scaffold(AGENTS.bun);
    const used = (file: string): string[] =>
      readFileSync(path.join(root, ".github/workflows", file), "utf8")
        .split("\n")
        .filter((line) => /^\s*(- )?uses:/.test(line))
        .map((line) => line.replace(/^\s*(- )?uses:\s*/, ""));
    const validate = used("validate.yml");
    const publish = used("publish.yml");
    for (const line of [...validate, ...publish]) {
      // The version comment is what Dependabot rewrites beside the SHA.
      expect(line).toMatch(/^[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
    // dependabot.yml tells the owner that a pull request runs every action the
    // publishing job uses, at the same version.
    expect(publish.length).toBeGreaterThan(0);
    expect(publish.filter((line) => !validate.includes(line))).toEqual([]);
  });

  // Each one tried in a real project of its manager: it changes the site's
  // package.json and the one lockfile. `npm --prefix system/site install`, in
  // the style of the project's own scripts, writes a second lockfile.
  it("says how to add a package to the site, in the manager's own words", () => {
    for (const [agent, command] of [
      [AGENTS.pnpm, "pnpm -C system/site add <name>"],
      [AGENTS.npm, "npm install -w system/site <name>"],
      [AGENTS.bun, "bun add --cwd system/site <name>"],
    ] as const) {
      const guide = readFileSync(path.join(scaffold(agent).root, "AGENTS.md"), "utf8");
      expect(guide.split("**A package for the site**"), agent).toHaveLength(2);
      expect(guide, agent).toContain(command);
    }
  });

  it("is deterministic per manager: two npm scaffolds are byte-identical", () => {
    const a = scaffold(AGENTS.npm).root;
    const b = scaffold(AGENTS.npm).root;
    const left = allProse(a);
    const right = allProse(b);
    expect([...left.keys()].sort()).toEqual([...right.keys()].sort());
    for (const [file, text] of left) expect(right.get(file), file).toBe(text);
  });

  it("keeps the two skill mirrors byte-identical after translation", () => {
    const { root } = scaffold(AGENTS.npm);
    const skills = path.join(root, ".agents", "skills");
    const claude = path.join(root, ".claude", "skills");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
      );
    for (const file of walk(skills)) {
      const twin = path.join(claude, path.relative(skills, file));
      expect(readFileSync(file, "utf8"), twin).toBe(readFileSync(twin, "utf8"));
    }
  });
});

/**
 * Decision 47: Claude Code asks a person before the three commands that carry
 * out a decision. Each pattern ends in a flag the command cannot act without:
 * `approve` needs `--by`, `rollback` needs `--apply`, and `takedown` needs
 * `--actor` to record an act or `--apply`, with no actor, to bring recorded
 * ones into force on the server. What is not asked about only shows.
 */
describe("the approval guard", () => {
  const settings = (root: string): string =>
    readFileSync(path.join(root, ".claude", "settings.json"), "utf8");
  const parsed = (): { permissions: { ask: string[]; deny: string[] } } =>
    JSON.parse(settings(scaffold(AGENTS.pnpm).root)) as never;

  /**
   * Claude Code's own matching, as its permissions page gives it: `*` is any
   * text and the rest is literal. A sample of the commands below was also given
   * to Claude Code 2.1.357 itself (2026-12-23), and it decided the same.
   */
  const asks = (rules: readonly string[], tool: string, command: string): boolean =>
    rules
      .filter((rule) => rule.startsWith(`${tool}(`))
      .map((rule) => rule.slice(tool.length + 1, -1).split("*"))
      .some((parts) =>
        new RegExp(
          `^${parts.map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^]*")}$`,
        ).test(command),
      );

  it("is one file for every manager, holding two short lists and nothing else", () => {
    const text = settings(scaffold(AGENTS.pnpm).root);
    expect(settings(scaffold(AGENTS.npm).root)).toBe(text);
    expect(settings(scaffold(AGENTS.bun).root)).toBe(text);
    // No `allow`, no mode, no hooks: what else may run is the owner's to say.
    const file = JSON.parse(text) as { permissions: Record<string, string[]> };
    expect(Object.keys(file)).toEqual(["permissions"]);
    expect(Object.keys(file.permissions)).toEqual(["ask", "deny"]);
    expect(file.permissions["deny"]).toEqual(["Read(.env)", "Read(.env.local)"]);
  });

  // PowerShell is what Claude Code runs commands with on Windows, and a Bash
  // rule does not reach it.
  it.each(["Bash", "PowerShell"])("asks for every way to run the three commands in %s", (tool) => {
    const { ask } = parsed().permissions;
    const acts = [
      "approve knowledge/policies/refunds.md --by human:kim",
      "approve --by human:kim knowledge/a.md knowledge/b.md",
      "approve knowledge/a.md --by=human:kim",
      'takedown policies/refunds --reason "legal request" --actor human:kim',
      "takedown --revoke policies/refunds --actor human:kim",
      "takedown --instance instance.md --apply",
      'takedown --instance instance.md policies/refunds \\\n  --actor human:kim --reason "legal"',
      "rollback --instance instance.md --apply --actor human:kim",
      "rollback --actor human:kim --apply --instance instance.md",
    ];
    const runners = [
      "ksor",
      "pnpm exec ksor",
      "pnpm dlx @panaversity/ksor@0.0.75",
      "npx ksor",
      "npx -y @panaversity/ksor@0.0.75",
      "npm exec -- ksor",
      "bunx ksor",
      "./node_modules/.bin/ksor",
      "git pull && pnpm exec ksor",
    ];
    for (const runner of runners) {
      for (const act of acts) {
        expect(asks(ask, tool, `${runner} ${act}`), `${runner} ${act}`).toBe(true);
      }
    }
  });

  it.each(["Bash", "PowerShell"])("stays out of the way of everything else in %s", (tool) => {
    const { ask } = parsed().permissions;
    for (const command of [
      "pnpm exec ksor rollback --instance instance.md",
      "pnpm exec ksor takedown --list",
      "pnpm exec ksor takedown --instance instance.md --ledger",
      "pnpm exec ksor approve --help",
      "pnpm exec ksor build",
      "npx ksor ingest --instance instance.md --flip",
      "pnpm exec ksor schema --instance instance.md --apply",
      "pnpm build",
      "pnpm check",
      "pnpm refresh",
      "pnpm serve",
      'git commit -m "Approve the refund policy in ksor"',
      "cp .env.example .env",
    ]) {
      expect(asks(ask, tool, command), command).toBe(false);
    }
  });

  it("adds a value to a `.env` nobody may read without touching the owner's last key", () => {
    const { root } = scaffold(AGENTS.pnpm);
    const command = /`([^`\n]*'KSOR_DB_URL=…' >> \.env)`/.exec(
      readFileSync(path.join(root, "AGENTS.md"), "utf8"),
    )?.[1];
    // An editor that adds no newline at the end is common, and nobody can look.
    writeFileSync(path.join(root, ".env"), "KSOR_DB_URL=old\nGEMINI_API_KEY=owner-key");
    const r = spawnSync("sh", ["-c", command ?? "exit 9"], { cwd: root, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(parseEnv(readFileSync(path.join(root, ".env"), "utf8"))).toEqual({
      KSOR_DB_URL: "…",
      GEMINI_API_KEY: "owner-key",
    });
  });
});

/** The site parses HTML with parse5; every 7.x and 8.0 carries a published advisory. */
describe("the shipped pnpm lockfile", () => {
  it("holds no parse5 before 8.1.1", () => {
    const lock = parseYaml(
      readFileSync(path.join(scaffold(AGENTS.pnpm).root, "pnpm-lock.yaml"), "utf8"),
    ) as { packages: Record<string, unknown> };
    const held = Object.keys(lock.packages).filter((name) => name.startsWith("parse5@"));
    expect(held).toEqual(["parse5@8.1.1"]);
  });
});
