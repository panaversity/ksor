---
"@panaversity/ksor": patch
---

**What you took back stays taken back.** An agent that holds the version token of an earlier search now reads the page as it is today, and is told so, when the earlier version holds a text you withdrew, words you moved to a page it may not read, or a frontmatter key you made private since. That holds too when the page moved and another page has its address now. `ksor rollback` refuses an older version with such a text even when the lift was written before that version went out, when the page was withdrawn twice, or when it was withdrawn at the address it moved to. Nothing to do: upgrade, and start your server again.

**A refused server says which setting changes only the port.** `PORT=8081 pnpm serve` was refused as a public server, and the message did not name `KSOR_MCP_PORT`, which is the one for another port on your own computer. It still refuses.

**A withdrawal is finished even when nobody reads the output.** `ksor takedown … | head -1` could stop after writing the file and before writing the database, so your server went on giving out the page. The command now finishes what it does. If you have ever piped or cut off a takedown, run `ksor takedown --apply` once: it writes whatever is missing. And no `ksor … | head -1` ends in a page of Node errors any more.

**`ksor takedown` refuses a second page instead of leaving it out.** `ksor takedown … knowledge/a knowledge/b`, or a `*` that stands for several files, withdrew the first page and said nothing about the others. Now nothing is written until you name one page, or the folder. If you have ever named several at once, `ksor takedown --list` shows what is really withdrawn.

**`verify.mjs` names a file it cannot find in one sentence.** The script of the add-sources skill printed a Node error for a mistyped name.

**`ksor build` tells you when `build.lock.json` is missing from git.** It compares with that file to notice that the address of a published page is gone. A project that committed its pages and never this file was told nothing. If you see the line: `git add build.lock.json`, and commit it with your pages from then on.

**`AGENTS.md` of a new project says how to add a package to the site**, for the package manager the project uses. In a project you already have: `pnpm -C system/site add <name>`, `npm install -w system/site <name>` or `bun add --cwd system/site <name>`, from the project folder.
