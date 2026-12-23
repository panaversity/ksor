/**
 * Who can open the page `dev` serves: this machine, until its owner says
 * otherwise (specs/ksor/init/spec.md, `system/site/`). It shows drafts and
 * documents for some readers only, and Next's own default is every network the
 * machine is on.
 *
 * The shipped wrapper runs here over a stand-in for Next that prints what it
 * was asked: every manager's `dev`, on every platform, ends in this file. The
 * real server is asked in scaffold-e2e.integration.test.ts.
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
  site = mkdtempSync(path.join(tmpdir(), "ksor-dev-host-"));
  copyFileSync(SCRIPT, path.join(site, "next-no-telemetry.mjs"));
  const next = path.join(site, "node_modules", "next");
  mkdirSync(path.join(next, "dist", "bin"), { recursive: true });
  writeFileSync(path.join(next, "package.json"), '{ "name": "next", "version": "0.0.0" }');
  writeFileSync(
    path.join(next, "dist", "bin", "next"),
    "console.log(process.argv.slice(2).join(' '));",
  );
});

afterEach(() => rmSync(site, { recursive: true, force: true }));

/** What Next was asked to do. */
function asked(args: readonly string[], host?: string): string {
  const { KSOR_DEV_HOST: _, ...env } = process.env;
  const result = spawnSync(process.execPath, ["next-no-telemetry.mjs", ...args], {
    cwd: site,
    encoding: "utf8",
    env: { ...env, ...(host === undefined ? {} : { KSOR_DEV_HOST: host }) },
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

it("dev listens on this machine only, whether KSOR_DEV_HOST is unset or blank", () => {
  expect(asked(["dev"])).toBe("dev --hostname 127.0.0.1");
  expect(asked(["dev"], " ")).toBe("dev --hostname 127.0.0.1");
});

it("KSOR_DEV_HOST opens it, and so does a --hostname of one's own, which comes last", () => {
  expect(asked(["dev"], "0.0.0.0")).toBe("dev --hostname 0.0.0.0");
  expect(asked(["dev", "-p", "3217", "-H", "0.0.0.0"])).toBe(
    "dev --hostname 127.0.0.1 -p 3217 -H 0.0.0.0",
  );
});

it("leaves build and start alone: start is for a server, behind the owner's own proxy", () => {
  expect(asked(["start", "-p", "3217"], "0.0.0.0")).toBe("start -p 3217");
});
