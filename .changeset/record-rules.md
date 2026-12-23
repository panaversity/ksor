---
"@panaversity/ksor": patch
---

**A link to a heading that is not there now stops the build.** `[late fees](returns.md#late-fees)` used to pass whether or not `returns.md` had that heading, and the reader landed at the top of the page. `pnpm check`, `ksor build` and `ksor ingest` now refuse it (`ksor-link-heading-missing`) and name the closest headings. A link that works is never refused, in any language.

**What you need to do:** run `pnpm exec ksor build` after updating. It lists every dead heading link, and your record stops publishing until they are fixed. (`pnpm check` knows the rule once `ksor migrate --write` has updated your project's own checker.) Fixing one edits the document, so a `stable` one must be approved again (`ksor approve <document> --by <actor>`).

**A document can say what language it is in.** `language: ur` in a document, or in `instance.md` for the whole record, tells the browser and a screen reader, and Urdu, Arabic, Persian or Hebrew text reads from right to left: the page, its summary, quiz, flashcards and slides. Code, formulas, diagrams and the site's own buttons stay as they were. It is a label: nothing is translated. Without the key, nothing changes.

**What you need to do:** nothing, unless your record already has a `language:` key. It must now be a short code (`ur`, not `Urdu`), or be renamed. Before you add the key to `instance.md`, make sure everyone who builds the record has this version, because an older one refuses it.

**You are told when an author approved their own text.** `ksor build`, `ksor approve` and `ksor ingest` print one line per actor who approved, or was the only reviewer of, documents the record says they wrote. Nothing is refused, and there is no new setting. If no AI may approve in your record, list only `human:` actors in `.ksor/governance.yaml`. And when a text changed, `ksor approve` now says whose name it kept as the author, so you can correct it with `--generated-by`.
