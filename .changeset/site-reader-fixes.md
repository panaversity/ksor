---
"@panaversity/ksor": patch
---

The scaffolded site, from a live project's review:

- **Each source is listed once.** A page that cited a source showed it twice — in a "Footnotes" list and again under "Sources", with nothing connecting the two. Now there is one Sources list: cited sources first, numbered to match the text and linked back to each citation, then the ones nothing cites. The markdown twins and `llms-full.txt` keep the author's footnotes as written.
- **On a phone, the "On this page" bar names the section you are reading.** It named whichever heading was visible, so it showed the first section before any scrolling.
- **"Copy markdown" works in Safari**, which refuses a clipboard write that starts after the click has ended.
- **`sitemap.xml` and `robots.txt`.** The sitemap lists exactly the pages `llms.txt` lists, once `instance.md` declares `site.url`; a build that shows drafts does not advertise it.
- **`vercel.json` sends only `/mcp` and `/mcp/…` to the agent server.** The old pattern also caught a page such as `/mcp-guide`.
- The `add-sources` skill names the project's own `ksor build` command, which is not on the PATH.

Existing projects get the site changes with `ksor migrate --write-site`. `vercel.json` is yours: copy the two `/mcp` lines by hand.
