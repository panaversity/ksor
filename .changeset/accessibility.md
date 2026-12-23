---
"@panaversity/ksor": patch
---

**The site is now checked against WCAG 2.2 AA, for keyboard, screen reader and touch.** What it found and this release fixes:

- **Flashcards** give a screen reader their question, announce the answer when the card turns, and have a copy button of their own. Every button in the deck now works from the keyboard: Space and Enter used to turn the card whichever button you were on.
- **Slides**: each dot is 24 pixels to press. A deck of more than 12 slides shows its position (`7 / 60`) with Back and Next instead.
- **Code** has new colours, light and dark, so comments and keywords are readable on the grey block. A tab with a name the site has no colour for, such as `npm`, had an invisible label while selected in the light theme; it now uses the site's accent.
- **Every document** has a "Skip to the document" link, reached by the first Tab. Task-list boxes, the quiz's progress bar, the "On this page" list and the 404 page have the names and landmarks they lacked, and the 404 page links back to the record.
- **On a touch screen** the menu, search, theme, home, Export and the slides' Back and Next answer across 44 pixels, and look the same.
- **Small labels**: a document's state beside its name in the menu, and a folder's count on the home page, are dark enough to read.

Still open: two failures in the search box, and the white labels on the Claude Code and OpenCode tabs, which are too faint for those colours. The check is a program and a keyboard in one browser; nobody has yet tried the site with a screen reader.

A new project has all of this. An existing one gets it from `ksor migrate --write-site`.

**If you restyled the flashcards, the line under a document's title (status, trust, Export) or the slide deck, expect conflict markers there**: `flashcards.tsx`, `governance.tsx` and `deck-viewer.tsx` changed the most. **If you gave a tool its own tab colour** in `app/global.css`, add a `--ksor-tool-ink` beside it, the colour of the label on it.
