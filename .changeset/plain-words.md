---
"@panaversity/ksor": patch
---

**The commands now say what happened in plain words, and stop calling ordinary work a
problem.** You do not have to do anything, unless a script of yours reads the text they
print, or the exit code of `ksor takedown` without a database (below).

**Build**

- The first line counts who gets what: `ksor build: 4 document(s), 2 approved and current
for everyone, 3 for management`. It used to count a page for managers as if everyone got it.
- When a page that everyone could read is now for fewer readers, the build names it. It
  stays online until you publish the website again and, if you run a server for
  assistants, until the next refresh.
- `build.lock.json` is left alone when nothing in it but the time is new. The first build
  after you commit an edit still records that commit; building again after that leaves git
  clean.
- Build first and commit after is the order we document, so uncommitted changes are
  now a next step and no longer something to fix.
- A folder whose last page you deleted is no longer published as an empty section.
- A page that was never committed no longer brings a warning about a lost address.

**Publishing**

- `pnpm refresh` ends with one sentence: `published generation 2: 1 changed
(knowledge/returns.md). Assistants get this from now on.`
- **You can delete the samples without being stopped.** Publishing stops when more than
  15% of the documents are gone, not counting the samples; one deleted page never stops
  it unless it was most of the record. If it stops, it prints the whole command to go on
  with. A `KSOR_MAX_SHRINK` you set yourself is kept to exactly.

**Approving, withdrawing, going back**

- `ksor rollback --apply` refuses a name that `.ksor/governance.yaml` does not give this
  right to. It used to accept any name.
- `ksor takedown --revoke` refuses a withdrawal that is already lifted, and the server no
  longer says at start-up that a lifted one is in force.
- An address that `ksor takedown` cannot find now comes with the closest ones that exist.
- **Without a database address, `ksor takedown` ends with exit code 3**, as every other
  command does. It was 1.
- `ksor approve` no longer asks for `--generated-by` when you gave it, and says once, at
  the build, which pages were approved by the person who wrote them.

**Checking**

- A link to a page that moved comes with the address to write in its place, as it has to
  be written in that page.
- An index page that is out of date is a note, not a problem of your documents. The
  check still ends with exit code 1 until you run `ksor build`.
- `ksor calibrate` prints the result and the block to paste first, and the statistics after.
- The start-up line about the database says that TLS is required. It said "verified"
  before any connection was made.
- `/health` and `llms.txt` can name two different commits for the same record.
  `docs/deploying.md` now says what each one means and how to compare them.
