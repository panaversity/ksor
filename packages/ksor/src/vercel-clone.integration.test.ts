/**
 * The emitted `vercel.json` against the clone Vercel makes.
 *
 * Vercel clones with `git clone --depth=10` ("Configuring a Build", read
 * 2026-12-23), so a project's website built until its tenth commit and never
 * again. The rule stays: `ksor build` refuses a history it cannot read unless
 * it is told. `vercel.json` is where it is told. These cases run the command
 * that file holds, on that clone, and hold what must still be refused there.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Lock } from "@panaversity/ksor-content/record";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));

const AGENTS = {
  pnpm: "pnpm/11.22.0 npm/? node/v24.5.0 darwin arm64",
  npm: "npm/11.6.0 node/v24.5.0 darwin arm64 workspaces/false",
  bun: "bun/1.3.6 npm/? node/v24.3.0 darwin arm64",
} as const;

const DENIED = "knowledge/governance-ladder";
const LEDGER = ".ksor/takedowns.yaml";

let work = "";
/** Eleven commits, no document withdrawn. */
let plain = "";
/** The same, with one document withdrawn before the last ten commits. */
let withdrawn = "";

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(cwd: string, command: string, args: readonly string[], agent?: string): Run {
  const env: NodeJS.ProcessEnv = { ...process.env, KSOR_DRAFTS: undefined };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "npm_config_user_agent") delete env[key];
  }
  if (agent !== undefined) env.npm_config_user_agent = agent;
  const r = spawnSync(command, args, { cwd, encoding: "utf8", env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = run(cwd, "git", args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

const ksor = (cwd: string, ...args: string[]): Run =>
  run(cwd, process.execPath, [distCli, ...args]);

function commit(root: string, message: string): void {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
}

function scaffold(name: string, agent: string): string {
  const r = run(work, process.execPath, [distCli, "init", name], agent);
  expect(r.status, r.stderr).toBe(0);
  const root = path.join(work, name);
  for (const [key, value] of [
    ["user.email", "t@example.com"],
    ["user.name", "t"],
    ["commit.gpgsign", "false"],
  ] as const) {
    git(root, "config", key, value);
  }
  return root;
}

/** What Vercel runs for the website, and the part of it that is `ksor build`. */
function buildCommand(root: string): string {
  const file = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8")) as {
    services: { site: { buildCommand: string } };
  };
  return file.services.site.buildCommand;
}
function asVercel(root: string): Run {
  const args = /\bksor (build\b[^&]*?) &&/.exec(buildCommand(root))?.[1]?.trim().split(/\s+/);
  if (args === undefined) throw new Error(`no \`ksor build\` in: ${buildCommand(root)}`);
  return ksor(root, ...args);
}

let clones = 0;
function clone(origin: string): string {
  clones += 1;
  const to = path.join(work, `clone-${clones}`);
  git(work, "clone", "-q", "--depth=10", `file://${origin}`, to);
  return to;
}

const admitted = (root: string): string[] =>
  (JSON.parse(readFileSync(path.join(root, "build.lock.json"), "utf8")) as Lock).documents
    .filter((d) => d.admitted.length > 0)
    .map((d) => `knowledge/${d.path.replace(/\.md$/, "")}`);

beforeAll(() => {
  expect(existsSync(distCli), `${distCli} is missing — run pnpm build first`).toBe(true);
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-vercel-")));

  plain = scaffold("plain", AGENTS.npm);
  expect(ksor(plain, "build").status).toBe(0);
  commit(plain, "1");

  withdrawn = path.join(work, "withdrawn");
  cpSync(plain, withdrawn, { recursive: true });
  const denied = ksor(
    withdrawn,
    "takedown",
    "--file-only",
    "--actor",
    "human:you",
    "--reason",
    "withdrawn",
    DENIED,
  );
  expect(denied.status, denied.stderr).toBe(0);
  expect(ksor(withdrawn, "build").status).toBe(0);
  commit(withdrawn, "withdraw a page");

  for (let n = 2; n <= 11; n += 1) {
    commit(plain, String(n));
    commit(withdrawn, String(n));
  }
}, 60_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("the emitted Vercel build command", () => {
  it.each([
    ["pnpm", "pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build"],
    ["npm", "npx ksor build --allow-unverifiable-ledger && npm --prefix system/site run build"],
    ["bun", "bunx ksor build --allow-unverifiable-ledger && cd system/site && bun run build"],
  ] as const)(
    "a %s project is told about the short clone, and builds the site",
    (name, command) => {
      expect(buildCommand(scaffold(`cmd-${name}`, AGENTS[name]))).toBe(command);
    },
  );
});

describe("the emitted Vercel build command, on the clone Vercel makes", () => {
  it("builds a project past its tenth commit, which a plain `ksor build` refuses", () => {
    const root = clone(plain);
    const untold = ksor(root, "build");
    expect(untold.status).toBe(1);
    expect(untold.stderr.split("\n")[0]).toBe("error: ksor-ledger-unverifiable");

    const told = asVercel(root);
    expect(told.status, told.stderr).toBe(0);
    // It says how much history it could read, instead of passing quietly.
    expect(told.stdout).toContain("change-control: checked against");
    expect(admitted(root)).toContain(DENIED);
  });

  it("keeps a withdrawn document off the website", () => {
    const root = clone(withdrawn);
    const told = asVercel(root);
    expect(told.status, told.stderr).toBe(0);
    expect(admitted(root)).not.toContain(DENIED);
    expect(admitted(root)).toHaveLength(4);
  });

  it("still refuses a withdrawal deleted from the ledger, by the committed lock", () => {
    const origin = path.join(work, "deleted");
    cpSync(withdrawn, origin, { recursive: true });
    rmSync(path.join(origin, LEDGER));
    commit(origin, "delete the ledger");

    const root = clone(origin);
    const told = asVercel(root);
    expect(told.status, told.stdout).toBe(1);
    expect(told.stderr.split("\n")[0]).toBe("error: ksor-ledger-shrank");
    expect(told.stderr).toContain("build.lock.json");
  });

  // The lock travels in the same change as the ledger, so the lock alone cannot
  // see this one. The ten commits can.
  it("still refuses a withdrawal deleted from the ledger and the lock together", () => {
    const origin = path.join(work, "forged");
    cpSync(withdrawn, origin, { recursive: true });
    cpSync(path.join(plain, "build.lock.json"), path.join(origin, "build.lock.json"));
    rmSync(path.join(origin, LEDGER));
    commit(origin, "delete the ledger, and its entry in the lock");

    const told = asVercel(clone(origin));
    expect(told.status, told.stdout).toBe(1);
    expect(told.stderr.split("\n")[0]).toBe("error: ksor-ledger-shrank");
    expect(told.stderr).toContain("git history");
  });

  it("still refuses an approved text changed without a new approval, in the history it has", () => {
    const origin = path.join(work, "edited");
    cpSync(plain, origin, { recursive: true });
    const page = path.join(origin, `${DENIED}.md`);
    writeFileSync(page, `${readFileSync(page, "utf8")}\nA sentence nobody approved.\n`);
    commit(origin, "edit an approved page");

    const told = asVercel(clone(origin));
    expect(told.status, told.stdout).toBe(1);
    expect(told.stderr.split("\n")[0]).toBe("error: ksor-generated-stale");
  });

  // One outside report says Vercel's clone does not carry git's own mark that
  // it is short. Git then fails on the missing commits instead of naming them.
  it("builds a short clone that does not say it is one", () => {
    const root = clone(withdrawn);
    rmSync(path.join(root, ".git", "shallow"));
    expect(ksor(root, "build").status).toBe(1);
    const told = asVercel(root);
    expect(told.status, told.stderr).toBe(0);
    expect(admitted(root)).not.toContain(DENIED);
  });
});
