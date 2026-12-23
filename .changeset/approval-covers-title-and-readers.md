---
"@panaversity/ksor": patch
---

**An approval now covers the title, the description and who may read a page, not only its text.**

- **When somebody changes the title or the description of an approved page, or lets more people read it, `ksor build` and `ksor ingest` refuse the page until it is approved again** (`ksor-approval-outdated`). The message says what changed, from what to what. If fewer people may read it, it needs no approval, so anybody can close a page at once.
- **An older project may stop at a change made long ago that nobody approved.** Read what the message says changed. If it is right, run the one command it gives, which approves all of those pages together: `npx ksor approve <files> --by human:<you>`.
- `ksor approve` says what else the approval now covers, and does not change the date or the author of a text that did not change.
- A new title or description that was a mistake can be put back without an approval.
- Several refused pages end with one command for all of them, also when it is their text that changed.
- A changed page whose text was dated in the future can be approved again. Before, `ksor approve` refused it.
- `ksor build` and `ksor approve` are faster on a project with a long history.
- Not covered, as before: a page while it is `deprecated`, which is still on the website, and the summary, flashcards, quiz, slides and pictures beside a page. Look for those when you review a change.
