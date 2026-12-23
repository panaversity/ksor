/**
 * The page the build publishes for a carried page. What it must be in BYTES is
 * here; what it does in a browser is `sim-isolation.integration.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { simPage } from "../templates/scaffold/system/site/lib/sim-page.js";

const AUTHOR = `<!doctype html><title>Goal & "loop" <b></title>
<!-- a note --><p onclick="go()">it's</p>
<script>const s = "</scr" + "ipt>"; /* \u2028 \\ \0 */</script><!--`;

/** The author's page as the published one carries it. */
function carried(page: string): string {
  const data = /<script type="application\/json" id="ksor-sim">([^<]*)<\/script>/.exec(page)?.[1];
  if (data === undefined) throw new Error(`no carried page in:\n${page.slice(0, 600)}`);
  return JSON.parse(data) as string;
}

describe("simPage", () => {
  it("carries the author's page whole", () => {
    expect(carried(simPage(AUTHOR))).toBe(AUTHOR);
  });

  it("puts none of the author's markup in the published page", () => {
    const page = simPage(AUTHOR);
    // Everything outside the data is ksor's, and the same for every author.
    const shell = (text: string): string =>
      text
        .replace(/(id="ksor-sim">)[^<]*/, "$1")
        .replace(/<title>[^<]*<\/title>/, "<title></title>");
    expect(shell(page)).toBe(shell(simPage("<p>another</p>")));
    expect(page).not.toMatch(/<(?:p|b|!--)/);
  });

  it("shows it in a frame with no origin, which cannot move the reader's tab by itself", () => {
    const sandbox = /setAttribute\("sandbox", "([^"]*)"\)/.exec(simPage(AUTHOR))?.[1]?.split(" ");
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    expect(sandbox).not.toContain("allow-top-navigation");
  });

  it("keeps the author's title, as text", () => {
    expect(simPage(AUTHOR)).toContain('<title>Goal & "loop" &lt;b></title>');
    expect(simPage("<p>no title</p>")).toContain("<title></title>");
  });

  it("drops a byte order mark, which would become the page's first character", () => {
    expect(carried(simPage("\uFEFF<!doctype html><p>x</p>"))).toBe("<!doctype html><p>x</p>");
  });
});
