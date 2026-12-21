---
"@panaversity/ksor": patch
---

Pin the MCP SDK (`@modelcontextprotocol/server`) to exactly 2.6.0, and test against it. It was declared as `^2.0.0`, so a fresh install already resolved 2.6.0 while this project's own tests ran on 2.0.0: the door adopters ran was on an SDK version no ksor suite had exercised. The whole suite now runs on 2.6.0 and the served tool surface is unchanged. Upgrading to this release no longer changes which SDK you get at install time; future SDK upgrades arrive only with a ksor release. 2.6.0 brings `@opentelemetry/api` as a dependency of the SDK, which the old range was already installing.
