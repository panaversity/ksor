---
"@panaversity/ksor": patch
---

**A server that is open to everyone no longer serves a restricted group.** With `KSOR_AUTH=disabled-public` and a group in `KSOR_AUDIENCE`, for example `public,staff`, anybody who had the address could read the pages meant for staff, and ksor only printed a line about it. Now `ksor serve` and the Cloudflare Worker refuse to start (`ksor-open-restricted`).

- **A server that serves only the public pages** is not affected, and neither is one with sign-in.
- **If your server is refused**, turn sign-in on, or remove `KSOR_AUDIENCE` to serve the public pages only.
- **If your own gateway already checks who is asking**, set `KSOR_AUTH=disabled-behind-gateway`. ksor then checks nobody and serves every group you list, so nothing may reach the server except through that gateway.
- **On your own computer**, `ksor serve` with `KSOR_AUTH=disabled-local` goes on serving any group you list, and now names the groups when it starts. It refuses to start when `KSOR_ALLOWED_HOSTS` names an address that is not that computer, because others could then read the group's pages. Keep no proxy or tunnel in front of it: ksor cannot see one. To try the container or the Worker there, set `KSOR_AUDIENCE=public`.
