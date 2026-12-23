/**
 * A finished site build names every file some hosts would refuse, so an owner
 * hears it before the upload does (specs/ksor/search/spec.md §4).
 *
 * The shipped build script runs here, over a stand-in for Next that writes the
 * files: what is under test is what the script says afterwards.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, it } from "vitest";

const SCRIPT = fileURLToPath(
  new URL("../templates/scaffold/system/site/next-no-telemetry.mjs", import.meta.url),
);

let site: string;

beforeEach(() => {
  site = mkdtempSync(path.join(tmpdir(), "ksor-large-files-"));
  copyFileSync(SCRIPT, path.join(site, "next-no-telemetry.mjs"));
  const next = path.join(site, "node_modules", "next");
  mkdirSync(path.join(next, "dist", "bin"), { recursive: true });
  writeFileSync(path.join(next, "package.json"), '{ "name": "next", "version": "0.0.0" }');
});

afterEach(() => rmSync(site, { recursive: true, force: true }));

function run(command: "build" | "dev", megabytes: Record<string, number>, exit = 0) {
  writeFileSync(
    path.join(site, "node_modules", "next", "dist", "bin", "next"),
    `const fs = require("node:fs");
for (const [name, size] of Object.entries(${JSON.stringify(megabytes)})) {
  fs.mkdirSync("out/" + name.split("/").slice(0, -1).join("/"), { recursive: true });
  fs.writeFileSync("out/" + name, "");
  fs.truncateSync("out/" + name, size * 1_000_000);
}
process.exit(${exit});`,
  );
  const result = spawnSync(process.execPath, ["next-no-telemetry.mjs", command], {
    cwd: site,
    encoding: "utf8",
  });
  return { status: result.status, said: result.stderr };
}

it("names a file over 20 MB, with its size, and still succeeds", () => {
  const { status, said } = run("build", { "llms-full.txt": 24, "md/a.md": 19, "index.html": 1 });
  expect(status, said).toBe(0);
  expect(said).toContain("out/llms-full.txt (24 MB)");
  expect(said).not.toContain("md/a.md");
});

it("says nothing about a site that exports no files, which an owner may choose", () => {
  expect(run("build", {})).toEqual({ status: 0, said: "" });
});

it("says nothing about an ordinary site, a dev server or a build that failed", () => {
  expect(run("build", { "llms-full.txt": 19 })).toEqual({ status: 0, said: "" });
  expect(run("dev", { "llms-full.txt": 24 })).toEqual({ status: 0, said: "" });
  expect(run("build", { "llms-full.txt": 24 }, 1)).toEqual({ status: 1, said: "" });
});
