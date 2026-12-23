---
"@panaversity/ksor": patch
---

**The agent server no longer shows a page's older text to somebody who could not read it then.** `search` gives an assistant a token that keeps its answers on one version of the record for up to 30 minutes. `read` with such a token asked only who may read the page today. So when a page for staff, or a draft, was rewritten and published for everybody, an assistant that already held a token could still read the text from before. Now both versions must allow it. Otherwise `read` gives the page as it is now and says `refreshed (not in that version)`.

Upgrade if your record has pages for some readers only and its agent server is open to others. Nothing else changes, and no page needs to be published again.
