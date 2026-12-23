---
"@panaversity/ksor": patch
---

**Notes that editors hide in a document no longer reach agents.** A page never showed `<!-- a comment -->`, `[//]: # (a comment)` or a `#` comment in the frontmatter, but the Markdown copies under `/md/`, `llms-full.txt`, the search index, `ksor build --bundles` and the agent server all carried them. Now a note in the text leaves an empty `<!-- -->` behind, a note in the frontmatter leaves nothing, and the pages look as they did. Comments inside code samples stay. A file that only a note names is no longer published either. Anyone who can clone the repository still reads every note.

**What you need to do:**

- **Publish the record again** (your `refresh` script, or the publishing job). The agent server goes on serving the old text, notes included, until you do. An agent in the middle of a conversation can read the old text for up to 30 minutes after that.
- **Update the site** with `ksor migrate --write-site --write`, then install and commit the lockfile. The site now declares the Markdown parser it was already built on.
- If your agents relied on something written in a comment, move it into the text.
- Take any note out of the body of `instance.md`. It is the agent server's instructions, and it is still sent whole.
- If your record has a calibrated floor and many notes, run `ksor calibrate --check` after publishing. The searched text changed where the notes were.

**A comment in a heading no longer breaks the site build**, and the heading's address is the one it would have without the comment.

**`ksor ingest` publishes a change to a frontmatter key of your own.** It used to say `unchanged` when that was the only edit since the same commit.

**`ksor rollback` covers a page that moved.** It now refuses to bring back the old copy of a page that was moved and then given a narrower audience or withdrawn, also when another page has taken the old address. It knows the page by its text, so it cannot catch one that was edited as well. It also says how many documents in the older version still hold editors' notes.

**The `read` tool** now says that `frontmatter` comes without its comments.
