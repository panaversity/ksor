---
"@panaversity/ksor": patch
---

`ksor init` now also wires the Floo MCP server into the scaffold's `.mcp.json`, beside Neon, as an alternative way for your agent to provision the Postgres with pgvector the served rung needs. The emitted README and AGENTS.md document both paths, including that Floo's pgvector support is on its `engine = "neon"` Postgres and that Floo is a paid service with a 7-day free trial. Delete the `Floo` entry if you do not want it; nothing depends on it.
