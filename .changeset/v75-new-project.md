---
"@panaversity/ksor": patch
---

**The files a new project is given now carry it further.** Two people and an AI agent who had never seen ksor each started a project and wrote down where they got stuck. These are the parts that were in the project's own files. A project you already have keeps its own copies; the end of this note says which ones to change.

**The website keeps deploying on Vercel after the tenth commit.** Vercel copies only the last ten commits, and `ksor build` refuses a history it cannot read. The emitted `vercel.json` now tells it to go on, with `ksor build --allow-unverifiable-ledger`. A withdrawal deleted from the ledger is still refused there, by comparing with `build.lock.json` and with the ten commits, and the two GitHub workflows still check the whole history. On any short clone, `ksor build` with that flag, `check` and the website now read the commits that are there, where they read none.

**`verify.mjs`, which `add-sources` runs after turning a file into a document, compares whole values.** It accepted a wrong number, date or name when it was a piece of a longer one in the source, and it did not look at the month of a date (1 July for 1 January) or the letters of a code (FIN-14 for HR-14). If you converted documents with it, run it on them again.

**The website:**

- `KSOR_BASE_PATH` may be `repo`, `/repo` or `/repo/`. Anything that is not a path is refused in one line.
- `preview` serves a site built for a sub-path under that sub-path, and prints the full address.
- The export contains `.nojekyll`, which GitHub Pages needs to publish the `_next` folder.
- Pages print a person's name from `.ksor/people.yaml` alone (`Bashir Aziz`, not `Human: Bashir Aziz`), and so do the front page and the folder pages, which printed the identifier. Beside `unverified` a page now says `not independently reviewed`: it is a fact about review, not a fault.
- `dev` says which documents its reader may not see and how to see them, and why a document you just saved is not shown when it breaks a rule. Both were silent.

**The container** installs exactly the versions in the lock file you commit, with npm, pnpm or bun, follows your project's own rule about install scripts, and runs as an ordinary user instead of root. Docker lets that user listen on port 80. If your host does not, the server stops and says so: set `PORT=8080` there.

**The skills** record an approval with `ksor approve` and never by hand, run `ksor build` before the check, use your package manager's own command, and have a new step for an owner who corrects a document. The starter page about governance now states what a document really needs.

**Git now ignores** `.dev.vars` and `.wrangler/`, where Cloudflare's tool keeps local secrets, and `system/site/next-env.d.ts`, which every build writes again.

**In a project you already have:**

1. In `vercel.json`, if you deploy there, change the site's `buildCommand` to `pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build`. With npm: `npx ksor build --allow-unverifiable-ledger && npm --prefix system/site run build`. With bun: `bunx ksor build --allow-unverifiable-ledger && cd system/site && bun run build`.
2. `ksor migrate --write-site --write` brings the website's changes. It also names the files below that you have an older copy of.
3. Run this release's `ksor init` in an empty folder with the same package manager, and copy what you want from it. Name the exact version, `@panaversity/ksor@<version>`: for `@latest`, pnpm may give you an older one. Take `Dockerfile` and `.dockerignore` together, `.gitignore`, and the skills in both `.agents/skills/` and `.claude/skills/`. If you use Cloudflare Workers, take the `.gitignore` lines first.
4. `git rm --cached system/site/next-env.d.ts`, once git ignores it.
