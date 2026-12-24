import { createMDX } from "fumadocs-mdx/next";
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants.js";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

import { basePathFrom } from "./lib/base-path.mjs";
import { readSignIn, signInNotice, signInRefusal, siteEnvFrom } from "./lib/site-env.mjs";
import { refuseAChangedStage } from "./lib/stage-kept.ts";

// Node runs this file itself, and the staging library is TypeScript that names
// its neighbours without an ending, as the bundler reads it. Only for our own.
const here = new URL(".", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    const ours =
      context.parentURL?.startsWith(here) && !context.parentURL.includes("/node_modules/");
    const bare = /^\.\.?\//.test(specifier) && path.extname(specifier) === "";
    return next(ours && bare ? `${specifier}.ts` : specifier, context);
  },
});

// The scaffold repo root, two levels up from system/site. The record
// (<root>/knowledge) lives outside this app dir, so Turbopack's
// module-resolution root and Next's file tracing are both anchored there —
// resolved from this file's own location so it holds wherever the repo lands.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The record keeps ONE .env, at the repo root, because that is where `ksor`
// reads it. This build runs in system/site, so Next would never see it — and an
// adopter following the scaffold's own instructions would set NEXT_PUBLIC_*
// variables that silently never reach the bundle (found live). Read the root
// file here, and let a real environment variable win, which is the same
// precedence the CLI states.
function loadRootEnv() {
  let contents;
  try {
    contents = readFileSync(path.join(repoRoot, ".env"), "utf8");
  } catch {
    return; // no .env is the normal case — only .env.example ships
  }
  for (const [name, value] of Object.entries(siteEnvFrom(contents))) {
    if (process.env[name] === undefined) process.env[name] = value;
  }
}
loadRootEnv();

const out = path.join(import.meta.dirname, "out");

/** `site.url` in instance.md: where the provider must send readers back to. */
function declaredSiteUrl() {
  const text = readFileSync(path.join(repoRoot, "instance.md"), "utf8");
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1] ?? "";
  const url = parse(block)?.site?.url;
  return typeof url === "string" ? url.trim() : "";
}

/** An error an owner can act on, not a stack trace. */
function refuse(message) {
  console.error(message);
  process.exit(1);
}

/**
 * Hosting under a sub-path (e.g. a GitHub Pages project site):
 *   KSOR_BASE_PATH=/my-repo pnpm build
 * Written back, so the pages that print addresses read the same path.
 */
function subPath() {
  try {
    return (process.env.KSOR_BASE_PATH = basePathFrom(process.env.KSOR_BASE_PATH));
  } catch (error) {
    return refuse(error.message);
  }
}
const basePath = subPath();

/**
 * The addresses a phone or a colleague opens `dev` at, once `KSOR_DEV_HOST`
 * lets them in. Next refuses its own scripts to a page at an address it was not
 * told of, and there search and the theme button do nothing.
 */
const devAddresses = process.env.KSOR_DEV_HOST?.trim()
  ? Object.values(networkInterfaces()).flatMap((all) => (all ?? []).map(({ address }) => address))
  : [];

/** @type {import('next').NextConfig} */
const shared = {
  reactStrictMode: true,
  allowedDevOrigins: devAddresses,
  // Emit docs/example/index.html rather than docs/example.html — the layout
  // every static file host serves correctly, GitHub Pages included.
  trailingSlash: true,
  images: { unoptimized: true },
  basePath,
  // Next >= 16.3 writes AGENTS.md and CLAUDE.md into the Next project root
  // whenever `next dev` detects a coding agent (`agentRules`, default true).
  // Here that root is system/site, and a markdown file there is refused by the
  // record's own hygiene rule (`ksor-site-holds-content`): the site RENDERS the
  // record, it never holds it, so content there silently forks it. Left on, an
  // adopter's `pnpm dev` made their own `pnpm check` go red — reproduced by the
  // scaffold walkthrough the hour Next 16.3.3 was pinned.
  //
  // The scaffold already answers what the feature is for: AGENTS.md at the repo
  // root is the coding agent's first read, and one record must not speak with
  // two voices about one thing. Turn it back on only if you also move those two
  // files out of system/site.
  agentRules: false,
  // The same file from a second feature, on by default since Next 16.5: upgrade
  // reminders, written to system/site/AGENTS.md under a switch of their own.
  experimental: { agentUpgrade: false },
  turbopack: {
    root: repoRoot,
  },
  outputFileTracingRoot: repoRoot,
};

/**
 * Sign-in off: a static export. `build` writes the whole site into out/,
 * servable from any static host. No redirects or headers — they don't work
 * under export. A site that signs readers in with routes of its owner's takes
 * `output` out here, and is a server.
 *
 * @type {import('next').NextConfig}
 */
const staticSite = { ...shared, output: "export" };

/** The same question as `forMoreThanPublic` in lib/audience.ts, which this file cannot import. */
const readersBesidesThePublic = (process.env.KSOR_AUDIENCE ?? "")
  .split(",")
  .some((id) => !["", "public"].includes(id.trim()));

/** What its pages say to a search engine, for the addresses that are not pages. */
const STAY_OUT = {
  source: "/:path*",
  headers: [{ key: "x-robots-tag", value: "noindex, nofollow" }],
};

/**
 * Sign-in on: the same pages, built the same way, and a server for the
 * addresses under `/auth/` and `/api/me/`. Those files end in `.server.ts`, an
 * ending Next.js is told about only here, so a static export cannot hold one.
 *
 * @param {string} siteUrl
 * @returns {import('next').NextConfig}
 */
const serverSite = (siteUrl) => ({
  ...shared,
  // The rest is what fumadocs-mdx uses when nothing is said.
  pageExtensions: ["server.ts", "mdx", "md", "jsx", "js", "tsx", "ts"],
  // Written into the build, because a running server may not have instance.md.
  env: { SITE_URL_AT_BUILD: siteUrl, SITE_BASE_PATH_AT_BUILD: basePath },
  headers: async () => [
    ...(readersBesidesThePublic ? [STAY_OUT] : []),
    {
      // Next.js would let a shared cache keep a page for a year, and a
      // withdrawn document with it. Files under /_next/static are named by
      // their content, so those may stay.
      source: "/((?!_next/static/).*)",
      headers: [{ key: "cache-control", value: "public, max-age=0, must-revalidate" }],
    },
    // What is about one reader: ours, and a route of the owner's own under
    // `app/api/`. Said here as well as by our routes, for what Next.js answers
    // by itself: a method nobody handles. The search index is the same for all.
    ...["/auth/:path*", "/api/((?!search/?$).*)"].map((source) => ({
      source,
      headers: [{ key: "cache-control", value: "no-store" }],
    })),
  ],
});

/**
 * One name for every sim in `public/`, as it is now. A server hands that folder
 * out as it finds it, and `dev` puts drafts' sims there for their author. So the
 * build writes this down, and a server that finds another does not start.
 */
function simsOnDisk() {
  const dir = path.join(import.meta.dirname, "public", "sims");
  const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String) : [];
  const hash = createHash("sha256");
  for (const file of files.map((name) => name.replaceAll("\\", "/")).sort()) {
    const at = path.join(dir, file);
    if (statSync(at).isFile()) hash.update(`${file}\0`).update(readFileSync(at)).update("\0");
  }
  return hash.digest("hex");
}

/** What the last build was made with, or null before there is one. */
function lastBuild() {
  const file = path.join(import.meta.dirname, ".next", "required-server-files.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).config : null;
}

/**
 * Fill the stage and make its pictures' light copies, BEFORE the bundler is
 * told anything. The collections (lib/collections.ts) read whatever that
 * directory holds when their module compiles, so a stage made any later would
 * publish the last build's, for the last build's readers.
 */
async function stageTheRecord() {
  const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
  const { preparePictures } = await import("./lib/picture-rule.ts");
  // Staged once and shared: every call stages the whole record, under a lock.
  await preparePictures(knowledgeSourceDir(), (message) => console.warn(message));
}

/** @param {import('next').NextConfig} site */
const withRecord = createMDX({ macro: { include: ["lib/collections.ts"] } });

/** @param {string} phase */
export default async function config(phase) {
  if (phase === PHASE_PRODUCTION_SERVER) {
    if (existsSync(out)) {
      refuse(
        "error: ksor-site-is-static\n" +
          "this site was built without sign-in, so it is files and has no server to start.\n" +
          "  fix: `preview` at the project root shows it, and any static host can serve system/site/out",
      );
    }
    const last = lastBuild();
    if (last === null) {
      refuse(
        "error: ksor-site-not-built\n" + "There is no built site to start. Run `pnpm build` first.",
      );
    }
    if (last.env.SITE_SIMS_AT_BUILD !== simsOnDisk()) {
      refuse(
        "error: ksor-site-changed\n" +
          "system/site/public/sims is not what the build published: `dev` ran here since, or another build.\n" +
          "A server would give a draft's sim to anyone who asks for it.\n" +
          "  fix: build again, then start",
      );
    }
    // The build's sub-path, because every address in its pages begins with it.
    return { ...serverSite(""), basePath: last.basePath };
  }
  const built = {
    basePath,
    // Read only when sign-in asks. A broken instance.md is `lib/shared.ts`'s to refuse, by name.
    get siteUrl() {
      return declaredSiteUrl();
    },
  };
  const refusal = signInRefusal(process.env, built);
  if (refusal !== null) refuse(refusal);
  const signIn = readSignIn(process.env, built);
  const files = signIn === null && staticSite.output === "export";

  // Next.js evaluates this file once per worker; they inherit the mark.
  if (process.env.KSOR_SIGN_IN_SAID === undefined) {
    process.env.KSOR_SIGN_IN_SAID = "1";
    const notice = signInNotice(process.env, built);
    if (notice !== null) console.warn(notice);
    // Left by an earlier static build, and still there to be uploaded with
    // whatever has been withdrawn since.
    if (!files && phase === PHASE_PRODUCTION_BUILD) rmSync(out, { recursive: true, force: true });
    // Here, because only the build's own first process comes by: the last to end.
    if (phase === PHASE_PRODUCTION_BUILD) refuseAChangedStage(import.meta.dirname);
  }
  await stageTheRecord();
  if (files) return withRecord(staticSite);
  const site = withRecord(
    signIn === null
      ? { headers: serverSite("").headers, ...staticSite }
      : serverSite(built.siteUrl),
  );
  // Staging has put this build's sims in place.
  return { ...site, env: { ...site.env, SITE_SIMS_AT_BUILD: simsOnDisk() } };
}
