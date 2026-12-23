/**
 * Run Next.js with its telemetry OFF, so nothing phones home.
 *
 * Next.js ships with anonymous usage telemetry switched on: `next build` and
 * `next dev` each post to telemetry.nextjs.org unless NEXT_TELEMETRY_DISABLED
 * is set in the process environment. This project promises that nothing
 * phones home, so every script runs next through here instead of directly.
 *
 * Why the environment and not next.config.mjs: the `next dev` parent process
 * never loads the config, and still records a session event on exit. Why a
 * file and not a `NEXT_TELEMETRY_DISABLED=1 next …` prefix in package.json:
 * that prefix is POSIX shell syntax, which cmd.exe refuses on Windows. This
 * is node:child_process and nothing else — no dependency, works everywhere
 * node does — and every argument passes through to next unchanged.
 *
 * After a build it also names any file so large that some hosts refuse it: the
 * alternative is finding out from a failed upload.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const next = fileURLToPath(new URL("dist/bin/next", import.meta.resolve("next/package.json")));

const child = spawn(process.execPath, [next, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});

// How a host stops `start`. Without this only this process would end, and the
// server would go on holding its port.
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (status) => {
  if (process.argv[2] === "build" && status === 0) nameLargeFiles();
  process.exit(status ?? 1);
});

const LARGE = 20_000_000;
/** Only a site that is files has an `out/`; a server's host is sent no single file. */
function nameLargeFiles() {
  if (!existsSync("out")) return;
  const large = readdirSync("out", { recursive: true })
    .map((name) => ({ name, size: statSync(path.join("out", name)).size }))
    .filter(({ size }) => size > LARGE);
  for (const { name, size } of large) {
    console.warn(
      `large file: out/${name.replaceAll("\\", "/")} (${Math.round(size / 1_000_000)} MB). ` +
        "The site is built, but some hosts refuse a file this size: check your host's limit " +
        "before you deploy.",
    );
  }
}
