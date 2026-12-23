/**
 * An existing project, upgraded the way `docs/upgrading.md` says, then BUILT.
 *
 * `site-update.integration.test.ts` holds what the merge writes. It cannot hold
 * what an owner finds out next: whether the merged site compiles, with their
 * changes still in it, on a freshly installed tree. A project moving from 0.0.60
 * asked for exactly that (2026-12-23), so this starts from the real 0.0.60 on
 * npm, changes the site the ways an owner does, and ends in a real site build.
 *
 * The project used the sign-in that ran in the browser, which ksor no longer
 * has: its build must stop and say so, then work with sign-in on a server, and
 * then as static files without sign-in.
 *
 * The starting version is pinned, not "latest": the day after a release latest
 * IS this code, and a walk with nothing to merge proves nothing. Move it forward
 * when no project is on it any more.
 *
 * Usage: node scripts/upgrade-acceptance.mjs [from-version]
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(repoRoot, "packages", "ksor", "dist", "cli.mjs");
const from = process.argv[2] ?? "0.0.60";
const AGENT = "npm/11.6.0 node/v24.5.0 linux x64 workspaces/false";

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: "pipe",
      maxBuffer: 64 * 1024 * 1024,
      ...opts,
    });
  } catch (error) {
    console.error(error.stdout ?? "", error.stderr ?? "");
    throw new Error(`${cmd} ${args.join(" ")} failed`, { cause: error });
  }
}

/** Replace text that must be there: a silent no-op would leave nothing to merge. */
function change(file, before, after) {
  const text = readFileSync(file, "utf8");
  if (!text.includes(before)) throw new Error(`${file} at ${from} has no ${before}`);
  writeFileSync(file, text.replace(before, after));
}

function must(condition, message) {
  if (!condition) throw new Error(message);
}

const work = mkdtempSync(path.join(tmpdir(), "ksor-upgrade-"));
const project = path.join(work, "demo");
const site = path.join(project, "system", "site");
// The caller's own ksor settings stay out: with a KSOR_DB_URL in the shell,
// `migrate` would go and read that database's takedowns.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.includes("KSOR_")),
);
const inProject = { cwd: project, env: { ...env, npm_config_user_agent: AGENT } };
const git = (...args) =>
  run("git", ["-c", "user.name=owner", "-c", "user.email=owner@example.com", ...args], inProject);
const npmInstall = () => run("npm", ["install", "--no-audit", "--no-fund"], inProject);

try {
  const tarball = path.join(work, "ksor-local.tgz");
  // `pnpm pack`, never npm: only pnpm resolves the manifest's `catalog:`.
  run("pnpm", ["--dir", path.join(repoRoot, "packages", "ksor"), "pack", "--out", tarball]);
  run("npx", ["--yes", `@panaversity/ksor@${from}`, "init", "demo"], {
    ...inProject,
    cwd: work,
  });

  // What an owner does to a site: a component of their own used in a file ksor
  // also changes, their accent colour, a link in the bar, a dependency.
  writeFileSync(
    path.join(site, "components", "house-notice.tsx"),
    'export function HouseNotice() {\n  return <p className="p-2 text-center">Kept by the owner</p>;\n}\n',
  );
  const layout = path.join(site, "app", "layout.tsx");
  change(
    layout,
    "import { readStageManifest }",
    'import { HouseNotice } from "@/components/house-notice";\nimport { readStageManifest }',
  );
  change(layout, "{children}", "<HouseNotice />\n          {children}");
  change(path.join(site, "app", "global.css"), "--primary:", "--owner-accent: #0a7;\n  --primary:");
  change(
    path.join(site, "lib", "layout.shared.tsx"),
    "links: [",
    'links: [{ text: "Owner home", url: "https://owner.example.com" }, ',
  );
  change(
    path.join(site, "package.json"),
    '"class-variance-authority"',
    '"server-only": "0.0.1",\n    "class-variance-authority"',
  );
  // They signed readers in, and had changed one of the files that did it.
  const changedAuth = "lib/auth/config.ts";
  change(path.join(site, changedAuth), "/**", "// Ours: agreed with the identity team.\n/**");
  const envFile = path.join(project, ".env");
  writeFileSync(
    envFile,
    "NEXT_PUBLIC_KSOR_SSO_URL=https://sso.example.com\n" +
      "NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID=record-site\n" +
      "NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI=https://record.example.com/auth/callback\n",
  );
  // Outside the site they wrote in two files, and left the rest as ksor made it.
  const agents = path.join(project, "AGENTS.md");
  writeFileSync(agents, `${readFileSync(agents, "utf8")}\nAsk Sara before you publish.\n`);
  const ignore = path.join(project, ".gitignore");
  writeFileSync(ignore, `${readFileSync(ignore, "utf8")}\nour-notes/\n`);
  const changed = [agents, ignore].map((file) => [file, readFileSync(file, "utf8")]);
  git("add", "-A");
  git("commit", "-qm", `a project on ksor ${from}`);

  // docs/upgrading.md, "The steps".
  const manifestPath = path.join(project, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.dependencies["@panaversity/ksor"] = `file:${tarball}`;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  npmInstall();
  git("add", "-A");
  git("commit", "-qm", "take the new ksor");
  const migrate = ["ksor", "migrate", "--instance", "instance.md", "--write-site", "--write"];
  const said = run("npx", ["--no-install", ...migrate, "--actor", "human:owner"], inProject);
  const marked = git("ls-files", "--cached", "--others", "--exclude-standard", "system/site")
    .split("\n")
    .filter((file) => /\.(?:tsx?|mjs|css|json)$/.test(file))
    // Git still lists one the update removed, until that is committed.
    .filter((file) => existsSync(path.join(project, file)))
    .filter((file) => /^(?:<{7}|>{7}) /m.test(readFileSync(path.join(project, file), "utf8")));
  must(marked.length === 0, `both sides changed the same lines in: ${marked.join(", ")}`);

  // Outside the site: what they changed is there and named, and what they never
  // changed is what a new project of this name gets, but for the approver of its
  // samples, whose name is in their policy.
  for (const [file, text] of changed) {
    const name = path.basename(file);
    must(readFileSync(file, "utf8").startsWith(text), `the update changed ${name}`);
    must(said.includes(`    ${name} (you changed it)\n`), `${name} is not named:\n${said}`);
  }
  const beside = path.join(work, "new");
  mkdirSync(beside);
  run(process.execPath, [cli, "init", "demo"], { ...inProject, cwd: beside });
  const version = JSON.parse(
    readFileSync(path.join(repoRoot, "packages/ksor/package.json")),
  ).version;
  for (const file of [
    "README.md",
    "Dockerfile",
    ".dockerignore",
    ".env.example",
    "vercel.json",
    ".agents/skills/intake-interview/SKILL.md",
    ".claude/skills/intake-interview/SKILL.md",
    ".agents/skills/add-sources/SKILL.md",
    ".agents/skills/add-sources/verify.mjs",
  ]) {
    const wanted = readFileSync(path.join(beside, "demo", file), "utf8").replaceAll(
      `ksor-starter/${version}`,
      `ksor-starter/${from}`,
    );
    must(readFileSync(path.join(project, file), "utf8") === wanted, `${file} is not this ksor's`);
  }

  // Step 4 on npm is a CLEAN install; the page says why.
  for (const stale of ["node_modules", "system/site/node_modules", "package-lock.json"]) {
    rmSync(path.join(project, stale), { recursive: true, force: true });
  }
  npmInstall();

  // The old sign-in's files are gone, but for the one they changed.
  const auth = readdirSync(path.join(site, "lib", "auth")).map((file) => `lib/auth/${file}`);
  must(auth.join() === changedAuth, `left of the old sign-in: ${auth.join(", ")}`);
  must(
    !existsSync(path.join(site, "app", "auth", "callback", "page.tsx")),
    "the old callback page is still there",
  );
  must(
    said.slice(said.indexOf("and kept because")).includes(changedAuth),
    `the update did not name ${changedAuth}:\n${said}`,
  );

  // Its settings are still there, so the build stops, and gives the new ones.
  const stopped = spawnSync("npm", ["run", "build"], { ...inProject, encoding: "utf8" });
  must(stopped.status !== 0, "a build with the old sign-in's settings went ahead");
  must(
    stopped.stderr.includes("error: ksor-sign-in-moved") &&
      stopped.stderr.includes("KSOR_SITE_CLIENT_ID=record-site\n") &&
      stopped.stderr.includes("KSOR_SSO_URL=https://sso.example.com\n"),
    `the build did not say what to set:\n${stopped.stdout}${stopped.stderr}`,
  );

  // Kept: the site is now a server.
  writeFileSync(
    envFile,
    "KSOR_SITE_CLIENT_ID=record-site\nKSOR_SSO_URL=https://sso.example.com\n" +
      "KSOR_SITE_ORIGIN=https://record.example.com\n",
  );
  run("npm", ["run", "build"], inProject);
  must(existsSync(path.join(site, ".next", "BUILD_ID")), "sign-in on made no server build");
  must(!existsSync(path.join(site, "out")), "sign-in on left static files to upload");
  must(
    JSON.parse(readFileSync(manifestPath, "utf8")).scripts.start !== undefined,
    "the project has no way to start its site",
  );

  // Given up: static files again.
  writeFileSync(envFile, "");
  run("npm", ["run", "build"], inProject);
  run("npm", ["run", "check"], inProject);

  const out = (...parts) => readFileSync(path.join(site, "out", ...parts), "utf8");
  const home = out("index.html");
  // Theirs survived, all the way to the page…
  must(home.includes("Kept by the owner"), "the owner's component is not on the built page");
  must(home.includes("https://owner.example.com"), "the owner's link is not on the built page");
  must(
    readFileSync(path.join(site, "app", "global.css"), "utf8").includes("--owner-accent"),
    "the owner's colour is gone",
  );
  // The old search was one file holding the whole record, at this same address.
  const search = out("api", "search");
  must(
    Array.isArray(JSON.parse(search).starts),
    `not the search manifest: ${search.slice(0, 200)}`,
  );
  const deps = JSON.parse(readFileSync(path.join(site, "package.json"), "utf8")).dependencies;
  must(deps["server-only"] === "0.0.1", "the owner's dependency is gone");
  // …and everything they never touched is what a new project gets today.
  run(process.execPath, [cli, "init", "fresh"], { ...inProject, cwd: work });
  const fresh = path.join(work, "fresh", "system", "site");
  const theirs = [
    "app/layout.tsx",
    "app/global.css",
    "lib/layout.shared.tsx",
    "package.json",
    // Next writes this one itself, in every build.
    "next-env.d.ts",
  ];
  const behind = readdirSync(fresh, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(fresh, path.join(entry.parentPath, entry.name)))
    .filter((file) => !theirs.includes(file))
    .filter((file) => {
      const upgraded = path.join(site, file);
      return (
        !existsSync(upgraded) ||
        !readFileSync(upgraded).equals(readFileSync(path.join(fresh, file)))
      );
    });
  must(behind.length === 0, `not brought up to date: ${behind.join(", ")}`);
  const pins = JSON.parse(readFileSync(path.join(fresh, "package.json"), "utf8")).dependencies;
  for (const [name, version] of Object.entries(pins)) {
    must(deps[name] === version, `${name} is ${deps[name]}, and this ksor ships ${version}`);
  }
  // Once is enough: what is left is the owner's, and running it again adds nothing.
  git("add", "-A");
  git("commit", "-qm", "upgrade ksor");
  const again = run("npx", ["--no-install", ...migrate, "--actor", "human:owner"], inProject);
  must(again.includes("nothing to migrate"), `a second run found more to do:\n${again}`);
  must(git("status", "--porcelain") === "", "a second run changed files");
  console.log(`upgrade acceptance (${from} -> this build): ok`);
} catch (error) {
  console.error(`upgrade acceptance: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
