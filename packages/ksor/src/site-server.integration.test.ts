/// <reference lib="dom" />
// The page.evaluate callbacks run in the browser; only this file needs DOM types.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { heavyPng } from "./__fixtures__/pictures.js";
import { buildScaffold } from "./e2e-build.js";
import { e2eSkipNote } from "./e2e-gate.js";
import { cleanupLocalKsor, expectLocalKsorResolved, injectLocalKsor } from "./e2e-local-ksor.js";
import { starterApprover } from "./e2e-starter.js";
import { CLIENT_ID, CLIENT_SECRET, type Provider, startProvider } from "./test-provider.js";

// A new project with sign-in on: built, started and used, over HTTP and in a
// real browser (specs/ksor/server-sign-in). The rules of sign-in themselves are
// held by `site-sign-in.integration.test.ts`, which needs no build. This suite
// is for what only a built site can show: what Next.js does around those rules.
//   KSOR_E2E=1 pnpm exec vitest run --config vitest.integration.config.ts packages/ksor/src/site-server.integration.test.ts
const enabled = process.env.KSOR_E2E === "1";
const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));

const SECRET = "a-session-secret-that-is-long-enough";
/** In the same `.env`, and nothing of the site's. */
const NOT_THE_SITES = {
  KSOR_DB_URL: "postgres://canary:canary@db.example/record",
  GEMINI_API_KEY: "canary-provider-key",
};
const PAGE = "public, max-age=0, must-revalidate";
/** In a note to the team, which is not published. */
const NOTE = "zznotagreedzz";
/** A page the record carries, which tries to act as the reader who opened it. */
const ASKS_AS_THE_READER = `<!doctype html><title>Try it</title><output></output><script>
const ask = (at, method) =>
  fetch(at, { method, credentials: "include" }).then((r) => r.status, () => "refused");
Promise.all([ask("/api/me/", "GET"), ask("/auth/logout/", "POST")]).then((answers) => {
  document.querySelector("output").textContent = [self.origin, ...answers].join(" ");
});
</script>
`;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const holding = (dir: string, text: string): string[] =>
  files(dir).filter((file) => readFileSync(file).includes(text));

describe.runIf(enabled)("a site with sign-in on", () => {
  let work: string;
  let project: string;
  let site: string;
  let provider: Provider;
  let port: number;
  let origin: string;
  let running: { readonly child: ChildProcess; readonly log: () => string } | null = null;

  /**
   * What `pnpm start` runs, or `pnpm dev`, until it answers. Without pnpm,
   * because the shell a package manager puts between ends at SIGTERM and does
   * not pass it on.
   */
  async function start(
    env: Record<string, string> = {},
    command: "start" | "dev" = "start",
  ): Promise<() => string> {
    const script = ["next-no-telemetry.mjs", command, "-H", "127.0.0.1", "-p", String(port)];
    const child = spawn(process.execPath, script, {
      cwd: site,
      // The test runner's own value would have the preview take itself for a build.
      env: { ...process.env, NODE_ENV: undefined, KSOR_SITE_ORIGIN: origin, ...env },
    });
    let log = "";
    child.stdout.on("data", (chunk) => (log += String(chunk)));
    child.stderr.on("data", (chunk) => (log += String(chunk)));
    running = { child, log: () => log };
    for (let tries = 0; tries < 300; tries += 1) {
      if (child.exitCode !== null) break;
      if (
        await fetch(`${origin}/`).then(
          (r) => r.ok,
          () => false,
        )
      )
        return () => log;
      await sleep(100);
    }
    if (child.exitCode !== null) running = null;
    throw new Error(`the server did not start:\n${log}`);
  }

  /** The signal a host sends. The port must be free after it, not only the parent gone. */
  async function stop(): Promise<void> {
    if (running === null) return;
    const { child, log } = running;
    running = null;
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await ended;
    for (let tries = 0; tries < 100; tries += 1) {
      if (
        !(await fetch(`${origin}/`).then(
          () => true,
          () => false,
        ))
      )
        return;
      await sleep(100);
    }
    throw new Error(`still answering ten seconds after SIGTERM:\n${log()}`);
  }

  beforeAll(async () => {
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    provider = await startProvider({
      callback: () => `${origin}/auth/callback`,
      home: () => `${origin}/`,
    });
    work = mkdtempSync(path.join(tmpdir(), "ksor-server-"));
    const init = spawnSync(process.execPath, [distCli, "init", "handbook"], {
      cwd: work,
      encoding: "utf8",
    });
    expect(init.status, init.stderr).toBe(0);
    project = path.join(work, "handbook");
    site = path.join(project, "system", "site");
    const localKsor = injectLocalKsor(project);
    const install = spawnSync(
      "pnpm",
      ["install", "--no-frozen-lockfile", "--config.minimumReleaseAge=0"],
      { cwd: project, encoding: "utf8" },
    );
    expect(install.status, `${install.stdout}\n${install.stderr}`.slice(-2000)).toBe(0);
    expectLocalKsorResolved(project, localKsor);
    cleanupLocalKsor(localKsor);

    // A route of the owner's own, exactly as docs/deploying.md shows one.
    mkdirSync(path.join(site, "app", "api", "scores"), { recursive: true });
    writeFileSync(
      path.join(site, "app", "api", "scores", "route.server.ts"),
      `import { currentReader } from "@/lib/server/reader";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const reader = await currentReader();
  if (reader === null) return new Response(null, { status: 401 });
  if (reader.accessToken === null) return new Response(null, { status: 503 });
  return Response.json({ id: reader.id, name: reader.name, token: reader.accessToken.slice(0, 3) });
}
`,
    );
    // Another, whose name begins as the search index's does.
    mkdirSync(path.join(site, "app", "api", "search-history"));
    writeFileSync(
      path.join(site, "app", "api", "search-history", "route.server.ts"),
      `import { currentReader } from "@/lib/server/reader";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const reader = await currentReader();
  return reader === null ? new Response(null, { status: 401 }) : Response.json([reader.id]);
}
`,
    );
    // And a published document with a sim, which is a file of its own in `public/`.
    const parent = path.join(project, "knowledge", "surfaces", "for-agents");
    writeFileSync(`${parent}.sim.html`, ASKS_AS_THE_READER);
    appendFileSync(`${parent}.md`, '\n[Try it](./for-agents.sim.html "embed")\n');
    // A picture, a document in Urdu, a link from it to a heading, a note to the
    // team, and pages that moved: one everybody may read, and two they may not.
    const document = (title: string, extra: string, body: string, was?: string): string =>
      `---
type: Document
title: ${title}
description: For the server test.
status: stable
generated: { by: "ksor-test/1.0", at: 2026-08-01T00:00:00Z }
${extra}ksor:
  audience: [public]
  approval: { by: "${starterApprover(project)}", at: 2026-08-02T00:00:00Z }
${was === undefined ? "" : `  moved_from: [${was}]\n`}---

${body}
`;
    appendFileSync(
      path.join(project, ".ksor", "governance.yaml"),
      "audiences:\n  staff: { description: Staff }\n",
    );
    const knowledge = path.join(project, "knowledge");
    writeFileSync(path.join(knowledge, "crate.png"), heavyPng());
    writeFileSync(
      path.join(knowledge, "returns.md"),
      document(
        "Returns",
        `# ${NOTE}\n`,
        `First words.\n\n<!-- ${NOTE} -->\n\n![A crate](./crate.png)\n\n## Late fees\n\nThe zanzibar crate.`,
        "money/refunds",
      ),
    );
    writeFileSync(
      path.join(knowledge, "pay-table.md"),
      document("Pay zzsecretzz", "", "Staff only.", "was/pay-scale").replace("[public]", "[staff]"),
    );
    writeFileSync(
      path.join(knowledge, "new-rules.md"),
      document("Rules zzsecretzz", "", "Not finished.", "was/old-rules").replace("stable", "draft"),
    );
    writeFileSync(
      path.join(knowledge, "urdu.md"),
      document("واپسی", "language: ur\n", "تیس دن۔ [فیس](./returns.md#late-fees)"),
    );
  }, 300_000);

  afterEach(async () => {
    await stop();
    provider.reset();
  });

  afterAll(async () => {
    await provider?.close();
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it("says to build first when there is nothing to start", () => {
    const started = spawnSync("pnpm", ["start"], { cwd: project, encoding: "utf8" });
    expect(started.status, started.stdout).not.toBe(0);
    expect(started.stderr).toContain(
      "error: ksor-site-not-built\nThere is no built site to start. Run `pnpm build` first.\n",
    );
    expect(started.stderr).not.toMatch(/^\s+at /m);
  });

  it("is the static site while sign-in is off, with nothing of it inside", () => {
    // Sign-in's settings without the one that turns it on: said once, and refused never.
    writeFileSync(path.join(project, ".env"), `KSOR_SITE_SESSION_SECRET=${SECRET}\n`);
    const build = buildScaffold(project);
    expect(build.status, `${build.stdout}\n${build.stderr}`.slice(-3000)).toBe(0);
    rmSync(path.join(project, ".env"));
    expect(build.stdout).toContain("ksor: the website is ready in system/site/out: 7 documents, ");
    expect(build.stderr.split("[ksor] sign-in is off").length - 1, build.stderr).toBe(1);
    const out = path.join(site, "out");
    expect(existsSync(path.join(out, "index.html"))).toBe(true);
    expect(files(out).filter((file) => /[\\/](auth|me)[\\/]/.test(file))).toEqual([]);
    expect(holding(out, "Sign in").filter((file) => file.endsWith(".html"))).toEqual([]);

    const started = spawnSync("pnpm", ["start"], { cwd: project, encoding: "utf8" });
    expect(started.status, started.stdout).not.toBe(0);
    expect(started.stderr).toContain("error: ksor-site-is-static");
  }, 300_000);

  it("is refused while a setting is missing, or the old sign-in is still set", () => {
    const build = (env: Record<string, string>) =>
      spawnSync("pnpm", ["-C", "system/site", "build"], {
        cwd: project,
        encoding: "utf8",
        env: { ...process.env, ...env },
      });
    const incomplete = build({ KSOR_SITE_CLIENT_ID: CLIENT_ID });
    expect(incomplete.status).not.toBe(0);
    expect(incomplete.stderr).toContain("error: ksor-sign-in-incomplete");
    expect(incomplete.stderr).toContain("KSOR_SSO_URL is not set");
    expect(incomplete.stderr).toContain("site.url is not set in instance.md");

    const moved = build({ NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID: "old" });
    expect(moved.status).not.toBe(0);
    expect(moved.stderr).toContain("error: ksor-sign-in-moved");
    expect(moved.stderr).toContain("KSOR_SITE_CLIENT_ID=old");

    // With sign-in off, a mistake in instance.md is still named, not a stack trace.
    const instance = path.join(project, "instance.md");
    const good = readFileSync(instance, "utf8");
    writeFileSync(instance, good.replace(/^title:.*$/m, "title: [oops"));
    const broken = build({});
    writeFileSync(instance, good);
    expect(broken.status).not.toBe(0);
    expect(broken.stderr).toContain("ksor-frontmatter-invalid: instance.md");
    expect(existsSync(path.join(site, "out")), "a refused build changes nothing").toBe(true);
  }, 120_000);

  it("builds a server, leaves no static copy behind, and keeps every secret out", () => {
    const instance = path.join(project, "instance.md");
    writeFileSync(
      instance,
      readFileSync(instance, "utf8").replace(
        /\n---\n/,
        "\nsite:\n  url: https://handbook.example\n---\n",
      ),
    );
    const env = {
      KSOR_SITE_CLIENT_ID: CLIENT_ID,
      KSOR_SITE_CLIENT_SECRET: CLIENT_SECRET,
      KSOR_SSO_URL: provider.issuer,
      KSOR_SITE_SESSION_SECRET: SECRET,
      ...NOT_THE_SITES,
    };
    writeFileSync(
      path.join(project, ".env"),
      Object.entries(env)
        .map(([name, value]) => `${name}=${value}\n`)
        .join(""),
    );
    const build = buildScaffold(project);
    const said = `${build.stdout}\n${build.stderr}`;
    expect(build.status, said.slice(-3000)).toBe(0);
    expect(said.split("[ksor] sign-in is on.").length - 1, said).toBe(1);
    expect(said).toContain("Register with your provider: https://handbook.example/auth/callback\n");
    expect(said).not.toContain("Edge Runtime");
    expect(existsSync(path.join(site, "out"))).toBe(false);
    expect(build.stdout.trimEnd().split("\n").slice(-3)).toEqual([
      "ksor: the website is ready to run on a server: 7 documents, the ones [public] may read.",
      "  `start` at the project root runs it.",
      "  2 left out: 1 for other readers, 1 draft. `ksor build` says which.",
    ]);
    // A route that would work an unpublished address out on request says so here.
    const { dynamicRoutes } = JSON.parse(
      readFileSync(path.join(site, ".next", "prerender-manifest.json"), "utf8"),
    ) as { dynamicRoutes: Record<string, { fallback: unknown }> };
    expect(
      Object.fromEntries(Object.entries(dynamicRoutes).map(([at, { fallback }]) => [at, fallback])),
    ).toEqual({
      "/docs/[[...slug]]": false,
      "/md/[[...slug]]": false,
      "/search-index/[...part]": false,
    });
    const unpublished = [NOTE, "zzsecretzz", "pay-scale", "old-rules"];
    for (const secret of [CLIENT_SECRET, SECRET, ...Object.values(NOT_THE_SITES), ...unpublished]) {
      expect(holding(path.join(site, ".next"), secret), secret).toEqual([]);
    }
  }, 300_000);

  it("lets nothing keep a page after it is withdrawn, or keep a reader's answer at all", async () => {
    await start();
    const cache = async (at: string, init?: RequestInit): Promise<string> => {
      const response = await fetch(`${origin}${at}`, { redirect: "manual", ...init });
      await response.arrayBuffer();
      return `${response.status} ${response.headers.get("cache-control")}`;
    };
    const home = await fetch(`${origin}/`).then((r) => r.text());
    const doc = /href="(\/docs\/[^"#]+\/)"/.exec(home)?.[1] ?? "";
    const script = /src="(\/_next\/static\/[^"]+\.js)/.exec(home)?.[1] ?? "";
    expect(await cache("/")).toBe(`200 ${PAGE}`);
    expect(await cache(doc)).toBe(`200 ${PAGE}`);
    expect(await cache("/llms.txt")).toBe(`200 ${PAGE}`);
    expect(await cache("/llms-full.txt")).toBe(`200 ${PAGE}`);
    expect(await cache(doc.replace("/docs/", "/md/").replace(/\/$/, ".md"))).toBe(`200 ${PAGE}`);
    expect(await cache("/docs/never-published/")).toMatch(/^404 (?!.*s-maxage)/);
    expect(await cache("/md/never-published.md")).toMatch(/^404 (?!.*s-maxage)/);
    expect(await cache(script)).toBe("200 public, max-age=31536000, immutable");

    expect(await cache("/auth/login/")).toBe("302 no-store");
    expect(await cache("/auth/callback/?code=x&state=y")).toBe("400 no-store");
    expect(await cache("/auth/logout/", { method: "POST" })).toBe("403 no-store");
    expect(await cache("/auth/logout/")).toBe("405 no-store");
    expect(await cache("/auth/login/", { method: "POST" })).toBe("405 no-store");
    expect(await cache("/auth/nothing/")).toMatch(/^404 .*no-store/);
    expect(await cache("/api/me/")).toBe("200 no-store");
    expect(await cache("/api/me/", { method: "POST" })).toBe("405 no-store");
    // The owner's own route says nothing about caching, and answers about one reader.
    expect(await cache("/api/scores/", { method: "POST" })).toBe("401 no-store");
    expect(await cache("/api/search-history/")).toBe("401 no-store");
    expect(await cache("/api/search/")).toBe(`200 ${PAGE}`);
    const search = (await (await fetch(`${origin}/api/search/`)).json()) as { files: string };
    expect(await cache(`${search.files}/words/0.json`)).toBe(`200 ${PAGE}`);
    expect(await cache("/search-index/0000000000000000/words/0.json")).toMatch(
      /^404 (?!.*s-maxage)/,
    );

    // Next.js adds the last slash by itself, before any header of ours. What it
    // sends back holds the address it was asked for, and nothing else.
    const slash = await fetch(`${origin}/auth/callback?code=x&state=y`, { redirect: "manual" });
    expect(slash.status).toBe(308);
    expect(slash.headers.get("location")).toBe("/auth/callback/?code=x&state=y");
    expect(slash.headers.getSetCookie()).toEqual([]);
  }, 120_000);

  it("leads on from a page's old address, and says nothing at one the reader may not see", async () => {
    await start();
    const old = await fetch(`${origin}/docs/money/refunds/`);
    expect(`${old.status} ${old.headers.get("cache-control")}`).toBe(`200 ${PAGE}`);
    expect(await old.text()).toContain(
      '<meta http-equiv="refresh" content="0; url=/docs/returns/"',
    );
    expect(await fetch(`${origin}/md/money/refunds.md`).then((r) => r.text())).toBe(
      "This page has moved to /md/returns.md\n",
    );
    expect(await fetch(`${origin}/md/returns.md`).then((r) => r.text())).toContain("<!-- -->");

    const answer = async (at: string, headers: Headers): Promise<string> => {
      const response = await fetch(`${origin}${at}`, { headers });
      const { date: _, ...rest } = Object.fromEntries(response.headers);
      return JSON.stringify([response.status, rest, await response.text()], null, 1);
    };
    // Of one length, so that nothing but the name can differ.
    for (const [hidden, never] of [
      ["was/pay-scale", "was/no-such-p"],
      ["was/old-rules", "was/no-such-p"],
      ["pay-table", "no-such-p"],
      ["new-rules", "no-such-p"],
    ] as const) {
      for (const at of [`/docs/${hidden}/`, `/md/${hidden}.md`]) {
        // As a browser asks, and as a page already open asks for its next one.
        for (const headers of [new Headers(), new Headers({ rsc: "1" })]) {
          const got = await answer(at, headers);
          expect(got.replaceAll(hidden, never), at).toBe(
            await answer(at.replace(hidden, never), headers),
          );
          expect(got, at).toMatch(/^\[\s*404,/);
        }
      }
    }
  }, 120_000);

  it("starts with the sims and the sub-path it was built with, and no others", async () => {
    await start({ KSOR_BASE_PATH: "/elsewhere" });
    expect((await fetch(`${origin}/sims/surfaces/for-agents.html`)).status).toBe(200);
    await stop();

    // `pnpm dev` puts a draft's here, for its author, and leaves it.
    const draft = path.join(site, "public", "sims", "draft.html");
    writeFileSync(draft, "<!doctype html><title>Not published</title>");
    await expect(start()).rejects.toThrow("error: ksor-site-changed");
    rmSync(draft);
    await start();
  }, 120_000);

  it("serves every page without its secret, and the log says what is missing at start", async () => {
    const log = await start({ KSOR_SITE_SESSION_SECRET: "" });
    expect(log()).toContain("error: ksor-sign-in-unavailable");
    expect(log()).toContain("KSOR_SITE_SESSION_SECRET is not set");
    expect((await fetch(`${origin}/`)).status).toBe(200);
    const login = await fetch(`${origin}/auth/login/`);
    expect(login.status).toBe(503);
    expect(await login.text()).toContain("ksor-sign-in-unavailable");
    expect((await fetch(`${origin}/api/me/`)).status).toBe(503);
  }, 120_000);

  it("signs a reader in, back to their page, and out again, in a real browser", async () => {
    const { chromium } = await import("playwright");
    const log = await start();
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const wrong: string[] = [];
      const seen: Promise<{ readonly at: string; readonly text: string }>[] = [];
      const unread: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") wrong.push(message.text());
      });
      page.on("pageerror", (error) => wrong.push(String(error)));
      page.on("request", (request) => {
        const { origin: to } = new URL(request.url());
        if (to !== origin && to !== provider.issuer) wrong.push(`external: ${request.url()}`);
      });
      page.on("response", (response) => {
        if (!response.url().startsWith(origin)) return;
        const headers = JSON.stringify(response.headers());
        seen.push(
          Promise.race([response.text(), sleep(5_000, null)]).then(
            (text) => {
              if (text === null) unread.push(response.url());
              return { at: response.url(), text: headers + (text ?? "") };
            },
            () => ({ at: response.url(), text: headers }), // a redirect has no body
          ),
        );
      });

      await page.goto(`${origin}/`);
      const first = await page.locator('a[href^="/docs/"]').first().getAttribute("href");
      const here = `${origin}${first}?from=home#part`;
      await page.goto(here);
      const signIn = page.getByRole("link", { name: "Sign in" });
      await signIn.waitFor();
      const asked = await page.evaluate(() =>
        performance.getEntriesByType("resource").filter(({ name }) => name.includes("/api/me")),
      );
      expect(asked, "a signed-out page asks the server nothing").toEqual([]);

      await signIn.click();
      await page.getByRole("button", { name: "Continue" }).click();
      await page.waitForURL(here);
      const reader = page.getByRole("button", { name: "Signed in as Zoë علی" });
      await reader.waitFor();

      // Nothing a script on the page can reach is a token, or leads to one.
      const reachable = await page.evaluate(() =>
        JSON.stringify([
          document.cookie,
          { ...localStorage },
          { ...sessionStorage },
          document.documentElement.outerHTML,
        ]),
      );
      const session = (await context.cookies(origin)).filter(({ httpOnly }) => httpOnly);
      expect(session.map(({ name }) => name)).toContain("ksor_session.0");
      for (const { value } of session) expect(reachable).not.toContain(value);

      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await reader.click();
        await page.getByText("zoe@example.com").waitFor();
        await page.keyboard.press("Escape");
      }

      // Another page of the site, and then the browser's own Back button.
      await page.goto(`${origin}/`);
      await reader.waitFor();
      await reader.click();
      await page.getByRole("menuitem", { name: "Sign out" }).click();
      await page.waitForURL(`${origin}/`);
      await signIn.waitFor();
      expect(provider.calls.map(({ path: at }) => at)).toContain("/logout");
      await page.goBack();
      await signIn.waitFor();
      expect(await page.getByText("Zoë").count()).toBe(0);
      expect(
        (await context.cookies(origin)).map(({ name }) => name).filter((n) => n.startsWith("ksor")),
      ).toEqual([]);

      // The provider ended its session too: it asks again.
      await signIn.click();
      await page.getByRole("button", { name: "Continue" }).waitFor();

      expect(provider.issued.length).toBeGreaterThan(0);
      const answers = [...(await Promise.all(seen)), { at: "page", text: reachable }];
      answers.push({ at: "log", text: log() });
      // Playwright waits for ever for a page prefetched just before the reader moved on.
      expect(unread.filter((url) => !url.includes("_rsc="))).toEqual([]);
      for (const { at, text } of answers) {
        for (const token of provider.issued) {
          // The one place it may be: the address of the provider's sign-out.
          const rest = text.replaceAll(/"location":"[^"]*\/logout\?[^"]*"/g, "");
          expect(rest.includes(token), `a token in ${at}`).toBe(false);
        }
      }
      expect(wrong).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("does on a server what it does as files: language, links, pictures, search, and a sim", async () => {
    const { chromium } = await import("playwright");
    await start();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const wrong: string[] = [];
      const answers = new Map<string, number>();
      const asked: string[] = [];
      page.on("pageerror", (error) => wrong.push(String(error)));
      page.on("request", (request) => {
        asked.push(`${request.method()} ${new URL(request.url()).pathname}`);
      });
      page.on("response", (response) => {
        const { pathname } = new URL(response.url());
        answers.set(pathname, response.status());
      });
      await page.goto(`${origin}/auth/login/?returnTo=${encodeURIComponent("/docs/urdu/")}`);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.waitForURL(`${origin}/docs/urdu/`);
      const reader = page.getByRole("button", { name: "Signed in as Zoë علی" });
      await reader.waitFor();
      const heading = page.getByRole("heading", { level: 1, name: "واپسی" });
      expect([await heading.getAttribute("lang"), await heading.getAttribute("dir")]).toEqual([
        "ur",
        "rtl",
      ]);
      expect(await page.locator("html").getAttribute("lang")).toBe("en");

      // In a list a title reads from its own first letter, whatever the site's language.
      await page.goto(`${origin}/docs/`);
      const listed = page.locator("#nd-page .ksor-words", { hasText: "واپسی" });
      expect(await listed.evaluate((at) => getComputedStyle(at).unicodeBidi)).toBe("plaintext");
      await page.goto(`${origin}/docs/money/refunds/`);
      await page.waitForURL(`${origin}/docs/returns/`);
      await reader.waitFor();
      await page.goto(`${origin}/docs/urdu/`);

      await page.getByRole("link", { name: "فیس" }).click();
      await page.waitForURL(`${origin}/docs/returns/#late-fees`);
      await expect
        .poll(() =>
          page.locator("#late-fees").evaluate((at) => {
            const { top } = at.getBoundingClientRect();
            return top >= 0 && top < innerHeight;
          }),
        )
        .toBe(true);

      const drawn = await page.getByRole("img", { name: "A crate" }).evaluate(async (node) => {
        const img = node as HTMLImageElement;
        img.loading = "eager";
        await img.decode();
        return { at: new URL(img.currentSrc).pathname, width: img.naturalWidth };
      });
      expect(drawn).toEqual({ at: expect.stringMatching(/\.webp$/), width: 1344 });

      await page.keyboard.press("Control+k");
      await page.getByPlaceholder("Search").fill("zanzibar");
      const found = page.getByRole("listbox", { name: "Search results" }).getByRole("option");
      await expect
        .poll(() =>
          found
            .first()
            .innerText({ timeout: 1_000 })
            .catch(() => "nothing"),
        )
        .toContain("Returns");
      const fetched = [...answers].filter(([at]) => /^\/(api\/search|search-index)\//.test(at));
      expect(fetched.length, JSON.stringify([...answers])).toBeGreaterThan(2);
      expect(fetched.filter(([, status]) => status !== 200)).toEqual([]);

      // The sim runs apart from the site: it cannot ask who is reading, or sign them out.
      await page.goto(`${origin}/docs/surfaces/for-agents/`);
      await page.getByRole("button", { name: "Try it" }).click();
      const sim = page.locator("figure iframe").contentFrame().locator("iframe").contentFrame();
      await expect.poll(() => sim.locator("output").textContent()).toBe("null refused refused");
      expect(asked).toContain("POST /auth/logout/");
      await page.reload();
      await reader.waitFor();
      expect(wrong).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("gives the owner's own route the reader and a fresh token, and another site nothing", async () => {
    const { chromium } = await import("playwright");
    provider.behaviour.expiresIn = 30;
    await start({ KSOR_SITE_KEEP_TOKENS: "1" });
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${origin}/auth/login/`);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.waitForURL(`${origin}/`);
      const scores = () =>
        page.evaluate(async () => {
          const response = await fetch("/api/scores/", { method: "POST" });
          return { status: response.status, body: await response.text() };
        });
      // Thirty seconds is inside the minute before the end: each call renews.
      for (let call = 0; call < 3; call += 1) {
        expect(await scores()).toEqual({
          status: 200,
          body: JSON.stringify({ id: "reader-1", name: "Zoë علی", token: "at-" }),
        });
      }
      const renewals = provider.calls.filter(({ form }) => form["grant_type"] === "refresh_token");
      expect(renewals.length, "a renewal was not stored, or was made twice").toBeGreaterThan(2);

      const cookie = (await context.cookies(origin))
        .map(({ name, value }) => `${name}=${value}`)
        .join("; ");
      const foreign = await fetch(`${origin}/api/scores/`, {
        method: "POST",
        headers: { cookie, origin: "https://elsewhere.example" },
      });
      expect(foreign.status).toBe(401);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("previews with sign-in on, and says once which page the preview leaves out", async () => {
    const log = await start({}, "dev");
    expect((await fetch(`${origin}/docs/returns/`)).status).toBe(200);
    expect((await fetch(`${origin}/api/me/`)).status).toBe(200);
    expect(log().split("ksor: not in this preview").length - 1, log()).toBe(1);
    expect(log()).toContain(
      "which shows what [public] may read:\n  knowledge/pay-table.md (for staff)\n",
    );
    expect(log()).not.toContain("the website is ready");
  }, 120_000);

  it("tells search engines to stay out of a site for more readers than the public, at every address", async () => {
    const told = async (at: string): Promise<string | null> =>
      (await fetch(`${origin}${at}`, { redirect: "manual" })).headers.get("x-robots-tag");
    await start({}, "dev");
    expect(await told("/docs/returns/")).toBeNull();
    await stop();
    await start({ KSOR_AUDIENCE: "public,staff" }, "dev");
    for (const at of ["/", "/docs/pay-table/", "/md/pay-table.md", "/llms.txt", "/api/me/"]) {
      expect(await told(at), at).toBe("noindex, nofollow");
    }
  }, 180_000);

  // The last one: it changes the project. A site that signed readers in before
  // ksor did it on a server has routes of its own, and none of ksor's.
  it("is a server too for an owner who signs readers in themselves", async () => {
    const config = path.join(site, "next.config.mjs");
    const text = readFileSync(config, "utf8");
    expect(text).toContain('{ ...shared, output: "export" }');
    writeFileSync(config, text.replace('{ ...shared, output: "export" }', "{ ...shared }"));
    mkdirSync(path.join(site, "app", "auth", "ours"), { recursive: true });
    writeFileSync(
      path.join(site, "app", "auth", "ours", "route.ts"),
      `export const dynamic = "force-dynamic";
export const GET = (): Response => new Response("ours");
`,
    );
    writeFileSync(path.join(project, ".env"), "");
    const build = buildScaffold(project);
    const said = `${build.stdout}\n${build.stderr}`;
    expect(build.status, said.slice(-3000)).toBe(0);
    expect(said).not.toContain("sign-in is on");
    expect(build.stdout).toContain("ksor: the website is ready to run on a server: ");

    await start();
    const ours = await fetch(`${origin}/auth/ours/`);
    expect([await ours.text(), ours.headers.get("cache-control")]).toEqual(["ours", "no-store"]);
    // ksor's own routes are not in it.
    expect((await fetch(`${origin}/auth/login/`)).status).toBe(404);
    const page = await fetch(`${origin}/docs/returns/`);
    expect([page.status, page.headers.get("cache-control")]).toEqual([200, PAGE]);
    await stop();
    const draft = path.join(site, "public", "sims", "draft.html");
    writeFileSync(draft, "<!doctype html><title>Not published</title>");
    await expect(start()).rejects.toThrow("error: ksor-site-changed");
    rmSync(draft);
  }, 300_000);
});

describe.runIf(!enabled)("a site with sign-in on (gated)", () => {
  it("built, started and used in a real browser", (ctx) => {
    ctx.skip(e2eSkipNote("packages/ksor/src/site-server.integration.test.ts"));
  });
});
