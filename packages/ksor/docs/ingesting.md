---
title: Ingesting
status: draft
---

# Publishing the record — `ksor ingest`

Serving does not publish. That split is deliberate and it is the thing most
worth understanding before a first deployment: `ksor serve` opens a port against
whatever generation is already active, and `ksor ingest` is what makes a
generation exist. A container that ingested on boot would pay the whole record's
embedding cost on every cold start and would need write credentials at runtime.

So **a first deploy with no ingest serves an empty record.** It is not broken;
nothing was ever published to it.

Commands here are spelled for pnpm. In a project made with npm, read
`npm run refresh` for `pnpm refresh` and `npx ksor` for `pnpm exec ksor`.

## `ksor ingest` or `pnpm refresh`?

Both, and they are not alternatives — one contains the other.

|                | makes correct                                                                       | needs a database |
| -------------- | ----------------------------------------------------------------------------------- | ---------------- |
| `ksor build`   | the **site** — checks the record, regenerates the indexes, writes `build.lock.json` | no               |
| `ksor ingest`  | the **agent server** — stores the text and publishes it                             | yes              |
| `pnpm refresh` | both, in order: `ksor build` → `ksor ingest --flip` → `ksor gc`                     | yes              |

`pnpm refresh` is the scaffold's script and the one to reach for by hand — it
is a single command that leaves every surface current. `ksor ingest` is the
verb underneath it, and it is what CI, a deploy step, or an agent calls when
the individual step is the subject. The rest of this page is about that verb.

## Before the first command

Ingest reads your markdown, sends each new chunk to an embedding provider, and
writes the result to Postgres. **It sends only text that assistants can be given**:
never a draft, a withdrawn document, a deprecated one or one past its `stale_after`.
Those are stored in your database and not sent, and the command names them. A page for
some readers only is sent, and so is one whose `effective_from` is still to come, or one
that a server leaves out because of its `KSOR_MIN_TRUST_TIER`. So four things must be true, and none of them is
created for you.

|                      | what                                                                                                                                                                                     | how                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **The corpus**       | `knowledge/` at your repo root — Markdown `.md`, one document per file, in the KSoR Profile of OKF: `type`, `title`, `description`, `status` and `ksor.audience` in frontmatter          | `pnpm check` validates it and explains any violation; `ksor build` must have written a current `build.lock.json` before ingest will run |
| **The database**     | Postgres with **pgvector 0.8.0 or newer** — `CREATE EXTENSION vector;`                                                                                                                   | any managed host; the DDL below needs a role that can create tables                                                                     |
| **The provider key** | `GEMINI_API_KEY` — the default embedding provider is `gemini-embedding-001`. Declaring `embedding.provider: openai` reads `OPENAI_API_KEY` instead: each provider names its own variable | [aistudio.google.com](https://aistudio.google.com/apikey); free tier — embedding input is free of charge                                |
| **The DSN**          | `KSOR_DB_URL`, named by `instance.md`'s `database.dsn_env`                                                                                                                               | already named by `instance.md`'s `database:` block                                                                                      |

Both variables go in `.env` beside `instance.md` — `ksor` reads it automatically,
and `.env` is gitignored. Every command below is run **from your repository
root**, where `instance.md` and `package.json` live.

## The order, once

```sh
pnpm provision   # ksor schema --apply, then ksor grant
pnpm refresh     # ksor build, then ksor ingest --flip, then ksor gc
```

`provision` is separate because applying DDL and granting ingest are acts an
operator performs, not side effects of starting a server. Both are re-runnable
and report what they found — an applied schema says "already applied", an
existing grant says "already granted".

Then, after every change to `knowledge/`:

```sh
pnpm refresh   # publishes to the agent surface
pnpm build     # rebuilds the website from the same corpus
```

**Both surfaces, every time.** `refresh` publishes a generation the MCP door
serves immediately; the website is a static build and only changes when you
rebuild and redeploy it. Ingest alone leaves the human surface showing the old
content, which reads as a half-failed ingest and is not one.

## When ingest says the lock is stale

`ksor ingest` refuses a record whose `build.lock.json` does not match the tree
(`ksor-lock-stale`), or that has none at all (`ksor-lock-missing`). **The fix is
always `ksor build` in that directory — never an edit to the lock.** The lock is
what says which bytes were checked; editing it to agree with the tree asserts a
check that never ran, which is the one thing it exists to prevent.

Freshness covers **seven** sets, not just your documents: `instance.md`,
`.ksor/governance.yaml`, `.ksor/takedowns.yaml`, the concepts, the companions,
the assets, and the generated `index.md` files. So a refusal can name a file you
would not think of as content — the policy, the takedown ledger, a diagram you
replaced, or an index you have never opened. That breadth is deliberate: a
freshness claim that cannot see the ledger is not a freshness claim. The
website's lock was fixed for exactly this once already, after deleting a
denial's four lines republished the document with the committed lock still
validating; ingest had the same hole, found by review before anyone hit it.

## When ingest says generated.at is stale

`ksor ingest` runs the same change-control check `ksor build` runs (KSP R23;
the scaffold's `pnpm check` does not — it is the format gate, and reads no
document history): a `stable` document whose body differs from a committed version
that was `stable`, without `generated.at` having advanced past that version's,
is refused `ksor-generated-stale`, before anything is written. The stamp dates
the text, so leaving it alone and moving it backward are refused alike.
The fix, once somebody who may approve it has read the new text, is
`pnpm exec ksor approve <file> --by human:<you>`: it dates the text now and
approves it again. The check reads every committed version of the file, so an
edit committed without a new approval is refused on a clean tree too.

The same check refuses `ksor-approval-outdated`: an approved document with a new title, a
new description or more readers, and no newer approval. The message says what changed. The
command is the same, and leaves `generated.at` alone, because the text did not change.
Fewer readers need no approval. [What an approval covers](./writing.md#what-an-approval-covers)
has the whole list.

Ingest reads git for this, and a container that received the record without
its `.git` cannot. It then prints `change-control: not checked` on stderr and
continues: a check that could not run is reported, never counted as passed.
Who approved is still checked against the policy alone — every envelope says
`approval.checked: "policy"` — because R22 and R25 wait on an identity the
platform can vouch for.

## What a generation is

Each ingest builds a **fresh generation** — invisible until activated — and
carries every unchanged embedding forward from the last complete one, matched by
content hash. Only changed or previously-failed chunks are re-embedded.

`--flip` swaps the active pointer, and the previous generation stays, so that a
bad publish can be undone: [Undoing a publish](#undoing-a-publish).

**`gc` will not take it.** It never collects the active generation, the rollback
generation, or any generation a live snapshot token could still pin, and it
always leaves at least two complete generations standing. That is why `pnpm
refresh` can safely run `ingest` and `gc` back to back — the routine command
does not eat the safety net it just created.

Three consequences worth knowing:

- **Re-ingest is cheap.** An ordinary edit makes a handful of provider calls,
  not a corpus-worth.
- **An unchanged record costs nothing at all.** Ingest compares what it just
  read against the generation already serving and, when they are identical at
  the same commit, consumes no generation and writes no rows:
  `unchanged — nothing to publish: assistants already get exactly this (generation N)`.
- **Reordering is free.** Changing `order:` frontmatter re-ingests with no
  embedding at all; only the ordering moved.

**Publishing stops when more than 15% of the documents are gone, not counting the
samples that came with the project; one deleted page never stops it unless it was
most of the record.** Readers keep what they had. When you did mean to delete them,
say so for that one run: `KSOR_ALLOW_SHRINK=1 pnpm refresh`. On GitHub: Actions,
"Publish knowledge", "Run workflow", and tick "Many documents were removed on
purpose". Do not keep the setting in `.env`, where it would switch the check off for
every later publish. To choose
another share, set `KSOR_MAX_SHRINK` (`0.15` is 15%). It is then kept to exactly, for
one page too.

## Undoing a publish

Something wrong went out. `ksor rollback` serves the previous generation again,
without embedding anything:

```sh
pnpm exec ksor rollback --instance instance.md                             # what readers would gain, lose, and get in an older version
pnpm exec ksor rollback --instance instance.md --apply --actor human:<you>  # do it; .ksor/governance.yaml says who may
```

`old reviews` in what it prints names pages that would again count as reviewed by somebody
the policy no longer names. It does not stop you.

The next request is answered from the older generation. Then **put the record
right in git**. Either edit the document, approve it, build, commit and refresh, as for
any change. Or take the whole commit back, with these lines in this order:

```sh
git restore build.lock.json                      # the refresh wrote a new time in it
git revert --no-commit <commit>                  # HEAD for the last one; `git log --oneline` lists them
git restore --staged --worktree build.lock.json
pnpm exec ksor approve <document> --by human:<you>
pnpm exec ksor build
git add -A && git commit -m "Take back a wrong text"
pnpm refresh
```

- **`CONFLICT` and `could not revert` in the second line** are normal for a commit that is
  not the last one. Go on when git names only `build.lock.json` or an `index.md`: the
  third line and the build write those again. When it names your document, open it first.
  Keep the text that is right, and delete the lines that begin with `<<<<<<<`, `=======`
  and `>>>>>>>`.
- **The approval is needed for a text you had before, too.** The revert brings its old
  approval back with it, and the build refuses that (`ksor-generated-stale`, or
  `ksor-approval-outdated` when only the title, the description or the readers changed).
- **The commit had added the document?** Then the revert deletes it. Leave the approve
  line out.
- **You merge through pull requests?** Do this on a branch, and refresh after the merge.
  When the commit is itself a merge, git says `no -m option was given`: write
  `git revert --no-commit -m 1 <commit>`.
- **The commit had withdrawn a document?** A revert cannot lift that, and the build refuses
  it (`ksor-ledger-shrank`). Run `git revert --abort`, which puts your files back as they
  were, and then `ksor takedown --revoke`.

Two things a rollback does not do:

- **It does not change the website**, which is built from git. That changes when
  you revert and rebuild.
- **It does not withdraw a document for good.** If something must not be read,
  use `ksor takedown`: a takedown holds in every generation, and a rollback
  never lifts one.

**The rollback holds until the record changes.** Refreshing the same record is
refused (`ksor-rolled-back`), so the daily publishing job cannot quietly put the
bad version back. That job fails until you merge a correction, which is the
reminder. ANY merge counts as a change, so correct the bad document before
merging something else. To publish the record as it is after all, add
`--republish` to `ksor ingest`.

It refuses, changing nothing, when:

- there is no earlier generation, or it already went back. One step is kept.
- the older generation would show a document to readers it has been taken away
  from since (`ksor-rollback-widens`). Correct the record in git instead. The
  refusal also prints the command that withdraws the document, where one would
  help. This includes a page that was moved and then narrowed or withdrawn,
  followed by its `ksor.moved_from`. Without that line it is known by its text
  alone, so one that was moved, narrowed **and edited** is not caught. Check for
  one yourself before you add `--apply`. It also includes a text that was
  withdrawn and then replaced: lifting the withdrawal was for the new text, and
  the older generation holds the old one.
- a withdrawn document is not in the older generation at all. If it is new since
  then, delete it, record that with `--removed <entry-id>`, and roll back again.
  If it was at another address then, do not: correct the record in git.
- the older generation holds a frontmatter key you have since listed in
  `private_keys` (`ksor-rollback-exposes`). Correct the record in git instead.

If the older generation was published before 0.0.75, the plan also says how many
of its documents hold notes that editors hid from the page. Agents are served
those notes for as long as it is the one serving.

## After restoring a database from a backup

Run this once, as the owner of the tables:

```sql
ANALYZE chunks, content_nodes, sources;
```

A restore brings the rows back without the statistics Postgres plans a search
with, and on a large record searches can run out of time until it has them.
`ksor ingest` refreshes them whenever it builds a generation, so there is
nothing to do after publishing. When its login may not, or a VACUUM or an index
build keeps the tables busy, it publishes anyway and prints a line that starts
with `statistics: not refreshed`.

## How long reader history is kept

Every read by an agent leaves a row in `retrieval_log`: who asked (the `sub` from
their sign-in), when, which documents they were given, and a search's length and
score. The question itself is not stored, and neither is the answer. By default
the rows are kept for ever. To delete them after a time, say how many days in
`instance.md`:

```yaml
budgets:
  log_retention_days: 90
```

`ksor gc`, which `pnpm refresh` runs last, then deletes older rows. **It never
deletes what was published, when and from which commit, or who withdrew or rolled
back what**; the database itself keeps those rows, whoever asks. An ordinary publish
is recorded with its commit and not with a person. Three things to know:

- `ksor calibrate --check` reads the last 30 days of searches, so a shorter
  retention gives it less to judge by.
- A database made before 0.0.73 needs `ksor schema --instance instance.md
--apply` once. Until then `gc` stops with `ksor-log-retention-unavailable`.
  Serving and publishing carry on either way.
- The rows of a search or a read written since 0.0.75 name a document by its full
  id, `knowledge/leave`; older rows hold the file name, `leave`. A query of yours
  that counts reads per document has to know both.

## Did it work?

The failure this page opens with — a healthy door serving an empty record — is
invisible unless you look. Look at `generation` in `/health`:

```sh
curl -s http://127.0.0.1:8080/health
```

It names the commit being served. `NONE` means nothing was published: the ingest
did not run, or ran without `--flip`. Then ask one real question, which is the only
check that uses the provider key:
[Verifying a deployment](./deploying.md#verifying-a-deployment).

**`provenance.stable_id` is also how you name a document to `takedown`.** It is
`knowledge/<path-without-.md>` — always, since path is identity and nothing
overrides it — and a search result is still the reliable way to read one off
rather than typing it from memory.

## Where ingest runs — not on the host

Ingest is a long job. It embeds every new chunk through the provider, and that
is bounded by the provider's throughput rather than by anything ksor does.

**Measured 2026-08-23:** an 81-document book — 6,963 chunks — took **about 50
minutes** against a remote Postgres on a first, cold ingest with nothing to
carry forward. Not re-measured since.

**To estimate yours,** count passages for the time and words for the bill.

- **Time:** two or three passages a second. A passage ends at every heading and
  averages about 170 words in a long-form book; in a record of short sections there
  is about one passage a section. A book of 1.3 million words in 723 documents
  made 7,820 passages, which is about an hour.
- **Bill:** about one and a half tokens a word at the provider's price for
  embedding. That book is two million tokens, about $0.30 at Google's published
  price for `gemini-embedding-001` ($0.15 a million, read 2026-12-23).

A provider's rate limit can make it slower. An interrupted run continues from
where it stopped.

**Later publishes are quick**, because only edited text is embedded. On that same
record, with the database on the same machine (2026-12-23), `ksor ingest` took 11
seconds when nothing had changed and 36 when a new commit carried every passage
forward. `pnpm refresh` adds the time `ksor build` takes, about 10 seconds there.

Compare that with the request timeouts of the platforms people reach for first:
a serverless function caps out in the region of 300–800 seconds depending on
plan. Ingest is **an order of magnitude past that**, so it cannot be a route, a
build step, or anything else the platform is allowed to kill.

Run it where nothing is watching a clock:

- **From your machine**, with `KSOR_DB_URL` pointing at the deployment's
  database. This is the honest default for a record one person maintains.
- **From CI**, with the job the scaffold ships — the right shape once more than
  one person edits, because it makes publishing an auditable event rather than
  something someone did locally.

It does not matter whether the process that ingests is the process that serves.
They meet in the database and nowhere else.

### Publishing automatically

`.github/workflows/publish.yml` runs `pnpm refresh` after a merge to `main` that
touches the record, once a day, and from the Actions tab. It does nothing until
you add repository secrets (Settings → Secrets and variables → Actions):

| secret                               | what                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_DB_URL`                        | the database your deployed server reads, with the login you publish with, [not the server's](./deploying.md#give-the-server-a-login-that-can-only-read) |
| `GEMINI_API_KEY` or `OPENAI_API_KEY` | the key for the provider `instance.md` names                                                                                                            |
| `KSOR_SITE_DEPLOY_HOOK`              | optional: a deploy hook URL from your website's host                                                                                                    |

Run `pnpm provision` against that database once, yourself, first — and again
after an upgrade that changes the schema. The job publishes; it never alters
tables.

- **It approves nothing.** It publishes what a person approved and merged. A
  draft stays out, and a record that breaks a rule fails the job with the
  refusal while the last good version keeps serving.
- **It does not build the website.** It runs the record's own checks, which do not
  read a quiz, a slide deck or a formula. If the site refuses one of those,
  agents get the new text while your website stays on its last good build. The
  `Full build` job in `validate.yml` finds this on a pull request; a push straight
  to `main` is not covered.
- **It stops when many documents are gone at once**
  ([why](#what-a-generation-is)). If you deleted them on purpose, open **Actions**, then
  **Publish knowledge**, then **Run workflow**, and tick "Many documents were removed on
  purpose". It holds for that run only.
- **It publishes `main` as it is when it runs**, never another branch, and never
  an older commit when an old run is repeated.
- **So the branch must be called `main`.** A project made before 0.0.76 may be on
  `master`, and then the job never runs and nothing says so. Rename it before you push:
  `git branch -m main`.
- **The daily run costs nothing when nothing changed.** It retries a publish that
  failed, and calls the deploy hook, so a website drops a document whose
  `stale_after` passed on a day nobody merged anything.
- **A first publish can be long** (above). GitHub stops a job after six hours, so
  run the first one from your machine if the record is very large.

**To publish after another workflow** — one that deploys the site, or that
approves documents again and pushes the result — replace `push:` in that file
with the trigger written there as a comment, and name your workflow in it. If your
file has no such comment it is older than 0.0.74: take the new file first (below),
because the check that the other workflow succeeded is in it.

```yaml
workflow_run:
  workflows: ["Deploy the site"] # that workflow's `name:`, exactly
  types: [completed]
  branches: [main]
```

The job then runs when that workflow finishes, and only if it succeeded. It still
publishes the tip of `main`, so it picks up a commit that workflow pushed. A push
made with the built-in `GITHUB_TOKEN` starts no other workflow, so `push:` would
have missed it. GitHub reads this trigger from the default branch alone: merge the
change before you test it.

GitHub pauses scheduled jobs in a public repository after 60 days without
activity, and says so by email.

An older project copies the file from a fresh `ksor init`, made with the package
manager the project uses, because the file is written for it:
[upgrading.md](./upgrading.md#what-migrate-does-not-carry) has the command, and lists
what else `migrate` leaves to you.

### Publishing without GitHub

Nothing in ksor needs GitHub. The job above is one way to run this, and anything
that can check out the repository and run Node 24 on a schedule can do the same:

```sh
git clone --branch main <your-repository> record && cd record   # the whole history, not --depth 1
npm install --global pnpm@11 && pnpm install --no-frozen-lockfile
KSOR_DB_URL=… GEMINI_API_KEY=… pnpm refresh
```

GitLab CI, a cron job on a small server and a scheduled container all fit. Keep
what the shipped job keeps:

- **The whole git history.** Approvals and takedowns are checked against it.
- **`main` as it is now**, never an older commit, which could put a withdrawn
  document back.
- **One run at a time.**
- **Enough time** for a first publish: about an hour for 8,000 passages (above).
  Later ones embed only what changed.
- **The two keys as the platform's secrets**, never in the repository.

On Cloudflare, a Worker cannot do this alone: it has no git and no long-running
process. A container started on a schedule can. ksor ships no recipe for that,
and nobody has tested one.

### If an ingest is interrupted

Nothing is corrupted — an unactivated generation is invisible by construction.
Run it again. The next attempt finds the incomplete generation's work and
carries forward everything that was already embedded, including from a
generation that was still `building` when it died, so a resumed run pays only
for what the first one had not reached.

## Endpoints and poolers

If your provider offers both a **pooled** and a **direct** endpoint (Neon's
`-pooler` host, or port 6432), use whichever it gives you. ksor detects which and
says so at boot, but the line is informational — it classifies, it never
transforms, and the hazard it descends from cannot arise here. The 6,963-chunk
ingest measured above (2026-08-23) ran through a pooled endpoint without
incident. Reach for
the direct endpoint only if you actually hit pooler connection limits.

## Turning the abstention gate on

This is a separate act, done once, **after the record is published and before you
build the agent server for a host**. It measures this corpus in this embedding
space, so there is nothing to measure until the corpus is in there. It needs no
running server.

```sh
pnpm exec ksor calibrate --instance instance.md
```

**The synthesized door needs `GEMINI_API_KEY`, whatever your embedding provider
is.** The command above writes one probe question per sampled passage with an
LLM, and question synthesis is Gemini-only today — so a record on
`embedding.provider: openai` embeds with `OPENAI_API_KEY` and would still be
refused here for a Google key. That is a real gap, stated rather than papered
over; the zero-LLM door below avoids it entirely and is the better choice on a
free-tier key anyway, because a free key allows only a few generations a minute
and a bigger corpus makes that worse, not better. Zero-LLM is not zero-key: the
questions are still embedded, so the embedding provider's own key
(`GEMINI_API_KEY` or `OPENAI_API_KEY`, whichever `embedding.provider` names) is
still required — only the question synthesis is skipped.

**With your own questions** it is better. Write two files, one question on a line. The
first holds six to ten questions your record answers, in the words people would use:

```
# questions.txt
How many working days of leave do I get a year?
Within how many days can a customer return an unused item?
```

The second holds questions somebody might well ask you and your record does **not**
answer. Close ones are worth the most:

```
# outside.txt
How long is parental leave after a birth?
Do we deliver to Ireland on Saturdays?
```

```sh
pnpm exec ksor calibrate --instance instance.md --queries-file questions.txt --ooc-file outside.txt
```

- **The weakest question in the first file sets the floor.** A vague one drags it down, and
  one your record does not answer spoils the measurement.
- **Leave out of the second file a question that a page for some readers only answers.** The
  measurement reads as somebody who may open every page, so that question scores like one
  you answer. A reader who may not open the page is never answered from it.
- **Without `--ooc-file`** it uses twenty questions of its own, about things like pizza and
  the weather. Those cannot show whether it can tell a close question from one you answer.
- **The number carries `door: queries-file`.** Never compare it with one measured the other
  way.

Either way it says first what it found, then gives a block to paste into **`instance.md`**'s frontmatter,
exactly as printed — the floor, the measurement recorded beside it as a comment, and
`floor_digest`, the digest of the retrieval predicate the floor was measured
through. Paste it, commit, and restart `ksor serve`: the floor is read at boot.
**A container or a Worker carries its own copy of `instance.md`, so there a restart
changes nothing: build and deploy it again.** `/health` shows the floor in use under
`abstain_gate`.

```yaml
retrieval:
  vector_floor: 0.55 # calibrated 2026-08-23 on generation 3, model gemini-embedding-001/d1536, door: synthesized
  floor_digest: 8bfb07d0e6f5
```

If the file already declares `retrieval:`, merge the keys into the block it has
rather than adding a second one — a duplicate key is refused.

**The first line says whether there is a floor at all.** `NO usable floor` means that
some question your record does not cover scored as high as one it does. You then have
two choices:

- **Leave `retrieval:` out.** The server answers every question from the closest
  passage it has. `/health` says the gate is `OFF`, and every reply carries
  `gate: "off"`, so an agent knows that an answer does not prove the record covers it.
- **Paste the block it prints**, `vector_floor: uncalibrated`. The server refuses every
  question until a real number replaces it.

**`the gap is very thin` means the two sides are 0.01 apart or less.** The floor lies
between them, so a real question asked in other words can fall under it, and the server
then says that it does not know. Add questions to both files and measure again.

**Never copy a floor from another corpus.** The number means nothing away from
the corpus and embedding space it was measured in.

To get a floor, read what it names next: it lists
the out-of-corpus probes that scored at or above your weakest in-corpus
question. Usually one of them is a question your record actually answers, and it
belongs on the in-corpus side — moving it separates the measurement. Sometimes
it is a genuine near-miss the corpus cannot separate, and then the floor
correctly stays uncalibrated.

### The floor goes stale as the record grows

A floor is measured once, against the corpus as it stood that day, and then the
record grows. As it does, questions that used to be out-of-corpus start scoring
above a fixed number — so the record answers what it used to refuse, with no
error, nothing logged, and the same `gate: { floor: … }` in every envelope. The
guarantee weakens in silence, in the dangerous direction.

You do not need telemetry to see it. Every search already leaves a row carrying
the gate's own signal, on both sides of it, so the check reads the record's own
traffic:

```sh
pnpm exec ksor calibrate --instance instance.md --check
```

No provider key, no embedding call, no LLM — one indexed query:

```
floor drift — last 30 day(s)
  declared vector_floor  0.550
  searches logged        112  (100 answered, 12 abstained)
  abstain rate           10.7%
  answered top score     p05 0.552  p50 0.810  p95 0.890
  within 0.01 of floor    40  (40.0% of answers)
  verdict                WATCH — 40 of 100 answers scored within 0.01 of the floor
```

Two numbers carry it. The **abstain rate**: a gate that has stopped refusing
anything is either serving a record that now covers its traffic, or a floor that
has fallen behind it. And the **share of answers within 0.01 of the floor** —
the ones that would flip if the number moved at all, 0.01 being the size of the
decision in this project's own gold rather than a threshold somebody picked.

Run it on a schedule, or in your own CI beside `ksor build`. Three things to
know about what it is:

- **A verdict never fails a run.** STEADY, WATCH and no-data all exit 0: a
  stale floor wants re-measuring, and failing a build for one would make the
  shortest way out deleting `vector_floor` — turning the gate off entirely to
  clear the error. What does exit non-zero is the environment, the same way it
  does for every verb: 3 when `KSOR_DB_URL` is unset or the database is
  unreachable, 1 on a bad flag. Put it in CI knowing that.
- **It reads traffic, so it needs traffic**, and it says so rather than
  reporting a healthy-looking nothing. It also cannot see questions nobody
  asked: it can tell you the floor has gone permissive, never that it is too
  strict.
- **It is not a calibration.** When it says WATCH, re-run `ksor calibrate` —
  that is the measurement, and it is the thing that produces a new number.

## It says it does not know

"This record does not cover that" is often the right answer. When you believe the
record does cover it, look at these in order. Ask the assistant for the `search`
reply it got, or [send the search yourself](./deploying.md#verifying-a-deployment).

1. **Read the reason.** Only `"reason":"abstained"` means it looked and declined.

   | the reply holds          | do this                                                                                                      |
   | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
   | `"reason":"unavailable"` | the server's provider key is wrong or out of quota. `embedding_provider` in `/health` says if it was refused |
   | `"reason":"unpublished"` | `pnpm refresh`: nothing was ever published                                                                   |
   | `ksor-uncalibrated`      | [measure the floor](#turning-the-abstention-gate-on): the one in `instance.md` is not valid                  |
   | `"reason":"abstained"`   | go on to 2                                                                                                   |

2. **Ask whether this server has the document at all**, by its path without `.md`:

   ```sh
   curl -s http://127.0.0.1:8080/mcp \
     -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read","arguments":{"slug":"knowledge/policies/leave"}}}'
   ```

   `no document with slug` never says why, because a reader must not learn that a
   restricted page exists. You can find out from the repository:

   | the cause                                                                     | how to see it                                                           |
   | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
   | it is a draft, was replaced, has passed `stale_after`, or is not yet in force | `pnpm exec ksor build` names each document it left out, and why         |
   | it was approved or edited after the last publish                              | `generation` in `/health` names the commit being served. `pnpm refresh` |
   | it is for an audience this server does not serve                              | `ksor.audience` in the document, against `KSOR_AUDIENCE` on the server  |
   | it was withdrawn                                                              | `pnpm exec ksor takedown --instance instance.md --ledger`               |

3. **It has the document and still declines: look at the floor.** The reply shows
   both numbers, `gate.floor` and `top_cosine`. If the question is a fair one, add it
   to your [file of questions](#turning-the-abstention-gate-on) and measure again.
   Do not lower the number by hand: it is also what makes the server refuse a
   question your record does not answer.

4. **The document does not say it.** Then the refusal is right and the record has a
   gap. Have the owner write the answer down.

## Withdrawing a document

Withdrawing is for a text nobody may see any more, such as after a legal request.
Three other things look like it and are not:

| what you want                  | do this                                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| nobody may read it from now on | a takedown: this section                                                                                                     |
| a newer document replaces it   | `status: deprecated` with `ksor.superseded_by`. People still find the page, marked; agents no longer do                      |
| only some people may read it   | change `ksor.audience`, then `pnpm refresh`, and build and replace the website. Until then everybody can still open the page |
| the last publish was a mistake | [undo the publish](#undoing-a-publish)                                                                                       |

A takedown is a committed ledger entry FIRST and a database row second, written
in one act — so it reaches the door immediately and the site at its next build,
and a record with no database can still withdraw a document:

```sh
pnpm exec ksor takedown --instance instance.md <stable-id> \
  --reason "legal request 2026-08" --actor human:j.smith
```

**No agent server yet? Add `--file-only`.** Without it the command stops when
`KSOR_DB_URL` is not set, because a server you do have would go on giving the text out.

**Then commit, run `pnpm refresh`, build the website and replace the old files with the new
ones.** Files copied over the old ones leave the page online
([why](./deploying.md#the-website-on-any-static-host)). Open its old address: it must
say "not found".

The stable id is what a search result reports as `provenance.stable_id`:
`knowledge/<path-without-.md>`. A `.md` you leave on the end is taken off for you.

| to…                                                       | add                                                                                                                                      |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| withdraw a section and everything ever added beneath it   | `--scope subtree`                                                                                                                        |
| record the entry where no database is reachable           | `--file-only`; without it, an unset DSN is refused by name                                                                               |
| write the rows for entries that reached the database late | `--apply`                                                                                                                                |
| withdraw a document whose file was deleted earlier        | `--already-removed`; without it, a name that matches no document is refused (`ksor-takedown-unmatched`) and the closest names are listed |
| record that a withdrawn document was then deleted         | `--removed <entry-id>`, not `--revoke`: a revocation says the hold LIFTED                                                                |

**A document that has moved** is withdrawn by its current address, and that
covers every address in its `ksor.moved_from`. By an old address the command is
refused (`ksor-takedown-moved`) and names the current one, because nothing is at
the old one to withdraw. Withdrawing a **folder** does not reach a document that
had left it. The command names each one, and `ksor build` refuses the record
until you withdraw it too or remove the old address from it.

**Read what the command prints: it does not always say that the text is gone.**
What agents are served was published from another version of the files than the
one you are in. When a page was moved in between and nothing records the move,
the text can still be served at its other address. The command then says
`ksor-takedown-still-served`, with that address and the command that withdraws it
there. In a checkout that is older than the page it asks you to run `git pull`
first. It also says when your entry will stop the next `ksor build`, and what to
run then. And `ksor build` says when a withdrawn text is published again at
another address, for example after the move was taken back.

`--actor` is required, and there is no default. A name taken from the
environment reads like a person and is whatever the shell happened to be
(`runner` under CI, `root` in a container) — worse than no name at all in the
one row that exists to record who did this.

Two things the actor must satisfy, both refused before any database is touched.
It must be a well-formed actor — `human:<handle>` or `process:<id>`, never a
bare name (`ksor-actor-form`) and never a `team:` (a team cannot perform an
act). And `takedown_authorities` in `.ksor/governance.yaml` must name it
(`ksor-takedown-unauthorised`); the same check runs over every entry in the
ledger at `pnpm check`, `ksor build` and ingest, so a line appended by hand in a
pull request is refused exactly as the verb would refuse it.

Lifting a takedown is `--revoke <entry-id>` — the id of the LEDGER ENTRY, not
the stable id. The denial that created it prints the id, `ksor takedown
--ledger` lists it, and it is written in `.ksor/takedowns.yaml`; none of the
three needs a database, because the ledger is a file in the repository —
`--ledger` reads that file and never asks for a DSN, whatever `instance.md`
declares. (`--list` is a question about the door's rows, so it reads them when
the DSN is set; with none it lists the ledger's denials, each labelled
`not applied (no database)`.) The
ledger is append-only: a revocation is a new entry, never a deleted line, and a
build whose ledger shrank against its own git history is refused.

**After lifting one, run `pnpm refresh`.** Assistants can open the document at once. If
its text was never sent to the embedding provider, because it was withdrawn before its
first publish or edited while it was withdrawn, search finds it only after that publish.
The command says so when it is the case.

**The site stops at its next build.** It reads the committed ledger
(`.ksor/takedowns.yaml`), so after a takedown, merge the entry, rebuild and
redeploy the site, or the human surface keeps publishing what the agent
surface already refuses. The site needs no database for this: the
ledger is a file in the repository, and the site build reads it.
