---
"@panaversity/ksor": patch
---

**Sign-in on the website now runs on your server.** Readers sign in with your own
provider, stay signed in for 30 days after their last visit, and are signed out of
the provider too when they sign out. No page and no script ever holds a token, and
the server checks every identity before it believes it.

**If you use the old sign-in, you have to act.** It ran in the browser and is
removed. A build that finds its settings (`NEXT_PUBLIC_KSOR_SSO_URL` and two more)
stops with `ksor-sign-in-moved` and prints the new settings with your values in them.
Sign-in now needs a server: **a site on GitHub Pages, S3 or another static host can
no longer offer it.** There, delete the old settings and publish without sign-in.

**If you do not use sign-in, nothing changes.** The site is still static files for
any host.

- `KSOR_SITE_CLIENT_ID` turns sign-in on; `pnpm build` then makes a site that
  `pnpm start` runs. Setup is in "Sign-in on the website" in `docs/deploying.md`.
- It still makes no page private. Every published page is open to anyone who has its
  address.
- If your own server routes call your provider's services, `KSOR_SITE_KEEP_TOKENS=1`
  keeps the reader's tokens in the sealed cookie, and `currentReader()` gives your
  route who the reader is and a fresh access token.
- `ksor migrate --write-site` now removes a site file ksor no longer ships, if you
  never changed it. One you changed is kept and named.
  It also adds `start` to your root `package.json`, and a build with sign-in on ends by
  saying that `start` runs the site.
