---
"@panaversity/ksor": patch
---

**Security updates.** `npm install` of a new project reports no known vulnerabilities.

- The agent server: `zod` 4.6.7, `hono` 4.13.27 and `@hono/node-server` 2.1.13. Upgrading `@panaversity/ksor` is enough.
- The site: Next.js 16.5.3 and KaTeX 0.19.1, with `rehype-katex` removed because it holds KaTeX to an affected version. Existing projects get these with `ksor migrate --write-site --write`, then an install. On npm and bun, delete `node_modules` and the lockfile first ([upgrading](https://github.com/panaversity/ksor/blob/main/packages/ksor/docs/upgrading.md)).

A new pnpm project still reports one advisory, for `parse5` 7, which `fumadocs-ui` brings in for its search box.

KaTeX 0.18 renamed its internal CSS classes, so a site that styles them needs its selectors updated.

The site also tells Next.js 16.5 not to write its upgrade notes into `system/site/AGENTS.md`, which `ksor` refuses there.

`ksor migrate` no longer asks for a database when the record is already in the current format, so a project without one can take site updates. A record in the older format is still refused, because its takedowns may live only there.
