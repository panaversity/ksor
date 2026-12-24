---
"@panaversity/ksor": patch
---

A new project's website now uses Fumadocs 17. A page downloads about a tenth less JavaScript, a table in a search result is shown as a table, and more languages are coloured in code blocks. Colours in code differ slightly.

A project you already have keeps its website until you run `ksor migrate --write-site`. If you changed the tool tab colours, added a collection or wrote your own search box, read "When you come from 0.0.81 or older" in `docs/upgrading.md` first.

npm and bun projects no longer hold `mdast-util-to-markdown` back: the Fumadocs that needed it is gone.

The home page now tells search engines the description in your `instance.md`. It gave a sentence about ksor.
