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
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CLI = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const SITE = fileURLToPath(new URL("../templates/scaffold/system/site", import.meta.url));
const OLD = "0.0.1";
const NOW = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** One extension nobody thought to list was one file no upgrade ever brought. */
const NEW_FILES = ["lib/site-env.mjs", "lib/site-env.d.mts", "components/diagram.tsx"];

let work: string;
let registry: Server;
let registryUrl = "";
let n = 0;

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
  put(pkg, "package.json", JSON.stringify({ name: "@panaversity/ksor", version: OLD }));
  const packed = spawnSync("tar", ["-czf", "old.tgz", "package"], { cwd: path.join(work, "old") });
  expect(packed.status, String(packed.stderr)).toBe(0);
  const tarball = readFileSync(path.join(work, "old", "old.tgz"));
  registry = createServer((req, res) => {
    if ((req.url ?? "").endsWith(".tgz")) {
      res.end(tarball);
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        name: "@panaversity/ksor",
        "dist-tags": { latest: OLD },
        versions: {
          [OLD]: {
            name: "@panaversity/ksor",
            version: OLD,
            dist: {
              tarball: `${registryUrl}old.tgz`,
              integrity: `sha512-${createHash("sha512").update(tarball).digest("base64")}`,
            },
          },
        },
      }),
    );
  });
  await new Promise<void>((done) => registry.listen(0, "127.0.0.1", done));
  registryUrl = `http://127.0.0.1:${(registry.address() as AddressInfo).port}/`;
}, 60_000);

afterAll(() => {
  registry?.close();
  if (work !== undefined) rmSync(work, { recursive: true, force: true });
});

describe("updating a site its owner has changed", () => {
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
    git(root, "commit", "-qam", "we do not need this one");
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
    expect(after()).toEqual({ ...scripts, start: "npm --prefix system/site run start" });
    put(root, "package.json", `${JSON.stringify({ name: "x", scripts }, null, 2)}\n`);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "we do not want it");
    await migrate(root, "--write");
    expect(after(), "taken out by them, so it stays out").toEqual(scripts);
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
