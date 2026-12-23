/**
 * "Your own server" in docs/deploying.md is copied line by line onto a real
 * machine, and nothing checked it after the day it was written. Held here: that
 * its files and commands still fit a new project. That Docker and Caddy accept the
 * two files is `scripts/own-server-acceptance.mjs`, in the container job.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(packageRoot, "../..");
const page = readFileSync(path.join(packageRoot, "docs", "deploying.md"), "utf8");
const recipe = /\n## Your own server\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";

/** The one code block of the recipe that holds this text. */
function block(holding: string): string {
  const found = [...recipe.matchAll(/```\w*\n([\s\S]*?)```/g)]
    .map((match) => match[1]!)
    .filter((text) => text.includes(holding));
  expect(found, `code blocks with ${holding}`).toHaveLength(1);
  return found[0]!;
}

interface Service {
  readonly build?: string;
  readonly ports?: readonly string[];
  readonly volumes?: readonly string[];
  readonly env_file?: string;
}
interface Compose {
  readonly services: Readonly<Record<string, Service>>;
  readonly volumes: Readonly<Record<string, null>>;
}
/** `compose.yaml` as step 1 writes it, and with the database added. */
function composeFiles(): readonly Compose[] {
  const first = parseYaml(block("image: caddy:")) as Compose;
  const added = parseYaml(block("image: pgvector/")) as Compose;
  return [
    first,
    {
      services: { ...first.services, ...added.services },
      volumes: { ...first.volumes, ...added.volumes },
    },
  ];
}

const work = mkdtempSync(path.join(tmpdir(), "ksor-own-server-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function newProject(manager: string): string {
  const root = path.join(work, manager);
  const made = spawnSync(
    process.execPath,
    [path.join(packageRoot, "dist", "cli.mjs"), "init", manager],
    {
      cwd: work,
      encoding: "utf8",
      env: { ...process.env, npm_config_user_agent: `${manager}/1.0.0` },
    },
  );
  expect(made.status, made.stderr).toBe(0);
  return root;
}

describe("the recipe for a server of your own", () => {
  it("declares each volume it uses, and opens no port but the web server's", () => {
    for (const { services, volumes } of composeFiles()) {
      const used = Object.values(services).flatMap((service) =>
        (service.volumes ?? []).map((volume) => volume.split(":")[0]!),
      );
      expect(used.filter((name) => !name.startsWith("./")).sort()).toEqual(
        Object.keys(volumes).sort(),
      );
      const open = Object.entries(services).filter(([, service]) =>
        (service.ports ?? []).some((port) => !port.startsWith("127.0.0.1:")),
      );
      expect(open.map(([name]) => name)).toEqual(["web"]);
    }
  });

  it("makes or sends every folder and settings file the compose file names", () => {
    const setUp = block("mkdir -p");
    const services = Object.values(composeFiles()[1]!.services);
    const folders = services
      .flatMap((service) => [service.build, ...(service.volumes ?? [])])
      .filter((source) => source?.startsWith("./"))
      .map((source) => source!.split(":")[0]!.slice(2));
    expect(folders.sort()).toEqual(["agent", "caddy", "www"]);
    for (const folder of ["agent", "www"]) expect(setUp).toContain(`my-record/${folder}`);
    // The Caddyfile travels with `system/server/`, so its folder does too.
    expect(recipe).toContain("`system/server/caddy/Caddyfile`");
    expect(block("rsync -aR")).toContain("rsync -a system/server/ $S:my-record/");
    for (const { env_file } of services)
      if (env_file !== undefined) expect(recipe).toContain(`my-record/${env_file}`);
  });

  it("sends each address of the agent server to it, and the website from its own folder", () => {
    const caddy = block("reverse_proxy");
    const routes = [
      ...readFileSync(path.join(repoRoot, "packages/content-gateway/src/http.ts"), "utf8").matchAll(
        /app\.(?:get|post|all|on)\(\s*"(\/[^"]+)"/g,
      ),
    ].map((match) => match[1]!);
    // `/live` says only that the process runs, which is for the host.
    const outside = [...new Set(routes)].filter((route) => route !== "/live");
    expect(outside).toEqual(expect.arrayContaining(["/mcp", "/ready", "/health"]));
    const matched = /@agent path (.+)/.exec(caddy)![1]!.split(" ");
    const reaches = (route: string): boolean =>
      matched.some((rule) =>
        rule.endsWith("*") ? route.startsWith(rule.slice(0, -1)) : route === rule,
      );
    expect(outside.filter((route) => !reaches(route))).toEqual([]);

    const dockerfile = readFileSync(
      path.join(packageRoot, "templates/scaffold/Dockerfile"),
      "utf8",
    );
    const port = /^ENV PORT=(\d+)$/m.exec(dockerfile)![1]!;
    expect(caddy).toContain(`reverse_proxy @agent agent:${port}\n`);

    const root = /import site (\S+)/.exec(caddy)![1]!;
    const mounted = composeFiles()[0]!.services["web"]!.volumes!.find((v) =>
      v.startsWith("./www:"),
    )!;
    const folder = root.replace(mounted.split(":")[1]!, "my-record/www");
    expect(block("mkdir -p")).toContain(folder);
    expect(block("rsync -aR")).toContain(`system/site/out/ $S:${folder}/`);
  });

  it.each(["pnpm", "npm", "bun"])(
    "sends what the Dockerfile copies, in a new %s project",
    (manager) => {
      const root = newProject(manager);
      const line = /^rsync -aR --delete (.+) \$S:my-record\/agent\/$/m.exec(
        block("rsync -aR"),
      )![1]!;
      const npm = /\*\*In an npm project\*\*, write `([^`]+)` in place of\s+`([^`]+)`/.exec(
        recipe,
      )!;
      const bun = /In a bun project, `([^`]+)`/.exec(recipe)!;
      expect(line).toContain(npm[2]);
      const mine = { pnpm: npm[2]!, npm: npm[1]!, bun: bun[1]! }[manager]!;
      const sent = line.replace(npm[2]!, mine).split(" ");

      // npm and bun write their lock file on the first install.
      const later = new Set(["package-lock.json", "bun.lock"]);
      expect(sent.filter((file) => !later.has(file) && !existsSync(path.join(root, file)))).toEqual(
        [],
      );

      // A `*` marks a file the project may not have: every one that is there is sent.
      const copied = [
        ...readFileSync(path.join(root, "Dockerfile"), "utf8").matchAll(/^COPY (.+) \S+$/gm),
      ]
        .flatMap((match) => match[1]!.split(" "))
        .map((file) => file.replace(/[/*]$/, ""));
      const needed = copied.filter((file) => existsSync(path.join(root, file)));
      expect(needed.length).toBeGreaterThan(2);
      expect(["Dockerfile", ...needed].filter((file) => !sent.includes(file))).toEqual([]);
    },
  );

  it("names scripts and settings that a new project has", () => {
    const root = newProject("scripts");
    const { scripts } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const code = [...recipe.matchAll(/```[\s\S]*?```|`[^`\n]+`/g)]
      .map((match) => match[0])
      .join("\n");
    const run = [...new Set([...code.matchAll(/\bpnpm ([a-z]+)/g)].map((match) => match[1]!))];
    expect(run.sort()).toEqual(["build", "provision", "refresh"]);
    expect(run.filter((name) => scripts[name] === undefined)).toEqual([]);

    const known = readFileSync(path.join(root, ".env.example"), "utf8");
    const written = [...block("KSOR_ALLOWED_HOSTS=").matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1]!);
    expect(written).toHaveLength(5);
    expect(written.filter((name) => !known.includes(`${name}=`))).toEqual([]);
  });
});
