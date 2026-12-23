---
"@panaversity/ksor": patch
---

**Claude Code now asks you before it approves, withdraws or rolls back.** A new project has a `.claude/settings.json` that makes Claude Code stop and ask before it runs `ksor approve`, `ksor takedown` or `ksor rollback --apply`, whether pnpm, npx or bunx starts it. Everything else runs as before: a rollback preview, a list of what is withdrawn, `ksor build`, `pnpm check`, `pnpm refresh`. The same file keeps Claude Code from opening `.env` and `.env.local`, where your keys are. It can still add a line to `.env` for you.

**An error about an approval now names the command.** `ksor build` and `pnpm check` used to say which dates to change, and an assistant that followed them typed the approval in by itself. They now say to have the text approved and run `ksor approve`, which sets both dates.

**This is a question, not a lock.** It works in Claude Code only, started in the project's own folder, and an assistant can still write an approval into a document by hand. "Make approval hold on GitHub" in `docs/writing.md` says how to require a person's review before anything reaches `main`, and what a free private repository cannot do.

**What to do in an existing project:** `ksor migrate --write-site --write` adds the file if you have none, and never touches one you have. Copy the `add-sources` skill from a fresh `ksor init` as well: the older one tells an assistant to type the approval in. If a script of yours approves with `claude -p`, that command is refused once the file is there, because nobody is present to answer: run `ksor approve` in the script itself.
