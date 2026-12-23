---
"@panaversity/ksor": patch
---

**The website and the starter project: fewer surprises for a new owner.**

- **`dev` opens on your computer only.** It shows drafts, and until now anybody on the same network could open it. To look from a phone, start it with `KSOR_DEV_HOST=0.0.0.0` in front; search and the theme button now work there too.
- **A site built for more readers than the public asks search engines to stay out**: `noindex` on every page, `Disallow: /` in `robots.txt`, an empty sitemap, and no link to the address of your public site. This is a request to search engines. Keep something in front of such a site that lets only its readers in.
- **The check of converted documents (`verify.mjs`) says what it found and on which line**, and `ok` when every value is in the source.
- **The publishing job can allow one large removal.** It stops when many documents have gone at once. If you removed them on purpose: Actions, "Publish knowledge", "Run workflow", and tick the box. It counts for that run only.
- **With pnpm 11, make a new project with `pnpm dlx --config.minimum-release-age=0 @panaversity/ksor@latest init <name>`.** Without the long option pnpm passes over every version published in the last day, and makes the project with an older ksor without saying so.
- **The README in a new project** also says how to delete the samples completely, and how to withdraw a page when you have no agent server.
- **A new project's README links each page it names**, says that the record's `name` is public and hard to change after the first publish, and explains "approved" and "unverified".
- **A search result no longer shows a footnote's mark** (`[^rate-card]`). What the footnote says can still be found.
