---
"@panaversity/ksor": patch
---

**`wrangler` installs in a pnpm project.** The page about Cloudflare Workers gave a command that pnpm refuses in every ksor project, and pnpm then stopped at an install script. The command is right now, and a new project already holds the decision about that script. In an older project the page says which line to change.

**Taking a bad publish back in git works as written.** `git revert` failed straight after `pnpm refresh`, because the refresh leaves a new time in `build.lock.json`. "Undoing a publish" in `ingesting.md` now gives every line in order, for the last commit and for an older one.
