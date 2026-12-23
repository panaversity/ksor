---
"@panaversity/ksor": patch
---

**A new project's `AGENTS.md` is a quarter of its old size**: about 15,600 characters, down from 61,000. Coding agents load that file at the start of every session, and Claude Code warned that it was too long.

Every rule stays. The how-to parts moved to two pages that ship with the package, and a table at the top of `AGENTS.md` tells the agent which to read before each job:

- `writing.md`: summaries, flashcards, quizzes, slides, tabs, callouts, diagrams, maths and embeds
- `serving.md`: setting up the MCP server for the first time

`ksor migrate` does not touch `AGENTS.md`. To get the short one, copy it from a fresh `ksor init` and carry over anything you added to yours.
