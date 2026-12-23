---
"@panaversity/ksor": patch
---

**The site's search no longer downloads the whole record.** The browser now fetches a few small files for each question instead of one file holding every document. On a book with 723 documents that one file was 71 MB, which some hosts refuse to serve. A first question there now fetches about 90 KB, and the largest search file is 102 KB. It works in every script, from the first character in Chinese and Japanese and from the second in others.

**The right page is first more often.** On 60 short questions put to that book, the page that answers came first 46 times, against 21 before. Order will change on your site too, and a long question made of common words can do worse than it did (`specs/ksor/search/spec.md` has the figures).

**Two accessibility faults in the search box are fixed**: the results are announced as a list of choices, and the close button is named by the word it shows, ESC. If search cannot be reached, the box now says so instead of showing nothing.

**The build names any file over 20 MB**, because some hosts refuse one. `docs/deploying.md` says what to do about it.

What to do: run `ksor migrate --write-site --write` as for any update, then build. **If you changed `components/search-dialog.tsx`, settle that file before you deploy**: the old search box cannot read the new files, and would find nothing.
