---
"@panaversity/ksor": patch
---

The MCP door now answers CORS, so an MCP client that runs in a web page can call it. Until now `ksor serve` sent no CORS headers on any host, and a browser showed such a client nothing. It is opt-in: list the page origins in `KSOR_ALLOWED_ORIGINS` (comma-separated, scheme and port included), the variable that already gated which origins may ask. Only those origins are granted, never `*`, and only on `/mcp` and the sign-in metadata document; the door answers their preflight, lets them read refusals as well as answers, and exposes `WWW-Authenticate` so a page can find where to sign in. With the variable unset nothing changes, and clients that send no `Origin` — coding agents and hosted assistants — are unaffected.
