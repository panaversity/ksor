---
title: Upgrading a record to a newer ksor
status: draft
---

# Upgrading a record to a newer ksor

Your repository is yours. `ksor init` copied files into it once, and no release
changes them. To upgrade, `ksor migrate` **offers** you the changes: you read them,
and nothing is written until you add `--write`.

What changed in each version is in `node_modules/@panaversity/ksor/CHANGELOG.md`.

## The steps

Start with nothing uncommitted, so that the change you read is only this one.

```sh
# npm (for bun: `bun add --exact`, `bunx`, `bun run`, and bun.lock)
npm install --save-exact @panaversity/ksor@latest         # 1. take the new tool
git commit -am "Take the new ksor"
npx ksor migrate --instance instance.md --write-site      # 2. read what it would change
npx ksor migrate --instance instance.md --write-site --write --actor human:<you>   # 3. do it
rm -rf node_modules system/site/node_modules package-lock.json
npm install                                               # 4. install what the site now needs
npm run build && npm run check                            # 5. build and check
git add -A && git commit -m "Upgrade ksor"                # 6. keep it
```

```sh
# pnpm
pnpm add -w @panaversity/ksor@latest                      # 1. take the new tool
git commit -am "Take the new ksor"
pnpm exec ksor migrate --instance instance.md --write-site      # 2. read what it would change
pnpm exec ksor migrate --instance instance.md --write-site --write --actor human:<you>   # 3. do it
pnpm install                                              # 4. install what the site now needs
pnpm build && pnpm check                                  # 5. build and check
git add -A && git commit -m "Upgrade ksor"                # 6. keep it
```

- **After step 1, open this page again**, from
  `node_modules/@panaversity/ksor/docs/upgrading.md`. Each version of ksor brings its
  own, and the one you had before step 1 describes the older version.
- **Step 3 may end with `ksor-site-conflicts`**: you and ksor changed the same lines.
  Settle the files it lists before step 4
  ([how](#your-changes-to-the-site-are-kept)). It prints the steps that are left, in order.
- **Have you changed files in `system/site`?** Then check the types before step 5. It takes
  seconds and names a file that does not fit; in a large record the build needs minutes to
  say the same: `npm --prefix system/site run typecheck` (`pnpm -C system/site typecheck`).
- **Do not skip step 4.** Without it the site build stops at a package it cannot find.
- **Step 5 can stop at a file that an older ksor accepted**, and it names each one:
  [a link to a heading that is gone](#links-to-a-heading-that-is-gone), or
  [an SVG that can run code](./writing.md#pictures).
- **Step 5 can also stop at `ksor-approval-outdated`**: at some time an approved page got
  a new title, a new description or more readers, and nobody approved it again. Read what
  the message says changed, and if it is right, run the one command it gives:
  `npx ksor approve <files> --by human:<you>`. **If a script or a workflow of yours looks
  for `ksor-generated-stale` by name**, let it look for `ksor-approval-outdated` too. Step
  2 names each file that does not.
- **Step 5 can also stop at `ksor-reviewer-unauthorised`**: a page's `verified` names
  somebody `.ksor/governance.yaml` does not. An older ksor accepted any name there. If the
  person, or the script, may review, add the name under `verification_authorities`,
  with all such names in one `actors` list ([how](./writing.md)). If not, take the entry out of the page. Whoever may approve
  the page needs nothing. `ksor migrate` never adds a name for you. **A server goes on
  giving the old answer, `human-reviewed`, until you publish again.**
- **Why npm and bun delete first**: they can keep an old copy of a package for the
  packages that depend on it. The site then has two versions of Next.js and fails its
  type check.
- **pnpm keeps old copies too**, of packages nothing pins. If `pnpm audit` names one,
  update it by name: `pnpm update -r --depth Infinity source-map-js`. For `parse5`,
  name the package that holds it: `hast-util-raw`.
- **`--actor` is you**, by the name `.ksor/governance.yaml` knows you by. The tool
  never guesses it.
- **Do your documents say `status: approved`?** Then they are from before 0.0.41. Add
  `--approve-by human:<you>` to step 3, or every one of them becomes a draft and is
  published nowhere.

## Then make it live

**Only a website?** Push, and your host rebuilds it.

- **On Vercel**, an older `buildCommand` in `vercel.json` stops with
  `ksor-ledger-unverifiable` when Vercel builds from your Git repository. An upload with
  the `vercel` command has no history to check, and does not stop. Step 3 replaces a `vercel.json` that you never changed. If
  you did change it, step 3 prints the command to put in
  ([the same, for each package manager](./deploying.md#the-website-on-any-static-host)).
- **Does search find your site?** The website lists its pages for search engines in
  `sitemap.xml`, and that list is empty until `instance.md` gives the site's address.
  `ksor build` says so. Add it, with your own address:

  ```yaml
  site:
    url: https://records.example.com
  ```

If you also run an agent server:

**Does your agent server run with `KSOR_AUTH=disabled-public` and a group in
`KSOR_AUDIENCE`?** From the version after 0.0.85 it refuses to start
(`ksor-open-restricted`), because anybody could read that group's pages. Choose
another setting before step 3. The same goes for `disabled-local` with a group, when
`KSOR_ALLOWED_HOSTS` names a public address ([settings](./deploying.md#settings-for-the-agent-server)).

1. **`npm run schema`** (`pnpm schema`) brings the database up to date. Do it before you
   push: the publishing job never changes the database's structure.
2. **Push, or merge.** The website is rebuilt, and `publish.yml` publishes the record.
   Without that job, run `npm run refresh` (`pnpm refresh`) yourself.
3. **Build and deploy the agent server again**, so that it runs the new version. A host
   that builds from git does this when you push.
4. **Check it**: [Verifying a deployment](./deploying.md#verifying-a-deployment).

**The running server goes on answering while you do this.** We tried it on 2026-12-23:
a 0.0.41 server kept answering after the database was changed and a new version was
published, and a 0.0.74 server ran on the database as 0.0.41 left it.

**Your floor stays**, unless the agent server says it is uncalibrated when it starts.
Then it refuses every search until you
[measure it again](./ingesting.md#turning-the-abstention-gate-on). A floor measured on
0.0.41 still worked on 0.0.74.

## What `migrate` carries

|                                                                         |                                                                                                                  |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `instance.md`                                                           | the format bump and the keys that moved                                                                          |
| `knowledge/**`                                                          | frontmatter into the current profile — statuses, audiences, the trust block, instants                            |
| `.ksor/takedowns.yaml`, `.ksor/governance.yaml`                         | the ledger and the policy, including denials that lived only in a database                                       |
| `.gitignore`                                                            | the files in `.ksor/` that git must not ignore, such as `people.yaml`                                            |
| `.agents/` and `.claude/` format-checker: `check.mjs`                   | the emitted checker, so your own `pnpm check` and your CI agree with the tool                                    |
| root `package.json` **scripts**                                         | scripts a release broke — a removed flag, a step that now needs `ksor build` in front of it                      |
| root `package.json`: `preview`, `start`                                 | **only with `--write-site`**, because the new site needs them, and it lists what it added. Your own entries stay |
| `build.lock.json`                                                       | DELETED when this ksor cannot read it — see below                                                                |
| `system/site/**`                                                        | **only with `--write-site`** — what ksor changed, merged into your files                                         |
| files outside the website, such as `README.md` and `Dockerfile`         | **only with `--write-site`, and only one you never changed** — see below                                         |
| `.claude/settings.json`                                                 | **only with `--write-site`, and only if you have none** — see below                                              |
| `.gemini/settings.json`, `.ksor/people.yaml`, the `add-sources` checker | **only with `--write-site`**, and only if your project never had them                                            |

`--write-site` is the one to remember, because it is the only path by which a
security bump reaches an existing project: the site's `package.json` is where
`next`, `react` and the Fumadocs pins live, and nothing else updates them.

It is an **update, never a creation**. A record with no `system/site` of its own
is not given one.

### If your site uses the old browser sign-in

Look for `NEXT_PUBLIC_KSOR_` in your `.env` and in your host's settings. If it is there,
your site used the sign-in that ran in the browser. It is gone, and `pnpm build` stops
with `ksor-sign-in-moved` until you do one of these:

- **Keep sign-in.** It now runs on a server, so your site must too. The build prints the
  new settings with your values in them. Follow
  [Sign-in on the website](./deploying.md#sign-in-on-the-website).
- **Stop offering it.** Delete the old lines. The site stays files.

On GitHub Pages, S3 or another static host, only the second is possible.

### If your site has its own sign-in

A site that signs readers in with routes of your own (`app/auth/<name>/route.ts`) keeps
them. `migrate` then leaves ksor's sign-in out and names each file it left:

- **Not added, and not touched if you have one of that name**: `app/auth/`, `app/api/me/`,
  `lib/auth/`, `lib/server/`, `lib/session-hint.ts`, `components/sign-in.tsx`,
  `components/sign-in-menu.tsx` and `instrumentation.server.ts`. Beside yours they do not
  compile.
- **Added all the same**: `lib/site-env.*` and `lib/base-path.*`. `next.config.mjs` reads
  them in every site.
- **`next.config.mjs` probably needs you.** ksor's makes a site of files unless ksor's own
  sign-in is set up. To keep your server, change one line of it to
  `const staticSite = { ...shared };`, and put settings of your own into `shared`.

If your routes are somewhere else, `migrate` cannot know. Delete the files of the first list
that it added, and run the type check.

### Pages that exchange messages with your site

Since 0.0.75 a page your record carries (`x.sim.html`) runs apart from your site, so that it
cannot act as a signed-in reader. If your own code in `system/site` exchanges messages with
such a page, that stops, **and no build or check says so**. `migrate` names the pages. In your
component:

- Give that page a frame **without** `allow-same-origin` in its `sandbox`. It then talks to
  your component directly.
- Accept a message only when `event.source` is your frame's `contentWindow`. Its
  `event.origin` is `"null"`.
- Send to it with `"*"` as the target, and never send it a token.
- Set the height of the frame yourself. What the page saves lasts only while it is open, so
  save it from your component.

Then open each of those pages and try it.

### A lock a newer ksor cannot read is deleted, never rewritten

`build.lock.json` gains fields as the record's surfaces grow, and `ksor build`
REFUSES a lock missing one (`ksor-lock-invalid`) instead of regenerating it: the
lock is also a takedown baseline, and a baseline nothing can parse is one that
quietly holds nothing. So the file has to GO before the first build on a new
ksor, and step 3 is what removes it — the diff shows the deletion like any
other. Step 5 then writes the current one.

Skip the migration and step 5 tells you the same thing: `ksor build` exits 1
naming the file, and so does `pnpm build`, which runs it first. Nothing is lost
— a lock is computed from the tree, never edited.

### Your changes to the site are kept

The update compares three things: the site ksor shipped at the version yours
came from, the site it ships now, and your files.

| the file                          | what happens                                              |
| --------------------------------- | --------------------------------------------------------- |
| ksor did not change it            | nothing, whatever you did to it                           |
| only ksor changed it              | updated                                                   |
| you both did, in different places | merged                                                    |
| you both changed the same lines   | both versions left in the file, marked, for you to choose |
| you both added the same thing     | it is in the file twice, and named: keep one. No marks    |
| yours is a link to another file   | nothing, and it is named: ksor's change is yours to make  |
| new in ksor                       | added                                                     |
| you deleted it                    | stays deleted, and named if ksor changed it               |
| ksor stopped shipping it          | removed, if you never changed it and git has it           |
| the same, and you changed it      | kept, and named                                           |

When a file needs you, the command names it and exits 1 (`ksor-site-conflicts`).
Everything else is already done: open each file, settle every `<<<<<<< yours` block, then go
on to step 4. Your coding agent can do this with you. This finds the blocks, and prints
nothing when you are done:

```sh
git grep -n '^<<<<<<< ' -- system/site
```

**"More of ksor's changes are in it, outside the marks"** means that keeping your lines in
every block does not give you your old file back. Read the rest of the file too
(`git diff <file>`), or the type check may stop at a line that belongs to ksor's version.

**When you come from 0.0.82 or older**, the new site uses Fumadocs 17. If you never
changed the site, there is nothing to do. If you did, look for these:

- **Colours of your own on the tool tabs**, in `app/global.css`. The chosen tab is now
  `[data-active]`, and was `[data-state="active"]`. **No build or check says so**: your
  colours are just gone. ksor's own rules, just above yours, show the new form.
- **Other styles of your own for `[data-state="open"]`** on the search box, a pop-up or
  an enlarged picture. They are `[data-open]` now. The menu on a phone and ksor's own menus
  keep the old form.
- **`next.config.mjs`**: keep ksor's `stageTheRecord` and the line that awaits it. They choose
  the documents this build may publish, which `source.config.ts` did before. Without them the
  build and the preview refuse with `ksor-site-not-staged`.
- **A collection of your own** in `source.config.ts`. Move it to `lib/collections.ts`, where
  ksor's five are now, and import it from `@/lib/collections` instead of
  `collections/server`. Write its `dir` out in full, as `"./.staged-knowledge"`. Any other
  directory is not filtered: every reader of the site can see what is in it.
- **A search box of your own.** `useDocsSearch` is gone. Keep ksor's
  `components/search-dialog.tsx` and put your change back into it.
- **A pnpm patch for `fumadocs-ui` or another Fumadocs package.** It is made for one version.
  Make it again for the new one, or remove it if the new version no longer needs it.
- **The `mdast-util-to-markdown` line** under `overrides` in the root `package.json` (npm
  and bun). An older ksor put it there and it is no longer needed. You can delete it.

Two need care when you come from before 0.0.76:

- **`components/search-dialog.tsx`**: keep ksor's lines and put your change back into
  them. The older search box cannot read the new search files, and finds nothing.
- **A tab colour of your own in `app/global.css`**: add `--ksor-tool-ink` beside it, the
  colour of the label on it.

A removed file is in git if you want it back. If a file of your own still uses one,
the build names it.

**Have you moved a file of ksor's**, such as the document page? Then `migrate` sees one you
deleted. It leaves it out, and prints the command that shows what ksor changed in it, so
that you can make the same change in yours.

**A 404 page of your own** in `app/global-not-found.tsx` stays the only one: ksor's
`app/not-found.tsx` is left out.

`system/site/package.json` is merged entry by entry. What you added stays, and a pin
ksor moved moves. If you had chosen another version, it is named: a newer one than ksor's
stays, an older one is replaced.

It fetches the old version with `npm`, so it needs the network. It reads that
version from `system/site/lib/rules-version.ts`; if your site came from a
different one, say which with `--site-from 0.0.60`. When nothing says which version it
was, whole files take the place of yours, and it tells you so before you add `--write`.

It stops when a file in `system/site`, or one it would replace outside it, has changes you
have not committed. It also stops when a `package.json` cannot be read, for example
because of a comma after the last entry: nothing is written until you correct it.

**If it was interrupted**, commit what is there and run step 3 again. It brings the rest.

### Files outside the website

A file outside `system/site` that you **never changed** gets the new version:
`AGENTS.md`, `README.md`, the skills, `Dockerfile` with `.dockerignore`, `vercel.json`,
`.env.example`, `.gitignore` and the others ksor wrote. "Never changed" means that it is,
byte for byte, what ksor wrote for your project, so nothing of yours is in it. The new
one has your project's name, your package manager's commands, and the
`ksor-starter/...` approver that your own policy names.

A file you changed is named and left as it is.

### Claude Code asks before it approves

Step 3 also adds `.claude/settings.json` when your project has none.
Claude Code then asks you before it runs `ksor approve`, `ksor takedown` or
`ksor rollback --apply`, and cannot open `.env` or `.env.local`.

- **If you already have that file, it is not touched.** Copy the `ask` and `deny`
  lists into yours from a fresh `ksor init`.
- **If step 3 says that you changed the `add-sources` skill**, compare yours with a new
  one, in both `.agents/skills/` and `.claude/skills/`. An older one tells an assistant
  to type the approval into the document itself, and then nobody is asked.
- **If your project approves with a script of its own**, such as `pnpm approve`, add a line
  for it to `ask`, for example `"Bash(pnpm approve *)"`. The lines ksor adds match commands
  that have `ksor` in them.
- **If a script of yours approves with `claude -p`**, that command is refused from
  then on, because nobody is there to answer. Run `ksor approve` in the script
  itself.
- What this does not cover, and how to make approval hold on GitHub:
  [writing.md](./writing.md#make-approval-hold-on-github).

## What `migrate` does not carry

With `--write-site` it names every file outside the website that ksor changed and that
it did not update, and says why. Keep that list: once the update is written it is not
printed again.

| it says                       | what to do                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `(you changed it)`            | compare it with a new project, as below, and take what you want                |
| `(yours is a link …)`         | the same: ksor does not write through a link                                   |
| `(you have none)`             | it is new, or you deleted it. Copy it if you want it                           |
| `(yours is unchanged, but …)` | nothing of yours is in it, and the line says why the new one is yours to place |

The last one is for:

- **`.github/`**. GitHub runs a workflow because it is there, so
  [you decide](#pull-requests-are-built-copy-github).
- **`.mcp.json`**. It says which servers your assistant connects to.
- **`Dockerfile` and `.dockerignore`**, which go together, when one of them is yours. Two
  other cases:
  - There is a password in your `.npmrc`. The new pair puts that file into the image, so
    take the password out of it first, or keep your pair.
  - pnpm patches a package for you. Take both, add `COPY patches ./patches` above the
    install in the `Dockerfile` and `!patches` to `.dockerignore`, or the image does not
    build.
- **`vercel.json`**, when `build` in your `package.json` has steps of your own.
- **`.gitattributes`** in a Windows checkout, which needs
  [one more step](#line-endings-copy-gitattributes-then-re-check-out-once).

It does not update `.npmrc` or the lockfile, and does not name them.

To compare a file, make a new project beside yours:

```sh
V=$(npx ksor --version)                   # pnpm: pnpm exec ksor --version
(cd /tmp && npx "@panaversity/ksor@$V" init fresh)   # pnpm: pnpm dlx. bun: bunx
diff -u /tmp/fresh/AGENTS.md ./AGENTS.md
```

- **Use your project's own manager** for the second line: some files are written for it.
- **Name the version, as here.** pnpm does not pick a version that was published in
  the last day, so `pnpm dlx @panaversity/ksor@latest` can give you an older project to
  compare with.
- **`AGENTS.md`, `README.md` and the `intake-interview` skill are written for the new
  project.** If you copy one, change `fresh` to your project's name, and
  `ksor-starter/...` to the one in your `.ksor/governance.yaml`. An assistant that reads
  the wrong one puts an approver in your policy that your sample documents do not have,
  and the build refuses them.

**When you come from before 0.0.76**, three things are worth doing once:

- **Is your branch `master`?** `git branch -m main`, and make it the default branch on
  GitHub. `publish.yml` runs on `main` only.
- **Have you withdrawn anything?** An older ksor recorded a mistyped name as a
  withdrawal, and the page stayed. `ksor build` now names one that looks like that, with
  the two commands that put it right. `ksor takedown --ledger` prints them all.
- **Did an assistant turn files into documents for you?** Run the new `verify.mjs` of the
  `add-sources` skill on them again: the older one missed some wrong numbers and dates.

### Pull requests are built: copy `.github`

If your `validate.yml` has no `Full build` job, a pull request is checked only by
the format checker. It does not notice an approved page changed without a new
approval, or a quiz, deck or formula the site refuses, so those stop your website
after the merge. The new file also builds the project on every pull request. Copy
it from a `fresh` made by your own package manager, as above:

```sh
cp /tmp/fresh/.github/workflows/validate.yml .github/workflows/validate.yml
cp /tmp/fresh/.github/dependabot.yml .github/dependabot.yml
```

These commands overwrite. If you have changed your `validate.yml`, copy only its
`build` job. If you already have a `dependabot.yml`, add only the entries it lacks.

- **An edit to an approved page now needs its new approval inside the pull
  request.** If you approve after merging, or a workflow does it for you, those
  pull requests will fail with `ksor-generated-stale` or `ksor-approval-outdated`. Run
  `pnpm exec ksor approve <file> --by human:<your-id>` on the branch and commit it.
- **It takes minutes, not seconds**: one to two for a small record, and more for a
  large one. It needs no secrets. The `Format checker` job is unchanged, so a
  branch rule that requires it still works; add `Full build` to that rule.
- **It builds the public website**, so it does not read a quiz on a draft or on a
  page restricted to some readers.
- **`dependabot.yml`** proposes new versions of the actions your workflows use,
  once a month. For packages it covers security fixes only, under pnpm and npm,
  and only after you turn on "Dependabot security updates" in the repository's
  Settings → Advanced Security.

### Line endings: copy `.gitattributes`, then re-check-out once

`build_id` and `build.lock.json` hash the **bytes** of the record — the
markdown, `.ksor/governance.yaml`, the takedown ledger, `people.yaml` and every
companion YAML. A fresh `ksor init` emits `* text=auto eol=lf`, so every text
file is LF on every platform. A record scaffolded before that pinned only
markdown, and a default Windows checkout (`core.autocrlf=true`) hands its YAML
CRLF: the same commit then builds a different `build_id` on Windows than on
Linux, and the other machine refuses the lock as `ksor-lock-stale`.

Copying the new `.gitattributes` in is not enough on a checkout that already
exists. Git applies line-ending rules when it writes a file, so files already on
disk keep their CRLF, and `git status` shows nothing wrong. Re-check-out the
tree once, on each existing Windows checkout:

```sh
cp /tmp/fresh/.gitattributes ./.gitattributes
git add .gitattributes && git commit -m "Pin every text file to LF"
git rm -r --cached -q . && git reset --hard   # discards uncommitted work: commit or stash first
```

A clone made after that commit needs nothing.

## What refuses, and why that is the point

`migrate` stops rather than inventing. `ksor-migrate-underivable` names the one
thing it cannot know — a title, a description, a `generated.at`, or the actor
behind a takedown it found in a database — and tells you the flag or the edit
that supplies it. Two you will meet often:

- **A record in the older format that declares `database:`** refuses until `KSOR_DB_URL` is
  exported, because denials living only in that database would be republished by
  a migration that never read them. Export it, or remove `database:` if the
  record no longer has one.
- **`approved` documents become `draft`** unless `--approve-by <actor>` says who
  approves them in the same act. Approval is a human act and a migration is not
  a human.

### Links to a heading that is gone

A link whose `#…` names no heading of the page it opens is refused
(`ksor-link-heading-missing`). An older record can hold many, because a heading
was reworded and nothing said so. `pnpm exec ksor build` lists them all, each
with the closest headings. `pnpm check` does too, once step 3 has updated your
project's own checker. Fixing one edits the document, so a `stable` one is then
approved again:

```sh
pnpm exec ksor approve knowledge/returns.md --by human:<your-id>
```

The rule knows the addresses ksor's own site gives headings. If you changed your
site to make them another way, links to those addresses are refused.

### A `language:` key of your own

`language` now means the language a document is written in, as a short code
(`ur`, `en`). A record that already used the key for something else, or wrote
`language: Urdu`, is refused (`ksor-language-unknown`). Write the code, or rename
your key, for example to `doc_language`. A list called `languages` is still
yours; a single value there is refused, because it looks like a misspelling.

A document page you changed yourself gets the new attributes in step 3, like any
other change to the site.
