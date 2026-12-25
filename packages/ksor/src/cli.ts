#!/usr/bin/env node
// The placeholder CLI. It exists so that `npx ksor` answers honestly rather
// than failing with a module error — the same rule the implementation holds
// itself to: an unimplemented verb says so, names what does exist, and exits
// non-zero. Exit semantics are exported from the package root as `exitCodes`.
// process.exitCode (never process.exit) so buffered stdout always flushes.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { main as runGateway } from "@panaversity/ksor-content-gateway";
import { runContentCli } from "@panaversity/ksor-content";

import { exitCodes, resolveCommand, verbs } from "./index.js";
import { runApprove } from "./approve/index.js";
import { runBuild } from "./build/index.js";
import { runMigrate } from "./migrate/index.js";
import { runInit } from "./init/index.js";
import { commandNote, localCommand, namesCommand } from "./local-command.js";
import { unsupportedPlatform } from "./init/platform.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
  homepage: string;
};

/** How the person running this types `ksor`, when that word alone would not be found. */
const here = localCommand(
  fileURLToPath(import.meta.url),
  process.cwd(),
  process.env.npm_config_user_agent,
);

const notice =
  "\n" +
  "Knowledge System of Record: one governed source of markdown, published as a\n" +
  "site people read and an MCP surface AI agents query — with citations, and an\n" +
  "honest refusal when the corpus does not cover the question.\n" +
  "\n" +
  `Follow along: ${pkg.homepage}\n`;

/**
 * `ksor serve --help`.
 *
 * Serve is one of the four commands the README tells an adopter to run, it is
 * configured almost entirely by environment variable rather than by flag, and
 * it is the verb whose likeliest first failure — a port already held — sends a
 * reader hunting for the variable that moves it. It had no page at all: `ksor
 * serve --help` fell through to the verb list, and so did `ksor init --help`,
 * while every other verb answered for itself (first-hour walkthrough,
 * 2026-08-26).
 *
 * The variables here are the ones a FIRST run needs. env.example carries the
 * full contract with the prose around each name, and this says so rather than
 * reprinting it — one fact, one file.
 */
const serveUsage = `Usage: ksor serve [--instance <path>]

Serves the record's MCP surface over stateless Streamable HTTP at POST /mcp —
the agent half of the same corpus the site publishes. It SERVES what \`ksor
ingest\` published; it never publishes, so a record that has not been ingested
serves nothing. Runs in this process and holds it; SIGTERM/SIGINT drains.

  --instance <path>   instance.md, or a directory at or below the record root
                      (default: ./instance.md, or $KSOR_INSTANCE)

Configured by environment — .env beside the record is read automatically:

  <database.dsn_env>       the Postgres DSN, under the NAME instance.md gives
  <provider key>           iff the instance's embedding provider needs one:
                           GEMINI_API_KEY for gemini, OPENAI_API_KEY for openai.
                           The refusal names the variable your record needs
  KSOR_AUTH                disabled-local (loopback dev) | disabled-public (anyone;
                           public pages only) | disabled-behind-gateway (your own
                           gateway checks who is asking).
                           Serve REFUSES to boot with neither this nor a
                           configured SSO door — never open by accident
  KSOR_MCP_HOST            bind address (default 127.0.0.1; $PORT means 0.0.0.0)
  KSOR_MCP_PORT            bind port (default 8080) — the answer to
                           "address already in use"
  KSOR_SSO_URL, KSOR_MCP_RESOURCE_URL, KSOR_JWT_ALLOWED_AUDIENCES
                           the public door: sign every call with a real
                           authorization server
  KSOR_SNAPSHOT_KEYS       kid=secret[,...]; REQUIRED on any multi-replica or
                           scale-to-zero host, or generation pins stop verifying
  KSOR_AUDIENCE            who this door answers as (default: public)
  KSOR_MIN_TRUST_TIER      the lowest trust tier it will answer from

Every variable, with what each one costs: the scaffold's .env.example.
Exit codes: 1 refused · 3 environment (a held port, an unreachable store)
`;

const usage =
  `ksor ${pkg.version} — Knowledge System of Record\n` +
  "\n" +
  "Usage: ksor <verb>\n" +
  "\n" +
  `Verbs (dev exits 2 until it ships; the rest are implemented):\n` +
  "  init       create a new KSoR project\n" +
  "  dev        run the human surface locally, watching\n" +
  "  build      check the record, generate its indexes, write build.lock.json\n" +
  "  approve    write a named actor's approval into a document\n" +
  "  migrate    bring a project made by an older ksor up to this one (--write applies)\n" +
  "  serve      start the MCP agent surface (reads ./instance.md)\n" +
  "  ingest     load / refresh the corpus into the database\n" +
  "  calibrate  measure the abstention floor\n" +
  "  schema     apply the database schema\n" +
  "  grant      authorize ingest for this corpus (or --revoke it)\n" +
  "  takedown   deny a document from every surface (or --list / --revoke it)\n" +
  "  gc         collect superseded generations\n" +
  "  rollback   serve the previous generation again (--apply does it)\n" +
  "\n" +
  "Exit codes: 1 refused · 2 designed but not implemented · 3 environment\n" +
  `Docs: node_modules/${pkg.name}/docs · ${pkg.homepage}\n`;

/**
 * Load `./.env` when one exists, so the served rung's variables (the DSN the
 * instance names, the provider key) live in a file the adopter already
 * gitignores instead of being exported by hand into every shell. Node does
 * this natively — no dependency — and a REAL environment variable still wins
 * over the file, so CI and production overrides behave as they should.
 */
function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // No .env, or unreadable: exporting the variables directly still works.
  }
}

async function main(args: readonly string[]): Promise<number> {
  loadDotEnv();
  const wantsHelp = args.includes("--help") || args.includes("-h");
  // Only the TOP-LEVEL help short-circuits. `ksor ingest --help` used to print
  // the generic usage and exit 0, so the corpus verbs' flags (--instance,
  // --knowledge, --flip, --apply, --revoke, --export) were documented nowhere
  // the binary could reach (review 2026-08-20). A verb + --help is the verb's
  // question to answer.
  const { word: helpWord, verb: helpVerb } = resolveCommand(args);
  // An UNKNOWN word is refused even under --help. `ksor takedwon --help`
  // printed the usage and exited 0, which tells a caller the word was valid —
  // a script or an agent checking the exit code concludes the verb exists. The
  // refusal lists the vocabulary anyway, so it is both correct and MORE
  // informative (round-10 review of PR 43). `ksor --help` with no word at all
  // is still the generic usage.
  if (wantsHelp && helpVerb === null && helpWord !== null) {
    process.stderr.write(
      `error: unknown-verb\n"${helpWord}" is not a ksor verb. The vocabulary is: ${verbs.join(", ")}.\n`,
    );
    return 1;
  }
  if (wantsHelp && helpVerb === "serve") {
    // Answered HERE, before the flag parsing and before the gateway is reached:
    // asking a question must never perform the act. Narrowing this to
    // `verb === null` once made `ksor serve --help` BOOT THE SERVER (round-1
    // review of PR #43); printing the generic verb list instead answered a
    // different question (first-hour walkthrough, 2026-08-26).
    process.stdout.write(serveUsage);
    return 0;
  }
  if (wantsHelp && (helpVerb === null || helpVerb === "dev")) {
    // `dev` is designed and not implemented, so it has no flags of its own to
    // document; a page describing them would document a verb that does not run.
    // `init` and the corpus verbs answer their own --help in their dispatchers.
    process.stdout.write(usage);
    return 0;
  }
  if (args.includes("--version")) {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  const { word, verb } = resolveCommand(args);

  if (verb === "init") {
    // Checked before anything is written: the scaffold's own toolchain needs
    // this Node, so a scaffold made by an older one would fail later, in the
    // adopter's repo, where the cause is no longer visible.
    const remedy = unsupportedPlatform(process.versions.node);
    if (remedy !== null) {
      process.stderr.write(`error: unsupported-platform\n${remedy}\n`);
      return exitCodes.environment;
    }
    return runInit(
      args.slice(args.indexOf("init") + 1),
      process.cwd(),
      {
        out: (text) => process.stdout.write(text),
        err: (text) => process.stderr.write(text),
      },
      {
        version: pkg.version,
        // Resolved from the built cli.mjs location: dist/ -> package root.
        templatesDir: fileURLToPath(new URL("../templates/scaffold", import.meta.url)),
        // Names the manager that spawned this run (npx/pnpm dlx/bunx), so
        // init can emit the scaffold for the adopter's own toolchain (#28).
        userAgent: process.env.npm_config_user_agent,
      },
    );
  }

  if (verb === "build") {
    // Database-free (decision 11): indexes, the checker, the lock. The drafts
    // switch is read here, once, and recorded in the lock it produces.
    return runBuild(
      args.slice(args.indexOf("build") + 1),
      process.cwd(),
      { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) },
      {
        version: pkg.version,
        drafts: process.env["KSOR_DRAFTS"] === "show" ? "shown" : "hidden",
        command: here ?? "ksor",
      },
    );
  }

  if (verb === "approve") {
    // Database-free: it edits the document's own frontmatter and nothing else.
    return runApprove(
      args.slice(args.indexOf("approve") + 1),
      process.cwd(),
      { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) },
      here ?? "ksor",
    );
  }

  if (verb === "migrate") {
    // Database-free unless the record declares one: the denylist rows a
    // pre-profile record kept only in Postgres become committed ledger
    // entries, which is the one step that needs the DSN.
    return await runMigrate(
      args.slice(args.indexOf("migrate") + 1),
      process.cwd(),
      { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) },
      {
        version: pkg.version,
        templatesDir: fileURLToPath(new URL("../templates/scaffold", import.meta.url)),
      },
    );
  }

  if (verb === "serve") {
    // The kernel is bundled INTO this package (decision 12 publish revision),
    // so serve runs the gateway IN-PROCESS: this process becomes the MCP
    // server. runGateway reads ./instance.md + the DSN env it names, runs its
    // own fail-closed boot and exit contract (it process.exit()s on error and
    // holds the event loop while serving), and drains on SIGTERM/SIGINT.
    // Honour --instance like every sibling corpus verb. Without this the flag
    // was silently ignored and ./instance.md served instead — a user who
    // extrapolated from ingest/schema/grant/calibrate/gc served the WRONG
    // corpus with no signal (review, 2026-08-20). The gateway reads
    // KSOR_INSTANCE, so the flag sets it rather than growing a second path.
    const flag = args.indexOf("--instance");
    const instance = flag === -1 ? undefined : args[flag + 1];
    if (flag !== -1 && (instance === undefined || instance.startsWith("-"))) {
      process.stderr.write("error: bad-args\n--instance needs a path to an instance.md\n");
      return exitCodes.refused;
    }
    if (instance !== undefined) process.env["KSOR_INSTANCE"] = instance;
    // Pass the PUBLISHED version as an ARGUMENT. An env var set here would be
    // too late: this module's static import of the gateway (top of file) has
    // already evaluated its module body, so a module-level env read there is
    // baked before this line runs — which is exactly how the first attempt at
    // this shipped inert in 0.0.4 (review, 2026-08-20).
    await runGateway(pkg.version);
    return 0;
  }

  // The corpus operations the bundled kernel provides — delegated to its write-
  // plane dispatcher (schema --apply / ingest / calibrate / gc / rollback). It owns the
  // same exit contract (1 refused, 3 environment).
  if (
    verb === "ingest" ||
    verb === "schema" ||
    verb === "grant" ||
    verb === "takedown" ||
    verb === "calibrate" ||
    verb === "gc" ||
    verb === "rollback"
  ) {
    return runContentCli(args.slice(args.indexOf(verb)), here ?? "ksor");
  }

  // A word that is not in the design is refused (exit 1), never conflated with
  // "designed but unimplemented" (exit 2). First stderr line is a stable slug.
  if (word !== null && verb === null) {
    process.stderr.write(
      `error: unknown-verb\n"${word}" is not a ksor verb. The vocabulary is: ${verbs.join(", ")}.\n`,
    );
    return exitCodes.refused;
  }

  // A bare `ksor` is a DISCOVERY moment — for a human and, more often, for an
  // agent reading the tool before using it. It used to answer "the name is
  // reserved; this is not a release" from a shipped package with nine working
  // verbs (review 2026-08-20). Show the usage, and exit 0: being asked what you
  // are is not an error.
  if (verb === null) {
    process.stdout.write(usage + notice);
    return 0;
  }
  process.stdout.write(`ksor ${verb}: designed but not implemented in ${pkg.version}.\n${notice}`);
  return exitCodes.notImplemented;
}

// `ksor … | head -1` closes the pipe after one line. That ends the talking and
// never the act: a takedown says what it wrote to the file before it writes the
// database row, so stopping there would leave the page served.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
}

// Every fix names the command as `ksor`. Said once, at the end, rather than
// spelled per manager in each message; on `exit`, because `serve` leaves by
// `process.exit`.
if (here !== null) {
  let named = false;
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: []) => {
    named ||= namesCommand(String(chunk));
    return write(chunk, ...rest);
  }) as typeof process.stderr.write;
  process.on("exit", (code) => {
    if (named && (code === exitCodes.refused || code === exitCodes.environment)) {
      write(`${commandNote(here)}\n`);
    }
  });
}

process.exitCode = await main(process.argv.slice(2));
