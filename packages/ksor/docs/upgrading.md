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
# npm (for bun: `bun add`, `bunx`, `bun run`, and bun.lock)
npm install @panaversity/ksor@latest                      # 1. take the new tool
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

- **Step 3 may end with `ksor-site-conflicts`**: you and ksor changed the same lines.
  Settle the files it lists before step 4
  ([how](#your-changes-to-the-site-are-kept)).
- **Do not skip step 4.** Without it the site build stops at a package it cannot find.
- **Step 5 can stop at a file that an older ksor accepted**, and it names each one:
  [a link to a heading that is gone](#links-to-a-heading-that-is-gone), or
  [an SVG that can run code](./writing.md#pictures).
- **Step 5 can also stop at `ksor-approval-outdated`**: at some time an approved page got
  a new title, a new description or more readers, and nobody approved it again. Read what
  the message says changed, and if it is right, run the one command it gives:
  `npx ksor approve <files> --by human:<you>`.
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

**Only a website?** Push, and your host rebuilds it. **On Vercel, look at
`buildCommand` in `vercel.json` first**: `"pnpm build"` stops there with
`ksor-ledger-unverifiable`.
[The command to put in its place](./deploying.md#the-website-on-any-static-host).

If you also run an agent server:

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

|                                                                         |                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `instance.md`                                                           | the format bump and the keys that moved                                                     |
| `knowledge/**`                                                          | frontmatter into the current profile — statuses, audiences, the trust block, instants       |
| `.ksor/takedowns.yaml`, `.ksor/governance.yaml`                         | the ledger and the policy, including denials that lived only in a database                  |
| `.gitignore`                                                            | the files in `.ksor/` that git must not ignore, such as `people.yaml`                       |
| `.agents/` and `.claude/` format-checker                                | the emitted checker, so your own `pnpm check` and your CI agree with the tool               |
| root `package.json` **scripts**                                         | scripts a release broke — a removed flag, a step that now needs `ksor build` in front of it |
| root `package.json`: `preview`, `start`, `overrides`                    | **only with `--write-site`**, because the new site needs them. Your own entries stay        |
| `build.lock.json`                                                       | DELETED when this ksor cannot read it — see below                                           |
| `system/site/**`                                                        | **only with `--write-site`** — what ksor changed, merged into your files                    |
| `.claude/settings.json`                                                 | **only with `--write-site`, and only if you have none** — see below                         |
| `.gemini/settings.json`, `.ksor/people.yaml`, the `add-sources` checker | **only with `--write-site`**, and only if your project never had them                       |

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
| new in ksor                       | added                                                     |
| you deleted it                    | stays deleted, and named if ksor changed it               |
| ksor stopped shipping it          | removed, if you never changed it and git has it           |
| the same, and you changed it      | kept, and named                                           |

When lines are marked, the command lists the files and exits 1
(`ksor-site-conflicts`). Everything else is already done: open each file, settle
every `<<<<<<< yours` block, then go on to step 4. Your coding agent can do this
with you. Two need care when you come from before 0.0.76:

- **`components/search-dialog.tsx`**: keep ksor's lines and put your change back into
  them. The older search box cannot read the new search files, and finds nothing.
- **A tab colour of your own in `app/global.css`**: add `--ksor-tool-ink` beside it, the
  colour of the label on it.

A removed file is in git if you want it back. If a file of your own still uses one,
the build names it.

`system/site/package.json` is merged entry by entry. What you added stays, a pin
ksor moved moves, and a version you had chosen yourself is named when ksor's
replaces it.

It fetches the old version with `npm`, so it needs the network. It reads that
version from `system/site/lib/rules-version.ts`; if your site came from a
different one, say which with `--site-from 0.0.60`. It will not write over
uncommitted changes in `system/site`.

### Claude Code asks before it approves

Step 3 also adds `.claude/settings.json` when your project has none.
Claude Code then asks you before it runs `ksor approve`, `ksor takedown` or
`ksor rollback --apply`, and cannot open `.env` or `.env.local`.

- **If you already have that file, it is not touched.** Copy the `ask` and `deny`
  lists into yours from a fresh `ksor init`.
- **Copy the `add-sources` skill too**, in both `.agents/skills/` and
  `.claude/skills/`. The older one tells an assistant to type the approval into the
  document itself, and then nobody is asked.
- **If a script of yours approves with `claude -p`**, that command is refused from
  then on, because nobody is there to answer. Run `ksor approve` in the script
  itself.
- What this does not cover, and how to make approval hold on GitHub:
  [writing.md](./writing.md#make-approval-hold-on-github).

## What `migrate` does not carry

These files are yours, and `migrate` leaves them as they are. With `--write-site` it
**names the ones ksor changed** since the version yours came from, and says of each
whether you have it and whether you ever changed it. One you never changed is safe to
copy over. Keep that list: once the update is written it is not printed again. Compare
the others with a new project:

- `AGENTS.md`, `README.md`, `CLAUDE.md`
- the skills in `.agents/skills/` and `.claude/skills/`, other than the format checker
- `.github/workflows/validate.yml` and `publish.yml`, and `.github/dependabot.yml`
- `Dockerfile` and `.dockerignore`, which go together, and `vercel.json`. If pnpm patches a
  package for you, add `COPY patches ./patches` above the install in the new `Dockerfile` and
  `!patches` to `.dockerignore`, or the image does not build
- `.env.example`, `.mcp.json`, `.gitattributes`, and new lines in `.gitignore`
- `pnpm-workspace.yaml` or `.npmrc`, and the lockfile

```sh
V=$(npx ksor --version)                   # pnpm: pnpm exec ksor --version
(cd /tmp && npx "@panaversity/ksor@$V" init fresh)   # pnpm: pnpm dlx. bun: bunx
diff -ru --exclude=node_modules /tmp/fresh/.agents ./.agents
diff -u /tmp/fresh/AGENTS.md ./AGENTS.md
```

**Use your project's own manager** for the second line: some files are written for it.
**And name the version, as here.** pnpm does not pick a version that was published in
the last day, so `pnpm dlx @panaversity/ksor@latest` can give you an older project to
compare with.

**When you come from before 0.0.76**, four things are worth doing once:

- **Is your branch `master`?** `git branch -m main`, and make it the default branch on
  GitHub. `publish.yml` runs on `main` only.
- **Take the new `.gitignore`**, then `git rm --cached system/site/next-env.d.ts`: every
  build writes that file again.
- **Have you withdrawn anything?** Read what `pnpm exec ksor takedown --ledger` prints. An
  older ksor recorded a mistyped name as a withdrawal, and the page stayed. Withdraw the
  right one now.
- **Did an assistant turn files into documents for you?** Take the new `add-sources` and
  run its `verify.mjs` on them again: the older one missed some wrong numbers and dates.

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
