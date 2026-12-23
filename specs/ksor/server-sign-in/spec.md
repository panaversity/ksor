---
status: draft
claim: "Vendor-free is the ownership argument: a record signs its readers in with whatever OpenID provider the owner already has, and no page ever holds a token."
---

# Server sign-in

For approval before anything is built. When it ships it replaces
`specs/ksor/site-sign-in/spec.md` and the browser sign-in that describes.

Asked for by the AgentFactory v2 team (2026-12-23), who built it on their copy of
the site and run it live with Panaversity SSO. Their code is the starting point:
`panaversity/agentfactory-v2` at `5d7fe65`, `system/site/lib/server/`.

## What changes for a reader and an owner

|                          | Today                               | After                                                                 |
| ------------------------ | ----------------------------------- | --------------------------------------------------------------------- |
| Where the token lives    | the page (`sessionStorage`)         | an encrypted cookie that no page script can read                      |
| How long a sign-in lasts | until the tab closes                | as long as the provider's token, or up to the days the owner sets     |
| Sign out                 | this tab only                       | this site and the provider                                            |
| Who checks the identity  | nobody: the claims are only decoded | the server: signature, issuer, client, expiry, nonce                  |
| What the site needs      | any static host                     | any static host with sign-in **off**; a Node.js server with it **on** |

**It makes no page private.** Every published page stays open to anyone with its
address, and the build says so (0.0.74). Private pages are a separate spec, and
this one is what they need first: a reader the server has verified.

## One source, two builds

Sign-in off: `output: "export"`, exactly as now. Sign-in on: a server build. The
server-only routes are named `route.server.ts`, an extension Next is told about
only when sign-in is on, so a static build cannot contain one.

Tried on a new project, 2026-12-23, Next 16.5.3:

- Both builds pass from the same files. With sign-in on, every page is still built
  ahead and only `/auth/login` runs per request.
- A document that is not published answers 404. `llms.txt` is byte-identical to the
  static build's.
- `system/site/out/` from an earlier static build **stays on disk**. A server build
  must delete it, or somebody uploads a folder that holds withdrawn documents.
- Pages are sent with `Cache-Control: s-maxage=31536000`. A shared cache in front
  could show a withdrawn document for **a year**. The server build must send a
  value that makes a cache ask again.

## Settings

All in the environment, read by the server. None starts with `NEXT_PUBLIC_`.

| Setting                    | Meaning                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_SITE_CLIENT_ID`      | Turns sign-in on. Needed when building and when running                                                                         |
| `KSOR_SSO_URL`             | The provider. The variable the MCP server already uses, so one record names one provider. No default                            |
| `KSOR_SITE_SESSION_SECRET` | Seals the cookie; 32 characters or more. Needed only when running, so it never enters an image. Changing it signs everyone out  |
| `KSOR_SITE_CLIENT_SECRET`  | Only for a provider that gives the client one                                                                                   |
| `KSOR_SITE_SESSION_DAYS`   | Unset: a sign-in ends with the provider's token. Set, for example `90`: it renews, and ends that many days after the last visit |
| `KSOR_SITE_SIGN_OUT_URL`   | Only when the provider's own document names no usable sign-out address (Panaversity's does not)                                 |
| `KSOR_SITE_ORIGIN`         | Only when the site is not served at `site.url` in `instance.md`, such as on a laptop                                            |

The address to register with the provider is `<site.url>/auth/callback`. It comes
from settings, never from a request, and the build prints it.

**No half-state.** With the client id set, the build refuses if the provider or the
site's address is missing (`ksor-sign-in-incomplete`), and the server refuses to
start without the session secret. Each names what is missing.

## Rules

1. **No token reaches a page**: not in HTML, a script, an answer from `/api/me/`,
   or a readable cookie. A second, readable cookie says only that a session exists,
   so a signed-out reader's page asks the server nothing.
2. **The ID token is verified** before a session exists.
3. **A reader always returns to this site.** The return address is resolved, not
   matched as text. The v2 team found two ways past a text check, and both are tests.
4. **Two tabs do not break each other**, and neither do two renewals at once.
5. **Only the provider saying a token is dead signs a reader out.** A provider that
   is slow or down does not.
6. **Sign out is a POST from this site only.** It revokes the renewal token, clears
   the cookie, then ends the provider's session. If the provider offers no way to do
   the last step, the reader is told they are still signed in there.
7. **The access token stays in the sealed cookie**, because a project's own server
   routes need it (the book saves quiz scores with it). ksor itself sends it nowhere.
8. **Reading works without sign-in**, and if the provider or `/auth` fails.

## Upgrading

Decision 28: the browser sign-in is removed in the release that ships this, not kept
beside it.

- A build that still finds `NEXT_PUBLIC_KSOR_SSO_URL`,
  `NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID` or `NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI`
  refuses (`ksor-sign-in-moved`) and prints the new names with the old values.
- The registered callback address does not change.
- `ksor migrate --write-site` **deletes a file ksor no longer ships when the owner
  never changed it.** Today it only reports one. It has to change: the old
  `app/auth/callback/page.tsx` beside the new route is a build error. A file the
  owner did change is kept and named, as now.
- A project without sign-in has nothing to do.

## Hosts

- **Vercel**: works as a Next.js service. To settle first: whether that form also
  serves the static build. If it does, one `vercel.json` covers both and nobody
  edits theirs.
- **Anything that runs Node**: `pnpm start` behind the owner's own proxy.
- **GitHub Pages, S3, plain nginx**: only with sign-in off.
- **Cloudflare Workers**: not tried, and the docs will say so.

## Acceptance

Written first, and seen failing.

- With sign-in off, the static build has no `/auth` and no `/api/me`, and is
  otherwise the same files as before this change.
- A browser signs in, reads, returns after its token has expired, and signs out,
  against a provider run by the test with real signed tokens. After sign-out, going
  back does not show the reader's name.
- Refused: a wrong signature, issuer, client, nonce or `state`; a replayed callback;
  every return address that leaves the site; a sign-out from another site.
- Two tabs signing in; two renewals at once; a provider that times out during one.
- A search of every page, script and answer finds no token.
- A withdrawn document is gone after the next deploy, with a shared cache in front.
- A server build leaves no `system/site/out/`.
- The upgrade test in CI starts from a project that uses the browser sign-in.
- **By hand, before release, with two real providers** (Panaversity SSO and Auth0):
  sign in, wait for the token to expire, renew, sign out. The present sign-in was
  tried by hand once, with Auth0, and never past the end of a token.

## Costs

- With sign-in on, the site is a running server: something to keep up, patch and pay
  for. With it off, nothing changes.
- One dependency for the scaffold's site, `jose`, which `@panaversity/ksor` already
  uses for the same job.
- Decision 9 chose a static export for every site. That stays true only with sign-in
  off, and needs its own entry in `AGENTS.md`.

## Not in this change

Private pages and a record of who read what; sign-in without a provider; roles or
groups; saving a reader's progress on a server.

## To approve

1. Sign-in on means a server is required, with no static version of it.
2. The browser sign-in is removed in the same release.
3. The access token stays in the sealed cookie for a project's own routes.
4. `migrate` may delete a retired file its owner never changed.
