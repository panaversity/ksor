---
"@panaversity/ksor": patch
---

**`wrangler` installs in a pnpm project.** The page about Cloudflare Workers gave a command that pnpm refuses in every ksor project, and pnpm then stopped at an install script. The command is right now, and a new project already holds the decision about that script. In an older project the page says which line to change.

**Taking a bad publish back in git works as written.** `git revert` failed straight after `pnpm refresh`, because the refresh leaves a new time in `build.lock.json`. "Undoing a publish" in `ingesting.md` now gives every line in order, for the last commit and for an older one.

**A website with sign-in can stay up on your own server.** `deploying.md` said "run `pnpm start` and put a proxy in front". It now has the whole of it, inside the recipe that was already there: the service that comes back after a restart, the line for Caddy, where each setting comes from, how to update and how to go back. `pnpm start --hostname 127.0.0.1` keeps the site to your own machine.

**Smaller gaps in `deploying.md`.** The numbered list has the step that puts the project on GitHub. The Vercel part says how to go back, and what must never come back. The check at the end prints a reply you can read, refusals included. The page says that a server open to everyone has no limit but the one you set with your provider, that `KSOR_ALLOWED_HOSTS` is a name without `https://`, and what to do when the agent server does not notice the first publish.

**A new project's own texts.** `AGENTS.md` and `README.md` now say how to undo a withdrawal, and `AGENTS.md` that `public` means everybody, so a group beside it changes nothing. The README's look around without a key agrees with `serving.md`: it answers everything until you measure a floor with your own questions. The `add-sources` skill keeps the title of a Word file, which its check used to report as missing.
