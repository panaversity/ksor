---
"@panaversity/ksor": patch
---

**A page your record carries (`x.sim.html`) now runs apart from your site.** Played in its document or opened on its own, it cannot read your site's cookies, storage or pages, or act as a signed-in reader. It still runs scripts, opens tabs and saves its own data, which no other carried page can see. A new project has this. An existing one gets it with `ksor migrate --write-site`; do this soon if your site has sign-in or carries pages you did not write yourself.

What changes for a carried page:

- What readers saved in it before this version is not carried over.
- Cookies, IndexedDB and `fetch` to your own site are refused, and so is a service that answers only your site. Put the data a page needs inside its file.
- Another site framed inside a carried page, such as a video player, may not work. Link to it instead.
- The file must be UTF-8.
- `localStorage` and `sessionStorage` hold about 500,000 characters each.

**If you changed `components/embed.tsx`**, the pages are protected either way, but check two things:

- Add `allow-popups-to-escape-sandbox` to the frame's `sandbox`, or sites that a page opens in a new tab will not work properly.
- If your component exchanges messages with a page, give that page a frame without `allow-same-origin`. Then accept a message only when `event.source` is your frame's `contentWindow` (its `event.origin` is now `"null"`), and send to it with `"*"` as the target. Never send it a token. In such a frame you set the height yourself, and what the page saves lasts only while it is open, so save it from your component if you need it.

**An SVG that could run code is refused** (`ksor-asset-active`): a script, an `on…` handler, a `javascript:` link or a `foreignObject`. draw.io and Mermaid write text labels as `foreignObject`: turn HTML labels off and export again, or use a PNG. An Illustrator file saved to be edited again holds one too: export it without "Preserve Illustrator Editing Capabilities".

**Carried pages work on a site hosted under a sub-path** (`KSOR_BASE_PATH`). They were looked for at the root of the domain.
