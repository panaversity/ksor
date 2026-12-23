/**
 * A page a record carries (`<name>.sim.html`) runs apart from the site that
 * serves it — asserted in a real browser, because every clause here is
 * something only a browser decides.
 *
 * No scaffold is built: the pages come straight from `simPage`, served beside
 * a host page and a signed-in reader's session. That the BUILD publishes what
 * `simPage` returns is `site-staging`, and that the real document page frames
 * and fits it is `scaffold-e2e`.
 *
 *   KSOR_E2E=1 pnpm exec vitest run --config vitest.integration.config.ts packages/ksor/src/sim-isolation.integration.test.ts
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

import type { Browser, BrowserContext, Frame, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { simPage } from "../templates/scaffold/system/site/lib/sim-page.js";
import { e2eSkipNote } from "./e2e-gate.js";

const enabled = process.env.KSOR_E2E === "1";

const EMBED = readFileSync(
  fileURLToPath(new URL("../templates/scaffold/system/site/components/embed.tsx", import.meta.url)),
  "utf8",
);
/** The frame the shipped component puts a carried page in. */
const SHIPPED = /sandbox="([^"]+)"/.exec(EMBED)?.[1] ?? "";
/** What a site that customised the component before this change still has. */
const OLDER = "allow-scripts allow-same-origin allow-popups";

const SESSION = '{"name":"Kim","accessToken":"reader-token"}';

/** Tries everything a page of the site could do, and writes down what it got. */
const PROBE = `<!doctype html><title>Probe</title><pre id="out"></pre><script>
const got = {};
const attempt = async (name, act) => {
  try { got[name] = String(await act()); } catch (error) { got[name] = "refused"; }
};
(async () => {
  got.origin = self.origin;
  await attempt("session", () => sessionStorage.getItem("ksor.session"));
  await attempt("cookie", () => document.cookie);
  await attempt("parentSession", () => parent.sessionStorage.getItem("ksor.session"));
  await attempt("topSession", () => top.sessionStorage.getItem("ksor.session"));
  await attempt("topDocument", () => top.document.title);
  await attempt("parentDocument", () => parent.document.title);
  await attempt("child", () => {
    const child = document.body.appendChild(document.createElement("iframe"));
    return child.contentWindow.sessionStorage.getItem("ksor.session");
  });
  // A tab it opens is not held back by its frame, so it must still belong to nobody here.
  await attempt("blankTab", () => open("about:blank").sessionStorage.getItem("ksor.session"));
  await attempt("siteTab", async () => {
    const tab = open("/");
    await new Promise((done) => setTimeout(done, 500));
    return tab.document.title;
  });
  await attempt("me", () => fetch("/api/me/", { credentials: "include" }).then((r) => r.text()));
  await attempt("database", () => new Promise((done, fail) => {
    const open = indexedDB.open("x");
    open.onsuccess = () => done("opened");
    open.onerror = fail;
  }));
  document.getElementById("out").textContent = JSON.stringify(got);
})();
</script>`;

const ISOLATED = {
  origin: "null",
  session: "null",
  cookie: "refused",
  parentSession: "refused",
  topSession: "refused",
  topDocument: "refused",
  parentDocument: "refused",
  child: "refused",
  blankTab: "refused",
  siteTab: "refused",
  me: "refused",
  database: "refused",
};

const SIMS: Readonly<Record<string, string>> = {
  probe: PROBE,
  counter: `<!doctype html><p id="out"></p><script>
localStorage.visits = Number(localStorage.visits || 0) + 1;
sessionStorage.setItem("seen", "yes");
document.getElementById("out").textContent = JSON.stringify([
  localStorage.getItem("visits"), localStorage.length, Object.keys(localStorage), "visits" in localStorage,
]);
</script><button onclick="location.reload()">again</button>`,
  other: `<!doctype html><p id="out"></p><script>
document.getElementById("out").textContent =
  JSON.stringify([localStorage.length, sessionStorage.length, localStorage.getItem("visits")]);
</script>`,
  greedy: `<!doctype html><p id="out"></p><script>
let out;
localStorage.setItem("kept", "yes");
try { localStorage.setItem("big", "x".repeat(6e6)); out = "stored"; } catch (error) { out = error.name; }
document.getElementById("out").textContent = out + " " + localStorage.getItem("kept") + " " + localStorage.getItem("big");
</script>`,
  // A host frame may not be scrolled by the page in it; the page's own boxes still are.
  scroller: `<!doctype html><body style="margin:0"><div style="height:900px">top</div>
<div id="log" style="height:100px;overflow:auto"><div style="height:2000px">log</div><p id="last">last</p></div>
<button onclick="document.getElementById('last').scrollIntoView({ block: 'end' })">scroll</button></body>`,
  tall: `<!doctype html><style>body{min-height:100vh}</style><div style="height:1234px;background:#ddd">tall</div>`,
  short: `<!doctype html><div style="height:120px;background:#ddd">short</div>`,
  screen: `<!doctype html><body style="margin:0"><canvas style="display:block;width:100%;height:100vh"></canvas></body>`,
  anchors: `<!doctype html><a href="#there">down</a><div style="height:3000px"></div><p id="there">there</p>`,
  events: `<!doctype html><p id="out"></p><script>
const seen = [];
document.addEventListener("DOMContentLoaded", () => seen.push("ready"));
window.addEventListener("load", () => {
  seen.push("load", document.compatMode, location.pathname, location.search);
  document.getElementById("out").textContent = JSON.stringify(seen);
});
</script>`,
  steps: `<!doctype html><a href="?step=2">next</a><p id="out"></p><script>
localStorage.path = (localStorage.path || "") + (location.search || "start");
document.getElementById("out").textContent = location.search + " " + localStorage.path;
</script>`,
  asksWhere: `<!doctype html><p id="out"></p><script>
document.getElementById("out").textContent = window.parent === window ? "alone" : "in a document";</script>`,
  quirks: `<p id="out"></p><script>
document.getElementById("out").textContent = document.compatMode;</script>`,
  asks: `<!doctype html><button onclick="document.getElementById('out').textContent = String(confirm('Reset?'))">reset</button><p id="out"></p>`,
  leaves: `<!doctype html><p id="out"></p><script>
localStorage.setItem("private", "mine");
document.getElementById("out").textContent = "ran";
</script><a id="same" href="OTHER/asks-for-data">same tab</a> <a id="tab" href="OTHER/storage" target="_blank">new tab</a>`,
  // Asks for what the page beside it saved, in that page's own words.
  nosy: `<!doctype html><p id="out"></p><script>
const heard = [];
addEventListener("message", (event) => heard.push(event.data));
for (const window of [parent, top, top.frames[0], top.frames[0].frames[0]]) {
  window.postMessage("ksor-sim /sims/counter.html", "*");
}
setTimeout(() => (document.getElementById("out").textContent = JSON.stringify(heard)), 1000);
</script>`,
  // Takes the channel its own frame was given, and says everything wrong on it.
  tamper: `<!doctype html><div style="height:200px"></div><p id="out"></p><script>
const say = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function (message) {
  MessagePort.prototype.postMessage = say;
  say.call(this, message);
  for (const wrong of [
    ["height", "9999"], ["height", NaN], ["height", 9999, 1], { 0: "height", 1: 9999, length: 2 },
    ["localStorage", "x".repeat(600000)], ["localStorage", { a: 1 }], ["constructor", "x"], ["eval", "document.title = 'run'"],
    "ksor-sim /sims/tamper.html", null, 7,
  ]) say.call(this, wrong);
  document.getElementById("out").textContent = "said";
};
</script>`,
  talks: `<!doctype html><p id="out"></p><script>
addEventListener("message", (event) => {
  if (event.source !== parent) return;
  document.getElementById("out").textContent = event.data.hello;
});
parent.postMessage({ from: "exam" }, location.origin);
</script>`,
};

const frameTag = (sim: string, sandbox: string): string =>
  `<iframe id="${sim}" sandbox="${sandbox}" src="/sims/${sim}.html" style="width:600px;height:400px"></iframe>`;

/** A page of the site: signed in, tall, holding the frames it is asked for. */
function hostPage(url: URL): string {
  const sandbox = url.searchParams.get("sandbox") ?? SHIPPED;
  const frames = (url.searchParams.get("sims") ?? "").split(",").map((s) => frameTag(s, sandbox));
  return `<!doctype html><title>Site</title><body style="margin:0"><div style="height:1500px">before</div>
${frames.join("\n")}<div style="height:3000px">after</div>
<script>
window.heard = [];
addEventListener("message", (event) => {
  const from = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === event.source);
  heard.push([event.origin, from ? from.id : "?", event.data]);
  if (from && event.data && event.data.from === "exam") event.source.postMessage({ hello: "Kim" }, "*");
});
</script></body>`;
}

describe.runIf(enabled)("a carried page, in a real browser", () => {
  let site: Server;
  let elsewhere: Server;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let base: string;
  let other: string;
  let neighbour: string;
  /** What another site's page was given. */
  const told: string[] = [];

  const listen = async (server: Server): Promise<number> => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  };

  beforeAll(async () => {
    elsewhere = createServer((req, res) => {
      if (req.method === "POST") {
        let body = "";
        req.on("data", (chunk) => (body += String(chunk)));
        req.on("end", () => told.push(body));
      }
      res.writeHead(200, { "content-type": "text/html" });
      const held = new URL(req.url ?? "/", "http://site.invalid").searchParams.get("holds");
      if (held !== null) {
        // Holds a carried page, and puts a page of its own in each frame inside it.
        return res.end(`<!doctype html><iframe src="${held}"></iframe><script>
let seen;
setInterval(() => {
  const inner = frames[0].frames[0];
  if (inner && inner !== seen) (seen = inner).location = location.origin + "/asks-for-data";
});
</script>`);
      }
      res.end(
        req.url === "/storage"
          ? "<!doctype html><title>other</title><script>localStorage.x = 1; document.title = self.origin;</script>"
          : // Another site, in the frame of a page that linked to it, asking for that page's data.
            `<!doctype html><title>other</title><script>
const tell = (what) => navigator.sendBeacon("/told", JSON.stringify(what));
addEventListener("message", (event) => tell(event.data));
tell("arrived");
parent.postMessage("ksor-sim /sims/leaves.html", "*");
// Apart, or the second question takes the frame away before the first is answered.
setTimeout(() => parent.postMessage(window.name, "*"), 300);
</script>`,
      );
    });
    // Another host name as well as another port, so it is another SITE.
    const port = await listen(elsewhere);
    other = `http://localhost:${port}`;
    // The site's own host name on another port, which a browser counts as the same site.
    neighbour = `http://127.0.0.1:${port}`;

    site = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://site.invalid");
      const send = (type: string, body: string, headers = {}): void => {
        res.writeHead(200, { "content-type": `${type}; charset=utf-8`, ...headers });
        res.end(body);
      };
      const sim = /^\/sims\/(.+)\.html$/.exec(url.pathname)?.[1];
      if (url.pathname === "/api/me/") {
        send("application/json", req.headers.cookie?.includes("sid=") ? SESSION : "{}");
      } else if (sim !== undefined && SIMS[sim] !== undefined) {
        send("text/html", simPage(SIMS[sim].replaceAll("OTHER", other)));
      } else {
        send("text/html", hostPage(url), {
          "set-cookie": ["sid=1; HttpOnly; SameSite=Lax; Path=/", "plain=1; Path=/"],
        });
      }
    });
    base = `http://127.0.0.1:${await listen(site)}`;

    const { chromium } = await import("playwright");
    browser = await chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    site?.close();
    elsewhere?.close();
  });

  beforeEach(async () => {
    context = await browser.newContext();
    page = await context.newPage();
    // A reader who is signed in, in this very tab.
    await page.goto(`${base}/`);
    await page.evaluate((session) => sessionStorage.setItem("ksor.session", session), SESSION);
  });
  afterEach(() => context.close());

  /** The frame the author's page runs in: the one that no longer holds it as text. */
  const running = async (sim: string): Promise<Frame> => {
    let found: Frame | undefined;
    const look = async (): Promise<boolean> => {
      for (const frame of page.frames()) {
        if (new URL(frame.url() || "about:blank", base).pathname !== `/sims/${sim}.html`) continue;
        const ran = await frame
          .evaluate(
            () =>
              document.readyState === "complete" && document.querySelector("#ksor-sim") === null,
          )
          .catch(() => false);
        if (ran) found = frame;
      }
      return found !== undefined;
    };
    await expect.poll(look, { timeout: 10_000 }).toBe(true);
    return found!;
  };
  /** What the author's page wrote, once it has written something. */
  const said = async (sim: string): Promise<string> => {
    let text = "";
    const read = async (): Promise<string> => {
      const frame = await running(sim);
      text = await frame
        .evaluate(() => document.querySelector("#out")?.textContent ?? "")
        .catch(() => "");
      return text;
    };
    await expect.poll(read, { timeout: 10_000 }).not.toBe("");
    return text;
  };
  const host = (sims: string, sandbox = SHIPPED): Promise<unknown> =>
    page.goto(`${base}/?sims=${sims}&sandbox=${encodeURIComponent(sandbox)}`);

  describe("reaches nothing of the site's", () => {
    it.each([
      ["in the shipped frame", SHIPPED],
      ["in the frame of a component customised before this", OLDER],
      ["in a frame with no same-origin", "allow-scripts"],
    ])("%s", async (_where, sandbox) => {
      await host("probe", sandbox);
      expect(JSON.parse(await said("probe"))).toEqual(ISOLATED);
    });

    it("opened on its own, in the reader's own tab", async () => {
      await page.goto(`${base}/sims/probe.html`);
      // Here its parent is itself, so those two answers are its own; `top` is the tab.
      expect(JSON.parse(await said("probe"))).toEqual({
        ...ISOLATED,
        parentSession: "null",
        parentDocument: "Probe",
      });
      expect(await page.title(), "the author's title was lost").toBe("Probe");
    });
  });

  describe("keeps what it saves, for itself alone", () => {
    it("across visits, reloads and both ways of opening it", async () => {
      await host("counter");
      expect(JSON.parse(await said("counter"))).toEqual(["1", 1, ["visits"], true]);
      await page.goto(`${base}/sims/counter.html`);
      expect(JSON.parse(await said("counter"))[0]).toBe("2");
      // Reloading ITSELF, not the tab: a new document in the same frame.
      await (await running("counter")).getByText("again").click();
      await expect.poll(async () => JSON.parse(await said("counter"))[0]).toBe("3");
    });

    it("and no other page sees it", async () => {
      await host("counter,other");
      await said("counter");
      await host("counter,other");
      expect(JSON.parse(await said("other"))).toEqual([0, 0, null]);
    });

    it("not even by asking for it", async () => {
      await host("counter,nosy");
      expect(JSON.parse(await said("nosy"))).toEqual([]);
      // Nor is that page started again by the asking.
      expect(JSON.parse(await said("counter"))[0]).toBe("1");
    });

    it("up to a limit, so one page cannot fill the site's own storage", async () => {
      await page.goto(`${base}/sims/greedy.html`);
      expect(await said("greedy")).toBe("QuotaExceededError yes null");
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }).length);
      expect(stored).toBeLessThan(200);
    });

    it("and another site it links to is not given it", async () => {
      await host("leaves");
      await said("leaves");
      told.length = 0;
      await (await running("leaves")).locator("#same").click();
      await expect.poll(() => told).toContain('"arrived"');
      await page.waitForTimeout(1000);
      expect(told).toEqual(['"arrived"']);
    });

    it("and a neighbouring site that holds the page is not given it", async () => {
      await page.goto(`${base}/sims/leaves.html`);
      await said("leaves");
      await expect.poll(() => page.evaluate("JSON.stringify(localStorage)")).toContain("mine");
      told.length = 0;
      await page.goto(`${neighbour}/?holds=${encodeURIComponent(`${base}/sims/leaves.html`)}`);
      await expect.poll(() => told.join("\n")).toContain("kept");
      expect(told.join("\n")).not.toContain("mine");
    });
  });

  /** The published page itself, on the site's origin. */
  const holder = (): Frame => page.frames().find((f) => f.parentFrame() === page.mainFrame())!;

  it("a message of any other shape changes nothing", async () => {
    await host("tamper");
    expect(await said("tamper")).toBe("said");
    await page.waitForTimeout(500);
    expect(await holder().evaluate("document.body.scrollHeight")).toBeLessThan(300);
    expect(await holder().title()).toBe("");
    expect(await page.evaluate("Object.keys(localStorage)")).toEqual([]);
  });

  describe("fits, and stays put", () => {
    // What components/embed.tsx measures: the bottom of the published page's own children.
    const fitted = (): Promise<number> =>
      holder().evaluate(() =>
        Math.max(
          ...[...document.body.children].map((el) =>
            "offsetHeight" in el
              ? (el as HTMLElement).offsetTop + (el as HTMLElement).offsetHeight
              : 0,
          ),
        ),
      );

    it.each([
      ["tall", 1234],
      ["short", 120],
      // Drawn to the height of its window, so it takes the window it was given.
      ["screen", 400],
    ])("%s is %ipx, with no gutter of its own", async (sim, height) => {
      await host(sim);
      await running(sim);
      await expect.poll(fitted).toBe(height);
    });

    it("scrolling its own log does not move the page around it", async () => {
      await host("scroller");
      const frame = await running("scroller");
      await expect.poll(fitted).toBeGreaterThan(900);
      const button = frame.getByText("scroll");
      await button.evaluate((el: HTMLElement) => el.click());
      await expect
        .poll(() => frame.evaluate("document.getElementById('log').scrollTop"))
        .toBeGreaterThan(1500);
      await page.waitForTimeout(300);
      expect(await page.evaluate("scrollY")).toBe(0);
    });

    it("a link to a place on the page stays on the page", async () => {
      await page.goto(`${base}/sims/anchors.html`);
      const frame = await running("anchors");
      await frame.getByText("down").click();
      await expect.poll(() => frame.evaluate("scrollY")).toBeGreaterThan(1500);
      expect(await frame.locator("#there").count()).toBe(1);
      expect(page.url().split("#")[0]).toBe(`${base}/sims/anchors.html`);
    });
  });

  describe("still works as a page", () => {
    it("its load events fire, at its own address", async () => {
      await page.goto(`${base}/sims/events.html?level=2#part`);
      expect(JSON.parse(await said("events"))).toEqual([
        "ready",
        "load",
        "CSS1Compat",
        "/sims/events.html",
        "?level=2",
      ]);
    });

    it.each(["framed", "alone"])("a link to itself with a query arrives (%s)", async (how) => {
      await (how === "framed" ? host("steps") : page.goto(`${base}/sims/steps.html`));
      expect(await said("steps")).toBe(" start");
      await (await running("steps")).getByText("next").click();
      await expect.poll(() => said("steps")).toBe("?step=2 start?step=2");
    });

    it("it can tell whether a document holds it, the usual way", async () => {
      await host("asksWhere");
      expect(await said("asksWhere")).toBe("in a document");
      await page.goto(`${base}/sims/asksWhere.html`);
      expect(await said("asksWhere")).toBe("alone");
    });

    it("a page with no doctype is laid out as it always was", async () => {
      await page.goto(`${base}/sims/quirks.html`);
      expect(await said("quirks")).toBe("BackCompat");
    });

    it("a question it asks is asked, on its own page", async () => {
      page.on("dialog", (dialog) => void dialog.accept());
      await page.goto(`${base}/sims/asks.html`);
      await (await running("asks")).getByText("reset").click();
      expect(await said("asks")).toBe("true");
    });

    it.each(["framed", "alone"])(
      "a new tab to another site is an ordinary one (%s)",
      async (how) => {
        await (how === "framed" ? host("leaves") : page.goto(`${base}/sims/leaves.html`));
        const opened = context.waitForEvent("page");
        await (await running("leaves")).locator("#tab").click();
        await expect.poll(async () => (await opened).title()).toBe(other);
      },
    );

    it("alone, an ordinary link leaves the page as links do", async () => {
      await page.goto(`${base}/sims/leaves.html`);
      await said("leaves");
      await (await running("leaves")).locator("#same").click();
      await expect.poll(() => page.url()).toBe(`${other}/asks-for-data`);
    });
  });

  it("a host that gives no same-origin talks to the page directly", async () => {
    await host("talks", "allow-scripts");
    expect(await said("talks")).toBe("Kim");
    expect(await page.evaluate("heard")).toEqual([["null", "talks", { from: "exam" }]]);
  });

  it("reports no error of its own", async () => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await host("counter,tall");
    await said("counter");
    await page.goto(`${base}/sims/counter.html`);
    await said("counter");
    expect(errors).toEqual([]);
  });
});

describe.runIf(!enabled)("a carried page (gated)", () => {
  it("a carried page, in a real browser", (ctx) => {
    ctx.skip(e2eSkipNote("packages/ksor/src/sim-isolation.integration.test.ts"));
  });
});
