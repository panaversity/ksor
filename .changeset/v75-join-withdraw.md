---
"@panaversity/ksor": patch
---

**`ksor takedown` says "no agent is served it" only when that is so.** When a page had moved between what is published and your files, and nothing recorded the move, the command withdrew one address and reported success while agents still read the text at the other. It now looks at what is being served and names the other address, with the command that withdraws it there. It also says when your own entry will stop the next `ksor build`, and what to run then.

**A document stays withdrawn when an older lift is applied.** If a document was withdrawn, lifted and withdrawn again on a branch, publishing from another branch could serve it again. The newest withdrawal now stays until it is lifted itself.

**A lift names what still holds the page back.** An older entry on an address the page had before stops the build, and the lift now prints how to lift that one too.

**`ksor rollback` refuses two more cases** in which readers would get back what they had lost: a text that was withdrawn, replaced, and its withdrawal then lifted; and a page that moved twice, where `ksor.moved_from` names only the first address. `ksor takedown` covers the middle address of such a page as well. And when a withdrawn page is not in the older version at all, the refusal now says why that matters and how to go on.

**`ksor build` says when a withdrawn text is published again at another address**, on every build, also when the move was taken back with `git revert`. Before, it could publish the text and say nothing.

**`ksor-takedown-readded` no longer leads to publishing the text.** When a withdrawn page is back and must stay withdrawn, the message now says to withdraw it as it stands first and lift the old entry after that.
