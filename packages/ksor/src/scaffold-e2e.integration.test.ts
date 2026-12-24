/// <reference lib="dom" />
// The page.evaluate callback runs in the browser; only this file needs DOM types.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { alreadyFixed, audit, unexpected, type Failure } from "./e2e-axe.js";
import { buildScaffold } from "./e2e-build.js";
import { e2ePart, e2eSkipNote } from "./e2e-gate.js";
import { cleanupLocalKsor, expectLocalKsorResolved, injectLocalKsor } from "./e2e-local-ksor.js";
import { starterApprover } from "./e2e-starter.js";
import {
  animatedPng,
  flatPng,
  GIF,
  heavyPng,
  SIDEWAYS_JPEG,
  SVG,
} from "./__fixtures__/pictures.js";
import { recordSearch } from "../templates/scaffold/system/site/lib/search-rule.js";

import { headingIds } from "@panaversity/ksor-content/record";

import { afterAll, beforeAll, describe, expect, it as vitestIt } from "vitest";
import { parse as parseYaml } from "yaml";

// Spec acceptance (4)+(5): the scaffolded site serves the example document in
// a REAL browser — both themes, zero console errors, zero external requests —
// and hot-reloads a knowledge edit. Heavy (pnpm install + chromium), so gated:
//   KSOR_E2E=1 pnpm exec vitest run --config vitest.integration.config.ts packages/ksor/src/scaffold-e2e.integration.test.ts
//
// Every document this suite writes is a concept in the KSoR Profile of OKF
// (record spec §2) — `type`, `title`, `description`, `status`, `ksor.audience`,
// plus `generated` and `ksor.approval` when stable — because a site that
// renders something no adopter could author proves nothing, and because the
// record checker inside `ksor build` refuses anything else. `pnpm build` is
// `ksor build` followed by the site build (build spec §1), so a fixture the
// checker refuses never reaches the browser at all.
const enabled = process.env.KSOR_E2E === "1";
const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));

const mine = e2ePart(process.env.E2E_PART);
let cases = 0;

/** A case of this file, unless another part of a split run has it. */
function it(name: string, run: () => void | Promise<void>, timeout?: number): void {
  if (mine(cases++)) vitestIt(name, run, timeout);
}

describe.runIf(enabled)("scaffold e2e — the site, in a real browser", () => {
  let work: string;
  let project: string;

  beforeAll(() => {
    work = mkdtempSync(path.join(tmpdir(), "ksor-e2e-"));
    const init = spawnSync(process.execPath, [distCli, "init", "walkthrough"], {
      cwd: work,
      encoding: "utf8",
    });
    expect(init.status, init.stderr).toBe(0);
    project = path.join(work, "walkthrough");
    // The emitted policy names `human:you` — the placeholder the intake
    // interview replaces with real handles. This walkthrough's documents are
    // approved by `human:kim` and taken down by `human:ciso`, so the policy has
    // to name them, which is exactly what an adopter does and what
    // `ksor-approver-unauthorised` tells them to do. Writing the documents
    // without it made every case here fail on the authority check rather than
    // on what it meant to test (found running this suite, 2026-08-25).
    //
    // The STARTER PRODUCER is kept beside them: the five sample documents ship
    // approved by it, so dropping it here would make the emitted record itself
    // unauthorised — the same failure, one line earlier.
    writeFileSync(
      path.join(project, ".ksor", "governance.yaml"),
      [
        'version: "0.1"',
        "approval_authorities:",
        `  - actors: [human:kim, ${starterApprover(project)}]`,
        "takedown_authorities:",
        "  actors: [human:ciso]",
        "",
      ].join("\n"),
    );
    // The starter itself is used AS EMITTED. It ships stable and approved by
    // the producer that generated it, so a fresh record publishes on its first
    // build — which is the state a walkthrough of the PUBLISHED site needs, and
    // the state an adopter actually gets. A record whose documents are all
    // drafts still admits none of them to any surface, and that guarantee has
    // its own coverage against an authored draft (build spec §4 acceptance 4,
    // the last clause of this file).
    //
    // COMMIT it, which is the state build spec §4 acceptance 1 describes
    // ("the emitted starter after its first commit"). `ksor init` leaves a
    // repository with no commit, and a record with no commit honestly
    // publishes no `source_commit` stamp at all (`stampLines` omits a null
    // one) — so an uncommitted walkthrough would have the acceptance clause
    // below asserting a stamp the record is right to withhold. Identity is
    // passed per command and signing is off, because a CI runner has neither.
    const git = (...args: readonly string[]): void => {
      const result = spawnSync("git", [...args], { cwd: project, encoding: "utf8" });
      expect(result.status, `git ${args.join(" ")}: ${result.stderr}`).toBe(0);
    };
    git("add", "-A");
    git(
      "-c",
      "user.email=walkthrough@example.invalid",
      "-c",
      "user.name=Walkthrough",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "The starter, as emitted",
    );
    // Resolve the scaffold's `@panaversity/ksor` self-pin to the LOCAL build,
    // not the registry: the pin is the exact (unpublished-in-CI) CLI version.
    const localKsor = injectLocalKsor(project);
    // A fresh scaffold's FIRST install is non-frozen by design: the served tool
    // is pinned to the exact CLI version, which the committed site-only lockfile
    // cannot pre-resolve — so pnpm adds it and writes the lock.
    // `--no-frozen-lockfile` is required because pnpm defaults to frozen under
    // CI=true; it models the adopter's real first `pnpm install`.
    // --config.minimumReleaseAge=0: the scaffold's 48h dependency quarantine is
    // correct for an adopter and non-deterministic for CI (a transitive dep
    // publishing today fails the job — found live 2026-08-20).
    const install = spawnSync(
      "pnpm",
      ["install", "--no-frozen-lockfile", "--config.minimumReleaseAge=0"],
      {
        cwd: project,
        encoding: "utf8",
      },
    );
    expect(
      install.status,
      (install.stderr ?? String(install.error ?? "spawn failed")).slice(-2000),
    ).toBe(0);
    // …and prove it was OUR build, not the published package of the same version.
    expectLocalKsorResolved(project, localKsor);
    cleanupLocalKsor(localKsor);
  }, 300_000);

  // A whole project with its packages: the default 10 seconds is not enough on
  // a busy machine.
  afterAll(() => {
    if (work) rmSync(work, { recursive: true, force: true });
  }, 120_000);

  /**
   * A stable, approved concept in the profile's shape (record spec §2), with
   * whatever extra governance the case needs. Every document these clauses
   * write is legal profile content: a site that renders something no adopter
   * could author proves nothing.
   */
  const concept = (options: {
    title: string;
    description: string;
    body: string;
    order?: number;
    extra?: string;
    ksor?: string;
    status?: string;
  }): string => {
    const { title, description, body, order, extra = "", ksor = "", status = "stable" } = options;
    return `---
type: Document
title: ${title}
description: ${description}
status: ${status}
${order === undefined ? "" : `order: ${order}\n`}generated: { by: "ksor-test/1.0", at: 2026-08-01T00:00:00Z }
${extra}ksor:
  audience: [public]
${status === "stable" ? '  approval: { by: "human:kim", at: 2026-08-02T00:00:00Z }\n' : ""}${ksor}---

${body}
`;
  };

  const write = (name: string, text: string): void =>
    writeFileSync(path.join(project, "knowledge", `${name}.md`), text);

  const mimeOf = (file: string): string =>
    ({
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".woff2": "font/woff2",
      ".woff": "font/woff",
      ".ttf": "font/ttf",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".gif": "image/gif",
      ".webp": "image/webp",
      ".svg": "image/svg+xml",
      ".txt": "text/plain",
    })[path.extname(file)] ?? "application/octet-stream";

  /**
   * Append to a COMMITTED `stable` concept the way the record obliges an
   * adopter to: in ONE write, advance `generated.at` to an instant after the
   * edit and re-approve at the same instant.
   *
   * `generated.at` dates the TEXT and `ksor.approval.at` ratifies the text of
   * that date, so editing a stable body without moving the stamp makes the
   * approval that ratified the old sentence read as ratifying the new one —
   * which `ksor build` now refuses (`ksor-generated-stale`, KSP R23). This
   * suite is that rule's first real catch: it appended a hot-reload marker to
   * a committed starter and left the stamp, and every later `buildScaffold`
   * refused. The FIXTURE was wrong, not the rule, so the obligation lives in a
   * helper rather than at the one call site that has it today — the next edit
   * to a committed stable body inherits it instead of rediscovering it.
   *
   * Re-dating (rather than demoting the document to `draft`, or editing only
   * frontmatter) is the option that keeps the rule armed over the walkthrough's
   * own record: the starter stays stable, stays approved, stays published to
   * every surface the later clauses assert, and the check still runs against
   * its committed history on every build.
   */
  const appendToStable = (name: string, appended: string): void => {
    const file = path.join(project, "knowledge", `${name}.md`);
    const before = readFileSync(file, "utf8");
    // Whole seconds with an explicit offset — the only instant form the
    // profile reads (`ksor-instant-form`, record spec §2.4).
    const at = `${new Date().toISOString().slice(0, 19)}Z`;
    const fence = before.indexOf("\n---\n", 4);
    expect(
      fence,
      `${name}.md: no closing frontmatter fence in:\n${before.slice(0, 400)}`,
    ).toBeGreaterThan(0);
    // Only the two stamps this edit invalidates. A `verified` entry carries an
    // `at` of its own and dates somebody else's act, so it is left alone.
    const redated = before
      .slice(0, fence)
      .split("\n")
      .map((line) =>
        /^\s*(generated|approval):/.test(line) ? line.replace(/at: [^,}\s]+/, `at: ${at}`) : line,
      )
      .join("\n");
    const stamps = redated.split(`at: ${at}`).length - 1;
    expect(
      stamps,
      `expected \`generated.at\` and \`ksor.approval.at\` to be re-dated in:\n${redated}`,
    ).toBe(2);
    writeFileSync(file, redated + before.slice(fence) + appended);
  };

  /** The visible text of a built page's article, tags and scripts stripped. */
  const visible = (route: string): string => {
    const html = readFileSync(
      path.join(project, "system", "site", "out", route, "index.html"),
      "utf8",
    );
    const article = html.slice(html.indexOf("<article"));
    return article
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  };

  const built = (rel: string): string =>
    readFileSync(path.join(project, "system", "site", "out", rel), "utf8");

  /**
   * A published artefact with its publication id masked out. `build_id` hashes
   * every input a projection reads, COMPANIONS INCLUDED (build spec §2), so
   * attaching a summary or a deck to a document legitimately moves the stamp
   * on every artefact that carries it. Everything else about the parent must
   * not move, and that is what the comparisons using this assert.
   */
  const withoutBuildId = (text: string): string => text.replace(/sha256:[0-9a-f]+/g, "sha256:…");

  it("static build serves the record: llms.txt index, distinct themes, no console errors, no external requests", async () => {
    const build = buildScaffold(project);
    expect(build.status, (build.stderr ?? String(build.error ?? "spawn failed")).slice(-2000)).toBe(
      0,
    );

    const outDir = path.join(project, "system", "site", "out");
    // A page with no description of its own, such as the home page, says the
    // record's. The site holds no words of ours about somebody else's record.
    const owned = /^description: (?<text>.+)$/m.exec(
      readFileSync(path.join(project, "instance.md"), "utf8"),
    )?.groups?.text;
    expect(owned, "instance.md has a description").toBeDefined();
    expect(readFileSync(path.join(outDir, "index.html"), "utf8")).toContain(
      `<meta name="description" content="${owned}"/>`,
    );
    // Real content types: a classic worker's importScripts refuses
    // non-JavaScript MIME, so a typeless server can hide a broken worker
    // (found live in the Docusaurus shell's search, 2026-08-18).
    const mime: Record<string, string> = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".txt": "text/plain",
    };
    // DECODE and CONTAIN — the pair the shipped `preview.mjs` uses in its own
    // `resolve()`, because this stand-in must not be a weaker server than the
    // one adopters actually run.
    //
    // Decode, because Next's webpack output puts a route group's chunk under
    // its literal directory (`_next/static/chunks/app/docs/[[...slug]]/page-*.js`
    // and the `md` route's twin), which a browser requests percent-encoded.
    // Without it the read looked for a file named `%5B%5B...slug%5D%5D`, 404'd,
    // and the page rendered "This page couldn't load". Turbopack emitted no
    // bracketed path at all, so the gap was invisible until the compiler
    // changed (issue #196).
    //
    // Contain, because decoding WITHOUT containment is strictly worse than not
    // decoding: `%2e%2e%2f` reaches the filesystem as `../` and escapes the
    // export, which the raw-URL version could not do. The two belong together
    // and `preview.mjs` keeps them together.
    const root = path.resolve(outDir);
    const server = createServer((req, res) => {
      let decoded: string;
      try {
        decoded = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
      } catch {
        // `decodeURIComponent` throws on a malformed escape, and a throw from a
        // request listener is an uncaught exception that takes the process with
        // it — here that is the vitest worker, reporting an unhandled error
        // instead of whatever the suite was actually asserting.
        res.writeHead(400);
        res.end("bad request");
        return;
      }
      const target = path.resolve(root, `.${decoded}`);
      for (const candidate of [target, path.join(target, "index.html"), `${target}.html`]) {
        // Per CANDIDATE, not once per request: `${target}.html` for `/` is the
        // sibling `out.html`, outside the export, and a single check on
        // `target` would have waved it through. The shipped `preview.mjs` still
        // checks once; #202 brings it here, along with surviving a decode that
        // throws — so this stand-in is briefly STRICTER than its reference.
        if (candidate !== root && !candidate.startsWith(root + path.sep)) continue;
        try {
          const body = readFileSync(candidate);
          res.writeHead(200, {
            "content-type": mime[path.extname(candidate)] ?? "application/octet-stream",
          });
          res.end(body);
          return;
        } catch {
          // try next candidate
        }
      }
      res.writeHead(404);
      res.end("not found");
    });
    // Ephemeral port: a fixed one raced other local servers (same class the
    // conformance suite fixed; review finding, 2026-08-18).
    const port = await new Promise<number>((resolve) =>
      server.listen(0, () => {
        const address = server.address();
        if (address === null || typeof address === "string") throw new Error("no port assigned");
        resolve(address.port);
      }),
    );
    const base = `http://localhost:${port}`;

    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      // The agent-facing index: headed by THIS record's display title (not a
      // generic "# Docs") and carrying the machine identity a citation pins,
      // and every link it advertises must actually resolve. The two are
      // separate keys since the profile — `title` is what a reader sees,
      // `name` is what the record is called by machines (record spec §3) — so
      // the heading alone no longer identifies the project.
      const llms = await (await fetch(`${base}/llms.txt`)).text();
      expect(
        llms.split("\n")[0],
        `llms.txt first line: ${JSON.stringify(llms.slice(0, 120))}`,
      ).toBe("# KSoR");
      expect(llms, `llms.txt head: ${JSON.stringify(llms.slice(0, 300))}`).toContain(
        "- name: walkthrough",
      );
      const firstLink = /^- \[[^\]]*]\((?<url>[^)]+)\)/m.exec(llms)?.groups?.url;
      expect(firstLink, `llms.txt body: ${JSON.stringify(llms.slice(0, 300))}`).toBeDefined();
      const linked = await fetch(`${base}${firstLink}`);
      expect(linked.status, `GET ${firstLink} from the static export`).toBe(200);

      // WHERE AM I, on every document. The shell's own breadcrumb renders the
      // folders above a page and nothing else, so a top-level document got no
      // trail at all and the block above the title appeared and disappeared as
      // a reader moved through the record. Asserted on BOTH shapes, because
      // the nested one was never broken and would have stayed green alone.
      const crumbOn = (route: string): string => {
        const html = readFileSync(path.join(outDir, route, "index.html"), "utf8");
        const found = /<nav[^>]*class="ksor-breadcrumb[^"]*"[^>]*>(?<trail>.*?)<\/nav>/s.exec(html);
        expect(found, `no breadcrumb on /${route}`).not.toBeNull();
        const trail = found?.groups?.trail ?? "";
        // The home link is the first item and it must resolve: the record's
        // front door is `/`, and there is no `/docs` route at all — an earlier
        // cut linked there and served a 404 from every page's first crumb.
        expect(trail, `no home link on /${route}`).toContain('href="/"');
        // The document itself is the last item and is never a link to the page
        // the reader is already on.
        expect(trail, `no you-are-here on /${route}`).toContain('aria-current="page"');
        // The named steps, in order. Icons carry no text and drop out.
        return [...trail.matchAll(/<(?:a|span)\b[^>]*>([^<]+)<\/(?:a|span)>/g)]
          .map((match) => (match[1] ?? "").trim())
          .filter(Boolean)
          .join(" > ");
      };
      // The trail ENDS IN THE DOCUMENT, so every page carries a full address
      // and not just the folders above it.
      expect(crumbOn(path.join("docs", "surfaces", "for-agents"))).toBe(
        "Surfaces > The agent surface",
      );
      expect(crumbOn(path.join("docs", "what-is-a-ksor"))).toBe(
        "What a Knowledge System of Record is",
      );

      const backgrounds: Record<string, string> = {};
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({ colorScheme });
        const page = await context.newPage();
        const consoleErrors: string[] = [];
        const externalRequests: string[] = [];
        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text());
        });
        // Uncaught page errors never reach the console listener — a broken
        // worker or module fails silently without this (found live).
        page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
        page.on("request", (req) => {
          if (!req.url().startsWith(base)) externalRequests.push(req.url());
        });

        await page.goto(`${base}/docs/what-is-a-ksor/`, { waitUntil: "networkidle" });
        await expect
          .poll(() => page.locator("h1").first().textContent(), { timeout: 10_000 })
          .toContain("What a Knowledge System of Record is");
        const background = await page.evaluate(
          () => getComputedStyle(document.body).backgroundColor,
        );
        // The four-defects rule: assert computed style, and print what we saw.
        // The FUNCTION, not the notation: this pinned /^rgb/ while the theme
        // was hsl(), and the shadcn palette (oklch tokens) made Chromium report
        // `lab(100 0 0)` for a body that paints perfectly — the assertion
        // failed on a working page (found live 2026-08-22). What must hold is
        // that a colour resolved at all: no empty string, and never the
        // transparent body that means the theme never landed.
        expect(background, `computed body background in ${colorScheme}`).toMatch(
          /^(rgb|rgba|color|lab|oklab|oklch|hsl)\(/,
        );
        expect(background, `body is painted in ${colorScheme}`).not.toMatch(
          /^rgba\(0, 0, 0, 0\)$|^transparent$/,
        );
        backgrounds[colorScheme] = background;
        expect(
          consoleErrors,
          `console errors in ${colorScheme}: ${consoleErrors.join(" | ")}`,
        ).toEqual([]);
        expect(
          externalRequests,
          `external requests in ${colorScheme}: ${externalRequests.join(" | ")}`,
        ).toEqual([]);
        await context.close();
      }
      // A theme that "works" by painting the same colour twice is no theme.
      expect(
        backgrounds.dark,
        `body background light=${backgrounds.light} dark=${backgrounds.dark}`,
      ).not.toBe(backgrounds.light);
    } finally {
      await browser.close();
      server.close();
    }
  }, 240_000);

  it("dev server hot-reloads a knowledge edit", async () => {
    // A dedicated port, and proof we reached OUR server: on a machine where
    // :3000 is already serving some other project, Next silently binds the
    // next free port and the poll below would green-light a stranger's site
    // (found live 2026-08-18 — the poll hit a long-running demo server).
    // detached: SIGTERM to the pnpm wrapper alone orphans `next dev`, which
    // keeps the port and lets a re-run's poll green-light the stale server
    // (review finding, 2026-08-18) — kill the whole process group instead.
    // WITHOUT `NODE_ENV`. vitest sets it to `test` and a spawned child
    // inherits it, so this dev server came up as a BUILD: staging read
    // `build.lock.json` instead of the record, hid drafts, and `watchRecord`
    // returned early — which is why an edit here never reached the staged copy
    // and the poll below saw 500 for its full two minutes (diagnosed live
    // 2026-08-25, by running `NODE_ENV=test pnpm dev` on a real scaffold and
    // watching it refuse `ksor-lock-stale`). An adopter's shell carries no
    // NODE_ENV and `next dev` sets `development` itself, so the faithful thing
    // is to hand the child an environment without it.
    const { NODE_ENV: _runnerEnv, ...devEnv } = process.env;
    // The preview is another bundler than the build, and it has to find a
    // picture's copy too.
    const pictured = path.join(project, "knowledge", "pictured.md");
    const picture = path.join(project, "knowledge", "zzpreview.png");
    writeFileSync(
      pictured,
      concept({
        title: "Pictured",
        description: "A picture in the preview.",
        order: 37,
        body: "![a preview](./zzpreview.png)\n\n![away][w]\n\n[w]: https://example.com/away.png",
      }),
    );
    writeFileSync(picture, heavyPng());
    const dev = spawn("pnpm", ["dev", "--port", "3217"], {
      cwd: project,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
      // As a coding agent runs it: that is when Next writes files of its own.
      env: { ...devEnv, CLAUDECODE: "1" },
    });
    // Captured, not discarded: when this poll times out the only evidence of
    // WHY is the server's own output, and `stdio: "ignore"` threw it away —
    // a 500 for the full two minutes said nothing at all about its cause
    // (found running this suite, 2026-08-25).
    let devLog = "";
    dev.stdout?.on("data", (chunk: Buffer) => (devLog += chunk.toString()));
    dev.stderr?.on("data", (chunk: Buffer) => (devLog += chunk.toString()));
    try {
      // Wait for the dev server, then confirm the page, then edit and poll.
      const url = "http://localhost:3217/docs/what-is-a-ksor/";
      let lastStatus = 0;
      try {
        await expect
          .poll(
            async () => {
              try {
                const res = await fetch(url);
                lastStatus = res.status;
                return res.status;
              } catch {
                lastStatus = 0;
                return 0;
              }
            },
            { timeout: 120_000, interval: 1_000 },
          )
          .toBe(200);
      } catch (error) {
        // `expect.poll`'s message option is a plain string, evaluated before
        // the log exists — so the evidence is attached here instead.
        throw new Error(
          `${(error as Error).message}\nlast status ${lastStatus}; dev server said:\n${devLog.slice(-4000)}`,
        );
      }
      // Drafts are on this page, so nobody else on the network may open it.
      const elsewhere = Object.values(networkInterfaces())
        .flatMap((all) => all ?? [])
        .find(({ family, internal }) => family === "IPv4" && !internal);
      if (elsewhere !== undefined) {
        await expect(fetch(`http://${elsewhere.address}:3217/`), elsewhere.address).rejects.toThrow(
          "fetch failed",
        );
      }
      // Proof we reached OUR server: the record's MACHINE identity, which is
      // `name:` in the instance and not the display title every KSoR starter
      // shares (record spec §3).
      expect(
        await (await fetch("http://localhost:3217/llms.txt")).text(),
        "the dev server must be this project's",
      ).toContain("- name: walkthrough");
      const page = await (await fetch("http://localhost:3217/docs/pictured/")).text();
      const copy = /<source type="image\/webp" srcSet="([^"]+)"/.exec(page)?.[1];
      expect(copy, `the preview offers no copy: ${devLog.slice(-2000)}`).toBeDefined();
      const sent = await fetch(`http://localhost:3217${copy?.replaceAll("&amp;", "&")}`);
      expect([sent.status, sent.headers.get("content-type")]).toEqual([200, "image/webp"]);
      expect(page, "a picture on another website").toContain('src="https://example.com/away.png"');
      const marker = "hot-reload-proof-4173";
      // A committed, approved starter — so the edit re-dates it (see
      // `appendToStable`), which is what an adopter's own agent has to do.
      appendToStable("what-is-a-ksor", `\n${marker}\n`);
      try {
        await expect
          .poll(async () => (await fetch(url)).text(), { timeout: 60_000, interval: 2_000 })
          .toContain(marker);
      } catch (error) {
        // Which HALF broke. The path is two steps — the record watcher carries
        // the edit into the staged copy (`lib/stage-knowledge.ts`, whose
        // refresh swallows every error by design so a half-saved file cannot
        // take the dev server down), and the shell rebuilds the page from that
        // copy. A bare "the page never showed it" names neither, and the two
        // have different fixes.
        const staged = path.join(
          project,
          "system",
          "site",
          ".staged-knowledge",
          "what-is-a-ksor.md",
        );
        const carried = existsSync(staged) && readFileSync(staged, "utf8").includes(marker);
        throw new Error(
          `${(error as Error).message}\nthe staged copy ${carried ? "DID" : "did NOT"} receive the edit` +
            `\ndev server said:\n${devLog.slice(-4000)}`,
        );
      }
      // The preview's own search reads the same edit.
      const asked = async (): Promise<string | undefined> => {
        const search = recordSearch("/api/search", async (file) =>
          (await fetch(`http://localhost:3217${file}`)).json(),
        );
        return (await search(marker)).rows[0]?.url;
      };
      await expect
        .poll(() => asked().catch(String), { timeout: 60_000, interval: 2_000 })
        .toBe("/docs/what-is-a-ksor");
      // Markdown here turns the adopter's own `pnpm check` red, and Next has
      // twice shipped a feature that writes some (16.3, 16.5).
      const site = path.join(project, "system", "site");
      const authored = readdirSync(site).filter((name) => name.endsWith(".md"));
      expect(authored, "Next wrote markdown into system/site").toEqual([]);
    } finally {
      try {
        if (dev.pid !== undefined) process.kill(-dev.pid, "SIGTERM");
        else dev.kill("SIGTERM");
      } catch {
        dev.kill("SIGTERM");
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      rmSync(pictured, { force: true });
      rmSync(picture, { force: true });
    }
  }, 240_000);

  // specs/ksor/site-governance/spec.md — the record enforces a governance
  // vocabulary on every document, and until this landed the site parsed four of
  // those keys and threw them away. Asserted on the SHIPPED BYTES of a static
  // export, not on a component in isolation: the failure this prevents is a
  // superseded document served looking exactly like an approved one.
  /**
   * The negative half of study attachments, on shipped bytes.
   *
   * Everything here was verified by hand while building the feature; it lives
   * in the suite because "an attachment is not a document" is one glob away
   * from silently becoming false, and every surface it protects derives from
   * that one collection.
   */
  // Two full scaffold builds, so it needs a build-sized timeout like its
  // neighbours rather than the 30s default — found on CI, where the pair took
  // 35.9s and timed out mid-sweep while passing locally in under it. And the
  // canary files are removed in a `finally`: a test that writes into
  // `knowledge/` and cleans up on its last line hands its mess to the next
  // test on any failure, which is how one red test becomes three.
  it("publishes a summary and a deck on their document's page, and NOWHERE else", () => {
    const outDir = path.join(project, "system", "site", "out");
    const knowledge = path.join(project, "knowledge");
    const parent = path.join(knowledge, "attach-host.md");
    try {
      // Byte-identity is the sharpest form of "the parent is untouched": capture
      // the markdown twin and both agent surfaces BEFORE the attachments exist.
      writeFileSync(
        parent,
        concept({
          title: "Attach host",
          description: "The document its attachments hang on.",
          order: 30,
          body: "Host body text.",
        }),
      );
      expect(buildScaffold(project).status, "baseline build").toBe(0);
      const before = {
        md: withoutBuildId(readFileSync(path.join(outDir, "md", "attach-host.md"), "utf8")),
        llms: withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8")),
        llmsFull: withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")),
      };

      const SUMMARY_MARK = "zzsummarymarkerzz";
      const CARD_MARK = "zzcardmarkerzz";
      // A summary's frontmatter is exactly `type: Summary` — the profile
      // refuses any other key as a class, because an attachment inherits its
      // parent's governance and may claim none of its own (record spec §1).
      writeFileSync(
        path.join(knowledge, "attach-host.summary.md"),
        `---\ntype: Summary\n---\n\nA precis ${SUMMARY_MARK}.\n`,
      );
      writeFileSync(
        path.join(knowledge, "attach-host.flashcards.yaml"),
        `deck:\n  title: Host deck\ncards:\n  - front: Q ${CARD_MARK}?\n    back: A ${CARD_MARK}.\n`,
      );
      expect(buildScaffold(project).status, "build with attachments").toBe(0);

      // The parent's own bytes did not move.
      expect(withoutBuildId(readFileSync(path.join(outDir, "md", "attach-host.md"), "utf8"))).toBe(
        before.md,
      );
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8"))).toBe(before.llms);
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8"))).toBe(
        before.llmsFull,
      );

      // No route, no markdown twin.
      expect(existsSync(path.join(outDir, "docs", "attach-host.summary"))).toBe(false);
      expect(existsSync(path.join(outDir, "md", "attach-host.summary.md"))).toBe(false);

      // Present on the parent's page — and in the SERVER HTML, not behind a click.
      const page = readFileSync(path.join(outDir, "docs", "attach-host", "index.html"), "utf8");
      expect(page, "the summary is not in the parent's server-rendered HTML").toContain(
        SUMMARY_MARK,
      );
      expect(page, "the deck is not in the parent's server-rendered HTML").toContain(CARD_MARK);

      // And nowhere else in the whole export. A file-by-file sweep, so a new
      // surface added later cannot quietly start carrying them.
      const carriers: string[] = [];
      const sweep = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            sweep(full);
            continue;
          }
          const text = readFileSync(full, "utf8");
          if (text.includes(SUMMARY_MARK) || text.includes(CARD_MARK)) {
            carriers.push(path.relative(outDir, full));
          }
        }
      };
      sweep(outDir);
      expect(
        carriers.length,
        `attachment text must appear only on its document's own page — found in: ${carriers.join(", ")}`,
      ).toBeGreaterThan(0);
      for (const file of carriers) {
        expect(file.startsWith(path.join("docs", "attach-host")), `leaked into ${file}`).toBe(true);
      }
    } finally {
      for (const leftover of [
        parent,
        path.join(knowledge, "attach-host.summary.md"),
        path.join(knowledge, "attach-host.flashcards.yaml"),
      ]) {
        rmSync(leftover, { force: true });
      }
    }
  }, 300_000);

  /**
   * A quiz is an attachment on the same rule, so the exclusion is inherited
   * rather than re-implemented. What is NEW and needs its own proof is the
   * audit: it runs inside the schema, so a quiz a reader could pass by
   * guessing must stop the BUILD rather than being published.
   */
  it("publishes a quiz on its document's page only, and refuses a guessable one", () => {
    const outDir = path.join(project, "system", "site", "out");
    const knowledge = path.join(project, "knowledge");
    const parent = path.join(knowledge, "quiz-host.md");
    const quizFile = path.join(knowledge, "quiz-host.quiz.yaml");
    try {
      writeFileSync(
        parent,
        concept({
          title: "Quiz host",
          description: "The document its quiz hangs on.",
          order: 31,
          body: "Host body.",
        }),
      );
      expect(buildScaffold(project).status, "baseline build").toBe(0);
      const before = {
        md: withoutBuildId(readFileSync(path.join(outDir, "md", "quiz-host.md"), "utf8")),
        llms: withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8")),
        llmsFull: withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")),
      };

      const MARK = "zzquizmarkerzz";
      /** Answers cycle and options match in length, so the audit is silent. */
      const clean = [0, 1, 2, 3, 0, 1]
        .map(
          (answer, i) =>
            `  - question: Question ${i} ${MARK} on a wholly separate matter here\n` +
            `    options: ["option alpha", "option gamma", "option delta", "option omega"]\n` +
            `    answer: ${answer}\n` +
            `    explanation: It follows from the document.\n`,
        )
        .join("");
      writeFileSync(quizFile, `quiz:\n  title: Host quiz\nquestions:\n${clean}`);
      expect(buildScaffold(project).status, "build with a well-formed quiz").toBe(0);

      // The parent's own bytes did not move.
      expect(withoutBuildId(readFileSync(path.join(outDir, "md", "quiz-host.md"), "utf8"))).toBe(
        before.md,
      );
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8"))).toBe(before.llms);
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8"))).toBe(
        before.llmsFull,
      );

      // No route, no markdown twin.
      expect(existsSync(path.join(outDir, "docs", "quiz-host.quiz"))).toBe(false);
      expect(existsSync(path.join(outDir, "md", "quiz-host.quiz.yaml"))).toBe(false);

      // Present on the parent's page, in the SERVER HTML rather than behind a click.
      const page = readFileSync(path.join(outDir, "docs", "quiz-host", "index.html"), "utf8");
      expect(page, "the quiz is not in the parent's server-rendered HTML").toContain(MARK);

      // And nowhere else in the whole export.
      const carriers: string[] = [];
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (readFileSync(full, "utf8").includes(MARK)) {
            carriers.push(path.relative(outDir, full));
          }
        }
      };
      walk(outDir);
      expect(carriers.length, "control: the quiz IS published somewhere").toBeGreaterThan(0);
      for (const file of carriers) {
        expect(file.startsWith(path.join("docs", "quiz-host")), `leaked into ${file}`).toBe(true);
      }

      // Now the audit. Every answer at the same index is the predecessor's
      // shipped bug — 451 questions of it — and it must stop the build.
      const biased = [0, 0, 0, 0, 0, 0]
        .map(
          (answer, i) =>
            `  - question: Question ${i} ${MARK} on a wholly separate matter here\n` +
            `    options: ["option alpha", "option gamma", "option delta", "option omega"]\n` +
            `    answer: ${answer}\n` +
            `    explanation: It follows from the document.\n`,
        )
        .join("");
      writeFileSync(quizFile, `quiz:\n  title: Host quiz\nquestions:\n${biased}`);
      const refused = buildScaffold(project);
      expect(refused.status, "a guessable quiz must refuse the build").not.toBe(0);
      const output = `${refused.stdout ?? ""}${refused.stderr ?? ""}`;
      expect(output, "the refusal must name the rule").toContain("ksor-quiz-answer-bias");
      expect(output, "and name the questions to fix").toMatch(/questions .*1/);
    } finally {
      for (const leftover of [parent, quizFile]) rmSync(leftover, { force: true });
    }
  }, 300_000);

  /**
   * Why validate.yml has a second job. Both faults below pass the format
   * checker, which reads neither document history nor a quiz, and used to be
   * found only after the merge, by whoever built the site. The commands are read
   * from the emitted file, so a job that stopped building goes red here.
   */
  it("refuses on a pull request what the format checker lets through", () => {
    const workflow = parseYaml(
      readFileSync(path.join(project, ".github", "workflows", "validate.yml"), "utf8"),
    ) as { jobs: Record<"check" | "build", { steps: { run?: string }[] }> };
    const run = (job: "check" | "build"): { status: number | null; output: string } => {
      const command = workflow.jobs[job].steps.at(-1)?.run ?? "";
      expect(command, `the last step of ${job}`).not.toBe("");
      const result = spawnSync(command, { cwd: project, encoding: "utf8", shell: true });
      return { status: result.status, output: `${result.stdout}${result.stderr}` };
    };
    const starter = path.join(project, "knowledge", "what-is-a-ksor.md");
    const quizFile = path.join(project, "knowledge", "what-is-a-ksor.quiz.yaml");
    const found = readFileSync(starter, "utf8");
    const refusedOnlyByTheBuild = (reason: string): void => {
      const quick = run("check");
      expect(quick.status, quick.output).toBe(0);
      const full = run("build");
      expect(full.status, full.output.slice(-2000)).not.toBe(0);
      expect(full.output).toContain(reason);
    };
    try {
      // The test before this one removed its own document and left the index
      // that names it. Settled first, or the quick check refuses that instead.
      const settled = spawnSync(process.execPath, [distCli, "build"], {
        cwd: project,
        encoding: "utf8",
      });
      expect(settled.status, `${settled.stdout}${settled.stderr}`).toBe(0);
      // One character over the site's limit for a question.
      writeFileSync(
        quizFile,
        `quiz:\n  title: Too long\nquestions:\n` +
          `  - question: ${"q".repeat(401)}\n` +
          `    options: ["option alpha", "option gamma"]\n` +
          `    answer: 0\n    explanation: It follows from the document.\n`,
      );
      refusedOnlyByTheBuild("questions.0.question");
      rmSync(quizFile);

      // From the text git holds: the hot-reload test re-dates this document, and
      // an edit under a date newer than the last commit is not a stale approval.
      const inGit = spawnSync("git", ["show", "HEAD:knowledge/what-is-a-ksor.md"], {
        cwd: project,
        encoding: "utf8",
      }).stdout;
      writeFileSync(starter, `${inGit}\nOne sentence nobody approved.\n`);
      refusedOnlyByTheBuild("ksor-generated-stale");
    } finally {
      rmSync(quizFile, { force: true });
      writeFileSync(starter, found);
    }
  }, 300_000);

  /**
   * A presentation the record OWNS. The attachment guarantees are inherited
   * from the one rule and proved for the quiz already; what is new here is
   * that a deck must ship WHOLE in the html — a reader without JavaScript, a
   * crawler and an agent parsing the page all get every slide — and that it
   * must reach no third party at all.
   */
  it("publishes an owned deck whole in the html, reaching nobody", async () => {
    const outDir = path.join(project, "system", "site", "out");
    const knowledge = path.join(project, "knowledge");
    const parent = path.join(knowledge, "deck-host.md");
    const deckFile = path.join(knowledge, "deck-host.slides.yaml");
    try {
      writeFileSync(
        parent,
        concept({
          title: "Deck host",
          description: "The document its deck hangs on.",
          order: 32,
          body: "Host body.",
        }),
      );
      expect(buildScaffold(project).status, "baseline build").toBe(0);
      const before = {
        md: withoutBuildId(readFileSync(path.join(outDir, "md", "deck-host.md"), "utf8")),
        llms: withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8")),
        llmsFull: withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")),
      };

      const MARKS = ["zzslideonezz", "zzslidetwozz", "zzslidethreezz"];
      const NOTE = "zznotemarkerzz";
      writeFileSync(
        deckFile,
        `slides:\n  title: Host deck\ndeck:\n` +
          MARKS.map(
            (m, i) =>
              `  - heading: Slide ${i} ${m}\n` +
              `    bullets: ["a point about ${m}", "a second point, as long as one usually is on a slide"]\n` +
              (i === 0 ? `    note: ${NOTE}\n` : ""),
          ).join(""),
      );
      expect(buildScaffold(project).status, "build with an owned deck").toBe(0);

      const page = readFileSync(path.join(outDir, "docs", "deck-host", "index.html"), "utf8");

      // EVERY slide, not just the visible one. This is the clause that fails
      // the moment somebody builds the deck on mount instead of on the server.
      for (const mark of MARKS) {
        expect(page, `slide "${mark}" is not in the server-rendered html`).toContain(mark);
      }
      expect(page, "the presenter note is not in the html").toContain(NOTE);

      // Reaches nobody: an owned deck has no frame and no third-party url.
      expect(page, "an owned deck must not ship an iframe").not.toContain("<iframe");

      // The parent's own bytes did not move.
      expect(withoutBuildId(readFileSync(path.join(outDir, "md", "deck-host.md"), "utf8"))).toBe(
        before.md,
      );
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms.txt"), "utf8"))).toBe(before.llms);
      expect(withoutBuildId(readFileSync(path.join(outDir, "llms-full.txt"), "utf8"))).toBe(
        before.llmsFull,
      );

      // No route, no markdown twin.
      expect(existsSync(path.join(outDir, "docs", "deck-host.slides"))).toBe(false);
      expect(existsSync(path.join(outDir, "md", "deck-host.slides.yaml"))).toBe(false);

      // And nowhere else in the export.
      const carriers: string[] = [];
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (readFileSync(full, "utf8").includes(MARKS[0] ?? "")) {
            carriers.push(path.relative(outDir, full));
          }
        }
      };
      walk(outDir);
      expect(carriers.length, "control: the deck IS published somewhere").toBeGreaterThan(0);
      for (const file of carriers) {
        expect(file.startsWith(path.join("docs", "deck-host")), `leaked into ${file}`).toBe(true);
      }

      // On a phone a slide of two bullets ran into the deck's own footer.
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(url.pathname)}`);
          const file = existsSync(path.join(target, "index.html"))
            ? path.join(target, "index.html")
            : target;
          if (url.host !== "ksor.test" || !existsSync(file)) {
            await route.fulfill({ status: 404, body: "not found" });
            return;
          }
          await route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
        });
        const tab = await context.newPage();
        await tab.goto("http://ksor.test/docs/deck-host/", { waitUntil: "networkidle" });
        for (const [i, mark] of MARKS.entries()) {
          if (i > 0) await tab.getByRole("button", { name: "Next", exact: true }).click();
          const slide = await tab.locator(".ksor-stage").evaluate((stage) => {
            const slides = [...stage.querySelectorAll("article")];
            const shown = slides.filter((s) => getComputedStyle(s).visibility === "visible");
            const footer = stage.querySelector("article ~ div")?.getBoundingClientRect().top;
            return {
              shown: shown.map((s) => s.querySelector("h3")?.textContent),
              gap:
                (footer ?? 0) - (shown[0]?.lastElementChild?.getBoundingClientRect().bottom ?? 0),
            };
          });
          expect(slide.shown, "one slide at a time").toEqual([`Slide ${i} ${mark}`]);
          expect(slide.gap, "pixels between the last bullet and the footer").toBeGreaterThan(0);
        }
      } finally {
        await browser.close();
      }

      // Two sources have no answer to which one governs, so the build refuses.
      writeFileSync(
        deckFile,
        `slides:\n  title: Host deck\n` +
          `  url: https://docs.google.com/presentation/d/abc123/edit\n` +
          `deck:\n  - heading: Slide zero ${MARKS[0]}\n`,
      );
      const refused = buildScaffold(project);
      expect(refused.status, "a deck declaring both sources must refuse").not.toBe(0);
      const output = `${refused.stdout ?? ""}${refused.stderr ?? ""}`;
      expect(output).toContain("ksor-slides-two-sources");
    } finally {
      for (const leftover of [parent, deckFile]) rmSync(leftover, { force: true });
    }
  }, 300_000);

  /**
   * Tabs, authored in CommonMark.
   *
   * The failure this pins is SILENT. `remarkCodeTab` takes a `Tabs` option,
   * and only its `CodeBlockTabs` branch honours `tab-group` — the other drops
   * it and renders tabs that look correct and do not sync, so a reader on a
   * ten-section document picks their tool ten times. Nothing errors, so only
   * an assertion on the shipped bytes catches it.
   */
  it("gives a new record its reading surface, with nothing configured", () => {
    const outDir = path.join(project, "system", "site", "out");
    const doc = path.join(project, "knowledge", "surface-host.md");
    try {
      writeFileSync(
        doc,
        concept({
          title: "Surface host",
          description: "Every affordance a record gets with nothing configured.",
          order: 33,
          body:
            "> [!WARNING]\n> zzalertbodyzz\n\n" +
            "| Head | Other |\n| --- | --- |\n| zzcellzz | second |\n\n" +
            ["", "text", "txt", "plaintext", "zzunknownzz"]
              .map((language) => `\`\`\`${language}\nzzverbatimzz\n\`\`\``)
              .join("\n\n") +
            "\n\n```js\nzzcodezz();\n```",
        }),
      );
      expect(buildScaffold(project).status, "build with the affordances").toBe(0);

      const page = readFileSync(path.join(outDir, "docs", "surface-host", "index.html"), "utf8");

      // A block that is not code is set as a passage, whatever it says it is.
      const kinds = [...page.matchAll(/<code class="(?<kind>language-[^"]*)"/g)];
      expect(kinds.map((kind) => kind.groups!.kind)).toEqual([
        ...Array.from({ length: 5 }, () => "language-text"),
        "language-js",
      ]);

      // The alert became a callout. Its marker must NOT survive as text: a
      // record that writes `[!WARNING]` and reads `[!WARNING]` got nothing.
      expect(page, "the alert did not become a callout").toContain("--callout-color");
      expect(page, "the marker was served as literal text").not.toContain("[!WARNING]");
      expect(page).toContain("zzalertbodyzz");

      // And the agent surface keeps what the author wrote, because the
      // conversion is a rehype step. This is the clause that fails if anyone
      // moves it to remark.
      const twin = readFileSync(path.join(outDir, "md", "surface-host.md"), "utf8");
      expect(twin, "the markdown twin lost the author's alert").toContain("[!WARNING]");
      expect(twin, "the markdown twin served a React component").not.toContain("Callout");

      // The stylesheet SHIPS the rules — asserted on the built bytes rather
      // than on the source, because a rule that never reaches the export is a
      // default the adopter does not have.
      const stylesheets: string[] = [];
      const collect = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) collect(full);
          else if (entry.name.endsWith(".css")) stylesheets.push(readFileSync(full, "utf8"));
        }
      };
      collect(path.join(outDir, "_next"));
      const css = stylesheets.join("");
      expect(stylesheets.length, "the export shipped no stylesheet at all").toBeGreaterThan(0);
      for (const rule of [
        "--callout-color", // callouts are tinted and ruled
        "thead", // the table head is a band
        "nth-child(odd)", // and its rows alternate
        "data-wrapped", // a long line can be unwrapped
        "code:not(.language-text)", // a language-less block is set as a passage
        "[data-active]", // the chosen tool tab carries its colour
      ]) {
        expect(css, `the export does not carry the rule for ${rule}`).toContain(rule);
      }
    } finally {
      rmSync(doc, { force: true });
    }
    // A full scaffold build, so it needs a build-sized timeout rather than the
    // tier's 30s default — like every other clause here that builds.
  }, 300_000);

  it("names a folder after its overview, and opens it from the folder's own row", () => {
    const outDir = path.join(project, "system", "site", "out");
    const dir = path.join(project, "knowledge", "ai-worker");
    try {
      mkdirSync(dir, { recursive: true });
      const page = { description: "D.", body: "Body." };
      writeFileSync(path.join(dir, "overview.md"), concept({ ...page, title: "The AI Worker" }));
      writeFileSync(path.join(dir, "loop.md"), concept({ ...page, title: "The loop" }));
      expect(buildScaffold(project).status, "build with an overview").toBe(0);

      expect(readFileSync(path.join(project, "knowledge", "index.md"), "utf8")).toContain(
        "* [The AI Worker](ai-worker/)",
      );
      const html = readFileSync(path.join(outDir, "docs/ai-worker/loop/index.html"), "utf8");
      expect(html).not.toContain("Ai worker");
      const sidebar = /<aside[^>]*id="nd-sidebar".*?<\/aside>/s.exec(html)?.[0] ?? "";
      const rows = [...sidebar.matchAll(/<a[^>]*href="\/docs\/ai-worker\/[^"]*"/g)].map(
        (m) => /href="([^"]*)"/.exec(m[0])?.[1],
      );
      // One row for the folder, which is its overview, and one for the page.
      expect(rows).toEqual(["/docs/ai-worker/overview/", "/docs/ai-worker/loop/"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  /** Every file of the export that holds `text`: the promise is about all of them. */
  const exportHolding = (text: string): string[] => {
    const holding: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (readFileSync(full).includes(text)) holding.push(full);
      }
    };
    walk(path.join(project, "system", "site", "out"));
    return holding;
  };

  it("publishes an editor's note on no surface at all, and builds with one in a heading", () => {
    const outDir = path.join(project, "system", "site", "out");
    const knowledge = path.join(project, "knowledge");
    const doc = path.join(knowledge, "noted.md");
    const summary = path.join(knowledge, "noted.summary.md");
    const deck = path.join(knowledge, "noted.flashcards.yaml");
    const sim = path.join(knowledge, "noted-old.sim.html");
    try {
      writeFileSync(sim, "<!doctype html><title>zzsimzz</title>");
      writeFileSync(
        doc,
        concept({
          title: "Noted",
          description: "Carries a note in every place an editor leaves one.",
          extra: "# zznotezz\ncampus: north # zznotezz\n",
          body: [
            "## Shipping <!-- zznotezz --> rates",
            "One <!-- zznotezz --> two.",
            "<!--\nzznotezz [the old one](noted-old.sim.html)\n-->",
            "[//]: # (zznotezz)",
            "| a |\n| - |\n| 1 <!-- zznotezz --> |",
            "Write `<!-- zzcodezz -->` to hide a word.",
            "## <!-- zznotezz -->",
          ].join("\n\n"),
        }),
      );
      writeFileSync(summary, "---\ntype: Summary\n---\n\nShort. <!-- zznotezz -->\n");
      writeFileSync(
        deck,
        "# zznotezz\ndeck:\n  title: Noted\ncards:\n  - front: What is it? # zznotezz\n    back: A page.\n",
      );
      const built = buildScaffold(project);
      expect(built.status, `build with notes\n${built.stderr}`).toBe(0);

      expect(exportHolding("zznotezz")).toEqual([]);
      expect(exportHolding("zzsimzz"), "a file only a note names").toEqual([]);
      const twin = readFileSync(path.join(outDir, "md", "noted.md"), "utf8");
      expect(twin).toContain("campus: north\n");
      expect(twin).toContain("## Shipping rates\n\nOne <!-- --> two.\n\n<!-- -->\n");
      expect(twin, "code is the document's own words").toContain("`<!-- zzcodezz -->`");
      const page = readFileSync(path.join(outDir, "docs", "noted", "index.html"), "utf8");
      expect(page, "the address of a heading without its note").toContain('id="shipping-rates"');
    } finally {
      for (const file of [doc, summary, deck, sim]) rmSync(file, { force: true });
    }
  }, 300_000);

  it("gives headings the addresses the record checker says they have", () => {
    const outDir = path.join(project, "system", "site", "out");
    const doc = path.join(project, "knowledge", "headed.md");
    const summary = path.join(project, "knowledge", "headed.summary.md");
    const picture = path.join(project, "knowledge", "dot.png");
    const body = [
      "# Returns & refunds: 1.2 - what's new?",
      "## Same",
      "## Same",
      "## Same 1",
      "### Why `max_tokens` is _hard_ and **[linked](https://x.example)**",
      "## Terms &amp; Q\\&A",
      "## Mine [#our-own]",
      "## A picture ![alt words](dot.png) here",
      "## The limit $x^2$ and 100%",
      "## Noted <!-- ask Kim --> twice",
      "Under\n---",
      "> ## In a quote",
      "- ## In a list",
      "```sh\n# no heading\n```",
      "## واپسی کی پالیسی",
      "## 退货 政策",
      "## Emoji 🎉 done",
    ].join("\n\n");
    const short = "## In short\n\nText.\n\n## Same\n";
    try {
      writeFileSync(
        doc,
        concept({ title: "Headed", description: "Holds every kind of heading.", body }),
      );
      writeFileSync(summary, `---\ntype: Summary\n---\n\n${short}`);
      const dot =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      writeFileSync(picture, Buffer.from(dot, "base64"));
      const built = buildScaffold(project);
      expect(built.status, `build with headings\n${built.stderr}`).toBe(0);
      const page = readFileSync(path.join(outDir, "docs", "headed", "index.html"), "utf8");
      const ids = [...page.matchAll(/<h[1-6][^>]* id="([^"]*)"/g)].map((m) => m[1]);
      const expected = [...headingIds(body).ids, ...headingIds(short).ids];
      expect(ids.toSorted()).toEqual(expected.toSorted());
    } finally {
      for (const file of [doc, summary, picture]) rmSync(file, { force: true });
    }
  }, 300_000);

  /**
   * `language:` (record spec §2.8). The author's Urdu must read right to left
   * and be announced as Urdu; the site's own English around it must not, and a
   * formula, a diagram and a command look the same whichever way the page reads.
   */
  it("reads an Urdu document right to left, and nothing else on its page", async () => {
    const outDir = path.join(project, "system", "site", "out");
    const knowledge = path.join(project, "knowledge");
    const instance = path.join(project, "instance.md");
    const instanceBefore = readFileSync(instance, "utf8");
    const fence = "```";
    const drawing = [
      "$`x^2 + \\frac{1}{2}`$",
      "",
      `${fence}mermaid`,
      "flowchart LR",
      "  Q[Question] --> A[Answer]",
      fence,
    ].join("\n");
    const files: Record<string, string> = {
      "urdu.md": concept({
        // A Latin word between two Urdu ones: set from the left, they change places.
        title: "نئے PTCL کی پالیسی",
        description: "ہم کتنے دن میں واپسی قبول کرتے ہیں۔",
        order: 1,
        extra: 'language: ur\nsources:\n  - { id: one, resource: "file:policy.pdf" }\n',
        ksor: "  moved_from: [urdu-was]\n",
        body: [
          "ہم `npm test` تیس دن میں واپسی قبول کرتے ہیں۔[^one]",
          "## کتنے دن؟",
          "- [x] رسید\n- [ ] تصویر",
          "> [!NOTE]\n> رسید ساتھ لائیں۔",
          "| دن | رقم |\n| -- | -- |\n| تیس | پوری |",
          `${fence}\nرسید دکھائیں۔\n${fence}`,
          `${fence}sh\npnpm build\n${fence}`,
          drawing,
          '[مشق کریں](https://sims.example.org/x "embed")',
          "[^one]: پالیسی، صفحہ تین۔",
        ].join("\n\n"),
      }),
      "urdu-tools.md": concept({
        title: "اوزار",
        description: "ایک کام، تین اوزار۔",
        extra: "language: ur\n",
        body: ["npm", "pnpm", "bun"]
          .map(
            (tool) => `${fence}sh tab="${tool}" tab-group="tool"\n${tool} run zz${tool}\n${fence}`,
          )
          .join("\n\n"),
      }),
      "urdu.summary.md": "---\ntype: Summary\n---\n\nتیس دن میں واپسی۔\n",
      "urdu.quiz.yaml":
        "quiz:\n  title: مشق\nquestions:\n  - question: کتنے دن؟\n    options: [دس دن, تیس دن]\n" +
        "    answer: 1\n    explanation: پالیسی تیس دن کہتی ہے۔\n    source: کتنے دن\n",
      "urdu.flashcards.yaml":
        "deck:\n  title: یاد رکھیں\ncards:\n  - front: کتنے دن؟\n    back: تیس دن\n    why: پالیسی میں لکھا ہے۔\n",
      "urdu.slides.yaml":
        "slides:\n  title: پیشکش\ndeck:\n  - heading: واپسی\n    bullets: [تیس دن]\n    note: رسید دکھائیں۔\n",
      "unlabelled.md": concept({
        title: "Unlabelled",
        description: "Says nothing about its language.",
        body: drawing,
      }),
      "own.md": concept({
        title: "Own",
        description: "Says it is in English.",
        extra: "language: en\n",
        body: "Text.",
      }),
    };
    const page = (name: string): string =>
      readFileSync(path.join(outDir, "docs", name, "index.html"), "utf8");
    try {
      for (const [name, text] of Object.entries(files))
        writeFileSync(path.join(knowledge, name), text);
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const plain = page("unlabelled").replace(/<script[\s\S]*?<\/script>/g, "");
      expect(plain).toContain('<html lang="en"');
      expect(plain.match(/ lang="/g), "the page's own, and no other").toHaveLength(1);
      expect(plain).not.toContain('dir="rtl"');

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const tab = await browser.newPage();
        await tab.route("**/*", async (route) => {
          const { pathname } = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(pathname)}`);
          const index = path.join(target, "index.html");
          const file = existsSync(index) ? index : target;
          if (!existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
          return route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
        });
        /** Every run of words on the page that is announced or set the wrong way. */
        const wrong = (): Promise<string[]> =>
          tab.evaluate(() => {
            const found: string[] = [];
            const texts = document.createTreeWalker(document.querySelector("#nd-page")!, 4);
            while (texts.nextNode()) {
              const text = texts.currentNode.textContent ?? "";
              const around = texts.currentNode.parentElement!;
              if (around.closest("script, style, .ksor-breadcrumb") !== null) continue;
              // The shell writes the name of the button beside a heading.
              if (around.closest(":is(h1, h2, h3, h4, h5, h6) > button") !== null) continue;
              const urdu = /\p{Script=Arabic}/u.test(text);
              if (!urdu && !/[a-z]{3}/i.test(text)) continue;
              const lang = around.closest("[lang]")?.getAttribute("lang");
              const { direction } = getComputedStyle(around);
              const fine = urdu
                ? direction === "rtl" && lang === "ur"
                : direction === "ltr" &&
                  (lang === "en" || around.closest("pre, code, .ksor-diagram, .katex") !== null);
              if (!fine) found.push(`${direction} ${lang} ${text.trim()}`);
            }
            // A name only a screen reader says, on a control among the author's
            // words. The shell writes the one beside a heading.
            for (const el of document.querySelectorAll(
              "#nd-page [lang=ur] [aria-label]:not(:is(h1, h2, h3, h4, h5, h6) > button, .ksor-diagram)",
            )) {
              const label = el.getAttribute("aria-label")!;
              if (/\p{Script=Arabic}/u.test(label)) continue;
              const lang = el.closest("[lang]")?.getAttribute("lang");
              if (lang !== "en") found.push(`${lang} aria-label ${label}`);
            }
            return found;
          });
        /** Where each piece of the formula and the diagram sits inside its own box. */
        const shape = (): Promise<string[]> =>
          tab.evaluate(() =>
            [...document.querySelectorAll(".katex-html, .ksor-diagram svg")].flatMap((box) => {
              const from = box.getBoundingClientRect();
              return [...box.querySelectorAll("*")].map((part) => {
                const at = part.getBoundingClientRect();
                return `${Math.round(at.x - from.x)},${Math.round(at.y - from.y)} ${Math.round(at.width)}`;
              });
            }),
          );
        await tab.goto("http://ksor.test/docs/unlabelled/", { waitUntil: "networkidle" });
        const leftToRight = await shape();
        expect(leftToRight.length, "a formula and a diagram to compare").toBeGreaterThan(10);

        await tab.goto("http://ksor.test/docs/urdu/", { waitUntil: "networkidle" });
        expect(await shape()).toEqual(leftToRight);
        expect(await wrong()).toEqual([]);
        const passage = tab.locator("figure.shiki", { hasText: "رسید دکھائیں۔" });
        const button = (await passage.getByRole("button").boundingBox())!;
        const line = (await passage.locator("code span").last().boundingBox())!;
        expect(button.x + button.width, "the button is not over the text").toBeLessThan(line.x);
        await tab.getByRole("tab", { name: "Summary" }).click();
        const quiz = tab.locator('section[aria-label="Quiz"]');
        await quiz.getByRole("button", { name: "تیس دن" }).click();
        await tab.getByRole("button", { name: "کتنے دن؟" }).click();
        expect(await quiz.getByRole("status").textContent()).toContain("پالیسی تیس دن کہتی ہے۔");
        expect(await wrong(), "with a question answered and a card turned").toEqual([]);

        // An arrow key goes the way it points, and takes the reader to that code.
        await tab.goto("http://ksor.test/docs/urdu-tools/", { waitUntil: "networkidle" });
        const tool = (name: string) => tab.getByRole("tab", { name, exact: true });
        const x = async (name: string): Promise<number> => (await tool(name).boundingBox())!.x;
        await tool("pnpm").click();
        await tab.keyboard.press("ArrowRight");
        const reached = await tab.evaluate(() => document.activeElement!.textContent!);
        expect(await x(reached), `from pnpm to ${reached}`).toBeGreaterThan(await x("pnpm"));
        expect(await tool(reached).getAttribute("aria-selected"), "it is chosen too").toBe("true");
        expect(await tab.getByRole("tabpanel").textContent()).toContain(`zz${reached}`);

        // The site's own lists carry no language, so a title there reads from
        // its own first letter: on the home page, in a folder's list, in the
        // sidebar, on the next page's card and at the document's old address.
        const { title: urdu } = /title: (?<title>.*)/.exec(files["urdu.md"]!)!.groups!;
        await tab.route("**/docs/urdu/", (route) => route.fulfill({ status: 204 }));
        for (const [route, shown] of [
          ["/", 1],
          ["/docs/", 2],
          ["/docs/unlabelled/", 1],
          ["/docs/urdu-was/", 2],
        ] as const) {
          await tab.goto(`http://ksor.test${route}`, { waitUntil: "networkidle" });
          const places = await tab.evaluate((words) => {
            const texts = document.createTreeWalker(document.body, 4);
            const found: string[] = [];
            while (texts.nextNode()) {
              const text = texts.currentNode as Text;
              if (text.data !== words || text.parentElement!.closest("script") !== null) continue;
              const at = (index: number): number => {
                const range = document.createRange();
                range.setStart(text, index);
                range.setEnd(text, index + 1);
                return range.getBoundingClientRect().x;
              };
              if (text.parentElement!.getClientRects().length === 0) continue;
              found.push(at(0) > at(words.length - 1) ? "from the right" : "from the left");
            }
            return found;
          }, urdu!);
          expect(places.length, `${route} shows the title`).toBeGreaterThanOrEqual(shown);
          expect(new Set(places), route).toEqual(new Set(["from the right"]));
        }
        expect(unexpected(await audit(tab, "the old address")).join("\n\n")).toBe("");
      } finally {
        await browser.close();
      }

      // The instance says it for every document; a document's own word wins.
      writeFileSync(instance, instanceBefore.replace("---\n", "---\nlanguage: ur\n"));
      const defaulted = buildScaffold(project);
      expect(defaulted.status, (defaulted.stdout + defaulted.stderr).slice(-2000)).toBe(0);
      expect(page("unlabelled")).toMatch(/<h1[^>]* lang="ur" dir="rtl"/);
      expect(page("own")).toMatch(/<h1[^>]* lang="en" dir="ltr"/);
    } finally {
      writeFileSync(instance, instanceBefore);
      for (const name of Object.keys(files)) rmSync(path.join(knowledge, name), { force: true });
    }
  }, 600_000);

  it("publishes a private key on no surface at all, and says it was withheld", () => {
    const outDir = path.join(project, "system", "site", "out");
    const doc = path.join(project, "knowledge", "private-host.md");
    const policy = path.join(project, ".ksor", "governance.yaml");
    const policyBefore = readFileSync(policy, "utf8");
    try {
      writeFileSync(
        doc,
        concept({
          title: "Private host",
          description: "Carries one key for the team and one for everybody.",
          extra: "editors: [zzprivatezz]\ncampus: zzpubliczz\n",
          body: "Body.",
        }),
      );
      writeFileSync(policy, `${policyBefore}private_keys: [editors]\n`);
      expect(buildScaffold(project).status, "build with a private key").toBe(0);

      const twin = readFileSync(path.join(outDir, "md", "private-host.md"), "utf8");
      expect(twin).toContain("campus: zzpubliczz");
      expect(twin).toContain("# withheld by .ksor/governance.yaml: editors");

      expect(exportHolding("zzprivatezz")).toEqual([]);
    } finally {
      rmSync(doc, { force: true });
      writeFileSync(policy, policyBefore);
    }
  }, 300_000);

  it("frames a link titled `embed`, requests nothing until asked, and leaves /md/ alone", () => {
    const outDir = path.join(project, "system", "site", "out");
    const doc = path.join(project, "knowledge", "embed-host.md");
    const URL = "https://sims.example.org/zzsimzz";
    try {
      writeFileSync(
        doc,
        concept({
          title: "Embed host",
          description: "A document that frames a page it does not carry.",
          body:
            // The marked link, alone in its paragraph.
            `[Play the zzsimzz](${URL} "embed")\n\n` +
            // An ordinary link to the SAME url, which must stay a link — the
            // opt-in is the title, so this pair is the whole rule in one file.
            `See [the zzsimzz](${URL}) for more.`,
        }),
      );
      expect(buildScaffold(project).status, "build with an embed").toBe(0);

      const page = readFileSync(path.join(outDir, "docs", "embed-host", "index.html"), "utf8");

      // Nothing is requested until a reader asks: the built page ships the
      // placeholder, and the frame is created on click. This is the clause
      // that keeps the zero-external-request guarantee true.
      expect(page, "an embed must not ship a frame").not.toContain("<iframe");
      expect(page, "the host must be named, so the click is informed").toContain(
        "sims.example.org",
      );

      // The ordinary link survives as a link.
      expect(page, "the plain link was reframed").toContain("See ");

      // REHYPE, not remark: the agent surface keeps the author's link rather
      // than this site's component. The whole reason for the phase choice.
      const twin = readFileSync(path.join(outDir, "md", "embed-host.md"), "utf8");
      expect(twin, "the markdown twin lost the author's link").toContain(URL);
      expect(twin, "the markdown twin served a React component").not.toContain("<Embed");
    } finally {
      rmSync(doc, { force: true });
    }
    // A full scaffold build, so it needs a build-sized timeout rather than the
    // tier's 30s default — like every other clause here that builds. Ran 41.8s
    // under webpack and timed out at 30s; it had been passing on the margin.
  }, 300_000);

  it("serves a sim the record carries, from this site, under the record's own path", async () => {
    const outDir = path.join(project, "system", "site", "out");
    const dir = path.join(project, "knowledge", "sims-host");
    // A NAMED concept, not the folder's `index.md`: an index is generated by
    // `ksor build` (record spec §8), so a folder's own prose is a document
    // inside it — which is also what puts the sim beside its document.
    const doc = path.join(dir, "loop.md");
    const sim = path.join(dir, "zzloopzz.sim.html");
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        sim,
        `<!doctype html><title>zzsimtitlezz</title><p>zzsimbodyzz</p>
<div style="height:700px"></div><output></output><script>
let session;
try { session = parent.sessionStorage.getItem("ksor.session"); } catch { session = "refused"; }
document.querySelector("output").textContent = self.origin + " " + session;
</script>
`,
      );
      writeFileSync(
        doc,
        concept({
          title: "Sims host",
          description: "A document that carries the page it frames.",
          // Written as a link to the file BESIDE the document, exactly the way
          // a figure is. The served url is derived, never authored.
          body: '[Play it](zzloopzz.sim.html "embed")',
        }),
      );
      expect(buildScaffold(project).status, "build with a carried sim").toBe(0);

      // Published where it can be SERVED, under the record path — so two
      // documents may each own a `zzloopzz.sim.html` without colliding.
      const served = path.join(outDir, "sims", "sims-host", "zzloopzz.html");
      expect(existsSync(served), "the sim was not published where it can be served").toBe(true);
      expect(readFileSync(served, "utf8")).toContain("zzsimbodyzz");

      const page = readFileSync(
        path.join(outDir, "docs", "sims-host", "loop", "index.html"),
        "utf8",
      );
      // The derived url, not the record path.
      expect(page).toContain("/sims/sims-host/zzloopzz.html");
      expect(page, "the record's own path must not reach the page").not.toContain(
        "zzloopzz.sim.html",
      );
      // Still click-to-load, and now honestly described: it IS part of the
      // record, so the panel may not say a third party runs it.
      expect(page, "a sim must not ship a frame").not.toContain("<iframe");
      expect(page).toContain("Part of this record");

      // No route and no markdown twin: a sim is an asset, not a document.
      expect(existsSync(path.join(outDir, "docs", "sims-host", "zzloopzz.sim"))).toBe(false);
      expect(existsSync(path.join(outDir, "md", "sims-host", "zzloopzz.sim.html"))).toBe(false);

      // And it never becomes a document: nothing in the record index names it.
      expect(readFileSync(path.join(outDir, "llms.txt"), "utf8")).not.toContain("zzloopzz");

      // Played in its document it fits, and it runs apart from the site
      // (`sim-isolation` has every way of opening it).
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const tab = await browser.newPage();
        await tab.route("**/*", async (route) => {
          const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
          const file = path.join(
            outDir,
            pathname.endsWith("/") ? `${pathname}index.html` : pathname,
          );
          if (!existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
          return route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
        });
        const errors: string[] = [];
        tab.on("pageerror", (error) => errors.push(error.message));
        await tab.goto("http://ksor.test/docs/sims-host/loop/", { waitUntil: "networkidle" });
        await tab.evaluate(() => sessionStorage.setItem("ksor.session", "a reader"));
        await tab.getByRole("button", { name: "Play it" }).click();
        const outer = tab.locator("figure iframe");
        const inner = outer.contentFrame().locator("iframe").contentFrame();
        await expect.poll(() => inner.locator("output").textContent()).toBe("null refused");
        const content = await inner
          .locator("output")
          .evaluate((el) => Math.ceil(el.getBoundingClientRect().bottom + window.scrollY));
        await expect
          .poll(async () => (await outer.boundingBox())?.height, {
            message: `the page is ${content}px tall`,
          })
          .toBeGreaterThanOrEqual(content);
        expect((await outer.boundingBox())?.height).toBeLessThan(content + 40);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // A full scaffold build, so it needs a build-sized timeout rather than the
    // tier's 30s default — like every other clause here that builds. Ran 41.8s
    // under webpack and timed out at 30s; it had been passing on the margin.
  }, 300_000);

  it("renders code tabs from a fence's info string, and carries the group", () => {
    const knowledge = path.join(project, "knowledge");
    const doc = path.join(knowledge, "tabbed.md");
    try {
      writeFileSync(
        doc,
        concept({
          title: "Tabbed",
          description: "Two ways to run the same command, authored in CommonMark.",
          order: 34,
          body: [
            "Pick one.",
            "",
            '```bash tab="Alpha Tool" tab-group="picker"',
            "zzalphacmdzz --version",
            "```",
            "",
            '```bash tab="Beta Tool" tab-group="picker"',
            "zzbetacmdzz --version",
            "```",
          ].join("\n"),
        }),
      );
      expect(buildScaffold(project).status, "build with tabs").toBe(0);

      const page = readFileSync(
        path.join(project, "system", "site", "out", "docs", "tabbed", "index.html"),
        "utf8",
      );

      // Both variants ship, whichever is selected — a reader with no
      // JavaScript still gets every instruction.
      //
      // Asserted on a SINGLE token, not a phrase: the highlighter splits code
      // into per-token spans, so `zzalphacmdzz --version` never appears as
      // contiguous text in the html and a phrase assertion fails on a feature
      // that works (found on the first run of this test).
      expect(page, "the first tab's code is missing").toContain("zzalphacmdzz");
      expect(page, "the second tab's code is missing").toContain("zzbetacmdzz");

      // The per-tab hook the branding keys on. Ours, not Radix's generated id.
      expect(page).toContain('data-tab-value="Alpha Tool"');
      expect(page).toContain('data-tab-value="Beta Tool"');

      // The group. Without this the tabs render and do not sync, which is the
      // whole point of the CodeBlockTabs branch.
      expect(page, "tab-group did not reach the markup — sync is silently off").toContain("picker");

      // And the fence is not left as a plain code block: a tab strip exists.
      expect(page, "no tablist rendered — the remark plugin did not run").toContain('role="tab"');
    } finally {
      rmSync(doc, { force: true });
    }
  }, 300_000);

  /**
   * Maths, end to end (specs/ksor/math/spec.md §4). The rule's own suite holds
   * which code spans are maths; this holds what a reader and an agent actually
   * receive from a built site, and that a typo stops the build.
   *
   * The browser half serves the export through Playwright's router rather than
   * a second file server: every request to the test host is answered from
   * disk, and anything else is RECORDED and refused — so "zero external
   * requests" is asserted, not assumed, for KaTeX's stylesheet and fonts.
   */
  it("renders maths from GitHub's code-shaped forms, keeps the author's bytes for agents, and refuses invalid TeX", async () => {
    const doc = path.join(project, "knowledge", "maths.md");
    const body = [
      "The roots of a quadratic are",
      "",
      "```math",
      "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
      "```",
      "",
      "so for $`x^2 - 5x + 6 = 0`$ we get $`x = 2`$ or $`x = 3`$, and",
      "$`a_1 * b_2 = c_{[^1]}`$ survives, as does $`f(x](y)`$.",
      "",
      "A plain price stays text: it costs $5 and $10.",
    ].join("\n");
    try {
      writeFileSync(
        doc,
        concept({ title: "Maths", description: "Equations in the record.", order: 36, body }),
      );
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);

      const outDir = path.join(project, "system", "site", "out");
      const page = readFileSync(path.join(outDir, "docs", "maths", "index.html"), "utf8");
      const count = (needle: string): number => page.split(needle).length - 1;
      // One display, five inline. Counted, so a rule that renders only the
      // first expression on a line cannot pass.
      expect(count('class="katex-display"'), "display maths").toBe(1);
      expect(count('class="katex"'), "katex roots (1 display + 5 inline)").toBe(6);
      expect(count("<math"), "MathML for assistive technology").toBe(6);
      expect(page, "currency became maths").toContain("costs $5 and $10");
      expect(page, "a maths fence reached the highlighter").not.toContain("language-math");

      // The agent surfaces carry the author's bytes, not this site's markup.
      const twin = readFileSync(path.join(outDir, "md", "maths.md"), "utf8");
      expect(twin, "the /md/ twin lost the author's TeX").toContain(body);
      expect(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")).toContain(body);

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        for (const colorScheme of ["light", "dark"] as const) {
          const context = await browser.newContext({ colorScheme });
          const external: string[] = [];
          const errors: string[] = [];
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.host !== "ksor.test") {
              external.push(url.href);
              await route.abort();
              return;
            }
            const target = path.resolve(outDir, `.${decodeURIComponent(url.pathname)}`);
            for (const candidate of [target, path.join(target, "index.html")]) {
              if (!candidate.startsWith(outDir + path.sep)) continue;
              try {
                await route.fulfill({
                  body: readFileSync(candidate),
                  contentType: mimeOf(candidate),
                });
                return;
              } catch {
                // a directory, or absent: try the next candidate
              }
            }
            await route.fulfill({ status: 404, body: "not found" });
          });
          const tab = await context.newPage();
          tab.on("pageerror", (err) => errors.push(err.message));
          tab.on("console", (msg) => {
            if (msg.type() === "error") errors.push(msg.text());
          });
          await tab.goto("http://ksor.test/docs/maths/", { waitUntil: "networkidle" });
          const fontLoaded = await tab.evaluate(async () => {
            await document.fonts.ready;
            return document.fonts.check("16px KaTeX_Main");
          });
          expect(fontLoaded, `KaTeX_Main did not load in ${colorScheme}`).toBe(true);
          expect(await tab.locator(".katex").count(), `rendered in ${colorScheme}`).toBe(6);
          expect(external, `external requests in ${colorScheme}: ${external.join(" | ")}`).toEqual(
            [],
          );
          expect(errors, `console errors in ${colorScheme}: ${errors.join(" | ")}`).toEqual([]);
          await context.close();
        }
      } finally {
        await browser.close();
      }

      // A typo refuses the build, naming the record's own file and line.
      writeFileSync(doc, readFileSync(doc, "utf8") + "\nBroken: $`\\frac{1}{`$ here.\n");
      const brokenLine =
        readFileSync(doc, "utf8")
          .split("\n")
          .findIndex((l) => l.startsWith("Broken:")) + 1;
      const refused = buildScaffold(project);
      const output = refused.stdout + refused.stderr;
      expect(refused.status, output.slice(-2000)).not.toBe(0);
      expect(output).toContain("ksor-math-invalid");
      expect(output).toContain(`knowledge/maths.md:${brokenLine}`);
    } finally {
      rmSync(doc, { force: true });
    }
  }, 600_000);

  /**
   * The quiz as a reader takes it (specs/ksor/quiz/spec.md §7, 8, 10, 11).
   */
  it("takes a quiz question with several answers, and says why a wrong choice was wrong", async () => {
    const parent = path.join(project, "knowledge", "asked.md");
    const quizFile = path.join(project, "knowledge", "asked.quiz.yaml");
    const quiz = (reasons: string): string => `quiz:
  title: Asked
questions:
  - question: Which two need a second approver?
    options: [New supplier, Repeat order, Large order]
    answer: [2, 0]
    explanation: The rule names both.
    reasons: ${reasons}
  - question: Who approves?
    options: [A manager, An approver]
    answer: 1
    explanation: Only an approver may.
`;
    try {
      writeFileSync(
        parent,
        concept({ title: "Asked", description: "A quiz host.", order: 39, body: "Text." }),
      );
      writeFileSync(quizFile, quiz("{ 1: Zzrepeatzz is exempt. }"));
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const outDir = path.join(project, "system", "site", "out");
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const tab = await browser.newPage();
        await tab.route("**/*", async (route) => {
          const { pathname } = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(pathname)}`);
          const index = path.join(target, "index.html");
          const file = existsSync(index) ? index : target;
          if (!existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
          return route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
        });
        await tab.goto("http://ksor.test/docs/asked/", { waitUntil: "networkidle" });
        const section = tab.locator('section[aria-label="Quiz"]');
        const option = (name: string) => section.getByRole("button", { name });
        const check = section.getByRole("button", { name: "Check answer" });

        expect(await section.textContent()).toContain("Choose 2.");
        await option("New supplier").click();
        expect(await check.isDisabled(), "one of two picked").toBe(true);
        await option("Repeat order").click();
        await check.click();
        // Half right is not right, and the reader's own mistake comes first.
        const verdict = (await section.getByRole("status").textContent()) ?? "";
        expect(verdict).toContain("the answers are A and C");
        expect(verdict.indexOf("Zzrepeatzz")).toBeGreaterThan(-1);
        expect(verdict.indexOf("Zzrepeatzz")).toBeLessThan(verdict.indexOf("The rule names both"));

        await tab.reload({ waitUntil: "networkidle" });
        expect(await section.textContent(), "kept across a reload").toContain("0 of 1 correct");

        await section.getByRole("button", { name: "Next" }).click();
        await option("An approver").click();
        await section.getByRole("button", { name: "Finish" }).click();
        await tab.getByRole("button", { name: "Start again" }).click();
        await option("Large order").click();
        await option("New supplier").click();
        await check.click();
        expect(await section.getByRole("status").textContent()).toContain("Correct");
      } finally {
        await browser.close();
      }

      writeFileSync(quizFile, quiz("{ 0: It is right. }"));
      const refused = buildScaffold(project);
      expect(refused.status, "reasons that skip a wrong option").not.toBe(0);
      expect(refused.stdout + refused.stderr).toContain("reasons must name every wrong option");
    } finally {
      for (const leftover of [parent, quizFile]) rmSync(leftover, { force: true });
    }
  }, 600_000);

  /** specs/ksor/moved-pages/spec.md §3. The reader is a real one: they answer, the page moves, they come back. */
  it("sends an old address to the page, keeps the reader's answers, and says nothing of a page they may not see", async () => {
    const knowledge = path.join(project, "knowledge");
    const policy = path.join(project, ".ksor", "governance.yaml");
    const policyBefore = readFileSync(policy, "utf8");
    const instanceMd = path.join(project, "instance.md");
    const instanceBefore = readFileSync(instanceMd, "utf8");
    const outDir = path.join(project, "system", "site", "out");
    const folders = ["zz-policies", "zz-money"].map((name) => path.join(knowledge, name));
    const put = (rel: string, text: string): void => {
      const file = path.join(knowledge, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
    const refunds = { title: "Refunds zzrefundszz", description: "How money goes back." };
    const quiz =
      "quiz:\n  title: Refunds\nquestions:\n  - question: How long?\n    options: [Ten days, Thirty days]\n    answer: 1\n    explanation: The rule says thirty.\n";
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      put("zz-policies/refunds.md", concept({ ...refunds, body: "Thirty days." }));
      put("zz-policies/refunds.quiz.yaml", quiz);
      const first = buildScaffold(project);
      expect(first.status, (first.stdout + first.stderr).slice(-2000)).toBe(0);

      let base = "";
      const tab = await browser.newPage();
      const failures: string[] = [];
      tab.on("console", (m) => m.type() === "error" && failures.push(m.text()));
      await tab.route("**/*", async (route) => {
        const { pathname } = new URL(route.request().url());
        const target = path.resolve(outDir, `.${decodeURIComponent(pathname).slice(base.length)}`);
        const index = path.join(target, "index.html");
        const file = existsSync(index) ? index : target;
        if (!pathname.startsWith(base) || !existsSync(file)) {
          return route.fulfill({ status: 404, body: "not found" });
        }
        return route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
      });
      await tab.goto("http://ksor.test/docs/zz-policies/refunds/", { waitUntil: "networkidle" });
      await tab.getByRole("button", { name: "Thirty days" }).click();

      rmSync(folders[0]!, { recursive: true });
      writeFileSync(policy, `${policyBefore}audiences:\n  staff: { description: Staff }\n`);
      const from = (old: string): string => `  moved_from: [${old}]\n`;
      put(
        "zz-money/refunds.md",
        concept({ ...refunds, body: "Thirty days.", ksor: from("zz-policies/refunds") }),
      );
      put("zz-money/refunds.quiz.yaml", quiz);
      put(
        "zz-money/pay.md",
        concept({
          title: "Pay zzsecrettitlezz",
          description: "Staff only.",
          body: "Text.",
          ksor: from("zz-policies/zzsecretoldzz"),
        }).replace("audience: [public]", "audience: [staff]"),
      );
      put(
        "zz-money/fees.md",
        concept({
          title: "Fees",
          description: "Past its review date.",
          body: "Text.",
          extra: "stale_after: 2026-08-03T00:00:00Z\n",
          ksor: from("zz-policies/fees"),
        }),
      );
      // Only a site that says where it is has a sitemap, and gives a search
      // engine a whole address to follow.
      writeFileSync(
        instanceMd,
        instanceBefore.replace("---\n", "---\nsite: { url: https://record.example }\n"),
      );
      const second = buildScaffold(project, { KSOR_BASE_PATH: "/repo" });
      expect(second.status, (second.stdout + second.stderr).slice(-2000)).toBe(0);

      const html = built("docs/zz-policies/refunds/index.html");
      const head = html.slice(0, html.indexOf("</head>"));
      const now = "/repo/docs/zz-money/refunds/";
      expect(head).toContain(`<meta http-equiv="refresh" content="0; url=${now}"/>`);
      expect(head).toContain(`<link rel="canonical" href="https://record.example${now}"/>`);
      expect(html).not.toContain("noindex");
      expect(visible("docs/zz-policies/refunds")).toMatch(
        /This page has moved.*Refunds zzrefundszz/,
      );
      expect(html.slice(html.indexOf("<article"))).toContain(`href="${now}"`);
      expect(built("md/zz-policies/refunds.md")).toBe(
        "This page has moved to /repo/md/zz-money/refunds.md\n",
      );

      // A page agents do not get still leads a person on, and has no pointer for an agent.
      expect(existsSync(path.join(outDir, "docs/zz-policies/fees/index.html"))).toBe(true);
      expect(existsSync(path.join(outDir, "md/zz-policies/fees.md"))).toBe(false);

      expect(exportHolding("zzsecretoldzz"), "the old address of a staff page").toEqual([]);
      expect(exportHolding("zzsecrettitlezz")).toEqual([]);
      for (const rel of ["llms.txt", "sitemap.xml", "api/search", "index.html", "md/index.md"]) {
        expect(built(rel), rel).not.toContain("zz-policies");
      }
      expect(built("sitemap.xml")).toContain("/repo/docs/zz-money/refunds/");
      // On the page itself, where the folder it is in is open.
      const page = built("docs/zz-money/refunds/index.html");
      const sidebar = /<aside[^>]*id="nd-sidebar".*?<\/aside>/s.exec(page)?.[0] ?? "";
      expect(sidebar).toContain("zz-money/refunds");
      expect(sidebar).not.toContain("zz-policies");

      base = "/repo";
      await tab.goto("http://ksor.test/repo/docs/zz-policies/refunds/");
      await tab.waitForURL(`http://ksor.test${now}`);
      const answered = tab.locator('section[aria-label="Quiz"]').getByText("1 of 1 correct");
      await answered.waitFor({ timeout: 10_000 });
      expect(failures).toEqual([]);
    } finally {
      await browser.close();
      writeFileSync(policy, policyBefore);
      writeFileSync(instanceMd, instanceBefore);
      for (const dir of folders) rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);

  /**
   * Diagrams and wide tables, end to end (specs/ksor/diagrams/spec.md §3).
   * Served through Playwright's router for the reason the maths case gives:
   * a request to any other host is recorded, not assumed absent.
   */
  it("draws a mermaid fence at build time, and turns a wide table into cards in a narrow column", async () => {
    const doc = path.join(project, "knowledge", "drawn.md");
    const body = [
      "```mermaid",
      "flowchart TB",
      "  Q[Question] --> A[Zzanswerzz]",
      "```",
      "",
      "```mermaid",
      "flowchart TB",
      "  Zzbrokenzz -->",
      "```",
      "",
      "| Role | Limit | Reviewed |",
      "| ---- | ----: | -------- |",
      "| Manager | 5,000 | Yearly |",
    ].join("\n");
    try {
      writeFileSync(doc, concept({ title: "Drawn", description: "A diagram.", order: 38, body }));
      const build = buildScaffold(project);
      const output = build.stdout + build.stderr;
      expect(build.status, output.slice(-2000)).toBe(0);
      expect(output).toContain("diagram not drawn, shown as its source: knowledge/drawn.md:");

      const outDir = path.join(project, "system", "site", "out");
      expect(readFileSync(path.join(outDir, "md", "drawn.md"), "utf8")).toContain(body);
      expect(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")).toContain(body);

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        for (const [width, colorScheme, cellDisplay] of [
          [390, "dark", "block"],
          [1440, "light", "table-cell"],
        ] as const) {
          const context = await browser.newContext({
            colorScheme,
            viewport: { width, height: 844 },
          });
          const asked: string[] = [];
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            asked.push(url.href);
            const target = path.resolve(outDir, `.${decodeURIComponent(url.pathname)}`);
            const file = existsSync(path.join(target, "index.html"))
              ? path.join(target, "index.html")
              : target;
            if (url.host !== "ksor.test" || !existsSync(file)) {
              await route.fulfill({ status: 404, body: "not found" });
              return;
            }
            await route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
          });
          const tab = await context.newPage();
          await tab.goto("http://ksor.test/docs/drawn/", { waitUntil: "networkidle" });

          const drawing = tab.locator(".ksor-diagram svg:visible");
          expect(await drawing.count(), `one drawing shown in ${colorScheme}`).toBe(1);
          expect(await drawing.textContent()).toContain("Zzanswerzz");
          expect(await tab.locator("pre", { hasText: "Zzbrokenzz" }).count()).toBe(1);

          const cell = tab.locator("table[data-stack] tbody td").nth(1);
          expect(await cell.evaluate((el) => getComputedStyle(el).display)).toBe(cellDisplay);
          const label = await cell.evaluate((el) => getComputedStyle(el, "::before").content);
          expect(label).toBe(width === 390 ? '"Limit"' : "none");
          expect(asked.filter((href) => !href.startsWith("http://ksor.test/"))).toEqual([]);
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(doc, { force: true });
    }
  }, 600_000);

  it("sends a light copy of a picture, keeps the author's own, and lists none in every page's script", async () => {
    const knowledge = path.join(project, "knowledge");
    const site = path.join(project, "system", "site");
    const outDir = path.join(site, "out");
    const pictures: Record<string, Buffer | string> = {
      "zzheavy.png": heavyPng(),
      "zzsideways.jpg": SIDEWAYS_JPEG,
      "zzflat.png": flatPng(),
      "zzmoving.png": animatedPng(),
      "zztall.png": flatPng(640, 16_400),
      "zzdot.gif": GIF,
      "zzmark.svg": SVG,
    };
    const names = Object.keys(pictures);
    // The last two name their file further down, as Markdown also allows.
    const body =
      names.map((name) => `![${name}](./${name})`).join("\n\n") +
      "\n\n![by reference][heavy]\n\n> ![in a quote][side]\n>\n> [side]: ./zzsideways.jpg\n\n" +
      "[heavy]:\n  ./zzheavy.png";
    const doc = path.join(knowledge, "pictures.md");
    // The one link the site itself resolves `sharp` by.
    const sharp = path.join(site, "node_modules", "sharp");
    const away = path.join(site, "node_modules", ".sharp-away");
    const rebuild = (): string => {
      const build = buildScaffold(project);
      const output = build.stdout + build.stderr;
      expect(build.status, output.slice(-2000)).toBe(0);
      return output;
    };
    try {
      for (const [name, bytes] of Object.entries(pictures)) {
        writeFileSync(path.join(knowledge, name), bytes);
      }
      writeFileSync(
        doc,
        concept({ title: "Pictures", description: "Seven kinds.", order: 39, body }),
      );
      // Too tall to be a WebP at all, so it is named and sent as it is.
      expect(rebuild()).toContain("no light copy of knowledge/zztall.png");

      // An upgrade refuses to run over files git does not know (`uncommittedSite`).
      const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], {
        cwd: project,
        encoding: "utf8",
      });
      expect(status.stdout, "control: git sees this record").toContain("knowledge/zzheavy.png");
      expect(status.stdout).not.toContain("picture-copies");

      // What agents read is the author's own link, byte for byte.
      expect(readFileSync(path.join(outDir, "md", "pictures.md"), "utf8")).toContain(body);
      expect(readFileSync(path.join(outDir, "llms-full.txt"), "utf8")).toContain(body);

      const chunks = path.join(outDir, "_next", "static", "chunks");
      const naming = readdirSync(chunks, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".js"))
        .filter((file) => readFileSync(path.join(chunks, file), "utf8").includes("zzheavy"));
      expect(naming, "a script lists the record's pictures").toEqual([]);

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(url.pathname)}`);
          const file = existsSync(path.join(target, "index.html"))
            ? path.join(target, "index.html")
            : target;
          if (url.host !== "ksor.test" || !existsSync(file)) {
            await route.fulfill({ status: 404, body: "not found" });
            return;
          }
          await route.fulfill({ body: readFileSync(file), contentType: mimeOf(file) });
        });
        const tab = await context.newPage();
        await tab.goto("http://ksor.test/docs/pictures/", { waitUntil: "networkidle" });

        const shown = new Map<string, { original: string; drawn: string; size: number[] }>();
        for (const name of names) {
          const picture = await tab.locator(`img[alt="${name}"]`).evaluate(async (node) => {
            const img = node as HTMLImageElement;
            img.loading = "eager";
            await img.decode();
            // The colour a reader sees at the top: which way up it is.
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const pen = canvas.getContext("2d");
            pen?.drawImage(img, 0, 0);
            const [red = 0, , blue = 0] = pen?.getImageData(5, 5, 1, 1).data ?? [];
            const column = img.closest("article")?.clientWidth ?? 0;
            return {
              original: img.getAttribute("src") ?? "",
              drawn: new URL(img.currentSrc).pathname,
              size: [img.naturalWidth, img.naturalHeight],
              redOnTop: red > blue,
              fits: img.getBoundingClientRect().width <= column,
            };
          });
          expect(picture.fits, `${name} is wider than its column`).toBe(true);
          if (name === "zzsideways.jpg") expect(picture.redOnTop, "on its side").toBe(true);
          // The author's own file is published whole, whatever is drawn.
          const published = readFileSync(path.join(outDir, picture.original));
          expect(published.equals(readFileSync(path.join(knowledge, name))), name).toBe(true);
          shown.set(name, picture);
        }

        const copied = names.filter((name) => shown.get(name)?.drawn.endsWith(".webp"));
        expect(copied, "which pictures have a copy").toEqual(["zzheavy.png", "zzsideways.jpg"]);
        for (const [alt, name] of [
          ["by reference", "zzheavy.png"],
          ["in a quote", "zzsideways.jpg"],
        ] as const) {
          const drawn = await tab.locator(`img[alt="${alt}"]`).evaluate(async (node) => {
            const img = node as HTMLImageElement;
            img.loading = "eager";
            await img.decode();
            return new URL(img.currentSrc).pathname;
          });
          expect(drawn, alt).toBe(shown.get(name)?.drawn);
        }
        const heavy = readFileSync(path.join(outDir, shown.get("zzheavy.png")?.drawn ?? ""));
        const original = readFileSync(path.join(knowledge, "zzheavy.png"));
        expect(original.length).toBeGreaterThan(1_000_000);
        expect(heavy.length, `against ${original.length}`).toBeLessThan(original.length / 10);
        expect(shown.get("zzheavy.png")?.size).toEqual([1344, 750]);
        expect(shown.get("zzsideways.jpg")?.size, "upright").toEqual([48, 96]);
      } finally {
        await browser.close();
      }

      // Without sharp the pages are heavier and still right, and one line says so.
      renameSync(sharp, away);
      // Only the copies go: the pages compiled with them are still in Next's cache.
      rmSync(path.join(site, ".picture-copies"), { recursive: true, force: true });
      rmSync(path.join(site, ".next", "cache", "picture-copies"), { recursive: true });
      const output = rebuild();
      expect(output.split("sharp could not be loaded").length - 1, output).toBe(1);
      const html = readFileSync(path.join(outDir, "docs", "pictures", "index.html"), "utf8");
      expect(html).not.toContain("image/webp");
      expect(html).toMatch(/<img[^>]+src="[^"]*zzheavy[^"]*\.png"/);
    } finally {
      if (existsSync(away)) renameSync(away, sharp);
      rmSync(doc, { force: true });
      for (const name of names) rmSync(path.join(knowledge, name), { force: true });
    }
  }, 600_000);

  /**
   * Four things a live project reported about reading a page (2026-12-22):
   * sources listed twice, the phone bar naming a section nobody had reached,
   * "Copy markdown" refused by Safari, and no sitemap.
   */
  it("lists each source once, tracks the reader on a phone, copies inside the click, maps the site", async () => {
    const doc = path.join(project, "knowledge", "cited.md");
    const instance = path.join(project, "instance.md");
    const instanceBefore = readFileSync(instance, "utf8");
    try {
      const filler = Array.from({ length: 30 }, () => "Some ordinary text to scroll past.").join(
        "\n\n",
      );
      writeFileSync(
        doc,
        concept({
          title: "Cited host",
          description: "One source the text cites and one it does not.",
          extra:
            "sources:\n" +
            '  - { id: src-one, resource: "https://example.com/one", title: Declared One }\n' +
            '  - { id: src-two, resource: "https://example.com/two", title: Declared Two }\n',
          body:
            `First claim.[^src-one] Again.[^src-one]\n\n${filler}\n\n## Reached section\n\n` +
            `${filler}\n\n[^src-one]: Footnote words, 2026.`,
        }),
      );
      writeFileSync(
        instance,
        instanceBefore.replace("---\n", "---\nsite: { url: https://record.example }\n"),
      );
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const outDir = path.join(project, "system", "site", "out");

      expect(readFileSync(path.join(outDir, "robots.txt"), "utf8")).toContain(
        "Sitemap: https://record.example/sitemap.xml",
      );
      const sitemap = readFileSync(path.join(outDir, "sitemap.xml"), "utf8");
      expect(sitemap).toContain("<loc>https://record.example/docs/cited/</loc>");
      expect(sitemap).toContain("<lastmod>2026-08-02T00:00:00Z</lastmod>");
      expect(readFileSync(path.join(outDir, "md", "cited.md"), "utf8")).toContain(
        "[^src-one]: Footnote words, 2026.",
      );

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const errors: string[] = [];
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(url.pathname)}`);
          for (const candidate of [target, path.join(target, "index.html")]) {
            if (!candidate.startsWith(outDir + path.sep)) continue;
            try {
              await route.fulfill({
                body: readFileSync(candidate),
                contentType: mimeOf(candidate),
              });
              return;
            } catch {
              // a directory, or absent: try the next candidate
            }
          }
          await route.fulfill({ status: 404, body: "not found" });
        });
        const tab = await context.newPage();
        tab.on("pageerror", (err) => errors.push(err.message));
        // Safari's rule, enforced here: a write is allowed only while the click
        // that asked for it is still running.
        await tab.addInitScript(() => {
          let inClick = false;
          window.addEventListener(
            "click",
            () => {
              inClick = true;
              setTimeout(() => (inClick = false), 0);
            },
            true,
          );
          const state = window as unknown as { copied: string | null };
          state.copied = null;
          Object.defineProperty(navigator, "clipboard", {
            value: {
              write: async (items: ClipboardItem[]) => {
                if (!inClick) throw new DOMException("outside the gesture", "NotAllowedError");
                state.copied = await (await items[0]!.getType("text/plain")).text();
              },
              writeText: async (words: string) => {
                if (!inClick) throw new DOMException("outside the gesture", "NotAllowedError");
                state.copied = words;
              },
            },
          });
        });
        await tab.goto("http://localhost/docs/cited/", { waitUntil: "networkidle" });

        const sources = tab.locator("section", { has: tab.locator("#footnote-label") });
        expect(await tab.getByRole("heading", { name: "Footnotes" }).count()).toBe(0);
        expect(await sources.locator("li").allInnerTexts()).toEqual(
          ["Footnote words, 2026. ↑ ↑2", "Declared Two"].map((line) =>
            expect.stringContaining(line.split(" ↑")[0]!),
          ),
        );
        expect(await tab.getByText("Declared One").count(), "the cited source, twice").toBe(0);
        expect(
          await sources.locator("ol a", { hasText: "Footnote words" }).getAttribute("href"),
        ).toBe("https://example.com/one");
        const number = tab.locator("a[data-footnote-ref]").first();
        const target = await number.getAttribute("href");
        expect(await tab.locator(`li[id="${target!.split("#")[1]}"]`).count()).toBe(1);

        const bar = tab.locator("[data-toc-popover-trigger]");
        expect(await bar.innerText(), "before any scrolling").toBe("Cited host");
        await tab.locator("#reached-section").evaluate((el) => el.scrollIntoView());
        await tab.waitForTimeout(200);
        expect(await bar.innerText(), "after reaching it").toBe("Reached section");
        await bar.click();
        const rows = tab.locator("[data-toc-popover-content] a");
        expect(await rows.allInnerTexts()).toEqual(["Reached section"]);
        await rows.first().click();
        await tab.waitForTimeout(400);
        expect(await rows.count(), "choosing a row closes the bar").toBe(0);

        await tab.getByRole("button", { name: "Export" }).click();
        await tab.getByRole("menuitem", { name: "Copy markdown" }).click();
        await tab.getByRole("menuitem", { name: "Copied" }).waitFor({ timeout: 5000 });
        expect(
          await tab.evaluate(() => (window as unknown as { copied: string | null }).copied),
        ).toContain("[^src-one]: Footnote words, 2026.");
        expect(errors, errors.join(" | ")).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(doc, { force: true });
      writeFileSync(instance, instanceBefore);
    }
  }, 600_000);

  /**
   * The site in the hands of somebody using a keyboard, a screen reader or a
   * finger. axe judges what a program can judge, on every kind of page and in
   * every state a reader puts it in; the rest is asserted by using the page.
   * It is not a screen reader, and passing it is not a claim that one was tried.
   */
  it("can be used by keyboard, screen reader and touch: axe, names, live answers, 24px targets", async () => {
    const knowledge = path.join(project, "knowledge");
    const written = {
      "everything.md": concept({
        title: "Everything at once",
        description: "Every attachment and every kind of block.",
        order: 39,
        extra: 'sources:\n  - { id: src-one, resource: "https://example.com/one", title: One }\n',
        body: `First claim.[^src-one] And [a link](https://example.com/two) with \`inline code\`.

## Code

\`\`\`ts
// A comment, a keyword, a string, a number and a function.
export async function approve(id: string, count = 42): Promise<boolean> {
  return \`document \${id}\`.length > count && /^[a-z]+$/.test(id) && check({ id, "key": true });
}
\`\`\`

\`\`\`diff
- the old line
+ the new line
\`\`\`

\`\`\`
A passage to paste, exactly as written.
\`\`\`

\`\`\`bash tab="Alpha Tool"
alpha --version
\`\`\`

\`\`\`bash tab="Beta Tool"
beta --version
\`\`\`

Or with a tool the site has a colour for.

\`\`\`bash tab="Claude Code"
claude --version
\`\`\`

\`\`\`bash tab="OpenCode"
opencode --version
\`\`\`

## Blocks

| Role | Limit | Reviewed |
| ---- | ----: | -------- |
| Manager | 5,000 | Yearly |
| Director | 50,000 | Quarterly |

- [x] Write the rule
- [ ] Approve the rule

> [!WARNING]
> A warning the reader must not miss.

\`\`\`mermaid
flowchart TB
  Q[Question] --> A[Answer]
\`\`\`

[^src-one]: Footnote words, 2026.`,
      }),
      "everything.summary.md": "---\ntype: Summary\n---\n\nThe short version.\n",
      "everything.flashcards.yaml": `deck:
  title: Recall deck
cards:
  - front: Which copy governs a dispute?
    back: The system of record.
    why: Think about who wins.
  - front: Who approves a document?
    back: An approver the policy names.
`,
      "everything.quiz.yaml": `quiz:
  title: Check yourself
questions:
  - question: Who approves?
    options: [Any manager, An approver]
    answer: 1
    explanation: Only a named approver may.
  - question: Who withdraws?
    options: [The policy names them, Any reader]
    answer: 0
    explanation: The policy names them.
`,
      "everything.slides.yaml": `slides:
  title: The deck
deck:
  - heading: First slide
    bullets: [One point, Another point]
    note: Say hello.
  - heading: Second slide
    lead: The end.
`,
      "long-talk.md": concept({
        title: "A long talk",
        description: "More slides than fit as dots, and not in force yet.",
        order: 40,
        ksor: "  effective_from: 2030-01-01T00:00:00Z\n",
        body: "Text.",
      }),
      "long-talk.slides.yaml": `slides:\n  title: Thirteen slides\ndeck:\n${Array.from(
        { length: 13 },
        (_, i) => `  - heading: Slide ${i + 1}\n    bullets: [A point]\n`,
      ).join("")}`,
    };
    try {
      for (const [name, text] of Object.entries(written)) {
        writeFileSync(path.join(knowledge, name), text);
      }
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const outDir = path.join(project, "system", "site", "out");

      for (const page of ["index", "docs/index", "docs/everything/index", "404"]) {
        const html = readFileSync(path.join(outDir, `${page}.html`), "utf8");
        expect(html.match(/<main[\s>]/g)?.length, `<main> in ${page}.html`).toBe(1);
      }

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      type Options = NonNullable<Parameters<typeof browser.newContext>[0]>;
      const open = async (options: Options) => {
        const context = await browser.newContext({ reducedMotion: "reduce", ...options });
        await context.route("**/*", async (route) => {
          const { pathname } = new URL(route.request().url());
          const target = path.resolve(outDir, `.${decodeURIComponent(pathname)}`);
          const index = path.join(target, "index.html");
          const file = existsSync(index) ? index : target;
          const found = existsSync(file);
          const served = found ? file : path.join(outDir, "404.html");
          await route.fulfill({
            status: found ? 200 : 404,
            body: readFileSync(served),
            contentType: mimeOf(served),
          });
        });
        const tab = await context.newPage();
        const go = (route: string) =>
          tab.goto(`http://ksor.test${route}`, { waitUntil: "networkidle" });
        return { context, tab, go };
      };
      // The drawer slides in, so it is measured once it has stopped.
      const openMenu = async (tab: Awaited<ReturnType<typeof open>>["tab"]): Promise<void> => {
        await tab.getByRole("button", { name: "Open Sidebar" }).first().click();
        await tab
          .locator('#nd-sidebar-mobile[data-state="open"]')
          .evaluate((el) => Promise.all(el.getAnimations().map((slide) => slide.finished)));
      };

      try {
        const failures: Failure[] = [];
        for (const colorScheme of ["light", "dark"] as const) {
          for (const width of [1280, 390]) {
            const { context, tab, go } = await open({
              colorScheme,
              viewport: { width, height: 844 },
            });
            const check = async (state: string): Promise<void> => {
              failures.push(...(await audit(tab, `${state}, ${width} wide, ${colorScheme}`)));
            };

            await go("/");
            await check("home");
            await go("/no-such-page");
            await check("not found");
            await go("/docs/everything/");
            await check("document");

            await tab.getByRole("button", { name: "Which copy governs a dispute?" }).click();
            await tab.getByRole("button", { name: "An approver" }).click();
            await tab.getByRole("tab", { name: "OpenCode" }).click();
            await check("document, card turned, question answered, other tool chosen");

            await tab.keyboard.press("Control+k");
            await tab.getByRole("dialog").getByRole("combobox").fill("record");
            await tab.getByRole("dialog").locator("[aria-selected]").first().waitFor();
            await check("search");
            await tab.keyboard.press("Escape");

            if (width === 390) {
              await openMenu(tab);
              await check("menu");
            }

            await go("/docs/long-talk/");
            await check("document not in force yet");
            await context.close();
          }
        }
        expect(unexpected(failures).join("\n\n")).toBe("");
        expect(alreadyFixed(failures), "fixed: delete these from e2e-axe.ts").toEqual([]);

        const { context, tab, go } = await open({ viewport: { width: 1280, height: 844 } });
        await go("/docs/everything/");

        // The first Tab offers the way past the menu, and it goes to the text.
        const focusIn = (selector: string): Promise<boolean> =>
          tab.evaluate((within) => document.activeElement?.closest(within) != null, selector);
        await tab.keyboard.press("Tab");
        const skip = tab.getByRole("link", { name: "Skip to the document" });
        expect(await skip.evaluate((el) => el === document.activeElement)).toBe(true);
        expect((await skip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24);
        await tab.keyboard.press("Enter");
        await tab.keyboard.press("Tab");
        expect(await focusIn("#nd-page"), "Tab after skipping lands in the document").toBe(true);

        // A flashcard says its question, and the answer is announced on a flip.
        const deck = tab.getByRole("region", { name: "Study aids" });
        const answer = deck.getByRole("status").filter({ hasText: "The system of record." });
        expect(await answer.count(), "announced before anybody asked").toBe(0);
        await deck.getByRole("button", { name: "Which copy governs a dispute?" }).focus();
        await tab.keyboard.press("Enter");
        expect(await answer.count(), "the answer, announced").toBe(1);

        // Every control in the deck does its own job from the keyboard.
        await tab.evaluate(() => {
          const state = window as unknown as { copied: string | null };
          state.copied = null;
          Object.defineProperty(navigator, "clipboard", {
            value: { writeText: async (words: string) => void (state.copied = words) },
          });
        });
        await deck.getByRole("button", { name: "Copy this card" }).focus();
        await tab.keyboard.press("Enter");
        expect(
          await tab.evaluate(() => (window as unknown as { copied: string | null }).copied),
        ).toBe("Which copy governs a dispute?\n\nThe system of record.");
        expect(await answer.count(), "copying turned the card back").toBe(1);
        await deck.getByRole("button", { name: "Got it" }).focus();
        await tab.keyboard.press("Space");
        const second = deck.getByRole("button", { name: "Who approves a document?" });
        expect(await second.evaluate((el) => el === document.activeElement)).toBe(true);

        // The bar says how far, as a number.
        await tab.getByRole("button", { name: "An approver" }).click();
        const bar = tab.getByRole("progressbar", { name: "1 of 2 answered" });
        expect(await bar.getAttribute("aria-valuenow")).toBe("50");

        // A tab nobody gave a colour to is still legible when it is selected.
        const [ink, paper] = await tab.locator('[data-tab-value="Alpha Tool"]').evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.color, style.backgroundColor];
        });
        expect(paper, `${ink} on ${paper}`).not.toBe("rgba(0, 0, 0, 0)");

        // Its code stands clear of the tabs, as far as from the panel's edge.
        const [above, beside] = await tab
          .locator('[role="tabpanel"] > figure', { hasText: "alpha" })
          .evaluate((el) => {
            const style = getComputedStyle(el);
            return [style.marginTop, style.marginLeft];
          });
        expect(above).toBe(beside);

        const dots = tab.getByRole("button", { name: /^Slide \d+: / });
        expect(await dots.count()).toBe(2);
        await go("/docs/long-talk/");
        expect(await dots.count(), "dots for thirteen slides").toBe(0);
        await tab.getByRole("button", { name: "Next" }).click();
        expect(await tab.getByText("2 / 13", { exact: true }).count()).toBeGreaterThan(1);

        // axe cannot judge words over the cover's gradient. The cards behind the
        // first are faded, so a count on one is written in the card's full ink.
        await go("/");
        const [card, count] = await tab
          .locator('main a[style*="opacity"]', { hasText: /\d docs?$/ })
          .first()
          .evaluate((el) =>
            [el, el.querySelector(".tabular-nums")!].map((at) => getComputedStyle(at).color),
          );
        expect(count, "a folder's count on the home page").toBe(card);
        await context.close();

        // Touch. No button is under 24px; those that stand alone reach 44px
        // with an edge nobody sees; and no such edge lies over a neighbour.
        const phone = await open({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        const reach = async (route: string, name: string, control: string): Promise<void> => {
          const size = await phone.tab
            .locator(control)
            .filter({ visible: true })
            .first()
            .evaluate((el) => {
              el.scrollIntoView({ block: "center" });
              const box = el.getBoundingClientRect();
              const x = box.x + box.width / 2;
              const y = box.y + box.height / 2;
              const run = (dx: number, dy: number): number => {
                let step = 0;
                while (el.contains(document.elementFromPoint(x + dx * step, y + dy * step))) {
                  step += 1;
                }
                return step;
              };
              return [run(-1, 0) + run(1, 0), run(0, -1) + run(0, 1)];
            });
          expect(Math.min(...size), `${name} on ${route} is ${size.join("x")}`).toBeGreaterThan(43);
        };
        const crowded = () =>
          phone.tab.evaluate(() => {
            const wrong: string[] = [];
            for (const el of document.querySelectorAll(
              "#nd-page :is(a, button), header button, [data-toc-popover] button",
            )) {
              if (el.getClientRects().length === 0 || el.closest("[hidden]") !== null) continue;
              el.scrollIntoView({ block: "center" });
              const box = el.getClientRects()[0]!;
              const label = el.getAttribute("aria-label") ?? el.textContent;
              if (el.tagName === "BUTTON" && Math.min(box.width, box.height) < 24) {
                wrong.push(`${label} is ${box.width}x${box.height}`);
              }
              for (const [x, y] of [
                [box.x + 2, box.y + box.height / 2],
                [box.right - 2, box.y + box.height / 2],
                [box.x + box.width / 2, box.y + 2],
                [box.x + box.width / 2, box.bottom - 2],
              ] as const) {
                const hit = document.elementFromPoint(x, y)?.closest("a, button");
                if (hit != null && hit !== el) {
                  wrong.push(
                    `${hit.getAttribute("aria-label") ?? hit.textContent} covers ${label}`,
                  );
                }
              }
            }
            return wrong;
          });

        await phone.go("/");
        await reach("/", "search", "#nd-nav [data-search]");
        await reach("/", "menu", '#nd-nav [aria-label="Toggle Menu"]');
        await phone.go("/docs/everything/");
        // Skipping lands clear of the two bars a phone keeps at the top.
        await phone.tab.keyboard.press("Tab");
        await phone.tab.keyboard.press("Enter");
        const titleInSight = await phone.tab.locator("#nd-page h1").evaluate((el) => {
          const { x, y, height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + 8, y + height / 2));
        });
        expect(titleInSight, "the title, after skipping to the document").toBe(true);
        expect(await crowded()).toEqual([]);
        await reach("the document", "search", "#nd-subnav [data-search]");
        await reach("the document", "menu", '#nd-subnav [aria-label="Open Sidebar"]');
        await reach("the document", "home", ".ksor-breadcrumb-home");
        await reach("the document", "Export", 'button:has-text("Export")');
        await phone.tab.getByRole("button", { name: "Slide 2: Second slide" }).click();
        await reach("the document", "Back", 'section[aria-label="Teaching aid"] button >> nth=0');
        await phone.go("/docs/everything/");
        await reach("the document", "Next", 'section[aria-label="Teaching aid"] button >> nth=1');
        await openMenu(phone.tab);
        await reach("the menu", "theme", "#nd-sidebar-mobile [data-theme-toggle]");
        await reach("the menu", "close", '#nd-sidebar-mobile [aria-label="Close Sidebar"]');

        // The shell's other theme switch is one option away in the owner's own
        // layout: three buttons in a box, where an edge on the box covers them.
        const covered = await phone.tab.evaluate(() => {
          const box = document.createElement("div");
          box.dataset["themeToggle"] = "";
          box.style.cssText = "position: fixed; inset: 200px auto auto 100px; z-index: 999";
          const buttons = ["Light", "Dark", "System"].map((name) => {
            const button = document.createElement("button");
            button.textContent = name;
            return button;
          });
          box.append(...buttons);
          document.body.append(box);
          return buttons
            .filter((button) => {
              const { x, y, width, height } = button.getBoundingClientRect();
              return document.elementFromPoint(x + width / 2, y + height / 2) !== button;
            })
            .map((button) => button.textContent);
        });
        expect(covered, "theme buttons that cannot be pressed").toEqual([]);
        await phone.context.close();
      } finally {
        await browser.close();
      }
    } finally {
      for (const name of Object.keys(written)) rmSync(path.join(knowledge, name), { force: true });
    }
  }, 900_000);

  /**
   * Search as a reader meets it (specs/ksor/search/spec.md §5): the ranking is
   * tested in search-rule.test.ts, and this holds what only a browser can. The
   * site is built under a sub-path, which is where a wrong address shows.
   */
  it("finds a word in any script with a few small files, and says when it cannot", async () => {
    const names = ["bay", "bay-old", "bay-ur", "bay-ar", "bay-zh"];
    try {
      const say = (name: string, title: string, body: string, status = "stable"): void =>
        write(
          name,
          concept({
            title,
            description: "For the search test.",
            body,
            status,
            ...(status === "deprecated"
              ? { ksor: '  deprecated: { by: "human:ciso", at: 2026-08-10T00:00:00Z }\n' }
              : {}),
          }),
        );
      say("bay", "Loading bay", "First words.\n\n## Pallets\n\nZoë signs for the zanzibar crate.");
      say("bay-old", "Old loading bay", "The quayside rule.", "deprecated");
      say("bay-ur", "واپسی کی پالیسی", "رقم کی واپسی تیس دن میں ہوتی ہے۔");
      say("bay-ar", "سياسة الشراء", "تَخْضَعُ المشترياتُ للموافقة.");
      say("bay-zh", "付款规定", "付款须经复核后方可执行。");
      const build = buildScaffold(project, { KSOR_BASE_PATH: "/kb" });
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const outDir = path.join(project, "system", "site", "out");

      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext();
        const fetched: { path: string; bytes: number }[] = [];
        const external: string[] = [];
        const errors: string[] = [];
        // "moved" is a host that has just been given a newer build.
        let host: "well" | "moved" = "well";
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.host !== "ksor.test") {
            external.push(url.href);
            await route.abort();
            return;
          }
          const file = decodeURIComponent(url.pathname).replace(/^\/kb(?=\/|$)/, "");
          const target = path.resolve(outDir, `.${file}`);
          const gone = host === "moved" && file.startsWith("/search-index/");
          for (const candidate of gone ? [] : [target, path.join(target, "index.html")]) {
            if (!candidate.startsWith(outDir + path.sep)) continue;
            try {
              const body = readFileSync(candidate);
              if (/^\/(api\/search|search-index)/.test(file))
                fetched.push({ path: file, bytes: body.length });
              await route.fulfill({ body, contentType: mimeOf(candidate) });
              return;
            } catch {
              // a directory, or absent: try the next candidate
            }
          }
          if (gone) fetched.push({ path: file, bytes: 0 });
          await route.fulfill({ status: 404, body: "not found" });
        });
        const tab = await context.newPage();
        tab.on("pageerror", (err) => errors.push(err.message));
        await tab.goto("http://ksor.test/kb/docs/bay/", { waitUntil: "networkidle" });
        expect(fetched, "a page fetches nothing for search until it is asked").toEqual([]);

        const box = tab.getByPlaceholder("Search");
        const results = tab.getByRole("listbox", { name: "Search" });
        const first = results.getByRole("option").first();
        const ask = async (words: string, title: string): Promise<void> => {
          await box.fill(words);
          await expect
            .poll(() => first.innerText({ timeout: 1_000 }).catch(() => "nothing"), {
              message: words,
              timeout: 10_000,
            })
            .toContain(title);
        };
        await tab.keyboard.press("Control+k");
        await box.waitFor();

        await box.fill("z");
        await tab.waitForTimeout(400);
        expect(fetched, "one letter is not a question yet").toEqual([]);
        expect(await tab.getByText("No results found").count()).toBe(0);

        await ask("zanzibar", "Loading bay");
        expect(fetched[0]?.path).toBe("/api/search");
        const bytes = fetched.reduce((sum, file) => sum + file.bytes, 0);
        expect(bytes, JSON.stringify(fetched)).toBeLessThan(100_000);
        // Marked by the browser itself, so no element of the page holds the word.
        const marked = (): Promise<string[]> =>
          tab.evaluate(() =>
            [...CSS.highlights.values()].flatMap((marks) =>
              [...marks].map(({ startContainer: { textContent }, startOffset, endOffset }) =>
                textContent!.slice(startOffset, endOffset),
              ),
            ),
          );
        await expect.poll(marked, { timeout: 10_000 }).toEqual(["zanzibar"]);

        // Where a reader would meet each word, in the record's own scripts.
        await ask("واپسی", "واپسی کی پالیسی");
        await ask("المشتريات", "سياسة الشراء");
        await ask("复核", "付款规定");
        await ask("zoe", "Loading bay");
        await ask("quayside", "Old loading bay");
        expect(await first.getAttribute("data-ksor-status")).toBe("deprecated");

        await box.fill("xyzzyquux");
        await tab.getByRole("status").getByText("No results found").waitFor({ timeout: 10_000 });

        // The files a manifest names are gone: it is read once more, and then
        // the reader is told rather than shown an empty list.
        host = "moved";
        await tab.reload({ waitUntil: "networkidle" });
        fetched.length = 0;
        await tab.keyboard.press("Control+k");
        await box.fill("zanzibar");
        await tab.getByRole("status").getByText("Search is not available").waitFor({
          timeout: 10_000,
        });
        expect(fetched.filter(({ path: file }) => file === "/api/search")).toHaveLength(2);
        host = "well";
        await ask("quayside", "Old loading bay");

        // Named by the word it shows, so that speech can press it.
        await tab.getByRole("button", { name: /^ESC/ }).click();
        await box.waitFor({ state: "hidden" });
        await tab.keyboard.press("Control+k");
        await ask("zanzibar", "Loading bay");
        await results.getByRole("option").nth(1).click();
        await tab.waitForURL("http://ksor.test/kb/docs/bay/#pallets");

        expect(external, external.join(" | ")).toEqual([]);
        expect(errors, errors.join(" | ")).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      for (const name of names)
        rmSync(path.join(project, "knowledge", `${name}.md`), { force: true });
    }
  }, 600_000);

  it("puts no editor's comment, no footnote mark and no formula's dollars in a search file", () => {
    const picture = path.join(project, "knowledge", "zztouching.png");
    try {
      writeFileSync(picture, flatPng());
      write(
        "noted",
        concept({
          title: "Noted",
          description: "A comment inside a paragraph.",
          extra:
            'sources:\n  - { id: rate-card, resource: "https://example.com/r", title: Rates }\n',
          body: [
            "Shown before <!-- UNSHOWNREMARK --> and SHOWNAFTER.[^rate-card]",
            "",
            "A PRICEDLINE costs $5 where $`x > 1`$ and $`a`$$`b`$, or \\*more\\* than $`y`$.",
            "",
            "| Word | Example |",
            "| --- | --- |",
            "| LARGERWORD | $`8 > 3`$ |",
            "",
            "TOUCHINGCODE $`c`$`run` and `run`$`d`$ and $`e`$<!-- UNSHOWNREMARK -->$`f`$ and $`i`$![](./zztouching.png)$`j`$.",
            "",
            "HIDDENENTITY &#32;www.example.com and $`g`$ end.",
            "",
            "## NAMEDHEADING $`h^2`$ [#area-law]",
            "",
            "Its words.",
            "",
            "[^rate-card]: CITEDWORDS, 2026.",
          ].join("\n"),
        }),
      );
      const build = buildScaffold(project);
      expect(build.status, (build.stdout + build.stderr).slice(-2000)).toBe(0);
      const out = path.join(project, "system", "site", "out");
      // Lower case, which is how the word files hold every word.
      const holding = (word: string): string[] =>
        walkOut(path.join(out, "search-index")).filter((file) =>
          readFileSync(file, "utf8").toLowerCase().includes(word),
        );
      expect(holding("shownafter"), "control: the paragraph is indexed").toHaveLength(2);
      expect(holding("unshownremark")).toEqual([]);
      expect(holding("<!--"), "a result shows the words, not the mark").toEqual([]);
      expect(holding("citedwords"), "what a footnote says can be found").toHaveLength(2);
      expect(holding("[^"), "and its mark is not a word either").toEqual([]);
      // A formula is `$`x`$` in the record. The page draws it, and never shows the dollars.
      const said = holding("pricedline")
        .map((file) => readFileSync(file, "utf8"))
        .join("\n");
      expect(said).toContain(
        "A PRICEDLINE costs $5 where `x > 1` and `a` `b`, or \\\\*more\\\\* than `y`.",
      );
      expect(said, "in a table too").toMatch(/\| LARGERWORD \| `8 > 3` +\|/);
      expect(said, "two code spans stay two").toContain(
        "TOUCHINGCODE `c` `run` and `run` `d` and `e` `f` and `i` `j`.",
      );
      expect(said, "where the parser gives the words no position").toMatch(
        /HIDDENENTITY .*and `g` end\./,
      );
      expect(said).toContain("NAMEDHEADING `h^2`");
      expect(said, "a heading's own name is not one of its words").not.toContain("[#area-law]");
    } finally {
      rmSync(path.join(project, "knowledge", "noted.md"), { force: true });
      rmSync(picture, { force: true });
    }
  }, 300_000);

  /**
   * The trail is DERIVED, and this is what proves it.
   *
   * A breadcrumb that reads correctly on the record it was written against
   * tells you nothing — the seeded record is two levels deep, and a hard-coded
   * two-level trail would pass every assertion in this file. So this writes a
   * folder tree the site has never seen, four levels down, and asks for the
   * address of a document at the bottom of it.
   */
  it("derives the trail from the record's own folders, however deep", () => {
    const knowledge = path.join(project, "knowledge");
    const nested = path.join(knowledge, "handbook", "purchase-policies", "returns");
    const doc = (file: string, title: string, order: number): void =>
      writeFileSync(
        path.join(knowledge, file),
        concept({ title, description: `${title}, one line.`, order, body: "One line." }),
      );

    try {
      mkdirSync(nested, { recursive: true });
      // NO authored `index.md`: an index is generated by `ksor build` and an
      // authored one is refused (record spec §1), so a folder has no title of
      // its own any more — its step is the humanised directory name the
      // generated index carries. `purchase-policies` is the discriminating
      // one: printing the raw segment gives "purchase-policies", not
      // "Purchase policies".
      doc(path.join("handbook", "welcome.md"), "Handbook welcome", 20);
      doc(path.join("handbook", "purchase-policies", "scope.md"), "What it covers", 1);
      doc(
        path.join("handbook", "purchase-policies", "returns", "window.md"),
        "The thirty-day window",
        1,
      );

      const built = buildScaffold(project);
      expect(built.status, `${built.stdout}${built.stderr}`.slice(-2000)).toBe(0);

      const outDir = path.join(project, "system", "site", "out");
      const trailOn = (route: string): { steps: string[]; hrefs: string[] } => {
        const html = readFileSync(path.join(outDir, route, "index.html"), "utf8");
        const nav = /<nav[^>]*class="ksor-breadcrumb[^"]*"[^>]*>(?<trail>.*?)<\/nav>/s.exec(html);
        expect(nav, `no breadcrumb on /${route}`).not.toBeNull();
        const trail = nav?.groups?.trail ?? "";
        return {
          steps: [...trail.matchAll(/<(?:a|span)\b[^>]*>([^<]*?)(?:<|$)/g)]
            .map((match) => (match[1] ?? "").trim())
            .filter(Boolean),
          hrefs: [...trail.matchAll(/href="([^"]+)"/g)].map((match) => match[1] ?? ""),
        };
      };

      // Every folder between the record's front door and the document.
      const deep = trailOn(path.join("docs", "handbook", "purchase-policies", "returns", "window"));
      expect(deep.steps).toEqual([
        "Handbook",
        "Purchase policies",
        "Returns",
        "The thirty-day window",
      ]);
      // …and each ancestor is a working link, the document itself is not.
      expect(deep.hrefs).toEqual([
        "/",
        "/docs/handbook/",
        "/docs/handbook/purchase-policies/",
        "/docs/handbook/purchase-policies/returns/",
      ]);
      for (const href of deep.hrefs.slice(1)) {
        expect(
          existsSync(path.join(outDir, href.replace(/^\/|\/$/g, ""), "index.html")),
          `breadcrumb links to ${href}, which the export does not contain`,
        ).toBe(true);
      }

      // The trail shortens as it climbs — a fixed-depth implementation passes
      // the case above and fails these.
      expect(trailOn(path.join("docs", "handbook", "purchase-policies", "returns")).steps).toEqual([
        "Handbook",
        "Purchase policies",
        "Returns",
      ]);
      expect(trailOn(path.join("docs", "handbook")).steps).toEqual(["Handbook"]);
    } finally {
      rmSync(path.join(knowledge, "handbook"), { recursive: true, force: true });
    }
  }, 300_000);

  it("renders each document's declared governance, and infers nothing", () => {
    write(
      "refund-policy",
      concept({
        title: "Refund policy",
        description: "The refund rules that ran until 2026.",
        status: "deprecated",
        order: 2,
        ksor: `  owner: team:finance
  superseded_by: refund-policy-v5
  deprecated: { by: "human:ciso", at: 2026-08-10T00:00:00Z }
`,
        extra: `sources:
  - { id: board-2026, resource: "scope: board minutes 2026-01-11", title: Board minutes }
  - { id: refunds-v4, resource: https://intranet.example.com/legal/refunds-v4, title: Terms of service v4 }
`,
        body: "Refunds are issued within 30 days of purchase. [^board-2026]\n\n[^board-2026]: Board minutes, §2.",
      }),
    );
    write(
      "refund-policy-v5",
      concept({
        title: "Refund policy v5",
        description: "How long a buyer has to send something back.",
        order: 3,
        ksor: "  owner: team:finance\n",
        extra: 'verified:\n  - { by: "human:kim", at: 2026-08-19T14:00:00Z }\n',
        body: "Refunds are issued within 60 days of purchase.",
      }),
    );
    // A concept declaring the FLOOR and nothing else. For a document that gets
    // a PAGE the floor is `type`, `title`, `description`, `status`,
    // `ksor.audience` plus — because it is stable — `generated` and
    // `ksor.approval` (record spec §2.2); a draft has no page in a build at
    // all, so it cannot carry these assertions. Written here rather than
    // borrowed from the starter, which declares more.
    write(
      "bare-note",
      concept({
        title: "A bare note",
        description: "Declares the floor and nothing else.",
        order: 12,
        body: "Declares only the keys the profile requires.",
      }),
    );

    const build = buildScaffold(project);
    expect(build.status, `${build.stdout}${build.stderr}`.slice(-2000)).toBe(0);

    // Scoped to the notice ELEMENT, never to the whole page: the sidebar and
    // the prev/next pager both carry the successor's title and href, so a
    // page-wide assertion passes even when successor resolution is completely
    // broken — it certified the bug it was written to catch (round 3,
    // 2026-08-20, proved by mutating the resolver and watching this stay green).
    const noticeIn = (route: string): string => {
      const html = readFileSync(
        path.join(project, "system", "site", "out", route, "index.html"),
        "utf8",
      );
      // role="region" with aria-labelledby, not role="note": a screen-reader
      // user must be able to reach the most consequential thing on the page by
      // landmark, which a note is not (GOV.UK's own pattern).
      const found = /<aside[^>]*role="region"[\s\S]*?<\/aside>/.exec(html);
      expect(found, `no deprecation notice in ${route}`).not.toBeNull();
      return found?.[0] ?? "";
    };

    const notice = noticeIn("docs/refund-policy");
    expect(notice, "the notice is labelled for landmark navigation").toContain(
      'aria-labelledby="ksor-deprecated"',
    );
    expect(notice).toContain("Deprecated");
    expect(notice).toContain("replaced by");
    // Named by its TITLE, not by the concept id — the notice is for a reader.
    expect(notice).toContain("Refund policy v5");
    // The link must be IN the notice, not merely somewhere on the page.
    expect(notice).toMatch(/href="\/docs\/refund-policy-v5\/?"/);

    // The strip: the record's own word for where the document stands, the
    // trust tier OKF names, and every attribution the record declares.
    const withdrawn = visible("docs/refund-policy");
    expect(withdrawn).toMatch(/Status deprecated/);
    expect(withdrawn).toMatch(/Trust unverified/);
    expect(withdrawn).toMatch(/Owner team:finance/);
    // Who withdrew it, and when: `ksor.deprecated` is required on every
    // deprecated concept, and a withdrawal nobody signed is a withdrawal by
    // nobody.
    expect(withdrawn).toMatch(/Withdrawn human:ciso · 2026-08-10/);
    // sources is a LIST so a footnote can point at exactly one entry: both
    // survive to the page, separately.
    expect(withdrawn).toContain("Board minutes");
    expect(withdrawn).toContain("Terms of service v4");

    // A source that IS a URL is followable; a scope descriptor stays text.
    // Provenance is load-bearing, and a source nobody can open is weaker than
    // the record makes it (research/site-design.md F5).
    const sourcesHtml = (route: string): string => {
      const html = built(path.join(route, "index.html"));
      const at = html.indexOf("Sources");
      expect(at, `no Sources section in ${route}`).toBeGreaterThan(-1);
      return html.slice(at);
    };
    const refundSources = sourcesHtml("docs/refund-policy");
    expect(refundSources).toMatch(
      /<a[^>]+href="https:\/\/intranet\.example\.com\/legal\/refunds-v4"[^>]*>/,
    );
    // …and the scope descriptor beside it is NOT wrapped in an anchor.
    // It is cited, so the entry carries the footnote's own words, once.
    expect(refundSources).toMatch(/<li[^>]*>Board minutes, §2\./);
    expect(withdrawn.split("Board minutes").length - 1, "one entry per source").toBe(1);

    // SEARCH results carry the badge too. The dialog runs in the browser over
    // a static index with no field for it, so the map travels in the document;
    // asserting it here proves the bytes a reader's browser receives, which is
    // the closest a static check gets to the dialog itself.
    const anyPageHtml = built(path.join("docs", "refund-policy", "index.html"));
    const statusMap = /id="ksor-statuses">([^<]*)</.exec(anyPageHtml)?.[1];
    expect(statusMap, `no status map in the page: ${anyPageHtml.slice(0, 200)}`).toBeDefined();
    const parsed = JSON.parse(statusMap ?? "{}") as Record<string, string>;
    expect(parsed["/docs/refund-policy"], "the withdrawn document is marked").toBe("deprecated");
    // A stable, effective document contributes nothing: a record with no
    // caveats ships an empty map, and every row renders as the shipped dialog
    // renders it.
    expect(parsed["/docs/refund-policy-v5"]).toBeUndefined();
    // …and the CSS that tints the withdrawn row keys on the same word the map
    // carries. It read `superseded` — the pre-profile status — until
    // 2026-08-25, so the chip rendered in the ordinary grey on the one surface
    // whose snippet quotes the withdrawn figure.
    // found live 2026-08-25: the stylesheet is emitted under
    // `_next/static/chunks/`, not `_next/static/css/` — a hard-coded directory
    // made this assertion throw ENOENT rather than fail. Walk for it.
    const css = walkOut(path.join(project, "system", "site", "out"))
      .filter((file) => file.endsWith(".css"))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    expect(css, "the withdrawn search chip has no tone rule").toContain(
      "[data-ksor-status=deprecated]",
    );

    // The markdown twin carries the record's OWN frontmatter, intact — the
    // concept as the profile describes it, nested `ksor:` and all. A projection
    // that flattened `ksor.owner` to a top-level `owner:` published a
    // frontmatter record spec §2.7 refuses by name.
    const markdown = built(path.join("md", "refund-policy-v5.md"));
    expect(markdown, "the markdown twin carries the body").toContain(
      "Refunds are issued within 60 days",
    );
    expect(markdown).toContain("status: stable");
    expect(markdown).toContain("ksor:\n  audience: [public]");
    expect(markdown).toContain("  owner: team:finance");
    expect(markdown, "a top-level owner: is a pre-profile key").not.toMatch(/^owner:/m);
    // …plus the two keys the BUILD adds: the derived tier and the R14 stamps.
    expect(markdown).toContain("trust_tier: human-reviewed");
    expect(markdown).toMatch(/^build_id: sha256:/m);
    expect(
      built(path.join("docs", "refund-policy-v5", "index.html")),
      "the page advertises its markdown twin",
    ).toContain('rel="alternate" type="text/markdown" href="/md/refund-policy-v5.md"');
    // A deprecated concept is on no machine surface, so it has NO twin — and
    // the page must not advertise one (build spec §3).
    expect(existsSync(path.join(project, "system", "site", "out", "md", "refund-policy.md"))).toBe(
      false,
    );
    expect(built(path.join("docs", "refund-policy", "index.html"))).not.toContain(
      'rel="alternate"',
    );
    // Every page describes the record, twin or no twin.
    expect(built(path.join("docs", "refund-policy", "index.html"))).toContain(
      'rel="describedby" href="/llms.txt"',
    );

    // The SIDEBAR carries the badge too — it is where a reader chooses, and two
    // documents that differ only in whether one was withdrawn were identical
    // rows there (research/site-design.md F3).
    const sidebar = anyPageHtml.slice(0, anyPageHtml.indexOf("<article"));
    expect(sidebar, "the sidebar marks a withdrawn document").toContain("deprecated");

    // llms-full.txt serves one block per MACHINE-admitted document, and the
    // withdrawn one is not among them.
    const full = built("llms-full.txt");
    expect(full).toContain("# Refund policy v5 (");
    expect(full, "a deprecated concept must not reach llms-full.txt").not.toContain(
      "# Refund policy (",
    );

    // The successor names what it replaced, derived from the record with no new
    // frontmatter key (research/site-design.md F4).
    const successor = visible("docs/refund-policy-v5");
    expect(successor).toMatch(/Status stable/);
    expect(successor).toMatch(/Trust human-reviewed human:kim · 2026-08-19/);
    expect(successor).toMatch(/Approved human:kim · 2026-08-02/);
    expect(successor, "the successor names what it replaced").toMatch(/Replaces Refund policy/);
    expect(built(path.join("docs", "refund-policy-v5", "index.html")), "…and links to it").toMatch(
      /href="\/docs\/refund-policy\/?"/,
    );
    // The withdrawn document must NOT claim to replace anything here.
    expect(withdrawn).not.toContain("Replaces");

    // Nothing inferred: a document declaring the floor renders its status, its
    // tier and the approval that makes it stable, and NO other governance
    // furniture — never an "unknown" owner, which would read as governed.
    const bare = visible("docs/bare-note");
    expect(bare).toMatch(/Status stable/);
    expect(bare).toMatch(/Trust unverified/);
    expect(bare).toMatch(/Approved human:kim/);
    expect(bare).not.toContain("Owner");
    expect(bare).not.toContain("Sources");
    expect(bare).not.toContain("Withdrawn");
    expect(bare).not.toContain("Replaces");
    expect(bare).not.toContain("Effective from");
    expect(bare).not.toContain("Review by");
  }, 420_000);

  it("resolves a successor pointer to the concept it names, not to a same-named one deeper in", () => {
    // Regression (found live, 2026-08-20): the successor pointer was resolved
    // against ROUTES, and a route cannot tell a file from a folder index — so
    // the resolver guessed, and refused to link a record `pnpm check` called
    // well-formed. The original fixture for that (`knowledge/legal.md` beside
    // `knowledge/legal/`) can no longer be written: the profile refuses it as
    // `ksor-name-collides`, which is the stronger form of the same guarantee.
    // What still has to be got right, and is what this pins, is that
    // `ksor.superseded_by` is a bundle-relative CONCEPT ID — so `terms` is
    // `knowledge/terms.md` and never the `terms.md` a folder below also has.
    write(
      "terms",
      concept({ title: "Terms", description: "The successor.", order: 8, body: "The successor." }),
    );
    mkdirSync(path.join(project, "knowledge", "legal"), { recursive: true });
    writeFileSync(
      path.join(project, "knowledge", "legal", "terms.md"),
      concept({
        title: "Legal terms",
        description: "A same-named concept one level down.",
        order: 9,
        body: "A same-named concept one level down.",
      }),
    );
    write(
      "retired-terms",
      concept({
        title: "Retired terms",
        description: "Points at the root concept, not the nested namesake.",
        status: "deprecated",
        order: 7,
        ksor: `  superseded_by: terms
  deprecated: { by: "human:ciso", at: 2026-08-10T00:00:00Z }
`,
        body: "Points at the root concept.",
      }),
    );

    const result = buildScaffold(project);
    expect(result.status, `${result.stdout}${result.stderr}`.slice(-2000)).toBe(0);
    const html = built(path.join("docs", "retired-terms", "index.html"));
    const notice = /<aside[^>]*role="region"[\s\S]*?<\/aside>/.exec(html)?.[0] ?? "";
    expect(notice).toMatch(/href="\/docs\/terms\/?"/);
    expect(notice).toContain("Terms");
    // …and never the namesake a level down, which is what resolving by name
    // rather than by id would reach.
    expect(notice, "the notice reached the nested namesake").not.toMatch(/\/docs\/legal\/terms/);
    // …and never the raw pointer, which is what the route-based resolver showed.
    expect(notice).not.toContain("superseded_by");
  }, 420_000);

  it("site.governance: false keeps the pages plain and the agent surface governed", () => {
    // The record still declares owner, approval and sources — the agent surface
    // and the audit trail want them; the published page just stays plain. The
    // DEPRECATION NOTICE survives it: that is a correctness warning, not
    // decoration, and a reader handed a replaced document with no word of its
    // successor has been misled.
    //
    // …and so do the two DATE states, for the same reason and by the same
    // rule. They are the ones record spec §2.5 says a reader cannot infer from
    // the status alone, the sidebar row / folder card / search result for these
    // same documents carry them whatever this key says, and the MCP door
    // refuses both outright — so the page swallowing them made one record speak
    // with two voices about one document (2026-08-25 review).
    const instanceMd = path.join(project, "instance.md");
    const original = readFileSync(instanceMd, "utf8");
    const scratch = ["plain-future", "plain-stale"];
    // The generated index lists every concept, so adding one makes the
    // COMMITTED index stale until a build regenerates it. Kept, and put back.
    const indexMd = path.join(project, "knowledge", "index.md");
    const indexBefore = readFileSync(indexMd, "utf8");
    try {
      writeFileSync(instanceMd, original.replace(/^---\n/, "---\nsite:\n  governance: false\n"));
      // The key is in the instance's closed set, so the emitted checker takes
      // it — a record cannot be made unbuildable by turning the badges off.
      const checkOff = spawnSync(
        process.execPath,
        [path.join(project, ".agents", "skills", "format-checker", "check.mjs")],
        { cwd: project, encoding: "utf8" },
      );
      expect(checkOff.status, `${checkOff.stdout}${checkOff.stderr}`).toBe(0);

      // Two documents the calendar keeps off the machine surfaces, added after
      // the checker ran because a new concept makes the committed index stale
      // until `ksor build` regenerates it — which the rebuild below does.
      write(
        "plain-future",
        concept({
          title: "Plain not yet effective",
          description: "The record has not brought this into force yet.",
          order: 30,
          ksor: "  effective_from: 2030-01-01T00:00:00Z\n",
          body: "PLAINFUTUREBODY.",
        }),
      );
      write(
        "plain-stale",
        concept({
          title: "Plain past review",
          description: "Nobody has reviewed this since 2019.",
          order: 31,
          extra: "stale_after: 2020-01-01T00:00:00Z\n",
          body: "PLAINSTALEBODY.",
        }),
      );
      const rebuilt = buildScaffold(project);
      expect(rebuilt.status, `${rebuilt.stdout}${rebuilt.stderr}`.slice(-2000)).toBe(0);

      const plain = visible("docs/refund-policy");
      expect(plain).not.toContain("Owner team:finance");
      expect(plain).not.toContain("Trust");
      expect(plain).not.toContain("Sources");
      // A source's title FROM THE SOURCES LIST. Not "Board minutes", which is
      // also the text of the author's own footnote definition — so that canary
      // matched body prose and read as a leak of governance the page had in
      // fact suppressed (found live 2026-08-25).
      expect(plain).not.toContain("Terms of service v4");
      // …and the other half of the same claim: this key decides what the page
      // publishes ABOUT a document, and may never edit what the author wrote.
      expect(plain, "the author's own footnote is prose, not furniture").toContain(
        "Board minutes, §2.",
      );
      expect(plain).toContain("Deprecated");
      expect(plain).toContain("Refund policy v5");

      // …and `site.governance` never reaches the AGENT surface. That key
      // decides what the PAGES publish; the record keeps every key for the
      // agent surface and the audit trail, so suppressing it here would rebuild
      // the very defect this test exists to catch, on purpose.
      expect(built(path.join("md", "refund-policy-v5.md"))).toContain("owner: team:finance");
      expect(built("llms-full.txt")).toContain("trust_tier: human-reviewed");

      // The caveat, in the ARTICLE — `visible` starts at <article>, so the
      // sidebar's copy of the same badge cannot satisfy this. §2.5's own words,
      // with the ellipsis filled in, exactly as the governed build prints them.
      const future = visible("docs/plain-future");
      expect(future, "a document not yet in force opened as a current one").toContain(
        "effective from 2030-01-01",
      );
      const stale = visible("docs/plain-stale");
      expect(stale, "a document past its review date said nothing about it").toContain(
        "past its review date",
      );
      // …and the strip itself is still off on both: this restores a caveat, not
      // the attribution the key exists to hide.
      for (const [route, text] of [
        ["plain-future", future],
        ["plain-stale", stale],
      ] as const) {
        expect(text, `${route} published a trust tier`).not.toContain("unverified");
        expect(text, `${route} published its approver`).not.toContain("human:kim");
      }
    } finally {
      writeFileSync(instanceMd, original);
      for (const name of scratch)
        rmSync(path.join(project, "knowledge", `${name}.md`), { force: true });
      writeFileSync(indexMd, indexBefore);
    }
  }, 420_000);

  /**
   * Build spec §4 acceptance 4, item by item: what a `[public]` site build
   * must and must not contain. Written as ONE clause because the acceptance is
   * one build — splitting it would pay for four static exports to assert what
   * one export says.
   */
  it("acceptance 4: stamps present, no draft anywhere, every declined state on its page and off llms.txt", () => {
    const knowledge = path.join(project, "knowledge");
    const scratch = ["acc-current", "acc-draft", "acc-deprecated", "acc-future", "acc-stale"];
    try {
      write(
        "acc-current",
        concept({
          title: "Acceptance current",
          description: "The one document every surface admits.",
          order: 20,
          body: "CURRENTBODY, admitted everywhere.",
        }),
      );
      write(
        "acc-draft",
        concept({
          title: "Acceptance draft ACCDRAFTTITLE",
          description: "ACCDRAFTDESC still being written.",
          status: "draft",
          order: 21,
          body: "ACCDRAFTBODY.",
        }),
      );
      write(
        "acc-deprecated",
        concept({
          title: "Acceptance deprecated",
          description: "Replaced by the current one.",
          status: "deprecated",
          order: 22,
          ksor: `  superseded_by: acc-current
  deprecated: { by: "human:ciso", at: 2026-08-10T00:00:00Z }
`,
          body: "DEPRECATEDBODY.",
        }),
      );
      write(
        "acc-future",
        concept({
          title: "Acceptance not yet effective",
          description: "Takes effect in 2030.",
          order: 23,
          ksor: "  effective_from: 2030-01-01T00:00:00Z\n",
          body: "FUTUREBODY.",
        }),
      );
      write(
        "acc-stale",
        concept({
          title: "Acceptance past review",
          description: "Nobody has reviewed it since 2019.",
          order: 24,
          extra: "stale_after: 2020-01-01T00:00:00Z\n",
          body: "STALEBODY.",
        }),
      );

      const result = buildScaffold(project);
      expect(result.status, `${result.stdout}${result.stderr}`.slice(-2000)).toBe(0);

      // (a) llms.txt, llms-full.txt, /md/index.md and server.json carry the
      // lock's stamps (R14).
      const llms = built("llms.txt");
      for (const [name, text] of [
        ["llms.txt", llms],
        ["llms-full.txt", built("llms-full.txt")],
        ["md/index.md", built(path.join("md", "index.md"))],
        [".well-known/mcp/server.json", built(path.join(".well-known", "mcp", "server.json"))],
      ] as const) {
        expect(text, `${name} carries no build_id`).toMatch(/build_id["\s:-]+"?sha256:[0-9a-f]/);
        expect(text, `${name} carries no ksor_version`).toMatch(/ksor_version/);
        expect(text, `${name} carries no source_commit`).toMatch(/source_commit/);
      }
      // llms.txt opens on the record's OWN name and sentence, not the shell's.
      expect(llms.split("\n")[0]).toMatch(/^# .+/);
      // server.json keeps its own `version`, which is the record's — the stamps
      // live under `_meta` so a validating client still accepts the document.
      const server = JSON.parse(built(path.join(".well-known", "mcp", "server.json"))) as {
        version: string;
      };
      expect(server.version).toMatch(/^\d+\.\d+\.\d+/);
      // …and the record root is the ONE index with a twin, carrying okf_version.
      expect(built(path.join(".well-known", "mcp", "server.json"))).not.toContain("okf_version");
      expect(built(path.join("md", "index.md"))).toMatch(/^okf_version: "0.2"$/m);

      // (b) no draft appears in any page, sidebar entry, search entry or
      // machine artefact — asserted on the BYTES of the whole export, which is
      // the only form of "anywhere" that cannot be gamed by checking three
      // files.
      const out = path.join(project, "system", "site", "out");
      // Lower case on both sides, because the search files hold every word so.
      for (const canary of ["accdrafttitle", "accdraftdesc", "accdraftbody"]) {
        const hits = walkOut(out).filter((f) =>
          readFileSync(f, "latin1").toLowerCase().includes(canary),
        );
        expect(hits, `the draft canary "${canary}" reached: ${hits.join(", ")}`).toEqual([]);
      }
      expect(existsSync(path.join(out, "docs", "acc-draft"))).toBe(false);
      // The control: the current document IS there, so the sweep above is not
      // passing over a build that rendered nothing.
      expect(
        walkOut(out).filter((f) => readFileSync(f).includes(Buffer.from("CURRENTBODY"))).length,
      ).toBeGreaterThan(0);

      // (c) a deprecated concept's page names its successor and is absent from
      // llms.txt.
      const deprecated = built(path.join("docs", "acc-deprecated", "index.html"));
      expect(deprecated).toContain("Acceptance current");
      expect(deprecated).toMatch(/href="\/docs\/acc-current\/?"/);
      expect(llms).not.toContain("/docs/acc-deprecated");

      // (d) a not-yet-effective and a stale stable concept render with their
      // badges and are absent from llms.txt. The badge is §2.5's own words,
      // and the effectivity one carries the date the ellipsis stands for.
      expect(visible("docs/acc-future")).toMatch(/Status stable effective from 2030-01-01/);
      expect(visible("docs/acc-stale")).toMatch(/Status stable past its review date/);
      expect(llms).not.toContain("/docs/acc-future");
      expect(llms).not.toContain("/docs/acc-stale");
      // …and neither has a twin, because a twin is a machine surface.
      expect(existsSync(path.join(out, "md", "acc-future.md"))).toBe(false);
      expect(existsSync(path.join(out, "md", "acc-stale.md"))).toBe(false);

      // (e) KSOR_DRAFTS=show is a PREVIEW, and a static site's pages are
      // open-web artefacts: it says so to every crawler rather than letting a
      // draft be indexed under the record's name (build spec §3). The draft
      // reaches the human surfaces and NOTHING else — no twin, no llms.txt
      // line — which is the half a `robots` tag cannot enforce.
      const preview = buildScaffold(project, { KSOR_DRAFTS: "show" });
      expect(preview.status, `${preview.stdout}${preview.stderr}`.slice(-2000)).toBe(0);
      const draftPage = built(path.join("docs", "acc-draft", "index.html"));
      expect(draftPage).toMatch(/<meta name="robots" content="noindex/);
      expect(visible("docs/acc-draft")).toMatch(/Status draft/);
      expect(built("llms.txt")).not.toContain("ACCDRAFTTITLE");
      expect(existsSync(path.join(out, "md", "acc-draft.md"))).toBe(false);
      // …and the ordinary build carries no such tag, or every record would be
      // published unindexable.
      const republished = buildScaffold(project);
      expect(republished.status, `${republished.stdout}${republished.stderr}`.slice(-2000)).toBe(0);
      expect(built(path.join("docs", "acc-current", "index.html"))).not.toContain('name="robots"');
    } finally {
      for (const name of scratch) rmSync(path.join(knowledge, `${name}.md`), { force: true });
    }
  }, 420_000);
});

/** Every file under a built export, as absolute paths. */
function walkOut(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = path.join(dir, entry.name);
    return entry.isDirectory() ? walkOut(p) : [p];
  });
}

describe.runIf(!enabled)("scaffold e2e (gated)", () => {
  vitestIt("the full scaffold walkthrough, in a real browser", (ctx) => {
    ctx.skip(e2eSkipNote("packages/ksor/src/scaffold-e2e.integration.test.ts"));
  });
});
