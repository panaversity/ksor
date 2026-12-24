---
"@panaversity/ksor": patch
---

**`ksor approve` leaves a page alone when it is approved already.** It gave such a page a new date every time, and a new date is what tells `ksor ingest` that a page was decided on again after a rollback. Now, when git shows no change since that approval that needs another one, it says so, writes nothing, and exits 0. Git cannot show everything: a text edited after its approval and before the commit, or a page made by copying an approved one, looks approved. To approve such a page, write `status: draft` in it and approve it again. In a clone that holds only the latest commits, it approves what you give it, as before.

**An allowed host that is written as an address stops the server at start.** `KSOR_ALLOWED_HOSTS=https://records.example.com` started a server that refused every client. It now refuses to start, on Node and on a Worker, and prints the value to write: `records.example.com`. An entry in `KSOR_ALLOWED_ORIGINS` that has a port and no `https://` is refused in the same way. **If a server does not start after this upgrade, correct that setting.**

**`ksor schema --apply` and `ksor ingest` name the database they changed**, by its name and host and nothing else of the address. In CI they print neither, because a log can be public. When `KSOR_DB_URL` is set in your shell and `.env` has another value, they say that the shell's value is used, and so do the other commands that open the database, except `ksor serve`.

**A publish says who can read it.** A record with restricted pages printed one number, as if everybody could read all of them. It now says how many pages are for everyone and how many for whom, and a new page that is not for everyone is named with its readers. The line about withdrawals says how many are in force, which can be none.

**Withdrawing a page prints the command that undoes it**, with the entry's id. And when there is no database set, `ksor takedown --revoke` no longer gives the warning that belongs to a withdrawal: without the database, the page would stay withdrawn.

**`ksor calibrate` says when a floor stands on a very thin gap**, 0.01 or less, because the server will then not answer some real questions: add questions to both files and measure again. When there is no usable floor and your record has restricted pages, it says to leave out a question that such a page answers. What it measures has not changed.

**`ksor-generated-stale` begins with what happened**: the text changed after it was approved on that date, and nobody has approved the new text since.
