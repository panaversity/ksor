/**
 * `ksor migrate --write-site` against a site its owner has worked on: their
 * changes stay, ksor's arrive, and where the two meet a person is asked.
 *
 * The old version is served by a registry in this process, so the real path is
 * walked — npm fetches it, tar unpacks it — with no network.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { emittedName, stampedText } from "./init/materialize.js";

const CLI = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const SITE = fileURLToPath(new URL("../templates/scaffold/system/site", import.meta.url));
const OLD = "0.0.1";
/** A later release, which changed only AGENTS.md. */
const LATER = "0.0.2";
/** One that already brought every file, so what is missing since was deleted. */
const RECENT = "0.0.76";
const NOW = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** One extension nobody thought to list was one file no upgrade ever brought. */
const NEW_FILES = [
  "app/api/me/route.server.ts",
  "app/auth/callback/route.server.ts",
  "app/auth/login/route.server.ts",
  "app/auth/logout/route.server.ts",
  "app/not-found.tsx",
  "lib/server/handlers.ts",
  "lib/sim-page.ts",
  "lib/site-env.mjs",
  "lib/site-env.d.mts",
  "components/diagram.tsx",
  "preview.mjs",
];

const PROGRESS = "components/ui/progress.tsx";
const CSS = "app/global.css";

let work: string;
let registry: Server;
let registryUrl = "";
let n = 0;

const TEMPLATE = path.join(SITE, "../..");
/** Shipped by the old release: these as they are now, except where one is named below. */
const OLD_OUTSIDE = [
  "CLAUDE.md",
  "AGENTS.md",
  "README.md",
  "vercel.json",
  ".gitattributes",
  "Dockerfile",
  "dockerignore",
  "package.json",
  ".agents/skills/intake-interview/SKILL.md",
  ".agents/skills/format-checker/SKILL.md",
  ".github/workflows/validate.yml",
  ".github/dependabot.yml",
];

const ours = (rel: string): string => readFileSync(path.join(SITE, rel), "utf8");
const put = (root: string, rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const manifest = (edit: (m: Record<string, Record<string, string>>) => void): string => {
  const m = JSON.parse(ours("package.json")) as Record<string, Record<string, string>>;
  edit(m);
  return `${JSON.stringify(m, null, 2)}\n`;
};

/** The old release's site: today's, with a few files as they "used to be". */
function oldSite(dir: string): void {
  cpSync(SITE, dir, { recursive: true, filter: (from) => !from.includes("node_modules") });
  put(dir, "lib/order-rule.ts", "// the old rule\n");
  put(dir, "lib/table-rule.ts", `// old first line\n${ours("lib/table-rule.ts")}`);
  put(dir, "lib/identity.ts", "// the old identity\n");
  put(dir, "lib/people-rule.ts", "// the old people rule\n");
  put(dir, "lib/reading-time.ts", "// the old reading time\n");
  put(dir, "lib/gone.ts", "// ksor used to ship this\n");
  put(dir, "lib/session-hint.ts", "// the old hint\n");
  put(dir, "lib/footnote-rule.ts", `// old\n${ours("lib/footnote-rule.ts")}// old last line\n`);
  put(dir, CSS, `${ours(CSS).slice(0, ours(CSS).lastIndexOf("/*")).trimEnd()}\n`);
  put(dir, PROGRESS, ours(PROGRESS).replace("      value={value}\n", ""));
  for (const added of NEW_FILES) rmSync(path.join(dir, added));
  put(
    dir,
    "package.json",
    manifest((m) => {
      m["dependencies"]!["next"] = "16.0.0";
      m["dependencies"]!["zod"] = "4.0.0";
    }),
  );
}

/** The old release's files outside the site: two the same as today's, the rest older, one retired. */
function oldOutside(dir: string): void {
  for (const rel of OLD_OUTSIDE) {
    const now = readFileSync(path.join(TEMPLATE, rel), "utf8");
    put(dir, rel, OLDER[rel]?.(now) ?? `# how ${rel} used to begin\n${now}`);
  }
  put(dir, ".agents/skills/make-slides/SKILL.md", "# a skill ksor used to ship\n");
}
const OLDER: Readonly<Record<string, (now: string) => string>> = {
  "CLAUDE.md": (now) => now,
  "package.json": (now) => now.replace(/ *"start": .*\n/, ""),
  ".github/workflows/validate.yml": (now) => `# how it used to begin\n${now}# and\nenv: {}\n`,
  "vercel.json": (now) => now.replace(/"buildCommand": "[^"]*"/, '"buildCommand": "pnpm build"'),
};

/** Those files in a project, as `ksor init` of the old release wrote them there. */
function scaffolded(root: string): void {
  const from = path.join(work, "old", "package", "templates", "scaffold");
  for (const rel of OLD_OUTSIDE) {
    const file = path.join(from, rel);
    const stamps = { name: "acme", version: OLD };
    const text = stampedText(file, !rel.includes("/"), stamps, "pnpm");
    put(root, emittedName(rel), text ?? readFileSync(file, "utf8"));
  }
  const policy = path.join(root, ".ksor/governance.yaml");
  const starter = `[human:cfo, ksor-starter/${OLD}]`;
  writeFileSync(policy, readFileSync(policy, "utf8").replace("[human:cfo]", starter));
}
const commitAll = (root: string): void => {
  git(root, "add", "-A");
  git(root, "commit", "-qm", "the project");
};
/** What the update said it left, and why. */
const leftIn = (text: string): string =>
  /ksor changed these too[^\n]*\n((?: {4}.*\n)+)/.exec(text)?.[1] ?? "";

const git = (root: string, ...args: string[]): void => {
  const me = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const r = spawnSync("git", [...me, ...args], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
};

/** A project on the old release, with whatever its owner did to the site since. */
function project(edit: (site: string) => void, scaffolded: string | null = OLD): string {
  const root = path.join(work, `p${(n += 1)}`);
  const site = path.join(root, "system", "site");
  mkdirSync(site, { recursive: true });
  oldSite(site);
  if (scaffolded === null) rmSync(path.join(site, "lib/rules-version.ts"));
  else {
    const file = "lib/rules-version.ts";
    put(site, file, ours(file).replaceAll("KSOR-STAMP-VERSION", scaffolded));
  }
  edit(site);
  put(
    root,
    "instance.md",
    `---\nformat: 2\nname: acme\ntitle: Acme\ndescription: The acme record.\n${
      scaffolded === null
        ? ""
        : `toolchain:\n  requires: ">=${scaffolded}"\n  scaffolded: "${scaffolded}"\n`
    }---\n\nAnswer from the record.\n`,
  );
  put(
    root,
    ".ksor/governance.yaml",
    'version: "0.1"\napproval_authorities:\n  - actors: [human:cfo]\ntakedown_authorities:\n  actors: [human:ciso]\n',
  );
  put(root, "knowledge/.keep", "");
  put(root, "pnpm-workspace.yaml", "packages: []\n");
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "start");
  return root;
}

function migrate(root: string, ...args: string[]): Promise<{ code: number | null; text: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [CLI, "migrate", "--write-site", "--actor", "human:owner", ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          npm_config_registry: registryUrl,
          npm_config_cache: path.join(work, "npm-cache"),
          npm_config_fetch_retries: "0",
        },
      },
    );
    let text = "";
    child.stdout.on("data", (d: Buffer) => (text += d.toString()));
    child.stderr.on("data", (d: Buffer) => (text += d.toString()));
    child.on("close", (code) => resolve({ code, text }));
  });
}

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), "ksor-site-update-"));
  const pkg = path.join(work, "old", "package");
  oldSite(path.join(pkg, "templates", "scaffold", "system", "site"));
  oldOutside(path.join(pkg, "templates", "scaffold"));
  const later = path.join(work, "later", "package");
  cpSync(pkg, later, { recursive: true });
  put(later, "templates/scaffold/AGENTS.md", "# AGENTS.md of the later release\n");
  const recent = path.join(work, "recent", "package");
  cpSync(pkg, recent, { recursive: true });
  const tarballs = new Map<string, Buffer>();
  for (const [version, dir] of [
    [OLD, pkg],
    [LATER, later],
    [RECENT, recent],
  ] as const) {
    put(dir, "package.json", JSON.stringify({ name: "@panaversity/ksor", version }));
    const packed = spawnSync("tar", ["-czf", "p.tgz", "package"], { cwd: path.dirname(dir) });
    expect(packed.status, String(packed.stderr)).toBe(0);
    tarballs.set(version, readFileSync(path.join(dir, "../p.tgz")));
  }
  registry = createServer((req, res) => {
    const asked = /([\d.]+)\.tgz$/.exec(req.url ?? "")?.[1];
    if (asked !== undefined) {
      res.end(tarballs.get(asked));
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        name: "@panaversity/ksor",
        "dist-tags": { latest: OLD },
        versions: Object.fromEntries(
          [...tarballs].map(([version, bytes]) => [
            version,
            {
              name: "@panaversity/ksor",
              version,
              dist: {
                tarball: `${registryUrl}${version}.tgz`,
                integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
              },
            },
          ]),
        ),
      }),
    );
  });
  await new Promise<void>((done) => registry.listen(0, "127.0.0.1", done));
  registryUrl = `http://127.0.0.1:${(registry.address() as AddressInfo).port}/`;
}, 60_000);

afterAll(() => {
  registry?.close();
  if (work !== undefined) rmSync(work, { recursive: true, force: true });
}, 60_000);

describe("updating a site its owner has changed", () => {
  it("keeps a version they raised past ksor's, and says so", async () => {
    const root = project((site) =>
      put(
        site,
        "package.json",
        manifest((m) => {
          m["dependencies"]!["next"] = "99.0.0";
          m["dependencies"]!["zod"] = "4.1.0";
        }),
      ),
    );
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    const { dependencies: deps } = JSON.parse(
      readFileSync(path.join(root, "system/site/package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    const pins = (JSON.parse(ours("package.json")) as { dependencies: Record<string, string> })
      .dependencies;
    expect(deps["next"]).toBe("99.0.0");
    expect(deps["zod"], "an older one of theirs still moves").toBe(pins["zod"]);
    expect(r.text).toMatch(/newer than ksor's[^\n]*\n {4}dependencies\.next: 99\.0\.0 \(ksor/);
    expect(r.text).not.toMatch(/dependencies\.next: 99\.0\.0 ->/);
  });

  // The end of a stylesheet is where an owner adds rules, and where ksor does. Marked,
  // the two share a closing brace, and keeping both does not build (2026-12-23).
  it("puts what they wrote at the end of a file after what ksor added there", async () => {
    const theirs = "\n.theirs {\n  color: red;\n}\n";
    const root = project((site) => {
      put(site, CSS, readFileSync(path.join(site, CSS), "utf8") + theirs);
    });
    const version = path.join(root, "system/site/lib/rules-version.ts");
    const old = readFileSync(version);
    const update = async (): Promise<void> => {
      const r = await migrate(root, "--write");
      expect(r.code, r.text).toBe(0);
      const css = readFileSync(path.join(root, "system/site", CSS), "utf8");
      expect(css).toBe(`${ours(CSS)}${theirs}`);
    };
    await update();
    // Again as after an interruption, where only the version is still to write.
    writeFileSync(version, old);
    commitAll(root);
    await update();
  });

  // Two files a real upgrade listed as merged did not compile, and a third had
  // ksor's other change to it in place, outside the marks (2026-12-23).
  it("asks about what it could not merge well, and gives the steps once, after that", async () => {
    const root = project((site) => {
      put(
        site,
        PROGRESS,
        ours(PROGRESS)
          .replace("      value={value}\n", "")
          .replace("      {...props}\n", "      {...props}\n      value={value}\n"),
      );
      put(
        site,
        "lib/footnote-rule.ts",
        `// theirs\n${ours("lib/footnote-rule.ts")}// old last line\n`,
      );
    });
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("error: ksor-site-conflicts\n2 file(s)");
    expect(r.text).toMatch(/twice[^\n]*\n {4}system\/site\/components\/ui\/progress\.tsx: value\n/);
    expect(r.text).toMatch(/lib\/footnote-rule\.ts \([^\n]*outside the marks/);
    // Said once, and only after what comes first.
    expect(r.text).not.toContain("Next:");
    expect(r.text).toMatch(
      /fix: 1\. [^\n]*<<<<<<< yours[\s\S]*git grep -n '\^<<<<<<< ' -- system\/site\n +2\. keep one [^\n]*progress\.tsx\n +3\. pnpm install\n +4\. \(pnpm -C system\/site typecheck\)[^\n]*\n +5\. ksor build\n/,
    );

    // With the marks still there, there is something to do.
    commitAll(root);
    const again = await migrate(root);
    expect(again.code, again.text).toBe(1);
    expect(again.text).toContain("error: ksor-site-conflicts\n1 file(s)");
    expect(again.text).not.toContain("nothing to migrate");
  });

  it("leaves ksor's sign-in out of a site that has its own, and the page it does not need", async () => {
    const root = project((site) => {
      put(site, "app/auth/login/route.ts", "// their login\n");
      put(site, "lib/session-hint.ts", "// their hint\n");
      put(site, "app/global-not-found.tsx", "// their 404\n");
    });
    const at = (rel: string): string => path.join(root, "system/site", rel);
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    for (const rel of [
      "app/auth/login/route.server.ts",
      "app/api/me/route.server.ts",
      "lib/server/handlers.ts",
    ]) {
      expect(existsSync(at(rel)), rel).toBe(false);
    }
    expect(readFileSync(at("lib/session-hint.ts"), "utf8")).toBe("// their hint\n");
    expect(existsSync(at("app/not-found.tsx"))).toBe(false);
    // next.config.mjs reads this one, whoever signs readers in.
    expect(existsSync(at("lib/site-env.mjs"))).toBe(true);
    expect(r.text).toMatch(
      /left out, because [^\n]*own sign-in \(app\/auth\/login\/route\.ts\):\n(?: {4}.*\n)* {4}system\/site\/lib\/server\/handlers\.ts\n/,
    );
    expect(r.text).toMatch(
      /left out, because you have app\/global-not-found\.tsx:\n {4}system\/site\/app\/not-found\.tsx\n/,
    );
  });

  it("says which carried pages stop exchanging messages with a site that listens", async () => {
    const site = (listens: boolean): string => {
      const root = project((at) => {
        if (listens) put(at, "components/exam.tsx", 'addEventListener("message", () => {});\n');
      });
      put(root, "knowledge/exam.sim.html", "<script>parent.postMessage({ from: 1 })</script>\n");
      put(root, "knowledge/chart.sim.html", "<p>A chart.</p>\n");
      commitAll(root);
      return root;
    };
    const said = /exchange messages/;
    const listening = site(true);
    const r = await migrate(listening);
    expect(r.text).toMatch(/exchange messages[^\n]*\n {4}knowledge\/exam\.sim\.html\n/);
    expect(r.text).not.toContain("chart.sim.html");
    expect((await migrate(site(false))).text).not.toMatch(said);
    await migrate(listening, "--write");
    commitAll(listening);
    expect((await migrate(listening)).text, "it is news once").not.toMatch(said);
  });

  it("replaces the checker program and keeps what they wrote about it", async () => {
    const root = project(() => undefined);
    scaffolded(root);
    const program = ".agents/skills/format-checker/check.mjs";
    const page = ".agents/skills/format-checker/SKILL.md";
    put(root, program, "// an older checker\n");
    put(root, program.replace(".agents", ".claude"), "// an older checker\n");
    put(root, page, "# our own words about the checker\n");
    commitAll(root);
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    const read = (rel: string): string => readFileSync(path.join(root, rel), "utf8");
    expect(read(program)).toBe(readFileSync(path.join(TEMPLATE, program), "utf8"));
    expect(read(page)).toBe("# our own words about the checker\n");
    expect(leftIn(r.text)).toContain(`    ${page} (you changed it)\n`);
    // Both copies of the program, by name: only the long diff above said so.
    const outside = /updated outside the site[^\n]*\n((?: {4}.*\n)+)/.exec(r.text)?.[1];
    for (const tree of [".agents", ".claude"]) {
      expect(outside).toContain(
        `    ${tree}/skills/format-checker/check.mjs (built from ksor's rules, and always replaced)\n`,
      );
    }
    commitAll(root);
    expect((await migrate(root, "--write")).text).toContain("nothing to migrate");
  });

  it("keeps their work, brings ksor's, and marks only what both changed", async () => {
    const root = project((site) => {
      put(site, "app/globals-of-ours.css", "/* theirs */\n");
      put(site, "lib/embed-rule.ts", "// theirs, and ksor did not touch this file\n");
      put(
        site,
        "lib/table-rule.ts",
        `${readFileSync(path.join(site, "lib/table-rule.ts"), "utf8")}// theirs\n`,
      );
      put(site, "lib/identity.ts", "// their identity\n");
      // An earlier `migrate` never offered it, so it was never in this project.
      rmSync(path.join(site, "lib/reading-time.ts"));
      put(
        site,
        "package.json",
        manifest((m) => {
          m["dependencies"]!["next"] = "16.0.0";
          m["dependencies"]!["zod"] = "4.1.0";
          m["dependencies"]!["react"] = "18.0.0";
          m["dependencies"]!["theirs"] = "1.0.0";
        }),
      );
    });
    rmSync(path.join(root, "system/site/lib/people-rule.ts"));
    rmSync(path.join(root, "system/site/lib/session-hint.ts"));
    git(root, "commit", "-qam", "we do not need these two");
    const at = (rel: string): string => readFileSync(path.join(root, "system/site", rel), "utf8");

    const shown = await migrate(root);
    expect(shown.code, shown.text).toBe(0);
    expect(at("lib/order-rule.ts"), "a dry run writes nothing").toBe("// the old rule\n");

    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("error: ksor-site-conflicts\n1 file(s)");
    expect(at("lib/order-rule.ts"), "untouched by them: updated").toBe(ours("lib/order-rule.ts"));
    expect(at("lib/embed-rule.ts"), "untouched by ksor: theirs").toContain("// theirs, and ksor");
    expect(at("lib/table-rule.ts"), "both, apart: merged").toBe(
      `${ours("lib/table-rule.ts")}// theirs\n`,
    );
    expect(at("lib/identity.ts"), "both, together: marked").toMatch(
      new RegExp(`^<<<<<<< yours\\n// their identity\\n=======[\\s\\S]*>>>>>>> ksor ${NOW}`),
    );
    for (const added of NEW_FILES) {
      expect(existsSync(path.join(root, "system/site", added)), `new in ksor: ${added}`).toBe(true);
    }
    expect(at("lib/site-env.mjs")).toBe(ours("lib/site-env.mjs"));
    expect(existsSync(path.join(root, "system/site/lib/people-rule.ts")), "deleted stays so").toBe(
      false,
    );
    expect(at("lib/reading-time.ts"), "missing, and never deleted by them: added").toBe(
      ours("lib/reading-time.ts"),
    );
    expect(r.text).toMatch(/you deleted it[^\n]*\n +system\/site\/lib\/people-rule\.ts/);
    // A file they moved is one they deleted, and ksor's change to each is theirs to make.
    for (const gone of ["people-rule", "session-hint"]) {
      expect(r.text).toContain(
        `    npm diff --diff=@panaversity/ksor@${OLD} --diff=@panaversity/ksor@${NOW} ` +
          `"templates/scaffold/system/site/lib/${gone}.ts"\n`,
      );
    }
    expect(existsSync(path.join(root, "system/site/lib/gone.ts")), "untouched by them").toBe(false);
    expect(r.text).toMatch(/removed: [^\n]*\n +system\/site\/lib\/gone\.ts/);

    const deps = (JSON.parse(at("package.json")) as { dependencies: Record<string, string> })
      .dependencies;
    const pins = (JSON.parse(ours("package.json")) as { dependencies: Record<string, string> })
      .dependencies;
    expect(deps["next"], "a pin ksor moved").toBe(pins["next"]);
    expect(deps["react"], "a pin they moved and ksor did not").toBe("18.0.0");
    expect(deps["theirs"]).toBe("1.0.0");
    expect(r.text).toContain(`dependencies.zod: 4.1.0 -> ${pins["zod"]}`);

    put(root, "system/site/lib/identity.ts", "// settled\n");
    const again = await migrate(root);
    expect(again.text, "the next update starts from this version").toContain("nothing to migrate");
  });

  it("keeps a file ksor no longer ships when they changed it, or git has no copy", async () => {
    const root = project((site) => put(site, "lib/gone.ts", "// the old file, and theirs\n"));
    const gone = path.join(root, "system/site/lib/gone.ts");
    const changed = await migrate(root, "--write");
    expect(changed.code, changed.text).toBe(0);
    expect(readFileSync(gone, "utf8")).toBe("// the old file, and theirs\n");
    expect(changed.text).toMatch(/and kept because[^\n]*\n +system\/site\/lib\/gone\.ts/);

    const untracked = project(() => undefined);
    git(untracked, "rm", "-q", "--cached", "system/site/lib/gone.ts");
    put(untracked, ".gitignore", "gone.ts\n");
    git(untracked, "add", "-A");
    git(untracked, "commit", "-qm", "we ignore this one");
    const r = await migrate(untracked, "--write");
    expect(r.code, r.text).toBe(0);
    expect(existsSync(path.join(untracked, "system/site/lib/gone.ts"))).toBe(true);
  });

  it("removes an unchanged one from a CRLF checkout too, and shows it first", async () => {
    const root = project((site) =>
      put(
        site,
        "lib/gone.ts",
        readFileSync(path.join(site, "lib/gone.ts"), "utf8").replaceAll("\n", "\r\n"),
      ),
    );
    const gone = path.join(root, "system/site/lib/gone.ts");
    expect((await migrate(root)).text).toContain("system/site/lib/gone.ts");
    expect(existsSync(gone), "a dry run removes nothing").toBe(true);
    await migrate(root, "--write");
    expect(existsSync(gone)).toBe(false);
  });

  it("gives the project a start script, spelled as its own dev script is, once", async () => {
    const root = project(() => undefined);
    const scripts = { dev: "npm --prefix system/site run dev", theirs: "echo" };
    put(root, "package.json", `${JSON.stringify({ name: "x", scripts }, null, 2)}\n`);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "manifest");
    await migrate(root, "--write");
    const after = (): Record<string, string> =>
      (
        JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
          scripts: Record<string, string>;
        }
      ).scripts;
    expect(after()).toEqual({
      ...scripts,
      preview: "node system/site/preview.mjs",
      start: "npm --prefix system/site run start",
    });
    put(root, "package.json", `${JSON.stringify({ name: "x", scripts }, null, 2)}\n`);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "we do not want it");
    await migrate(root, "--write");
    expect(after(), "taken out by them, so it stays out").toEqual(scripts);
  });

  // An owner who came from 0.0.41 found eleven kinds of file still old, by
  // comparing with a new project: the tool had named none of them (2026-12-23).
  it("names what else ksor changed, and adds only what is safe and was never there", async () => {
    const root = project(() => undefined);
    oldOutside(root);
    rmSync(path.join(root, "vercel.json"));
    put(root, ".mcp.json", "{}\n");
    put(root, "AGENTS.md", "# ours\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "the rest of the project");
    const read = (rel: string): string => readFileSync(path.join(root, rel), "utf8");

    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    const named = leftIn(r.text);
    expect(named, r.text).toContain("    AGENTS.md (you changed it)\n");
    expect(named).toContain("    vercel.json (you have none)\n");
    // It would start publishing, so it is the owner's to add.
    expect(named).toContain("    .github/workflows/publish.yml (you have none)\n");
    expect(named).toContain("    .mcp.json (you changed it)\n");
    for (const quiet of ["CLAUDE.md", "knowledge/", "instance.md", "package.json", "lock."]) {
      expect(named, quiet).not.toContain(quiet);
    }
    expect(r.text).toContain("docs/upgrading.md");
    expect(r.text).toMatch(/no longer part of ksor[\s\S]*\.agents\/skills\/make-slides\/SKILL\.md/);

    // None of them is touched, and what only sits there until it is used arrives.
    expect(read(".agents/skills/make-slides/SKILL.md")).toBe("# a skill ksor used to ship\n");
    expect(read("AGENTS.md")).toBe("# ours\n");
    expect(existsSync(path.join(root, ".github/workflows/publish.yml"))).toBe(false);
    for (const rel of [".ksor/people.yaml", ".gemini/settings.json"]) {
      expect(read(rel), rel).toBe(readFileSync(path.join(TEMPLATE, rel), "utf8"));
      expect(named).not.toContain(rel);
    }
  });

  it("takes the new version of a file they never changed, written for their project", async () => {
    const root = project(() => undefined);
    scaffolded(root);
    const agents = path.join(root, "AGENTS.md");
    writeFileSync(agents, readFileSync(agents, "utf8").replaceAll("\n", "\r\n"));
    commitAll(root);
    const read = (rel: string): string => readFileSync(path.join(root, rel), "utf8");
    /** As `ksor init` writes it today, but for the approver this project's samples have. */
    const today = (rel: string): string => {
      const file = path.join(TEMPLATE, rel);
      const stamps = { name: "acme", version: NOW };
      return (stampedText(file, true, stamps, "pnpm") ?? readFileSync(file, "utf8")).replaceAll(
        `ksor-starter/${NOW}`,
        `ksor-starter/${OLD}`,
      );
    };

    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    const said = /updated outside the site[^\n]*\n((?: {4}.*\n)+)/.exec(r.text)?.[1] ?? "";
    const taken = [
      "README.md",
      "vercel.json",
      ".gitattributes",
      "Dockerfile",
      "dockerignore",
      ".agents/skills/intake-interview/SKILL.md",
      // Only a comment in it is new, so it does what it did.
      ".github/dependabot.yml",
    ];
    for (const rel of taken) {
      expect(said, r.text).toContain(`    ${emittedName(rel)}\n`);
      expect(read(emittedName(rel)), rel).toBe(today(rel));
    }
    expect(said).toContain("    AGENTS.md\n");
    expect(read("AGENTS.md"), "its line endings stay").toBe(
      today("AGENTS.md").replaceAll("\n", "\r\n"),
    );
    expect(read("README.md")).toMatch(/^# acme\n/);
    // The approver a fresh project names is not one this policy knows.
    expect(read("README.md")).toContain(`ksor-starter/${OLD}`);
    expect(read("README.md")).not.toContain(`ksor-starter/${NOW}`);
    // This one would start to run by itself.
    const workflow = ".github/workflows/validate.yml";
    expect(leftIn(r.text)).toContain(`    ${workflow} (yours is unchanged, but GitHub`);
    expect(read(workflow)).toMatch(/^# how it used to begin/);

    commitAll(root);
    const again = await migrate(root, "--write");
    expect(again.code, again.text).toBe(0);
    expect(again.text).toContain("nothing to migrate");
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    expect(status.stdout).toBe("");
  });

  it("leaves what they changed, and what is not safe to take, each with the reason", async () => {
    const root = project(() => undefined);
    scaffolded(root);
    const file = (rel: string): string => path.join(root, rel);
    const add = (rel: string, text: string): void =>
      writeFileSync(file(rel), `${readFileSync(file(rel), "utf8")}${text}`);
    add("AGENTS.md", "Ask Sara first.\n");
    add("Dockerfile", "RUN true\n");
    writeFileSync(
      file(".gitattributes"),
      readFileSync(file(".gitattributes"), "utf8").replaceAll("\n", "\r\n"),
    );
    // A vercel.json nobody changed runs the project's own build script.
    const build = "ksor build && node my-step.mjs && pnpm -C system/site build";
    const own = JSON.parse(readFileSync(file("package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    own.scripts["build"] = build;
    writeFileSync(file("package.json"), JSON.stringify(own, null, 2));
    // One link out of the project's own files.
    put(root, "docs/readme.md", readFileSync(file("README.md"), "utf8"));
    rmSync(file("README.md"));
    symlinkSync("docs/readme.md", file("README.md"));
    commitAll(root);
    const kept = ["AGENTS.md", "Dockerfile", ".dockerignore", ".gitattributes", "vercel.json"];
    const before = new Map([...kept, "docs/readme.md"].map((f) => [f, readFileSync(file(f))]));

    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    const left = leftIn(r.text);
    expect(left, r.text).toContain("    AGENTS.md (you changed it)\n");
    expect(left).toContain("    Dockerfile (you changed it)\n");
    expect(left).toContain("    .dockerignore (yours is unchanged, but it goes with Dockerfile");
    expect(left).toMatch(/\.gitattributes \(yours is unchanged, but [^\n]*Windows/);
    expect(left).toMatch(/vercel\.json \(yours is unchanged, but [^\n]*own `build` script/);
    expect(left).toContain("    README.md (yours is a link to another file)\n");
    for (const [rel, text] of before) expect(readFileSync(file(rel)), rel).toEqual(text);
    // Vercel would stop at the old command, so the new one is given.
    const command = `"pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build"`;
    expect(r.text).toMatch(/vercel\.json: "pnpm build" stops on Vercel/);
    expect(r.text).toContain(command);
    // Said again on a project with nothing left to update, until it is done.
    commitAll(root);
    expect((await migrate(root)).text).toContain(command);
  });

  it("takes a file an earlier upgrade left at the version the project began with", async () => {
    const at = (version: string): string => {
      const root = project((site) => {
        const file = path.join(site, "lib/rules-version.ts");
        writeFileSync(file, readFileSync(file, "utf8").replaceAll(OLD, LATER));
      });
      scaffolded(root);
      const instance = path.join(root, "instance.md");
      writeFileSync(instance, readFileSync(instance, "utf8").replaceAll(OLD, version));
      commitAll(root);
      return root;
    };
    const root = at(OLD);
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(readFileSync(path.join(root, "AGENTS.md"), "utf8")).not.toMatch(/^# how /);

    // Without that version nobody can tell, so it is left, and that is said.
    const unknown = at("0.0.1-dev");
    const told = await migrate(unknown, "--write");
    expect(told.code, told.text).toBe(0);
    expect(told.text).toContain("ksor 0.0.1-dev, which this project began with, could not be");
    expect(leftIn(told.text)).toContain("    AGENTS.md (you changed it)\n");
    expect(readFileSync(path.join(unknown, "AGENTS.md"), "utf8")).toMatch(/^# how /);
  });

  it("does not bring back a file the owner deleted", async () => {
    const root = project(() => undefined);
    put(root, ".ksor/people.yaml", 'version: "0.1"\npeople: {}\n');
    git(root, "add", "-A");
    git(root, "commit", "-qm", "names");
    rmSync(path.join(root, ".ksor/people.yaml"));
    git(root, "commit", "-qam", "no names");
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(existsSync(path.join(root, ".ksor/people.yaml"))).toBe(false);
    expect(r.text).toContain("    .ksor/people.yaml (you have none)\n");
  });

  it("gives the root package.json what the new site needs, and keeps what the owner chose", async () => {
    const scripts = { build: "ksor build && npm --prefix system/site run build" };
    // As `ksor init` writes that file for npm.
    const npm = project((site) => {
      const text = readFileSync(path.join(site, PROGRESS), "utf8");
      put(site, PROGRESS, text.replace("pnpm dlx", "npx"));
    });
    rmSync(path.join(npm, "pnpm-workspace.yaml"));
    put(npm, ".npmrc", "ignore-scripts=true\n");
    put(npm, "package.json", `${JSON.stringify({ name: "acme", scripts }, null, 2)}\n`);
    git(npm, "add", "-A");
    git(npm, "commit", "-qm", "npm");
    const at = (root: string): Record<string, Record<string, string>> =>
      JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

    const r = await migrate(npm, "--write");
    expect(r.code, r.text).toBe(0);
    expect(at(npm)["scripts"]).toEqual({ ...scripts, preview: "node system/site/preview.mjs" });
    expect(at(npm)["overrides"]).toEqual({ "mdast-util-to-markdown": "2.1.2" });
    expect(r.text).toContain("    added the script preview: node system/site/preview.mjs\n");
    expect(r.text).toContain("    added the override mdast-util-to-markdown: 2.1.2\n");
    // The site build stops at a missing package without the first of these.
    expect(r.text).toContain(
      "Next:\n" +
        "  1. delete node_modules, system/site/node_modules and package-lock.json, then npm install\n" +
        "  2. npm run build\n",
    );

    // pnpm holds that version in its lockfile, and a script of theirs stays theirs.
    const pnpm = project(() => undefined);
    const own = { name: "acme", scripts: { preview: "their-server" } };
    put(pnpm, "package.json", `${JSON.stringify(own, null, 2)}\n`);
    git(pnpm, "add", "-A");
    git(pnpm, "commit", "-qm", "pnpm");
    expect((await migrate(pnpm, "--write")).text).toContain("Next:\n  1. pnpm install\n");
    expect(at(pnpm)).toEqual(own);
  });

  it("does not write over uncommitted work", async () => {
    const root = project((site) => put(site, "lib/embed-rule.ts", "// committed\n"));
    put(root, "system/site/lib/embed-rule.ts", "// not committed\n");
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("error: ksor-site-uncommitted");
    expect(readFileSync(path.join(root, "system/site/lib/order-rule.ts"), "utf8")).toBe(
      "// the old rule\n",
    );

    // Not where whole files are written either, because nothing says which version it was.
    const unknown = project(() => undefined, null);
    put(unknown, "system/site/lib/order-rule.ts", "// not committed\n");
    const stopped = await migrate(unknown, "--write");
    expect(stopped.code, stopped.text).toBe(1);
    expect(stopped.text).toContain("error: ksor-site-uncommitted");
    rmSync(path.join(unknown, ".git"), { recursive: true });
    const nowhere = await migrate(unknown, "--write");
    expect(nowhere.code, nowhere.text).toBe(1);
    expect(nowhere.text).toContain("put the project in git");

    const outside = project(() => undefined);
    put(outside, "README.md", "# committed\n");
    commitAll(outside);
    scaffolded(outside);
    const refused = await migrate(outside, "--write");
    expect(refused.code, refused.text).toBe(1);
    expect(refused.text).toContain("error: ksor-site-uncommitted");
    expect(refused.text).toContain("README.md");
  });

  it("keeps a CRLF checkout CRLF", async () => {
    const root = project((site) => put(site, "lib/order-rule.ts", "// the old rule\r\n"));
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(readFileSync(path.join(root, "system/site/lib/order-rule.ts"), "utf8")).toBe(
      ours("lib/order-rule.ts").replaceAll("\n", "\r\n"),
    );
  });

  it("offers the approval guard to a project that has none, and leaves theirs alone", async () => {
    const guard = ".claude/settings.json";
    const shipped = readFileSync(path.join(SITE, "../..", guard), "utf8");
    const bare = project(() => undefined);
    const shown = await migrate(bare);
    expect(shown.text).toContain(`+++ b/${guard}`);
    expect(existsSync(path.join(bare, guard)), "a dry run writes nothing").toBe(false);
    const r = await migrate(bare, "--write");
    expect(r.code, r.text).toBe(0);
    expect(r.text).toMatch(new RegExp(`added:\\n(?: {4}.*\\n)* {4}${guard}\\n`));
    expect(readFileSync(path.join(bare, guard), "utf8")).toBe(shipped);

    // Theirs, with none of ksor's rules in it: not merged, not mentioned.
    const own = project(() => undefined);
    const theirs = '{"permissions":{"allow":["Bash(make *)"]}}';
    put(own, guard, theirs);
    const kept = await migrate(own, "--write");
    expect(kept.code, kept.text).toBe(0);
    expect(kept.text).not.toContain(guard);
    expect(readFileSync(path.join(own, guard), "utf8")).toBe(theirs);
  });

  it("offers it when nothing says which ksor the site came from, and only when absent", async () => {
    const guard = ".claude/settings.json";
    const root = project(() => undefined, null);
    expect((await migrate(root)).text).toContain(`+++ b/${guard}`);
    // From a ksor that already shipped it, its absence is the owner's doing.
    expect((await migrate(root, "--site-from", NOW)).text).not.toContain(guard);
    put(root, guard, "{}");
    expect((await migrate(root)).text).not.toContain(guard);
  });

  it("--site-from names the version when nothing in the project does", async () => {
    const root = project(() => undefined, null);
    const whole = await migrate(root);
    expect(whole.text).toContain("nothing here says which ksor this site came from");
    const r = await migrate(root, "--site-from", OLD);
    expect(r.code, r.text).toBe(0);
    expect(r.text).toContain(`system/site: ksor ${OLD} -> ${NOW}`);
    const bad = await migrate(root, "--site-from", "0.0.1; rm -rf .");
    expect(bad.code, bad.text).toBe(1);
    expect(bad.text).toContain("--site-from is a ksor version");
  });

  // A list of packages that cannot be read was replaced by ksor's, and the report
  // said "your changes and ksor's, merged" (2026-12-23).
  it("never replaces a package.json of the site that it cannot read", async () => {
    const theirs = manifest((m) => {
      m["dependencies"]!["next"] = "16.0.0";
      m["dependencies"]!["theirs"] = "1.0.0";
    });
    const rel = "system/site/package.json";
    // Some editors on Windows write this mark, and npm reads past it.
    const mark = "\uFEFF";
    const marked = project((site) => put(site, "package.json", `${mark}${theirs}`));
    const r = await migrate(marked, "--write");
    expect(r.code, r.text).toBe(0);
    const text = readFileSync(path.join(marked, rel), "utf8");
    expect(text.startsWith(mark)).toBe(true);
    const deps = (JSON.parse(text.slice(1)) as { dependencies: Record<string, string> })
      .dependencies;
    expect(deps["theirs"]).toBe("1.0.0");
    expect(deps["next"]).not.toBe("16.0.0");

    // bun reads a comma before a closing brace. Nothing here can put it back.
    const comma = theirs.replace(/"\n {2}\}/, '",\n  }');
    const root = project((site) => put(site, "package.json", comma));
    const refused = await migrate(root, "--write");
    expect(refused.code, refused.text).toBe(1);
    expect(refused.text).toContain(rel);
    expect(refused.text).toContain("nothing written");
    expect(readFileSync(path.join(root, rel), "utf8")).toBe(comma);
  });

  it("leaves a package.json it has nothing to say to as its owner formatted it", async () => {
    const root = project(() => undefined);
    const text =
      '{\n  "name": "acme",\n  "scripts": { "preview": "theirs" },\n  "files": ["a", "b"]\n}\n';
    put(root, "package.json", text);
    commitAll(root);
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(readFileSync(path.join(root, "package.json"), "utf8")).toBe(text);
    expect(r.text).not.toContain("in your own package.json");
    // And the site's, which nobody here changed, is not said to hold their changes.
    expect(r.text).not.toContain("your changes and ksor's, merged");
  });

  // Stopped half way, an update must be there to run again: the version the site
  // says it is at was written before most of what that version is.
  it("writes the version the site is at after everything else in it", async () => {
    const r = await migrate(
      project(() => undefined),
      "--write",
    );
    expect(r.code, r.text).toBe(0);
    const did = [...r.text.matchAll(/^(?:wrote|rewrote|deleted) (.*)$/gm)].map((m) => m[1]);
    expect(did.length).toBeGreaterThan(10);
    expect(did.at(-1)).toBe("system/site/lib/rules-version.ts");
  });

  it("finds the marks of an earlier update where there is no git", async () => {
    const root = project((site) => put(site, "lib/identity.ts", "// their identity\n"));
    rmSync(path.join(root, ".git"), { recursive: true });
    expect((await migrate(root, "--write")).code).toBe(1);
    const again = await migrate(root, "--write");
    expect(again.code, again.text).toBe(1);
    expect(again.text).toContain("error: ksor-site-conflicts\n1 file(s)");
  });

  it("does not send anybody to look for marks in a file that has none", async () => {
    const root = project((site) =>
      put(
        site,
        PROGRESS,
        ours(PROGRESS)
          .replace("      value={value}\n", "")
          .replace("      {...props}\n", "      {...props}\n      value={value}\n"),
      ),
    );
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("error: ksor-site-conflicts\n1 file(s)");
    expect(r.text).toMatch(/fix: 1\. [^\n]*keep one/);
    expect(r.text).not.toContain("<<<<<<<");
    expect(r.text).not.toContain("changed the same lines");
  });

  // Written through, ksor's text landed in a folder that another project shares
  // and this project's git does not see.
  it("does not write through a link in the site", async () => {
    const shared = path.join(work, "shared.ts");
    writeFileSync(shared, "// the old identity\n");
    const root = project((site) => {
      rmSync(path.join(site, "lib/identity.ts"));
      symlinkSync(shared, path.join(site, "lib/identity.ts"));
    });
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(readFileSync(shared, "utf8")).toBe("// the old identity\n");
    expect(leftIn(r.text)).toContain(
      "    system/site/lib/identity.ts (yours is a link to another file)\n",
    );
  });

  it("does not bring back what they deleted before they merged the last update", async () => {
    // Merged as one commit, that file was never in this history at all.
    const root = project((site) => {
      rmSync(path.join(site, "lib/order-rule.ts"));
      const file = path.join(site, "lib/rules-version.ts");
      writeFileSync(file, readFileSync(file, "utf8").replaceAll(OLD, RECENT));
    });
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(existsSync(path.join(root, "system/site/lib/order-rule.ts"))).toBe(false);
    expect(r.text).toMatch(/you deleted it[^\n]*\n +system\/site\/lib\/order-rule\.ts/);
  });

  it("does not put one file back into a skill folder they deleted", async () => {
    const program = ".agents/skills/add-sources/verify.mjs";
    const root = project(() => undefined);
    expect((await migrate(root)).text).not.toContain(`+++ b/${program}`);
    put(root, ".agents/skills/add-sources/SKILL.md", "# theirs\n");
    commitAll(root);
    expect((await migrate(root)).text).toContain(`+++ b/${program}`);
  });

  it("does not take a Dockerfile that would copy a password into the image", async () => {
    const root = project(() => undefined);
    scaffolded(root);
    put(root, ".npmrc", "//npm.example.com/:_authToken=abc\n");
    commitAll(root);
    const r = await migrate(root, "--write");
    expect(r.code, r.text).toBe(0);
    expect(leftIn(r.text)).toMatch(/ {4}Dockerfile \(yours is unchanged, but [^\n]*\.npmrc/);
    expect(leftIn(r.text)).toMatch(/ {4}\.dockerignore \(yours is unchanged, but [^\n]*\.npmrc/);
    expect(readFileSync(path.join(root, "Dockerfile"), "utf8")).toMatch(/^# how /);
  });

  it("names their scripts that know one refusal of an unapproved change and not the other", async () => {
    const root = project((site) => {
      put(site, "scripts/restamp.mjs", 'if (said.includes("ksor-generated-stale")) {}\n');
    });
    const one = "echo ksor-generated-stale\n";
    put(root, ".github/workflows/approve.yml", `run: ${one}`);
    put(root, ".github/workflows/validate.yml", `ours: ${one}`);
    put(root, "tools/both.sh", `${one}echo ksor-approval-outdated\n`);
    put(root, "node_modules/theirs/index.js", one);
    put(root, "docs/how-we-write.md", one);
    put(root, "tools/approve.mjs", "/**\n * `ksor build` says so (`ksor-generated-stale`).\n */\n");
    put(root, "tools/refresh.sh", "# ksor-generated-stale: approve it first\n");
    put(root, "knowledge/deck.yaml", one);
    commitAll(root);
    const { text } = await migrate(root);
    expect(
      /([^\n]*)\n([^\n]*title alone changed[^\n]*)\n((?: {4}.*\n)+)/.exec(text)?.slice(1),
    ).toEqual([
      "  these of yours look for `ksor-generated-stale` and not for `ksor-approval-outdated`, so they",
      "  stop at a page whose title alone changed. Look for both:",
      "    .github/workflows/approve.yml\n    .github/workflows/validate.yml\n" +
        "    system/site/scripts/restamp.mjs\n",
    ]);
    expect((await migrate(project(() => undefined))).text).not.toContain("title alone changed");
  });

  const canDenyRead = process.platform !== "win32" && process.getuid?.() !== 0;

  it.runIf(canDenyRead)("goes past a folder that it may not read", async () => {
    const root = project(() => undefined);
    put(root, ".gitignore", "pgdata/\n");
    commitAll(root);
    put(root, "pgdata/run.sh", "x\n");
    chmodSync(path.join(root, "pgdata"), 0o000);
    try {
      const { code, text } = await migrate(root);
      expect(code, text).toBe(0);
    } finally {
      chmodSync(path.join(root, "pgdata"), 0o755);
    }
  });

  it("does not warn of a Vercel build that already goes on", async () => {
    const root = project(() => undefined);
    scaffolded(root);
    put(root, "vercel.json", '{ "buildCommand": "pnpm build" }\n');
    const own = (build: string): void => {
      put(root, "package.json", `${JSON.stringify({ name: "x", scripts: { build } }, null, 2)}\n`);
      commitAll(root);
    };
    own("ksor build && pnpm -C system/site build");
    const { text } = await migrate(root);
    expect(text).toContain("stops on Vercel");
    expect(text, "the history is short only from there").toMatch(
      /builds from your Git\s+repository[^.]*\. An upload with Vercel's own command is not\s+affected\./,
    );
    own("ksor build --allow-unverifiable-ledger && pnpm -C system/site build");
    expect((await migrate(root)).text).not.toContain("stops on Vercel");
  });

  it("stops, writing nothing, when the old version cannot be fetched", async () => {
    const root = project(() => undefined);
    const good = registryUrl;
    registryUrl = "http://127.0.0.1:9/";
    try {
      const r = await migrate(root, "--write");
      expect(r.code, r.text).toBe(3);
      expect(r.text).toContain("error: ksor-site-base-unavailable");
      expect(r.text).toMatch(/npm\): \S/);
    } finally {
      registryUrl = good;
    }
    expect(readFileSync(path.join(root, "system/site/lib/order-rule.ts"), "utf8")).toBe(
      "// the old rule\n",
    );
  });
});
