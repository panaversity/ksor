---
status: ratified
claim: "Vendor-free is the ownership argument: a record signs its readers in with whatever OpenID provider the owner already has, and no page ever holds a token."
---

# Server sign-in

Approved by the owner 2026-12-23. It replaces `specs/ksor/site-sign-in/spec.md`
and the browser sign-in that described (git history has both). The AgentFactory
v2 team built one first on their own copy of the site; its lessons are here and
its provider's habits are not.

## What a reader and an owner get

|                         | Browser sign-in, removed          | Server sign-in                                                        |
| ----------------------- | --------------------------------- | --------------------------------------------------------------------- |
| Where the session lives | the page (`sessionStorage`)       | a sealed cookie no page script can read                               |
| How long it lasts       | the tab, or the token (about 1 h) | 30 days from the last visit, or the days the owner sets               |
| Sign out                | this tab only                     | this site and the provider                                            |
| Who checks the identity | nobody: the claims were decoded   | the server: signature, issuer, client, expiry, nonce                  |
| What the site needs     | any static host                   | any static host with sign-in **off**; a Node.js server with it **on** |

**It makes no page private.** Every published page stays open to anyone with its
address, and the build says so. Thirty days is acceptable **only because no page is
private**: the days start again at each visit and the provider is not asked, so somebody
it has removed keeps their name on the page for as long as they go on visiting, and a
copied cookie works as long. The private-pages spec must set
its own, shorter rule and cannot rest on this one.

## One source, two builds

Sign-in off: `output: "export"`, as before. Sign-in on: a server build of the same
files. The server's routes are named `*.server.ts`, an ending Next.js is told about
only when sign-in is on, so a static build cannot contain one.

A server build:

- makes every page ahead, and answers 404 for any address that was not published
  when it was built;
- deletes `system/site/out/`, so an earlier static build is not left to be uploaded
  with documents withdrawn since;
- sends pages with `cache-control: public, max-age=0, must-revalidate`. Next.js
  alone sends `s-maxage=31536000`, which lets a shared cache keep a withdrawn
  document for a year. Files under `/_next/static/` are named by content and stay;
- sends `x-robots-tag: noindex, nofollow` from every address when it was built for
  more readers than the public (`specs/ksor/visibility/spec.md`);
- starts only with the sims it published (`ksor-site-changed`). A server hands out
  `public/` as it finds it, and `pnpm dev` puts drafts' sims there.

A takedown needs a build and a restart: a running server keeps pages in memory.

`pnpm start` runs a server build and `pnpm preview` shows a static one. With nothing
built each says to build first (`ksor-site-not-built` at `start`), and each names
the other when it is the wrong one.

## Settings

Read from the environment, or from the project's `.env` by an exact list of names.
Nothing else in that file reaches the site.

| Setting                    | Meaning                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_SITE_CLIENT_ID`      | Turns sign-in on. When building and when running                                                                           |
| `KSOR_SSO_URL`             | The provider. The same setting the MCP server uses, so one record names one provider. No default                           |
| `KSOR_SITE_SESSION_SECRET` | Seals the cookie; 32 characters or more. Only when running, so it is never in an image. Changing it signs everyone out     |
| `KSOR_SITE_CLIENT_SECRET`  | For a provider that gives the client one                                                                                   |
| `KSOR_SITE_SESSION_DAYS`   | Days a sign-in lasts after the last visit: 1 to 400. Default 30                                                            |
| `KSOR_SITE_KEEP_TOKENS`    | `1` keeps the reader's access and refresh tokens in the cookie and renews them, for a project's own routes. Default off    |
| `KSOR_SITE_SIGN_OUT_URL`   | Where to sign out, when the provider's document names no usable address. `{return}` in it stands for where to come back to |
| `KSOR_SITE_ORIGIN`         | Where the site is, when that is not `site.url` in `instance.md`: a laptop, or a second site for staff                      |

Registered with the provider: `<site>/auth/callback`, and `<site>/` for the return
from sign-out. Both come from settings, never from a request, and the build prints
them.

**Half-set.** A build refuses (`ksor-sign-in-incomplete`) when the provider or the
site's address is missing, or a value cannot be used. A server that is missing
something still serves every page; `/auth/*` and `/api/me` answer 503
`ksor-sign-in-unavailable`, and the log names what is missing, at start and each time.
With any other `KSOR_SITE_*` setting there and no `KSOR_SITE_CLIENT_ID`, sign-in is
off, and the build says so in one line that names them. `KSOR_SSO_URL` alone says
nothing: it may be there for the agent server only.

## Rules

1. **No token reaches a page**: not in HTML, a script, an answer, a readable cookie
   or the log. The one place a token is sent through the browser is the ID token in
   the address of the provider's own sign-out page, where providers ask for it.
2. **The ID token is verified before a session exists**: a public-key signature
   from the provider's published keys, issuer, this client (and `azp` when there are
   several), expiry, and this sign-in's nonce. The provider's document must call
   itself what `KSOR_SSO_URL` says. Every address in it must be `https`, or this
   computer. The token address is never followed to another.
3. **By default the cookie holds who the reader is and the ID token that says so**
   (only for sign-out; left out when it does not fit), and no token that opens
   anything. Nothing is renewed, so nothing can be renewed twice.
4. **With `KSOR_SITE_KEEP_TOKENS=1`** the calls of a page share one renewal on one
   server. Between several servers nothing does. **A condition of turning it on:** the
   provider must accept a refresh token a second time for a short while (a reuse
   window, or leeway, of ten seconds or more), or not replace them. Without it, two
   servers renewing at once can end a reader's sign-in. A provider that sends no
   refresh token is allowed: the sign-in ends with the access token and the log says so.
5. **Only the provider saying a token is dead signs a reader out.** One that is slow
   or down does not. A sign-in that fails because the provider could not be reached says
   so, its keys included, and the log gives the reason.
6. **A reader always returns to this site**, under its own sub-path. The address is
   resolved as a browser resolves it, checked again when they come back, and anything
   else becomes the front page.
7. **Sign out is a POST from one of this site's own pages.** `Origin` must be the
   site's; `null` and an absent one with nothing in its place are refused. It revokes
   the refresh token if there is one and the provider names an address for that, clears
   the cookie, and ends the provider's session. When the provider offers no way to do
   that, the reader is told they may still be signed in there.
8. **Two tabs signing in do not disturb each other.** A sign-in is good for ten
   minutes, once, in the browser that began it.
9. **Cookies** are `HttpOnly`, `Secure` (but for http on this computer),
   `SameSite=Lax`, `Path=/`, prefixed `__Host-` where `Secure` is, and named for the
   site's sub-path, so two records on one host stay apart. One of at most 3,800
   bytes; at most three when tokens are kept. A reader who does not fit is told
   (`ksor-sign-in-too-large`), not half signed in. Sign-ins given up part-way leave
   at most 3,000 bytes between them, for ten minutes, so that with the largest
   session a request still fits what Node.js accepts. One more cookie is readable: it
   says only that a session exists, so a signed-out reader's page asks nothing.
10. **Everything `/auth/` and `/api/me/` answer is `no-store`**, redirects and errors
    included, and so is what a project's own route under `/api/` answers. No answer
    that may be stored sets a cookie. One redirect is not ours: Next.js adds a missing
    last slash before any header can be set. It holds the address it was asked for,
    and a code in it works once, in one browser.
11. **Reading works without sign-in**, and while the provider or `/auth` does not.
12. **A preview address** (another host than the configured one) sends the reader to
    the configured site to sign in, because that is where the provider returns them.

## What a page and a route can ask

`GET /api/me/` answers a page of this site, and refuses any other page (403):

```json
{ "signedIn": true, "reader": { "id": "…", "name": "…", "email": "…" } }
```

or `{ "signedIn": false }`. `name` and `email` may be `null`; they are taken from the
ID token, then from the provider's userinfo address.

A project's own server route calls `currentReader()` from `@/lib/server/reader`. It
gives `{ id, name, email, accessToken }` or `null`, and refuses a request from
another site's page. `accessToken` is fresh, and `null` unless tokens are kept or
while the provider cannot be reached. Key on `id`: names and emails change hands.

## Limits, said where the owner will read them

- Nothing is kept on the server, so one session cannot be ended from it. A copied
  cookie works until nobody has used it for the days it lasts. Changing
  `KSOR_SITE_SESSION_SECRET` ends them all.
  With tokens kept, a copy made before sign-out ends when its access token does, if the
  provider has a revocation address; without one it goes on renewing.
- The cookie also goes to the MCP server when both share a domain. It opens nothing
  there.
- A script in `system/site` runs as the site and can ask `/api/me` as the reader's
  page can. A page the record carries runs apart from the site for that reason
  (`x.sim.html`; held by `sim-isolation.integration.test.ts`, and on a server by
  `site-server.integration.test.ts`).

## Upgrading

Decision 28: the browser sign-in is removed in the release that ships this.

- A build that still finds one of the three `NEXT_PUBLIC_KSOR_*` settings refuses
  (`ksor-sign-in-moved`) and prints the new lines with the old values, and both
  callback addresses when they differ. **A project on a static host has no way to keep
  its sign-in**; the refusal and the release note say so.
- `ksor migrate --write-site` **removes a file ksor no longer ships** when it is
  exactly what ksor shipped and git has it. A changed one is kept and named.
- A project without sign-in has nothing to do.
- A site that already signs readers in with routes of its own under `app/auth/`
  keeps them: `migrate` leaves out the files of this sign-in and names each one.
  Its owner takes `output` out of `staticSite` in `next.config.mjs`, and `start`
  then holds that server to the same two rules: nothing keeps a page after it is
  withdrawn, and a sim the build did not publish stops it.

## Hosts

- **Anything that runs Node.js**: `pnpm start` behind the owner's own proxy, with
  `--hostname 127.0.0.1` when the proxy is on the same machine.
- **A server of the owner's own, with Docker**: a third service in the recipe that
  `docs/deploying.md` already has. The site is built on the owner's machine, where the
  git history is, and the image installs only what `start` needs. The files stay on the
  page and are not scaffolded: most projects sign nobody in. Run on 2026-12-23 behind
  Caddy with Dex as the provider.
- **Vercel**: the site as a Next.js service. That form is in use on the v2 team's
  site; ksor has not deployed it. The emitted `vercel.json` stays the static form.
- **GitHub Pages, S3, plain nginx**: only with sign-in off.
- **Cloudflare Workers**: not tried.

## Acceptance

- `site-sign-in.integration.test.ts`: every rule above against a provider the test
  runs, which signs real tokens.
- `site-server.integration.test.ts`: a new project built with sign-in on, over HTTP
  and in a browser: sign in, return, sign out, Back; every page, script and answer
  searched for a token; caching; a missing secret; no `out/`. And the static build:
  no `/auth`, no `/api/me`.
- `site-update.integration.test.ts` and `scripts/upgrade-acceptance.mjs`: a project
  that used the browser sign-in.
- **By hand, before release, with two real providers**: sign in, wait for the token to
  end, renew, sign out.

## Not in this change

Private pages and a record of who read what; sign-in without a provider; roles or
groups; saving a reader's progress on a server.
