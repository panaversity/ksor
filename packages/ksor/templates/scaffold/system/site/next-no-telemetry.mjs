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
 * `dev` listens on this machine only, where Next's own default is every network
 * the machine is on: it shows drafts, and documents for some readers only.
 * `KSOR_DEV_HOST` opens it, as `KSOR_PREVIEW_HOST` opens `preview`. `start` is
 * for a server, and keeps Next's default.
 *
 * After a build it also says what was built, and names any file so large that
 * some hosts refuse it: the alternative is finding out from a failed upload.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const next = fileURLToPath(new URL("dist/bin/next", import.meta.resolve("next/package.json")));

const [command, ...rest] = process.argv.slice(2);
// Before the owner's own arguments, because Next takes the last --hostname it is given.
const host =
  command === "dev" ? ["--hostname", process.env.KSOR_DEV_HOST?.trim() || "127.0.0.1"] : [];
const child = spawn(process.execPath, [next, command, ...host, ...rest], {
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    // Next calls this a production run, and one of those needs `ksor build` first.
    ...(command === "typegen" && { NODE_ENV: "development" }),
  },
});

// How a host stops `start`. Without this only this process would end, and the
// server would go on holding its port.
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (status) => {
  if (command === "build" && status === 0) sayWhatWasBuilt();
  process.exit(status ?? 1);
});

/**
 * Whether this build made files, or a site that runs on a server. Asked of what
 * Next wrote down, because an `out/` can be an earlier build's.
 */
function madeFiles() {
  const built = path.join(".next", "required-server-files.json");
  return JSON.parse(readFileSync(built, "utf8")).config.output === "export";
}

/** What this build made, from what staging wrote down (lib/stage-manifest.ts). */
function builtSite(files) {
  const stage = ".staged-knowledge.json";
  if (!existsSync(stage)) return [];
  const { viewer, pages, leftOut } = JSON.parse(readFileSync(stage, "utf8"));
  const shown = Object.keys(pages).length;
  const { restricted, drafts, withdrawn } = leftOut;
  const why = [
    restricted > 0 && `${restricted} for other readers`,
    drafts > 0 && `${drafts} draft${drafts === 1 ? "" : "s"}`,
    withdrawn > 0 && `${withdrawn} withdrawn`,
  ].filter(Boolean);
  const lines = [
    `ksor: the website is ready ${files ? "in system/site/out" : "to run on a server"}: ` +
      `${shown} document${shown === 1 ? "" : "s"}, the ones [${viewer.join(", ")}] may read.`,
  ];
  if (!files) lines.push("  `start` at the project root runs it.");
  if (why.length > 0) {
    lines.push(
      `  ${restricted + drafts + withdrawn} left out: ${why.join(", ")}. \`ksor build\` says which.`,
    );
  }
  // The agent server reads its audience from .env. This build never has, and somebody
  // who set it there published the public site without knowing.
  const env = path.join("..", "..", ".env");
  const asked = existsSync(env) ? parseEnv(readFileSync(env, "utf8")).KSOR_AUDIENCE : undefined;
  const others = (asked ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "" && !viewer.includes(id));
  if (process.env.KSOR_AUDIENCE === undefined && others.length > 0) {
    lines.push(
      `  KSOR_AUDIENCE=${asked} in .env was not used: it is for the agent server. A website for ` +
        "those readers needs it in the build's own environment, and something in front of it that " +
        "lets only them in.",
    );
  }
  return lines;
}

const LARGE = 20_000_000;
/** Only for a site that is files: a server's host is sent no single file. */
function nameLargeFiles() {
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

function sayWhatWasBuilt() {
  const files = madeFiles();
  if (files) nameLargeFiles();
  for (const line of builtSite(files)) console.log(line);
}
