---
"@panaversity/ksor": patch
---

Internal: the code that binds the MCP door to a Node socket now lives in its own module, apart from the door itself. `ksor serve` is unchanged. This lets a host with no Node listener import the door without bundling one — groundwork for running the door on Cloudflare Workers, which does not ship in this release.
