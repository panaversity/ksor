# KSOR-STAMP-NAME

A **Knowledge System of Record**: one place for the official version of what you
know, read by people on a website and by AI assistants through an agent server.
An assistant connected to it answers from your documents and names the one it
used. When the documents do not cover the question, it says so.

Three things live here:

- **`knowledge/` is the record**: your documents, in plain Markdown. Yours forever,
  readable anywhere, with or without the rest of this repository.
- **`system/` is the machinery** that turns the record into a website and shapes
  what assistants see. You can replace it.
- **`.ksor/governance.yaml` is the authority**: which audiences exist, who may
  approve a document, who may take one down.

**Contents**

- [Quick start](#quick-start)
- [Words used here](#words-used-here)
- [Make the record yours](#make-the-record-yours)
- [Writing knowledge](#writing-knowledge)
- [Serving to agents](#serving-to-agents)
- [Quick deployment](#quick-deployment)
- [After it is live](#after-it-is-live)
- [Reference](#reference): [commands](#commands) · [the files](#the-files-explained) · [when something refuses you](#when-something-refuses-you) · [dependencies](#dependencies-and-advisories)
- [Ownership](#ownership)

The long pages are linked from here as `docs/…`. The same pages come with the tool,
always in its version, in `node_modules/@panaversity/ksor/docs/`.

---

## Quick start

```sh
pnpm install
pnpm dev        # your record, at http://localhost:3000
```

Port 3000 is taken? `PORT=3001 pnpm dev`. Only this computer can open that page, because
it shows drafts. To look at it on your phone: `KSOR_DEV_HOST=0.0.0.0 pnpm dev`, and then
your computer's own address in place of `localhost`.

<!-- ksor:pm pnpm -->

No pnpm? Run `npm install -g pnpm` — or `corepack enable pnpm` on Node
versions that bundle corepack.

**Commit the `pnpm-lock.yaml` your first install changes.** It adds the version of
`@panaversity/ksor` this project uses. pnpm refuses a lockfile that is out of date
whenever `CI` is set, so without it a CI job of your own fails.

<!-- /ksor:pm -->
<!-- ksor:pm npm -->

**Commit the `package-lock.json` your first install writes.** It is why two machines
build the same site. None ships with the project, because npm keeps one lock for
everything and the version of `@panaversity/ksor` was only known when you ran `init`.

One honest difference from the pnpm scaffold: pnpm waits
48 hours before it installs a newly published version of a dependency, so a routine
install never picks up a compromised release on its first day. npm has no such
setting. The `.npmrc` here does the other half: it stops dependencies from running
scripts when they are installed.

<!-- /ksor:pm -->
<!-- ksor:pm bun -->

**Commit the `bun.lock` your first install writes.** It is why two machines build the
same site. None ships with the project, because the version of `@panaversity/ksor`
was only known when you ran `init`.

One honest difference from the pnpm scaffold: pnpm waits
48 hours before it installs a newly published version of a dependency, so a routine
install never picks up a compromised release on its first day. bun has no such
setting. It does do the other half by default: it refuses to run the install scripts
of dependencies.

<!-- /ksor:pm -->
<!-- ksor:pm npm bun -->

`package.json` also holds one dependency of a dependency back: `overrides`
keeps `mdast-util-to-markdown` at 2.1.2. With the `fumadocs-core` this scaffold
pins, version 2.1.3 makes the site build recurse until it runs out of stack
([fumadocs#3604](https://github.com/fuma-nama/fumadocs/issues/3604)). Delete the
override when you move `fumadocs-core` to 16.15.15 or later, which has the fix.

<!-- /ksor:pm -->

Now change a sentence in one of the sample documents in `knowledge/` and watch the
page change. Then put it back: that text is approved, and once the project is
committed a build refuses an approved text that somebody changed.

To see the finished website instead of the preview:

```sh
pnpm build      # writes the whole site into system/site/out/
pnpm preview    # shows exactly those files, on this machine only
```

**Work with a coding agent.** Open this folder in the one you already use and say what
you want. `AGENTS.md` holds the rules it follows, and three skills come with the
project: `intake-interview` (sets the record up with you), `add-sources` (turns a
file, or what you know, into a document) and `format-checker` (the rules, as a
program, which is also what `pnpm check` runs).

---

## Words used here

| word | what it means here |
| --- | --- |
| **record**, or corpus | your documents: the folder `knowledge/` |
| **frontmatter** | the block between two `---` lines at the top of a document: its title, status, who approved it |
| **draft**, **stable** | not published yet; approved, so the next build publishes it |
| **approved** | somebody `.ksor/governance.yaml` names said this text may be published |
| **unverified** | nobody is on record as having checked the text against the facts. A page can be approved and unverified: that is normal, and honest. When somebody has checked it, add `verified: [{ by: "human:omar", at: 2026-12-23T10:00:00Z }]` to its frontmatter |
| **audience** | who a document is for: `public`, or a group you name |
| **agent server**, or door | the program assistants ask. It speaks MCP, an open standard they already know |
| **publish** | put the approved documents where readers get them: `pnpm build` makes the website, `pnpm refresh` updates the agent server's database. Until you [put them online](#quick-deployment), both are on your computer and nobody else can see them |
| **generation** | one published version, numbered. The previous one is kept, so a publish can be undone |
| **embedding** | a list of numbers that stands for the meaning of a text, so a question can match a passage that uses other words. A provider such as Google makes them, with your key |
| **floor**, or gate | how close a passage must be before it counts as an answer. Below it the server **abstains**: it says the record does not cover the question |
| **`llms.txt`** | a list of your published documents, on the website, for assistants to read |

---

## Make the record yours

**Five sample documents publish on the first build**, so that you start with a
working site. They describe KSoR, not your organisation. They are approved by
`ksor-starter/KSOR-STAMP-VERSION`, which is the tool that wrote them and not a
person: nobody reviewed them, and each page says _unverified_. Replace them in this
order:

1. **Say what the record is for.** Ask your coding agent to run the intake
   interview: what this record is the final word on, what sits just outside it, and
   who may approve or withdraw a document. Without an agent, edit three files:

   | file | what to write in it |
   | --- | --- |
   | `instance.md` | `title`, `description`, and in the text below, what the record covers. Every assistant is given that text. And `name`: it is **public**, on the website and in every citation, so choose it before you publish for the first time |
   | `.ksor/governance.yaml` | who may approve and who may withdraw, in place of `human:you`, and your audiences |
   | `.ksor/people.yaml` | the name to print for each person: `"human:sara": Sara Khan` |

2. **Write and approve one document of your own**, as below. A record is never
   empty: delete all five samples first and the build refuses `ksor-record-empty`.
3. **Delete each sample** as your own knowledge arrives. `what-is-a-ksor.md` has a summary
   beside it, `what-is-a-ksor.summary.md`: delete the two together. Do not turn a sample
   into yours: the tool's approval would stay on a text nobody reviewed.
4. **When the last one is gone, delete `ksor-starter/KSOR-STAMP-VERSION`** from
   `approval_authorities` in `.ksor/governance.yaml`. Nothing of yours should be
   approved by a tool.

Changing `name` later makes a new record in the database: `pnpm grant`, then
`pnpm refresh`. Citations made before keep the old name.

If a document of yours was approved by `human:you` before the interview, change the
name in it too. A document approved by somebody the policy no longer names is
refused, `ksor-approver-unauthorised`.

---

## Writing knowledge

One document is one file. This is a whole one, `knowledge/policies/annual-leave.md`:

```markdown
---
type: Policy
title: Annual leave
description: How much leave people get each year, and how to ask for it.
status: draft
sources:
  - id: handbook
    title: Staff handbook, 2026 edition
    resource: https://intranet.example.com/handbook.pdf
ksor:
  audience: [public]
  owner: "human:you"
---

Everyone gets 25 working days of leave a year.[^handbook]

[^handbook]: Staff handbook, section 4.
```

- **`type: Policy` needs `sources` and `ksor.owner`.** So do `Procedure`, `Control`,
  `Standard` and a few more. `type: Document` needs neither: use it when nothing else
  fits.
- **You decided it yourself?** Then you are the source:
  `resource: "human:sara (Operations manager), 2026-12-23T10:00:00Z"`.
- **The title is the heading.** Do not repeat it in the text.
- **The path is the address.** This one is at `/docs/policies/annual-leave/`.

### A new document publishes nothing

`status: draft` reaches no built page, no search and no assistant. `pnpm dev` shows
it, marked, so that you can read it first. When it is right, approve it:

```sh
pnpm exec ksor approve knowledge/policies/annual-leave.md --by human:you --generated-by human:you
pnpm build
```

- **`--by` is who approves**, and `.ksor/governance.yaml` must name them. You may approve
  what you wrote yourself. The page shows who wrote it and who approved it.
- **`--generated-by` is what wrote the text**: a person, or the agent that drafted it.
  You need it the first time only.
- **The build lists each document it left out**, and why.
- **Commit after the build**, so that the index pages it writes are in the same commit.
- **Changed an approved document? Approve it again.** An approval covers the text, the
  title, the description and who may read the page. When one of them changed, the build
  refuses the page, says what changed, and gives you the command. If **fewer** people may
  read it, it needs no approval, so anybody can close a page at once.
- **The approval does not cover the summary, flashcards, quiz and slides beside a page**,
  or its pictures. Look for those yourself when you review a change.
- **Moving a document changes every page that links to it**, so each of those needs
  approving again too: [`docs/writing.md`][writing], "Moving a document".

If Claude Code runs `approve` for you, it stops and asks you first. That is a reminder,
not a lock: [`docs/writing.md`][writing] says how to make approval hold on GitHub.

Run `pnpm check` before you commit: it says what is wrong with a document, why, and how
to fix it. **On GitHub, a pull request is also built** (`Full build` in
`.github/workflows/validate.yml`), which catches what `pnpm check` does not read, such
as an edit nobody approved or a quiz the site refuses. So approve an edit inside its
pull request, not after the merge.

### A document for some people only

Name the group in `.ksor/governance.yaml`, then in the document:

```yaml
# .ksor/governance.yaml
audiences:
  staff:
    description: Everyone who works here
```

```yaml
# the document
ksor:
  audience: [staff]
```

It is now on no public page and in no public answer. To read it yourself, name the
group when you start the preview or the build:

```sh
KSOR_AUDIENCE=public,staff pnpm dev
KSOR_AUDIENCE=public,staff pnpm build
```

**The site that second command builds must never reach a public host.** How to run a
public and a staff site from this one repository: [`docs/deploying.md`][deploying],
"Keeping people out of the site".

**Was the document public until now?** You need no approval to close it, but changing its
audience is not enough. Build the public site, and put the new files **in place of** the
old ones: copied over them, the old page stays online. Then `pnpm refresh`, for the agent
server. To open it again later, approve it again.

**Anyone who can clone the repository reads every document** whatever
its audience: if somebody must not, use a second repository.

### More than text

A document can have a summary, slides, flashcards and a quiz, and hold tabs, callouts,
diagrams and equations. Ask your agent ("make slides for
knowledge/policies/annual-leave.md"), or see [`docs/writing.md`][writing]. Each is part of its
document: reviewed with it, and withdrawn with it.

---

## Serving to agents

The agent server needs two things the website does not: a Postgres database with
pgvector 0.8.0 or newer, and a key for making [embeddings](#words-used-here). Four steps, in this order.

**Only want to see it work?** You can skip the key. Put
`embedding: { provider: fake }` in `instance.md`, use a database you can throw away,
and leave out `GEMINI_API_KEY` and `calibrate` below. It matches words and not meaning,
so never put it in front of readers. It answers every question, also one your documents do
not cover, until you measure a floor with questions of your own: [`docs/serving.md`][serving],
"Try it without a key".

### 1. Get a database

Locally:

```sh
docker run -e POSTGRES_PASSWORD=x -p 5432:5432 pgvector/pgvector:pg17
```

Its address is `postgresql://postgres:x@localhost:5432/postgres`.

**If you will deploy, get a hosted one now** and use it for both, so that what you
publish here is what your server serves. [Neon](https://neon.com) is the one we test
with; its free plan is enough.

Your coding agent can do this for you. `.mcp.json` lists the MCP servers it may use,
and comes with two. Both are yours to delete:

| server | what it is |
| --- | --- |
| `Neon` | creates the database. It acts on your whole Neon **account**: it can create and delete projects |
| `agentfactory-system-of-record` | a record Panaversity runs, as an example of what you are building. It is not yours, and nothing here depends on it |

> Using the Neon MCP server, create a project called `<your-record>` and enable
> the pgvector extension on it. Then create a branch called `dev`, and save that
> branch's connection string to `.env` as `KSOR_DB_URL`. Never print my API key.
> Show me the plan before you run anything.

Sign in to Neon when it asks. Do not paste an API key into `.mcp.json`: that file is
committed.

### 2. Get a key

From [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The free tier is
enough. No agent can do this step for you.

### 3. Fill in `.env`

```sh
cp .env.example .env
```

Set `KSOR_DB_URL`, `GEMINI_API_KEY` and `KSOR_AUTH=disabled-local`. The last one says
you mean to run without sign-in, on this machine only: the server refuses to start
until you have said one way or the other. `.env` is never committed. Claude Code
can add a line to it for you, but it cannot open the file: your keys are in it.

### 4. Bring it up

```sh
pnpm provision  # once: prepares the database
pnpm refresh    # publishes your documents. Run it after every change
pnpm exec ksor calibrate --instance instance.md   # measures the floor
pnpm serve      # the agent server, at http://127.0.0.1:8080/mcp
```

**`calibrate` is what lets it say "I don't know".** It measures the
[floor](#words-used-here) and prints a `retrieval:` block for you to paste into
`instance.md`. Until you do, the server answers from the closest passage it has, however
far off, and says `abstain OFF` when it starts. Measure your own: a floor from another
record means nothing here. **If the first line says `NO usable floor`, do not paste:**
that block makes the server refuse every question. What to do then, and how to measure
with questions a person wrote: [`docs/ingesting.md`][ingesting], "Turning the abstention gate on".

### Ask it something

Put your server beside the two in `.mcp.json`, with a comma after the entry above it:

```json
    "my-record": { "type": "http", "url": "http://127.0.0.1:8080/mcp" }
```

Start a new session of your agent and ask three things, **in this order**:

1. Something the record covers, in words the document does not use. It should answer
   and name the document.
2. Something close that the record does **not** cover. It should decline.
3. Something far outside it. It should decline, and not answer from what it knows
   itself.

The second is the one that matters: anything can answer a question it has the text for.
Any other assistant, and a hosted one: [`docs/serving.md`][serving], "Connecting an
assistant". It declines when it should not? [`docs/ingesting.md`][ingesting], "It says it does not know".

---

## Quick deployment

The website and the agent server on one address, with Vercel. **Do
[Serving to agents](#serving-to-agents) first**, with a hosted database. For any other
host, and for the whole path as one numbered list: [`docs/deploying.md`][deploying].

1. **Push to GitHub.** Make an empty repository there, then:

   ```sh
   git add -A && git commit -m "My record"
   git remote add origin https://github.com/<you>/<repository>.git
   git push -u origin HEAD:main
   ```

2. **Import it in Vercel. Set Root Directory to `./`**: Vercel fills in `system/site`,
   and the build then fails with `no services are declared`. Set Framework Preset to
   `Services` if it is offered.
3. **Set four environment variables**:

   | name | value |
   | --- | --- |
   | `KSOR_DB_URL` | the hosted database you published to |
   | `GEMINI_API_KEY` | your key |
   | `KSOR_SNAPSHOT_KEYS` | `k1=` and then what `openssl rand -hex 32` prints |
   | `KSOR_AUTH` | `disabled-public`: **anyone who has the address can read this record and ask it questions, on your key**. Your decision, not your agent's |

   To ask people to sign in instead, leave `KSOR_AUTH` out and set the three variables in
   [`docs/authorization.md`][authorization]. That covers the agent server. The website is
   a separate question: [`docs/deploying.md`][deploying], "Keeping people out of the site".

4. **Deploy, and check it**:

   ```sh
   B=https://your-record.vercel.app
   curl -s $B/ready                                # {"ready":true}
   curl -s -o /dev/null -w '%{http_code}\n' $B/    # 200
   ```

   Then ask it one real question: it is the only check that uses your key. The command,
   and what each answer means: [`docs/deploying.md`][deploying], "Verifying a deployment".

5. **Write the address down in `instance.md`**, then build, commit and push. Search
   engines are told of your pages, and assistants of your server, from here:

   ```yaml
   mcp_url: https://your-record.vercel.app/mcp
   site:
     url: https://your-record.vercel.app
   ```

**Deploying does not publish.** The server serves what is already in the database, so an
empty answer means `pnpm refresh` has not run against that database.

---

## After it is live

- **A document changed.** Your host rebuilds the website when you merge. For the agent
  server, add the repository secrets `KSOR_DB_URL` and `GEMINI_API_KEY` on GitHub
  (Settings → Secrets and variables → Actions). `.github/workflows/publish.yml` then
  publishes after every merge to `main`, and once a day. Until then it does nothing, and
  you run `pnpm refresh`. It approves nothing itself.
- **You removed many documents at once.** The publish stops, `ksor-shrink-guard`, in case
  it was a mistake. If it was not: `KSOR_ALLOW_SHRINK=1 pnpm refresh`. On GitHub: Actions →
  Publish knowledge → Run workflow, and tick the box. Both count for that one time.
- **`instance.md` or the floor changed.** Build and deploy the agent server again: it
  carries its own copy.
- **A document must go.** `pnpm exec ksor takedown --actor human:you --reason "why"
  knowledge/refunds` stops the agent server at once and writes `.ksor/takedowns.yaml`.
  **No agent server? Add `--file-only`.** Commit that file, rebuild the website and replace
  the old files on your web server: copied over them, the page stays online. With an agent
  server, `pnpm refresh` too. [`docs/ingesting.md`][ingesting], "Withdrawing a document",
  has the rest. If a newer document replaces it, mark the old one `deprecated` instead.
  **To undo it**: `pnpm exec ksor takedown --revoke <id> --actor human:you`, with the `id`
  of its entry in `.ksor/takedowns.yaml`. Then commit and rebuild, as before.
- **A document has an end date** (`stale_after`) or a start date
  (`ksor.effective_from`). The agent server follows the clock. The website does not: it
  is decided when it is built, so it needs a rebuild after that date. Create a deploy
  hook at your host and save its address as the repository secret
  `KSOR_SITE_DEPLOY_HOOK`; `publish.yml` then asks for a rebuild every day.
- **A publish was a mistake.** `pnpm exec ksor rollback --instance instance.md` shows what
  serving the previous version would change, and does nothing until you add `--apply`.
  Then put the record right in git: [`docs/ingesting.md`][ingesting], "Undoing a publish",
  has the commands in order.
- **You want readers to sign in on the website.** It shows their name and makes **no page
  private**, and the website must then run on a server (`pnpm start`), which GitHub Pages
  and other static hosts are not: [`docs/deploying.md`][deploying], "Sign-in on the
  website".
- **The website lives under a path**, such as `user.github.io/repo`: build it with
  `KSOR_BASE_PATH=/repo pnpm build`.
- **A newer ksor is out**: [`docs/upgrading.md`][upgrading].

---

## Reference

### Commands

| Command | What it does | When |
| --- | --- | --- |
| `pnpm install` | fetches what the project needs, `ksor` included | first, then commit the lockfile |
| `pnpm dev` | the website at `:3000`, on this computer only, with drafts, marked | while you write |
| `pnpm check` | checks every document against the rules | before every commit |
| `pnpm build` | checks the record, writes the index pages and `build.lock.json`, then the website into `system/site/out/` | before every commit you publish |
| `pnpm preview` | shows the built website from `system/site/out/` | to check a build |
| `pnpm start` | runs a website built with sign-in on. Without sign-in there is nothing to start | where that website is hosted |
| `pnpm provision` | prepares the database | once, for the agent server |
| `pnpm refresh` | builds, copies the approved documents into the database, clears old versions | every time you publish |
| `pnpm serve` | the agent server on `:8080` | to run it on this machine |
| `pnpm exec ksor <verb>` | everything else: `approve`, `calibrate`, `takedown`, `rollback` | as needed |

### The files, explained

**The record and its authority**

| Entry | What it is |
| --- | --- |
| `knowledge/` | **the record**: your documents. Everything else serves it |
| `instance.md` | the record's name, title and scope, and how the agent server is set up. Its text is what every assistant is told first. Restart `pnpm dev` after changing it |
| `.ksor/governance.yaml` | who may approve, who may withdraw, and which audiences exist |
| `.ksor/people.yaml` | the name to print for each person. It gives nobody any authority |
| `.ksor/takedowns.yaml` | every withdrawal and every lift. Written by `ksor takedown`, at the first one; never edit or delete a line |
| `build.lock.json` | what the last build published, and from which commit. Written by `ksor build`, committed, never edited |

**The system that serves it**

| Entry | What it is |
| --- | --- |
| `system/site/` | the website's code |
| `system/gateways/content.ts` | the tools assistants see: [`docs/tool-surface.md`][tool-surface] |
| `package.json` | the commands above, and the version of `@panaversity/ksor` this project uses |
| `Dockerfile`, `.dockerignore` | the agent server, for any host that runs containers |
| `vercel.json` | the website and the agent server on one address, on Vercel. Delete it if you deploy elsewhere |
| `.env.example` | the settings the agent server needs. Copy it to `.env` |

<!-- ksor:pm pnpm -->

| Entry | What it is |
| --- | --- |
| `pnpm-workspace.yaml` | where the project's code is, and the rules for installing dependencies |
| `pnpm-lock.yaml` | the exact version of every dependency. Commit it |

<!-- /ksor:pm -->
<!-- ksor:pm npm -->

| Entry | What it is |
| --- | --- |
| `.npmrc` | stops dependencies from running scripts when they are installed |
| `package-lock.json` | the exact version of every dependency, written by your first install. Commit it |

<!-- /ksor:pm -->
<!-- ksor:pm bun -->

| Entry | What it is |
| --- | --- |
| `bun.lock` | the exact version of every dependency, written by your first install. Commit it |

<!-- /ksor:pm -->

**For your coding agent, and for GitHub**

| Entry | What it is |
| --- | --- |
| `AGENTS.md` | the rules every coding agent reads first |
| `CLAUDE.md`, `.gemini/settings.json` | point Claude Code and Gemini CLI at `AGENTS.md`, because each looks for its own file |
| `.agents/skills/` | the three skills. `.claude/skills/` is an exact copy, for Claude Code; `pnpm check` keeps the two the same |
| `.claude/settings.json` | makes Claude Code, started in this folder, ask you before it approves, withdraws or rolls back, and keeps it from opening `.env`. Other assistants do not read it |
| `.mcp.json` | the MCP servers your agent may use |
| `.github/workflows/validate.yml` | checks every pull request, and builds the whole project on it |
| `.github/workflows/publish.yml` | publishes merged documents to the agent server, once you add its secrets |
| `.github/dependabot.yml` | asks GitHub for a monthly pull request when an action those two files use has a new version. Packages: see [below](#dependencies-and-advisories) |
| `.gitattributes`, `.gitignore` | keep the same commit the same on every machine, and `.env` and build output out of git |

### When something refuses you

A refusal here is usually a rule doing its job, and it names its own fix.

| What you see | What it means | What to do |
| --- | --- | --- |
| `ksor` does not exist, or is not found | the project is not installed yet | `pnpm install`, then the same command |
| a new document is not on the built site | a draft is on no built page | [approve it](#a-new-document-publishes-nothing) |
| the home page and `/llms.txt` are empty | every document is still a draft | approve one and build again |
| `/llms.txt` in the preview does not change | `pnpm dev` works it out once, when it starts | restart `pnpm dev`. The built site is always current |
| a restricted page is `404` in the preview | `pnpm dev` shows the public site | `KSOR_AUDIENCE=public,<audience> pnpm dev` |
| `ksor-record-empty` | every document was deleted, and a record is never empty | add one of your own before you delete the last sample |
| `ksor-approver-unauthorised` | a document was approved by somebody `.ksor/governance.yaml` no longer names, usually `human:you` | approve it again as yourself, or put the name back |
| `ksor-generated-stale` | an approved text changed and nobody approved the change. `pnpm check` does not look at history, so only a build says it | approve it again |
| `ksor-approval-outdated` | an approved document has a new title, a new description or more readers, and nobody approved that. Only a build says it, and it says what changed | approve it again. If the change is wrong, correct it first |
| `ksor-shrink-guard` | many documents are gone at once, so the publish stopped and changed nothing | put them back, or [say it was meant](#after-it-is-live) |
| `ksor-site-is-static` at `pnpm start` | the site was built without sign-in, so it is files and there is nothing to start | `pnpm preview`, or upload the folder |
| `ksor-sign-in-unavailable` on the website | sign-in is on and the running server is missing a setting. The pages still work | its log names the setting, usually `KSOR_SITE_SESSION_SECRET` |
| `pnpm preview` exits `3` | nothing is built yet, or the port is taken. It says which | build first, or set `PORT`. To open it from another device: `KSOR_PREVIEW_HOST=0.0.0.0 pnpm preview` |
| `pnpm serve` refuses to start | it never runs without sign-in by accident | `KSOR_AUTH=disabled-local` in `.env`, for this machine |
| a container or a host refuses `disabled-local` | it can be reached from outside, so it asks for a decision | set up sign-in, or `KSOR_AUTH=disabled-public` on the host: anyone can then read the record |
| it answers questions the record does not cover | no floor is set: `abstain OFF` when it starts | [step 4](#4-bring-it-up): `calibrate`, paste, restart. On a host, build and deploy again |
| it says it does not know, and it should | one of several causes | [`docs/ingesting.md`][ingesting], "It says it does not know" |
| a deployed server has no documents | deploying does not publish, and a host cannot reach a database on your laptop | one hosted database for both, then `pnpm refresh` |
| an expired document is still on the site | the website is decided when it is built | rebuild. Set the deploy hook if you use end dates |
| Vercel: `no services are declared` | it filled Root Directory with `system/site` | set it to `./` |

### Dependencies and advisories

An audit of this project may report vulnerabilities in `next`: something that large
often has open advisories against the version you have.

**Never let an audit tool raise the version for you** (`audit fix --force`). It leaves
the version this project was built and tested with. Raise it yourself and run
`pnpm build`.

<!-- ksor:pm pnpm npm -->

**On GitHub, Dependabot can propose security fixes.** Turn on "Dependabot
security updates" in the repository's Settings → Advanced Security: no file can
do that for you. `.github/dependabot.yml` then gathers the fixes into one pull
request, and `Full build` builds your site with them before you merge.
`ksor migrate --write-site --write` can later put back the version ksor ships. It names each
one it replaces, so you can raise it again.

<!-- /ksor:pm -->
<!-- ksor:pm pnpm -->

pnpm refuses a version released less than 48 hours ago
(`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`), so a fix that new has to wait. Run the
job again once it is older.

<!-- /ksor:pm -->
<!-- ksor:pm bun -->

Dependabot has no security updates for bun, so run `bun audit` now and then.

<!-- /ksor:pm -->

Many of them cannot reach you: the website is files, so no framework server runs in
front of your readers. Two kinds can: one in the **build** tools, which run on your
machine and in your CI, and any of them once sign-in on the website is on, because it is
then a server. Read what an advisory affects before you decide.

---

## Ownership

Everything here is yours. The scaffold was generated by
[ksor](https://github.com/panaversity/ksor) (version in `instance.md`) and is
granted without attribution or licence obligations; your knowledge was never
anyone else's to license.

[authorization]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/authorization.md
[deploying]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/deploying.md
[ingesting]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/ingesting.md
[serving]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/serving.md
[tool-surface]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/tool-surface.md
[upgrading]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/upgrading.md
[writing]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/writing.md
