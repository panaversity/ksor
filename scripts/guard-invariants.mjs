#!/usr/bin/env node
// Mechanical repository invariants. Every rule prints WHY it exists and HOW to
// fix a violation, so a contributor (human or agent) can self-correct without
// waiting for a reviewer. There is no suppression mechanism: a rule that must
// land against existing violations lands together with the fixes (or brings
// back a baseline in that same PR — cut 2026-08-18 while it guarded zero
// entries).

import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A `.ts` module imported from plain node: Node >= 24 (the engines floor)
// strips types natively, so the grammar can be shared with the TypeScript
// tests without a build step and without a second copy. This is Node, not
// the TypeScript compiler API — coding principle 2 is untouched.
import { parseScratchName, sampleScratchName } from "./lib/db-scratch.ts";
import { parseFrontmatter } from "./lib/frontmatter.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const violations = [];

function violate(rule, message, why, fix) {
  violations.push(`rule ${rule} — ${message}\n    why: ${why}\n    fix: ${fix}`);
}

// Symlink check that works on every platform.
//
// Primary: the filesystem (`lstat`). On a platform with real symlinks this
// sees every unstaged change, so Linux/macOS behaviour is byte-identical to
// the original `lstat`-only check.
//
// Fallback: the Git index — used ONLY when `core.symlinks=false` (Git's
// default on Windows without Developer Mode) and the path is a regular file
// on disk. In that configuration Git records mode 120000 in the index but
// materialises symlinks as plain files containing the target path, so
// `lstat` cannot represent the truth. The index is the only place the
// invariant lives.
function gitSymlinkFallback(linkPath, expectedTarget) {
  try {
    const cfg = execFileSync("git", ["config", "--bool", "--get", "core.symlinks"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (cfg !== "false") return false;
  } catch {
    // core.symlinks unset or git unavailable — no fallback.
    return false;
  }

  try {
    if (!lstatSync(linkPath).isFile()) return false;
  } catch {
    return false;
  }

  const rel = path.relative(repoRoot, linkPath).replaceAll("\\", "/");
  let out;
  try {
    out = execFileSync("git", ["--literal-pathspecs", "ls-files", "-s", "--", rel], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return false;
  }
  if (!out) return false;
  if (!out.startsWith("120000 ")) return false;

  try {
    const target = execFileSync("git", ["cat-file", "blob", `:${rel}`], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .replaceAll("\\", "/");
    // The placeholder's contents must equal the target too, so a locally
    // edited placeholder still fails.
    const onDisk = readFileSync(linkPath, "utf8").trim().replaceAll("\\", "/");
    return target === expectedTarget && onDisk === expectedTarget;
  } catch {
    return false;
  }
}

function isSymlinkTo(linkPath, expectedTarget) {
  try {
    if (lstatSync(linkPath).isSymbolicLink()) {
      return readlinkSync(linkPath).replaceAll("\\", "/") === expectedTarget;
    }
  } catch {
    return false;
  }
  return gitSymlinkFallback(linkPath, expectedTarget);
}

// The remedy that actually works on this clone. `core.symlinks` — not the
// OS — decides whether a real symlink can exist: a Windows clone with
// Developer Mode and core.symlinks=true has them. When they are on, `ln -s`
// (POSIX) or `git checkout -- <path>` (any platform, re-materialises the
// index entry) both work. When they are off, the only portable fix is
// writing the index entry directly.
function symlinkRemedy(linkPath, target) {
  const rel = path.relative(repoRoot, linkPath).replaceAll("\\", "/");
  const git = (args, input) =>
    execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    }).trim();

  let symlinksOn = true;
  try {
    symlinksOn = git(["config", "--bool", "--get", "core.symlinks"]) !== "false";
  } catch {
    // unset (Git's default is true) or no git
  }

  // POSIX with real symlinks. `rm -rf` first: `ln -sf` onto an existing link
  // to a directory, or onto a real directory, creates the link INSIDE it.
  if (symlinksOn && process.platform !== "win32") {
    return `run: rm -rf ${rel} && ln -s ${target} ${rel}`;
  }

  // Windows (no `ln`; Git Bash's copies), or core.symlinks=false anywhere:
  // record the link in the index, then let Git materialise it — a real
  // symlink when core.symlinks=true, the placeholder file otherwise. Two
  // plain commands with no shell syntax, so they paste into cmd, PowerShell
  // and Git Bash alike. `-w` is required: update-index accepts a hash whose
  // object is missing, and the commit then fails with "invalid object".
  try {
    const blob = git(["hash-object", "-w", "--stdin"], target);
    return `delete ${rel} if it exists, then run: git update-index --add --cacheinfo "120000,${blob},${rel}"  and then: git checkout -- ${rel}`;
  } catch {
    return `make ${rel} a symlink to ${target}`;
  }
}

// Rule 1 — CLAUDE.md must be a symlink pointing at AGENTS.md.
if (!isSymlinkTo(path.join(repoRoot, "CLAUDE.md"), "AGENTS.md")) {
  violate(
    1,
    "CLAUDE.md is not a symlink to AGENTS.md",
    "AGENTS.md is the single agent contract; per-tool files are projections of it, so they can never drift",
    symlinkRemedy(path.join(repoRoot, "CLAUDE.md"), "AGENTS.md"),
  );
}

// Rule 2 — .claude/skills/ and .agents/skills/ must mirror each other: every
// entry in .claude/skills/ is a symlink into .agents/skills/, and every skill
// in .agents/skills/ has that projection.
{
  const claudeSkills = path.join(repoRoot, ".claude", "skills");
  if (existsSync(claudeSkills)) {
    // Skip OS litter like .DS_Store; a real stray file or directory still fails.
    for (const entry of readdirSync(claudeSkills).filter((e) => !e.startsWith("."))) {
      const p = path.join(claudeSkills, entry);
      const target = `../../.agents/skills/${entry}`;
      if (!isSymlinkTo(p, target)) {
        violate(
          2,
          `.claude/skills/${entry} is not a symlink to ${target}`,
          ".agents/skills/ is the canonical skill tree; tool-specific trees are projections",
          symlinkRemedy(p, target),
        );
      }
    }
  }
  const agentSkills = path.join(repoRoot, ".agents", "skills");
  if (existsSync(agentSkills)) {
    for (const entry of readdirSync(agentSkills, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)) {
      const projection = path.join(claudeSkills, entry);
      if (!isSymlinkTo(projection, `../../.agents/skills/${entry}`)) {
        violate(
          2,
          `.agents/skills/${entry} has no .claude/skills projection`,
          "a skill without its .claude/skills symlink is invisible to Claude Code",
          symlinkRemedy(projection, `../../.agents/skills/${entry}`),
        );
      }
    }
  }
}

// Rule 3 — a skill's frontmatter name must equal its directory name.
{
  const skillsRoot = path.join(repoRoot, ".agents", "skills");
  if (existsSync(skillsRoot)) {
    const dirs = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    for (const dir of dirs) {
      const skillMd = path.join(skillsRoot, dir, "SKILL.md");
      if (!existsSync(skillMd)) {
        violate(
          3,
          `.agents/skills/${dir}/ has no SKILL.md`,
          "a skill directory without SKILL.md is invisible to every agent",
          `create .agents/skills/${dir}/SKILL.md with name + description frontmatter`,
        );
        continue;
      }
      const fm = parseFrontmatter(readFileSync(skillMd, "utf8"));
      if (!fm || fm["name"] !== dir) {
        violate(
          3,
          `.agents/skills/${dir}/SKILL.md frontmatter name is ${JSON.stringify(fm?.["name"] ?? null)}, not "${dir}"`,
          "identity derives from the file path — an authored name that disagrees with the path gives one skill two identities",
          `set "name: ${dir}" in the SKILL.md frontmatter (or rename the directory)`,
        );
      }
    }
  }
}

// Rule 4 — research/ plans must carry issue, status, last_updated frontmatter.
{
  const researchRoot = path.join(repoRoot, "research");
  if (existsSync(researchRoot)) {
    const walkMd = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walkMd(path.join(dir, e.name))
          : e.name.endsWith(".md")
            ? [path.join(dir, e.name)]
            : [],
      );
    for (const abs of walkMd(researchRoot)) {
      const file = path.relative(researchRoot, abs);
      const fm = parseFrontmatter(readFileSync(abs, "utf8"));
      const missing = ["issue", "status", "last_updated"].filter(
        (k) => !fm || !(k in fm) || fm[k] === "",
      );
      if (missing.length > 0) {
        violate(
          4,
          `research/${file} is missing frontmatter: ${missing.join(", ")}`,
          "plans are tracked artifacts, not a shadow backlog — without an owner issue and a status they rot silently",
          "add the missing keys to the frontmatter (issue may name the tracking issue/PR)",
        );
      }
    }
  }
}

// Rule 5 — no workspace package declares a runtime dependency outside its
// OWN allowlist. Keeping the runtime thin is a product guarantee (AGENTS.md
// coding principle 3), and it is PER PACKAGE, so one package's dependency can
// never be silently inherited by another (review finding, 2026-08-19 — a
// shared allowlist meant adding zod to the CLI would have passed).
// `@panaversity/ksor` carried ZERO runtime deps until decision 12's
// 2026-08-20 revision bundled the kernel into it; it now enrols the kernel's
// externals explicitly, which is the point — enrolment is the record of that
// reversal, not an exception to the rule. Each package is enrolled; an
// unenrolled package with any runtime dep is a violation, and enrolment is a
// decision with a name on it (decision 12).
{
  const P = "@panaversity/";
  const perPackageRuntimeDeps = new Map([
    // The ONE published package (decision 12, publish revision 2026-08-20,
    // owner): the kernel is BUNDLED into the CLI (postgres/content/gateway-kit/
    // content-gateway inlined via tsdown noExternal), so their external runtime
    // deps surface HERE. This reverses the decision-1/13 zero-dep guarantee by
    // owner call — every `npx @panaversity/ksor init` now pulls this set, and
    // `ksor serve` runs the gateway in-process. Never add BEYOND the kernel's
    // externals without a recorded decision.
    [
      `${P}ksor`,
      new Set([
        "@modelcontextprotocol/server",
        "hono",
        "@hono/node-server",
        "zod",
        "pg",
        "@types/pg",
        "jose",
        // yaml: the record is real YAML (research/okf-native.md §2 item 8, decision
        // 26) — the CLI bundles `content`, which reads the profile's `ksor:`
        // block, `.ksor/governance.yaml` and `.ksor/takedowns.yaml` with it.
        // ISC, zero transitive deps, pinned exactly in the catalog.
        "yaml",
      ]),
    ],
    // The kernel packages (decision 12). drizzle-orm was dropped as unused —
    // schema.sql is the DDL source of truth and queries are raw pg. @types/pg
    // is a DECLARED dependency (not a devDep) of every package whose published
    // .d.mts exposes pg.Pool/PoolClient in its public API, so an external TS
    // consumer resolves those types (decision 12, publish revision 2026-08-19).
    [`${P}ksor-postgres`, new Set(["pg", "@types/pg"])],
    // yaml: the record module (src/record/) parses profile frontmatter, the
    // governance policy and the takedown ledger — real YAML, not line scanners
    // (research/okf-native.md §2 item 8, decision 26).
    // The mdast three: the same module finds the notes in a body with the parser
    // the page is built on, never a scanner of its own (decision 40). Pinned
    // exactly, and bundled into the CLI with their licences.
    [
      `${P}ksor-content`,
      new Set([
        "pg",
        "@types/pg",
        "zod",
        "yaml",
        "mdast-util-from-markdown",
        "mdast-util-gfm",
        "micromark-extension-gfm",
        `${P}ksor-postgres`,
      ]),
    ],
    [`${P}ksor-gateway-kit`, new Set(["jose"])],
    // The kernel package that carries the DOOR's external runtime deps.
    // postgres/content/gateway-kit are bundled into it (workspace devDeps,
    // noExternal in tsdown), so their external deps surface HERE rather than in
    // their own manifests. It is `private: true` and is itself bundled into
    // `@panaversity/ksor` — this comment used to call it "the ONE published
    // kernel package", which was the superseded 2026-08-19 arrangement;
    // decision 12's 2026-08-20 revision says the kernel packages stay private
    // forever, and `@panaversity/ksor` above is the only published one.
    [
      `${P}ksor-content-gateway`,
      new Set([
        "@modelcontextprotocol/server",
        // hono + node-server: the SDK's only HTTP shape is Web-standard
        // (`Request` -> `Response`), and hono is the shape that needs no bridge
        // to it — so the door composes them instead of hand-rolling the HTTP
        // layer three security findings landed in (decision 13).
        //
        // They are NOT free, and this comment used to say they were: "already
        // the SDK's transitive deps (zero new install bytes)" was true of the
        // 1.x monolith and false since v2, which depends on `zod` and
        // `@modelcontextprotocol/core` and nothing else (checked against the
        // installed tree). The reason above is the one that survives the
        // upgrade; the weight is a real cost, paid deliberately.
        "hono",
        "@hono/node-server",
        "zod",
        "pg",
        "@types/pg",
        "jose", // bundled gateway-kit's JWT verification
      ]),
    ],
  ]);
  for (const dir of readdirSync(path.join(repoRoot, "packages"))) {
    const manifest = path.join(repoRoot, "packages", dir, "package.json");
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, "utf8"));
    const allowed = perPackageRuntimeDeps.get(pkg.name);
    if (allowed === undefined) {
      if (Object.keys(pkg.dependencies ?? {}).length > 0) {
        violate(
          5,
          `packages/${dir} (${pkg.name}) is not enrolled in rule 5's per-package allowlist`,
          "every package's runtime dependency set is a named decision — a new package with deps must enrol",
          `add "${pkg.name}" to perPackageRuntimeDeps in this guard with its allowed dep set`,
        );
      }
      continue;
    }
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if (!allowed.has(dep)) {
        violate(
          5,
          `${pkg.name} depends on "${dep}" at runtime, which its allowlist does not permit`,
          "every runtime dependency ships to every adopter; each one needs an ADR-level reason",
          `record the decision in docs/decisions.md with its line in AGENTS.md, then add "${dep}" to ${pkg.name}'s set in this guard`,
        );
      }
    }
  }
}

// Rule 6 — nothing may depend on the TypeScript compiler API at runtime.
// TS 7 (the native compiler) has no stable programmatic API until 7.1; code
// that imports "typescript" would pin us to the legacy 6.x line.
{
  const pkg = JSON.parse(
    readFileSync(path.join(repoRoot, "packages", "ksor", "package.json"), "utf8"),
  );
  if ("typescript" in (pkg.dependencies ?? {})) {
    violate(
      6,
      'packages/ksor lists "typescript" in dependencies',
      "TS 7 has no stable compiler API until 7.1; a runtime dependency on it forces the legacy 6.x line onto adopters",
      "remove it; typescript belongs in devDependencies only",
    );
  }
  const srcRoot = path.join(repoRoot, "packages", "ksor", "src");
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
  for (const file of existsSync(srcRoot) ? walk(srcRoot) : []) {
    if (!file.endsWith(".ts")) continue;
    if (/from\s+["']typescript["']/.test(readFileSync(file, "utf8"))) {
      violate(
        6,
        `${path.relative(repoRoot, file)} imports the "typescript" package`,
        "TS 7 has no stable compiler API until 7.1; importing it makes the build unshippable on the native compiler",
        "remove the import; if compiler-API work is truly needed, record a decision first",
      );
    }
  }
}

// Rule 7 — no focused or skipped tests may be committed. A committed .only
// silently shrinks the suite to one test; a committed .skip hides a red light.
{
  const testDirs = [path.join(repoRoot, "packages"), path.join(repoRoot, "scripts")];
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const child = path.join(dir, e.name);
      if (e.isDirectory()) {
        return e.name === "node_modules" || e.name === "dist" ? [] : walk(child);
      }
      return e.name.endsWith(".test.ts") ? [child] : [];
    });
  for (const file of testDirs.filter(existsSync).flatMap(walk)) {
    if (/\b(?:describe|it|test)\.(?:only|skip)\(/.test(readFileSync(file, "utf8"))) {
      violate(
        7,
        `${path.relative(repoRoot, file)} contains a focused or skipped test`,
        "a committed .only silently shrinks the suite; a committed .skip hides a red light",
        "remove the .only/.skip modifier before committing",
      );
    }
  }
}

// Rule 8 — every specs/**/spec.md carries enforced frontmatter: a closed
// status lifecycle and the business claim it serves.
{
  const specsRoot = path.join(repoRoot, "specs");
  const SPEC_STATUS = new Set(["draft", "ratified", "superseded"]);
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? walk(path.join(dir, e.name))
        : e.name === "spec.md"
          ? [path.join(dir, e.name)]
          : [],
    );
  for (const abs of existsSync(specsRoot) ? walk(specsRoot) : []) {
    const rel = path.relative(repoRoot, abs);
    const fm = parseFrontmatter(readFileSync(abs, "utf8"));
    if (!fm || !SPEC_STATUS.has(fm["status"] ?? "")) {
      violate(
        8,
        `${rel} has status ${JSON.stringify(fm?.["status"] ?? null)}, not draft | ratified | superseded`,
        "a spec's lifecycle is a closed set — an unstated status makes the contract's authority unknowable",
        "set status: draft | ratified | superseded in the frontmatter",
      );
    }
    if (!fm || !fm["claim"]) {
      violate(
        8,
        `${rel} names no business claim`,
        "every change names its business claim (How we work 11); a spec that cannot say which promise it serves does not get built",
        "add a claim: line naming the promise this spec serves",
      );
    }
  }
}

// Rule 9 — the scaffold ships each skill twice, byte-identical, under
// .agents/skills and .claude/skills. The scaffold's own checker refuses a
// divergence, so editing one copy here emits a project that fails its first
// `pnpm check` — and the only signal is an integration suite minutes later
// (hit twice while landing site-governance, 2026-08-20).
{
  const scaffold = path.join(repoRoot, "packages", "ksor", "templates", "scaffold");
  const agents = path.join(scaffold, ".agents", "skills");
  const claude = path.join(scaffold, ".claude", "skills");
  if (existsSync(agents) && existsSync(claude)) {
    const walkFiles = (dir, base = dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walkFiles(path.join(dir, e.name), base)
          : [path.relative(base, path.join(dir, e.name))],
      );
    // BOTH directions: walking only .agents let a .claude-only file pass here
    // and then fail the emitted project's own `pnpm check`, which compares the
    // two trees (found 2026-08-20).
    for (const rel of walkFiles(claude)) {
      if (!existsSync(path.join(agents, rel))) {
        violate(
          9,
          `packages/ksor/templates/scaffold/.claude/skills/${rel} has no .agents/skills twin`,
          "the scaffold ships both copies byte-identical; a file in only one of them emits a project whose own checker fails",
          `add the same file under .agents/skills/${rel}, or delete the .claude copy`,
        );
      }
    }
    for (const rel of walkFiles(agents)) {
      const twin = path.join(claude, rel);
      if (!existsSync(twin)) {
        violate(
          9,
          `.claude/skills/${rel} is missing its .agents/skills twin`,
          "the scaffold ships both copies byte-identical; a missing one emits a project whose own checker fails",
          `copy packages/ksor/templates/scaffold/.agents/skills/${rel} to the .claude/skills path`,
        );
      } else if (!readFileSync(path.join(agents, rel)).equals(readFileSync(twin))) {
        violate(
          9,
          `packages/ksor/templates/scaffold/.claude/skills/${rel} differs from the .agents copy`,
          "two diverging copies means agents follow different rules by tool, and the emitted project fails its own pnpm check",
          `copy .agents/skills/${rel} over .claude/skills/${rel}`,
        );
      }
    }
  }
}

// Rule 10 — the repository root is not a scaffolded project. `knowledge/`,
// `governance/` and `instance.md` are what `ksor init` emits into an ADOPTER's
// repo; this repository's own corpus is the fixture under `workbench/`. The
// rule was prose in AGENTS.md that nothing enforced until a checker probe was
// committed at the root by accident (38f6ee8, removed in 750ddca) — and a root
// instance.md is not merely untidy: `findAncestorProject` walks up from the
// cwd, so it makes `ksor init` refuse `error: nested` anywhere inside the
// checkout.
{
  for (const entry of ["instance.md", "knowledge", "governance"]) {
    if (existsSync(path.join(repoRoot, entry))) {
      violate(
        10,
        `${entry} exists at the repository root`,
        "it belongs to a project ksor init emits, not to the framework that emits them" +
          (entry === "instance.md"
            ? " — and a root instance.md makes every `ksor init` inside this checkout refuse with error: nested, because init walks its ancestors looking for exactly this file"
            : ""),
        `remove ./${entry} (the repository's own fixture corpus lives at workbench/example-corpus/)`,
      );
    }
  }
}

// Rule 11 — no source file carries a raw NUL byte. Git treats a file with one
// as BINARY: it stops showing diffs for it, which means the change nobody can
// review is the change nobody reviews. The rule exists because this is easy to
// do by accident — a NUL is invisible in every editor and every terminal, and
// it landed twice while writing the shared text hash, once in the constant
// itself and once in a test literal where it silently made two different
// inputs equal and the assertion pass for the wrong reason. Where a NUL is
// genuinely wanted, write it as the escape \u0000 (see lib/text-hash.ts).
{
  const walkAll = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.name === "node_modules" || e.name === "dist" || e.name === ".source"
        ? []
        : e.isDirectory()
          ? walkAll(path.join(dir, e.name))
          : e.isFile()
            ? [path.join(dir, e.name)]
            : [],
    );
  const roots = ["packages", "scripts", "workbench"];
  for (const root of roots) {
    const dir = path.join(repoRoot, root);
    if (!existsSync(dir)) continue;
    for (const file of walkAll(dir)) {
      if (!/[.](ts|tsx|mjs|js|json|md|ya?ml|css)$/.test(file)) continue;
      const bytes = readFileSync(file);
      const at = bytes.indexOf(0);
      if (at === -1) continue;
      violate(
        11,
        `${path.relative(repoRoot, file)} contains a raw NUL byte at offset ${at}`,
        "git treats a file containing one as binary and stops producing reviewable diffs for it",
        "write it as the escape \\u0000 instead, as lib/text-hash.ts does",
      );
    }
  }
}

// Rule 12 — every scratch database a `.db.test.ts` creates is named uniquely
// per RUN, and stamped with the instant it was made.
//
// Fixed names are what issue #166 opens with: a suite that bootstraps
// `ksor_idle_test` and drops it `WITH (FORCE)` terminates the connections of
// any OTHER run using that name — a second `pnpm test:db` on the same cluster,
// a CI matrix job, an agent running the tier while a person does. It surfaces
// as a missing table or a row count short, which reads as flakiness, and the
// natural response to flakiness is to re-run and stop believing the tier.
//
// The stamp is not decoration. Postgres records no creation time for a
// database, so without one in the name `scripts/db-reaper.ts` cannot tell a
// database an interrupted run leaked from one a CONCURRENT run made seconds
// ago — and unique names with no reaper only trade a visible failure for an
// invisible one.
//
// Checked as TEXT rather than by tracing a declaration, and deliberately: the
// alternative was a shared `scratchDb()` helper, which the next suite can
// simply not call, with nothing going red. This fails on the file that wrote
// the name.
{
  const dbTests = [];
  const walkTests = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkTests(full);
      else if (entry.name.endsWith(".db.test.ts")) dbTests.push(full);
    }
  };
  // Both roots the db tier collects from (vitest.db.config.ts).
  for (const root of ["packages", "scripts"]) {
    const dir = path.join(repoRoot, root);
    if (existsSync(dir)) walkTests(dir);
  }

  const WHY =
    "a fixed or unstamped scratch name lets two runs on one cluster drop each other's database mid-test (#166), and leaves the reaper unable to tell a leak from a live run's database";
  const FIX =
    'name it `ksor_<slug>_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}` — see any .db.test.ts';

  for (const file of dbTests) {
    const rel = path.relative(repoRoot, file).replaceAll("\\", "/");
    // Comments are stripped first: a doc comment that QUOTES the shape it is
    // warning about is not a violation, and failing on prose would teach
    // authors to stop writing the prose.
    const text = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");

    // A plain string is never a legitimate scratch name any more. Role names in
    // this tier are `sor_`-prefixed, so `ksor_` in quotes is always this defect.
    for (const match of text.matchAll(/"(ksor_[a-z0-9_]*)"/g)) {
      violate(12, `${rel} names a scratch database with the fixed string "${match[1]}"`, WHY, FIX);
    }

    // …and a name BUILDER — a template literal starting `ksor_`, or a
    // `["ksor", …].join("_")` assembling one from its fields — must carry both
    // halves, and must evaluate to a name the reaper recognises. A join that
    // attempts NEITHER half is not read as a builder: the reaper's own suite
    // assembles a fixture that way on purpose, a name from before this grammar
    // that the reaper must leave alone, and there is no way to write "not
    // ours" in a grammar whose whole point is to be recognisable.
    const builders = [
      ...text.matchAll(/`ksor_[^`]*`/g),
      ...[...text.matchAll(/\[\s*"ksor"[^\]]*\]\s*\.join\(\s*"_"\s*\)/g)].filter(
        (match) => match[0].includes("Date.now()") || match[0].includes("randomBytes("),
      ),
    ].map((match) => match[0]);
    for (const literal of builders) {
      const missing = [];
      if (!literal.includes("Date.now()") || !literal.includes(".toString(36)")) {
        missing.push("the run stamp");
      }
      if (!literal.includes("randomBytes(")) missing.push("the random suffix");
      if (missing.length > 0) {
        violate(12, `${rel} builds ${literal} without ${missing.join(" or ")}`, WHY, FIX);
        continue;
      }
      // Both halves are present as TEXT. That is not the same as minting a
      // name the reaper will drop — `randomBytes(2)` passes the line above and
      // yields four hex characters where the grammar wants six — so the
      // suite's own expression is evaluated into the name it will make, and
      // THAT is handed to the parser the reaper uses. This used to run on a
      // literal the guard wrote for itself, which proved only that the guard
      // agreed with the guard.
      const sample = sampleScratchName(literal);
      if (sample === null || parseScratchName(sample) === null) {
        violate(
          12,
          `${rel} builds ${literal}, which evaluates to ${sample ?? "nothing this rule can read"} — a name scripts/db-reaper.ts would not recognise as a scratch database`,
          "the reaper only drops names it can parse, so a name it disagrees with leaks forever, and a grammar the two sides read differently is how that happens",
          FIX,
        );
      }
    }
  }
}

// Rule 13 — every decision recorded in docs/decisions.md has exactly one line
// in AGENTS.md, and the other way round, in number order. AGENTS.md is read at
// the start of every session and the record is read on demand, so a decision
// missing from the first is one no agent knows it is breaking.
{
  const numbersIn = (rel, pattern) => {
    const file = path.join(repoRoot, rel);
    if (!existsSync(file)) return [];
    return [...readFileSync(file, "utf8").matchAll(pattern)].map((m) => Number(m[1]));
  };
  const RECORD = "docs/decisions.md";
  const headings = numbersIn(RECORD, /^## (\d+)\. /gm);
  const lines = numbersIn("AGENTS.md", /^- \*\*(\d+)\.\*\* /gm);

  const WHY =
    "an agent loads AGENTS.md and not the record, so a decision without its line is broken unknowingly, and a line without its entry is a rule nobody can look up";
  const FIX = `write the decision in ${RECORD} as "## <number>. <title>" and the rule it sets in AGENTS.md → Decisions as "- **<number>.** <rule>"`;

  const times = (list, n) => list.filter((x) => x === n).length;
  for (const n of new Set([...headings, ...lines])) {
    const [recorded, listed] = [times(headings, n), times(lines, n)];
    if (recorded === 1 && listed === 1) continue;
    violate(
      13,
      `decision ${n} has ${recorded} heading(s) in ${RECORD} and ${listed} line(s) in AGENTS.md`,
      WHY,
      FIX,
    );
  }
  for (const [rel, list] of [
    [RECORD, headings],
    ["AGENTS.md", lines],
  ]) {
    if (list.every((n, i) => i === 0 || n >= list[i - 1])) continue;
    violate(
      13,
      `${rel} lists the decisions out of order: ${list.join(", ")}`,
      "both files are read by number, and a reader who passes the place stops looking",
      "put the entries in ascending order",
    );
  }
}

if (violations.length > 0) {
  console.error(`guard: ${violations.length} invariant violation(s):\n`);
  for (const v of violations) console.error(`  ${v}\n`);
  process.exit(1);
}
console.log("guard: ok (13 rules)");
