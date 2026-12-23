/**
 * What a finished site build says: what it built, for whom, how much it left
 * out and where the files are (a new owner could tell none of these, 2026-12-23),
 * and every file some hosts would refuse, so an owner hears it before the
 * upload does (specs/ksor/search/spec.md §4).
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

let root: string;
let site: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ksor-large-files-"));
  site = path.join(root, "system", "site");
  mkdirSync(site, { recursive: true });
  copyFileSync(SCRIPT, path.join(site, "next-no-telemetry.mjs"));
  const next = path.join(site, "node_modules", "next");
  mkdirSync(path.join(next, "dist", "bin"), { recursive: true });
  writeFileSync(path.join(next, "package.json"), '{ "name": "next", "version": "0.0.0" }');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(
  command: "build" | "dev",
  megabytes: Record<string, number>,
  exit = 0,
  environment: Record<string, string> = {},
  output: "export" | null = "export",
) {
  const { KSOR_AUDIENCE: _, ...env } = process.env;
  writeFileSync(
    path.join(site, "node_modules", "next", "dist", "bin", "next"),
    `const fs = require("node:fs");
for (const [name, size] of Object.entries(${JSON.stringify(megabytes)})) {
  fs.mkdirSync("out/" + name.split("/").slice(0, -1).join("/"), { recursive: true });
  fs.writeFileSync("out/" + name, "");
  fs.truncateSync("out/" + name, size * 1_000_000);
}
fs.mkdirSync(".next", { recursive: true });
fs.writeFileSync(".next/required-server-files.json", ${JSON.stringify(
      JSON.stringify({ config: output === null ? {} : { output } }),
    )});
process.exit(${exit});`,
  );
  const result = spawnSync(process.execPath, ["next-no-telemetry.mjs", command], {
    cwd: site,
    encoding: "utf8",
    env: { ...env, ...environment },
  });
  return { status: result.status, said: result.stderr, ended: result.stdout };
}

/** What staging left beside the site: `pages` documents shown, and these left out. */
function staged(
  pages: number,
  leftOut: { restricted: number; drafts: number; withdrawn: number },
  viewer: readonly string[] = ["public"],
): void {
  const shown = Object.fromEntries(Array.from({ length: pages }, (_, i) => [`${i}.md`, {}]));
  writeFileSync(
    path.join(site, ".staged-knowledge.json"),
    JSON.stringify({ viewer, pages: shown, leftOut }),
  );
}

const PAGE = { "index.html": 1 };
const NOTHING = { restricted: 0, drafts: 0, withdrawn: 0 };

it("ends with what was built, for whom, how many were left out, and where the files are", () => {
  staged(2, { restricted: 1, drafts: 2, withdrawn: 1 });
  expect(run("build", PAGE).ended).toBe(
    "ksor: the website is ready in system/site/out: 2 documents, the ones [public] may read.\n" +
      "  4 left out: 1 for other readers, 2 drafts, 1 withdrawn. `ksor build` says which.\n",
  );
  staged(1, NOTHING, ["public", "staff"]);
  expect(run("build", PAGE, 0, { KSOR_AUDIENCE: "public,staff" }).ended).toBe(
    "ksor: the website is ready in system/site/out: 1 document, the ones [public, staff] may read.\n",
  );
});

it("says how to start a site that is a server, and never points at files an earlier build left", () => {
  staged(2, { ...NOTHING, drafts: 1 });
  expect(run("build", { "llms-full.txt": 24, "index.html": 1 }, 0, {}, null)).toEqual({
    status: 0,
    said: "",
    ended:
      "ksor: the website is ready to run on a server: 2 documents, the ones [public] may read.\n" +
      "  `start` at the project root runs it.\n" +
      "  1 left out: 1 draft. `ksor build` says which.\n",
  });
});

it("says when .env asks for a wider audience than this build used, and only then", () => {
  staged(2, { ...NOTHING, restricted: 1 });
  writeFileSync(path.join(root, ".env"), "KSOR_AUDIENCE=public,staff # the server\n");
  const { ended } = run("build", PAGE);
  expect(ended).toContain("KSOR_AUDIENCE=public,staff in .env was not used");
  expect(ended.trimEnd().split("\n")).toHaveLength(3);
  // Set for this build, so there is nothing to explain.
  staged(3, NOTHING, ["public", "staff"]);
  expect(run("build", PAGE, 0, { KSOR_AUDIENCE: "public,staff" }).ended).not.toContain(".env");
  // The same readers either way.
  staged(2, NOTHING);
  writeFileSync(path.join(root, ".env"), "KSOR_AUDIENCE=public,\n");
  expect(run("build", PAGE).ended).not.toContain(".env");
});

it("claims no website after a build that failed, or in a dev server", () => {
  staged(2, NOTHING);
  expect(run("build", PAGE, 1).ended).toBe("");
  expect(run("dev", PAGE).ended).toBe("");
});

it("names a file over 20 MB, with its size, and still succeeds", () => {
  const { status, said } = run("build", { "llms-full.txt": 24, "md/a.md": 19, "index.html": 1 });
  expect(status, said).toBe(0);
  expect(said).toContain("out/llms-full.txt (24 MB)");
  expect(said).not.toContain("md/a.md");
});

it("says nothing about a site that exports no files, which an owner may choose", () => {
  expect(run("build", {}, 0, {}, null)).toEqual({ status: 0, said: "", ended: "" });
});

it("says nothing about an ordinary site, a dev server or a build that failed", () => {
  expect(run("build", { "llms-full.txt": 19 })).toEqual({ status: 0, said: "", ended: "" });
  expect(run("dev", { "llms-full.txt": 24 })).toEqual({ status: 0, said: "", ended: "" });
  expect(run("build", { "llms-full.txt": 24 }, 1)).toEqual({ status: 1, said: "", ended: "" });
});
