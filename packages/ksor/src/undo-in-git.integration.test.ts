/**
 * "Undoing a publish" in docs/ingesting.md gives the commands that put the record
 * right in git. It said `git revert`, which git refuses straight after a publish:
 * the refresh leaves a new time in `build.lock.json`. So the page's own commands run
 * here, for a last commit and for an older one, up to the publish itself.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(packageRoot, "dist", "cli.mjs");
const page = readFileSync(path.join(packageRoot, "docs", "ingesting.md"), "utf8");
const section = /\n## Undoing a publish\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";
const commands = [...section.matchAll(/```sh\n([\s\S]*?)```/g)]
  .map((match) => match[1]!)
  .find((text) => text.includes("git revert"));

const work = mkdtempSync(path.join(tmpdir(), "ksor-undo-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const env = {
  ...process.env,
  npm_config_user_agent: "pnpm/11.0.0",
  GIT_AUTHOR_NAME: "you",
  GIT_AUTHOR_EMAIL: "you@example.com",
  GIT_COMMITTER_NAME: "you",
  GIT_COMMITTER_EMAIL: "you@example.com",
};
function run(cwd: string, program: string, args: readonly string[]) {
  return spawnSync(program, args, { cwd, encoding: "utf8", env });
}
function must(cwd: string, program: string, args: readonly string[]): string {
  const done = run(cwd, program, args);
  expect(done.status, `${program} ${args.join(" ")}\n${done.stdout}${done.stderr}`).toBe(0);
  return done.stdout.trim();
}

const REFUNDS = "knowledge/policies/refunds.md";
const LEAVE = "knowledge/policies/leave.md";

/** Write a document, approve it, build, commit, and leave what a refresh leaves. */
function publish(root: string, file: string, title: string, text: string): string {
  const at = path.join(root, file);
  writeFileSync(
    at,
    `---\ntype: Document\ntitle: ${title}\ndescription: ${text}\nstatus: draft\n` +
      `ksor:\n  audience: [public]\n---\n\n${text}\n`,
  );
  const by = ["--by", "human:you", "--generated-by", "human:you"];
  must(root, process.execPath, [cli, "approve", file, ...by]);
  must(root, process.execPath, [cli, "build"]);
  must(root, "git", ["add", "-A"]);
  must(root, "git", ["commit", "-qm", text]);
  refresh(root);
  return must(root, "git", ["rev-parse", "HEAD"]);
}

/** The part of `pnpm refresh` that git sees: a build at a later time. */
function refresh(root: string): void {
  must(root, process.execPath, [
    cli,
    "build",
    "--as-of",
    new Date(Date.now() + 1000).toISOString(),
  ]);
  expect(must(root, "git", ["status", "--porcelain"])).toBe("M build.lock.json");
}

function newRecord(name: string): string {
  must(work, process.execPath, [cli, "init", name]);
  const root = path.join(work, name);
  must(root, "mkdir", ["-p", "knowledge/policies"]);
  publish(root, REFUNDS, "Refunds", "A buyer has 30 days.");
  return root;
}

/** The page's commands, as an owner would fill them in. The publish needs a database. */
function follow(root: string, commit: string): void {
  const lines = commands!
    .replaceAll("pnpm exec ksor", `"${process.execPath}" "${cli}"`)
    .replaceAll("<commit>", commit)
    .replaceAll("<document>", REFUNDS)
    .replaceAll("<you>", "you")
    .split("\n")
    .filter((line) => line !== "" && line !== "pnpm refresh");
  for (const line of lines) {
    const done = run(root, "bash", ["-c", line]);
    // git answers 1 when it leaves a conflict, which the page says to expect.
    if (!line.startsWith("git revert")) {
      expect(done.status, `${line}\n${done.stdout}${done.stderr}`).toBe(0);
    }
  }
}

describe("the commands that undo a publish in git", () => {
  it("are on the page, and end with a publish", () => {
    expect(commands, "a block with `git revert`").toBeDefined();
    expect(commands!.trim().split("\n").at(-1)).toBe("pnpm refresh");
  });

  it("take back the last commit, straight after a refresh", () => {
    const root = newRecord("last");
    publish(root, REFUNDS, "Refunds", "A buyer has 45 days.");
    follow(root, "HEAD");
    expect(readFileSync(path.join(root, REFUNDS), "utf8")).toContain("A buyer has 30 days.\n");
    expect(must(root, "git", ["status", "--porcelain"])).toBe("");
    must(root, process.execPath, [cli, "build"]);
  });

  it("take back an older commit, and keep what came after it", () => {
    const root = newRecord("older");
    publish(root, LEAVE, "Leave", "An employee has 25 days.");
    const bad = publish(root, REFUNDS, "Refunds", "A buyer has 60 days.");
    publish(root, LEAVE, "Leave", "An employee has 26 days.");
    follow(root, bad);
    expect(readFileSync(path.join(root, REFUNDS), "utf8")).toContain("A buyer has 30 days.\n");
    expect(readFileSync(path.join(root, LEAVE), "utf8")).toContain("An employee has 26 days.\n");
    const index = readFileSync(path.join(root, "knowledge/policies/index.md"), "utf8");
    expect(index).toContain("A buyer has 30 days.");
    expect(index).toContain("An employee has 26 days.");
    expect(index).not.toContain("<<<<");
    expect(must(root, "git", ["status", "--porcelain"])).toBe("");
    must(root, process.execPath, [cli, "build"]);
  });

  it("cannot lift a withdrawal, and the page's way back leaves the record as it was", () => {
    const root = newRecord("withdrawn");
    const who = ["--actor", "human:you", "--reason", "Wrong", "--file-only"];
    must(root, process.execPath, [cli, "takedown", REFUNDS.replace(/\.md$/, ""), ...who]);
    must(root, process.execPath, [cli, "build"]);
    must(root, "git", ["add", "-A"]);
    must(root, "git", ["commit", "-qm", "Withdraw refunds"]);
    refresh(root);
    must(root, "git", ["restore", "build.lock.json"]);
    must(root, "git", ["revert", "--no-commit", "HEAD"]);
    must(root, "git", ["restore", "--staged", "--worktree", "build.lock.json"]);
    expect(run(root, process.execPath, [cli, "build"]).stderr).toContain("ksor-ledger-shrank");
    const back = /`ksor-ledger-shrank`\)\. Run `(git [^`]+)`/.exec(section)?.[1];
    expect(back, "a command that leaves the half-made revert").toBeDefined();
    must(root, "bash", ["-c", back!]);
    expect(must(root, "git", ["status", "--porcelain"])).toBe("");
    expect(readFileSync(path.join(root, ".ksor/takedowns.yaml"), "utf8")).toContain("refunds");
  });
});
