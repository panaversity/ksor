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
/** What sign-in on the website changes in that recipe. */
const signIn = /\n### Sign-in on your own server\n([\s\S]*?)\n### /.exec(page)?.[1] ?? "";

/** The one code block of the recipe that holds this text. */
function block(holding: string, text = recipe): string {
  const found = [...text.matchAll(/```\w*\n([\s\S]*?)```/g)]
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
  readonly restart?: string;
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

function newProject(name: string, manager = name): string {
  const root = path.join(work, name);
  const made = spawnSync(
    process.execPath,
    [path.join(packageRoot, "dist", "cli.mjs"), "init", name],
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

describe("the same recipe when readers sign in on the website", () => {
  const sending = (): string => block("rsync -aR", signIn);

  it("runs the website as a service that comes back, and that only the web server reaches", () => {
    const { site } = (parseYaml(block("build: ./site", signIn)) as Compose).services;
    expect(site).toEqual({ build: "./site", restart: "unless-stopped", env_file: "site.env" });
    const setUp = block("mkdir -p", signIn);
    expect(setUp).toContain("mkdir -p my-record/site\n");
    expect(setUp).toContain("chmod 600 my-record/site.env\n");
  });

  it("changes one line of the Caddyfile, and sends the agent server what it had", () => {
    const lines = (text: string): string[] => text.trim().split("\n");
    const before = lines(block("reverse_proxy").replace(/^\(site\) \{[\s\S]*?\n\}\n/, ""));
    const now = lines(block("reverse_proxy site", signIn));
    expect(now).toHaveLength(before.length);
    const changed = now.filter((line, at) => line !== before[at]);
    // Next.js listens on 3000 when nothing names a port.
    expect(changed).toEqual(["\treverse_proxy site:3000"]);
    expect(before.filter((line, at) => line !== now[at])).toEqual([
      "\timport site /srv/www/public",
    ]);
  });

  it("starts what the project's own `start` starts", () => {
    const site = JSON.parse(
      readFileSync(path.join(packageRoot, "templates/scaffold/system/site/package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    const command = /^CMD (\[.+\])$/m.exec(block("FROM node", signIn))![1]!;
    expect((JSON.parse(command) as string[]).join(" ")).toBe(site.scripts["start"]);
  });

  it.each(["pnpm", "npm"])("sends what its Dockerfile copies, in a new %s project", (manager) => {
    const root = newProject(`${manager}-sign-in`, manager);
    const npm = /\*\*In an npm project\*\*, write `([^`]+)` in place of\s+`([^`]+)`/.exec(signIn)!;
    const line = /^pnpm build && rsync -aR --delete (.+) \$S:my-record\/site\/app\/$/m.exec(
      sending(),
    )![1]!;
    // `pnpm dev` keeps drafts, and pages withdrawn since, in `.next/dev`.
    expect(line).toContain(
      "--exclude node_modules --exclude .next/cache --exclude .next/dev package.json",
    );
    expect(line).toContain(npm[2]);
    const sent = (manager === "npm" ? line.replace(npm[2]!, npm[1]!) : line).split(" ");
    const dockerfile = block(manager === "npm" ? "npm ci" : "FROM node", signIn);
    const copied = [...dockerfile.matchAll(/^ *COPY (app\/.+) \S+$/gm)]
      .flatMap((match) => match[1]!.split(" "))
      .map((file) => file.replace(/^app\//, ""))
      .filter((file) => file !== "");
    expect(copied).toContain("system/site/package.json");
    const missing = copied.filter(
      (file) => !sent.some((s) => s === file || file.startsWith(`${s}/`)),
    );
    expect(missing).toEqual([]);
    const later = new Set(["package-lock.json"]);
    expect(copied.filter((file) => !later.has(file) && !existsSync(path.join(root, file)))).toEqual(
      [],
    );
  });

  it("builds the staff site without sign-in, and sends it before the next build removes it", () => {
    const staff = /^ *(KSOR_AUDIENCE=public,staff .+)$/m.exec(page)![1]!;
    expect(signIn).toContain(`KSOR_SITE_CLIENT_ID= ${staff}\n`);
  });

  it("keeps a copy to go back to, and goes back to the same two folders", () => {
    expect(sending()).toContain("rsync -a --delete agent site before/");
    expect(block("before/agent", signIn)).toContain("before/agent before/site .");
  });

  it("names every folder that can still hold a withdrawn page", () => {
    const after = /\*\*After you withdraw a page[\s\S]*?\n\n/.exec(signIn)![0];
    // The copy, and where the same website stood as files.
    const files = / \$S:(my-record\/www\/\w+)\/$/m.exec(block("rsync -aR"))![1]!;
    for (const folder of ["before/", files]) expect(after).toContain(`\`${folder}\``);
  });

  it("names each setting where the server and `.env.example` name it, and where it comes from", () => {
    const rows = [...signIn.matchAll(/^\| `(KSOR_\w+)`\s*\| (.+?)\s*\|$/gm)];
    expect(rows.map((row) => row[1])).toEqual([
      "KSOR_SITE_CLIENT_ID",
      "KSOR_SITE_CLIENT_SECRET",
      "KSOR_SSO_URL",
      "KSOR_SITE_SESSION_SECRET",
    ]);
    const known = readFileSync(path.join(packageRoot, "templates/scaffold/env.example"), "utf8");
    for (const [, name] of rows) expect(known).toContain(`${name}=`);
  });

  it("gives commands that work in a new terminal", () => {
    const using = [...signIn.matchAll(/```sh\n([\s\S]*?)```/g)]
      .map((match) => match[1]!)
      .filter((text) => text.includes("$S"));
    expect(using.length).toBeGreaterThan(1);
    for (const text of using) expect(text).toMatch(/^ *S=you@records\.example\.com$/m);
  });
});
