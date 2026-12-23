---
"@panaversity/ksor": patch
---

**A document you move keeps its old address.** Write the old one on the document, as `ksor.moved_from: [policies/refunds]`. On the website the old address then opens the page where it is now, and a reader's quiz answers and flashcard progress go with it. Agents that read the old id get the document under its current one. For anybody who may not read the document, the old address answers as if nothing had ever been there. Takedowns count for old addresses too.

**What you need to do:**

- Nothing, if you do not use the new line.
- To use it, **upgrade the project first** (`ksor migrate --write-site --write`, as `docs/upgrading.md` describes), and ksor everywhere the record is built or served. An older checker, site or server refuses a record that has the line.
- Remember that old addresses are published with the document, so an old folder name becomes as public as the document is.

**`ksor build` names published addresses that are gone** since the last committed `build.lock.json`, and says where the text is now when it did not change.

**`ksor takedown` by an address a document has left is now refused**, and names where the document is. It used to record an entry that withdrew nothing. Withdrawing a folder names each document that had left it, which it does not reach.

**`ksor rollback` follows a moved document** by that line, so it no longer brings back the older, wider copy of one that was moved, rewritten and given fewer readers. It also refuses to bring back a moved copy of a document that was withdrawn since, and the older copy of one that was given fewer readers when another document has its old address now.

**A dead link to a moved document** is refused with the new address in the message.
