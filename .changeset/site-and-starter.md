---
"@panaversity/ksor": patch
---

**The website and the starter project: fewer surprises for a new owner.**

- **`dev` opens on your computer only.** It shows drafts, and until now anybody on the same network could open it. To look from a phone, start it with `KSOR_DEV_HOST=0.0.0.0` in front; search and the theme button now work there too.
- **A site built for more readers than the public asks search engines to stay out**: `noindex` on every page, `Disallow: /` in `robots.txt`, an empty sitemap, and no link to the address of your public site. This is a request to search engines. Keep something in front of such a site that lets only its readers in.
- **The check of converted documents (`verify.mjs`) says what it found and on which line**, and `ok` when every value is in the source.
- **The publishing job can allow one large removal.** It stops when many documents have gone at once. If you removed them on purpose: Actions, "Publish knowledge", "Run workflow", and tick the box. It counts for that run only.
