---
"@panaversity/ksor": patch
---

Upgrading an older project leaves you much less to do by hand.

- **`ksor migrate --write-site --write` now also updates the files outside the website
  that you never changed**: `AGENTS.md`, `README.md`, the skills, `Dockerfile`,
  `vercel.json`, `.env.example` and others. A file counts as unchanged only when it is
  byte for byte what ksor wrote for your project. The new one has your project's name,
  your package manager's commands and the sample approver your policy names. A file you
  changed is never touched: it is named, now with "(you changed it)".
- **It says why it leaves a file.** Workflows and `.mcp.json` are never replaced, because
  the new ones would start to act by themselves.
- **It names an old `buildCommand` in `vercel.json`** and gives the one for your package
  manager, for a file it leaves to you.
- **It no longer warns a project that has no database** about withdrawals in one.
- **`ksor build` says when a withdrawal withdraws nothing.** Before 0.0.76 a mistyped name
  was recorded as a withdrawal, and the page stayed published. The build now names it,
  the page probably meant, and the two commands that put it right.
- **`ksor build` says when `site.url` is missing**, because the website's `sitemap.xml` is
  then empty.
- **On Vercel, a build that passes no longer prints a line that looks like a failure.** It
  still says how much of the history it compared with.
- The upgrade guide gives the npm command that keeps the exact version, and reminds you to
  read it again after you install the new one.
