---
title: Upgrading a record to a newer ksor
status: draft
---

# Upgrading a record to a newer ksor

Your repository is yours. `ksor init` copied files into it and stopped owning
them the moment it did (decision 4), so upgrading is never something a release
does to you — it is `ksor migrate` **offering** a diff you read and apply.

Nothing here changes a byte until you pass `--write`.

## The five steps

```sh
# 1. take the new tool
pnpm add -w @panaversity/ksor@latest       # npm i / bun add — whichever scaffolded this

# 2. read what it would change
pnpm exec ksor migrate --instance instance.md --write-site

# 3. apply it
pnpm exec ksor migrate --instance instance.md --write-site --write --actor human:<your-id>

# 4. install what the site now pins
pnpm install        # npm and bun: see below

# 5. rebuild, and check
pnpm build && pnpm check
```

**On npm or bun, make step 4 a clean install.** They can keep a package's old
copy for the packages that depend on it, and the site then has two versions of
Next.js and fails its type check:

```sh
rm -rf node_modules system/site/node_modules package-lock.json bun.lock
npm install         # or: bun install
```

**On pnpm**, the lockfile keeps older copies of packages nothing pins. If
`pnpm audit` names one, update it by name:

```sh
pnpm update -r --depth Infinity source-map-js
```

For `parse5`, name the package that holds it: `hast-util-raw`.

`--actor` is required for step 3 whenever the migration touches governance, and
the tool will not guess one: a ledger entry that names a person who was never
there is worse than no entry (decision 21). Use the identifier your
`.ksor/governance.yaml` already knows you by.

Run step 2 on a clean working tree. The diff is the review, and it is much
easier to read when nothing else is uncommitted.

## What `migrate` carries

|                                                 |                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `instance.md`                                   | the format bump and the keys that moved                                                                                               |
| `knowledge/**`                                  | frontmatter into the current profile — statuses, audiences, the trust block, instants                                                 |
| `.ksor/takedowns.yaml`, `.ksor/governance.yaml` | the ledger and the policy, including denials that lived only in a database                                                            |
| `.gitignore`                                    | the entries a new release needs negated                                                                                               |
| `.agents/` and `.claude/` format-checker        | the emitted checker, so your own `pnpm check` and your CI agree with the tool                                                         |
| root `package.json` **scripts**                 | scripts a release broke — a removed flag, a step that now needs `ksor build` in front of it — and, with `--write-site`, a new `start` |
| `build.lock.json`                               | DELETED when this ksor cannot read it — see below                                                                                     |
| `system/site/**`                                | **only with `--write-site`** — what ksor changed, merged into your files                                                              |

`--write-site` is the one to remember, because it is the only path by which a
security bump reaches an existing project: the site's `package.json` is where
`next`, `react` and the Fumadocs pins live, and nothing else updates them.

It is an **update, never a creation**. A record with no `system/site` of its own
is not given one.

### If your site uses the old browser sign-in

Look for `NEXT_PUBLIC_KSOR_` in your `.env` and in your host's settings. If you find
it, your site used the sign-in that ran in the browser. It is gone, and
`pnpm build` stops with `ksor-sign-in-moved` until you do one of these:

- **Keep sign-in.** It now runs on a server, so your site must too. The build prints
  the new settings with your values in them. Follow
  [Sign-in on the website](./deploying.md#sign-in-on-the-website).
- **Stop offering it.** Delete the old lines. The site stays static files.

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

| the file                                     | what happens                                              |
| -------------------------------------------- | --------------------------------------------------------- |
| ksor did not change it                       | nothing, whatever you did to it                           |
| only ksor changed it                         | updated                                                   |
| you both did, in different places            | merged                                                    |
| you both changed the same lines              | both versions left in the file, marked, for you to choose |
| new in ksor                                  | added                                                     |
| you deleted it                               | stays deleted, and named if ksor changed it               |
| ksor stopped shipping it                     | removed, if you never changed it and git has it           |
| ksor stopped shipping it, and you changed it | kept, and named                                           |

When lines are marked, the command lists the files and exits 1
(`ksor-site-conflicts`). Everything else is already done: open each file, settle
every `<<<<<<< yours` block, then go on to step 4. Your coding agent can do this
with you.

A removed file is in git if you want it back. If a file of your own still uses one,
the build names it.

`system/site/package.json` is merged entry by entry. What you added stays, a pin
ksor moved moves, and a version you had chosen yourself is named when ksor's
replaces it.

It fetches the old version with `npm`, so it needs the network. It reads that
version from `system/site/lib/rules-version.ts`; if your site came from a
different one, say which with `--site-from 0.0.60`. It will not write over
uncommitted changes in `system/site`.

## What `migrate` does not carry

These are yours, and no release touches them. Diff them against a fresh
`ksor init` in a scratch directory when a release note says they changed:

- `Dockerfile` and `.dockerignore`
- `vercel.json` (or whatever your host reads)
- `.github/workflows/validate.yml` and `publish.yml`
- `.env.example`
- `README.md`, `AGENTS.md`, `CLAUDE.md` at the repository root
- `pnpm-workspace.yaml` / `.npmrc` and any lockfile
- `.gitattributes`

```sh
# init takes a NAME, not a path. Use your project's own manager (pnpm dlx, npx or
# bunx): some files, publish.yml among them, are written for it.
(cd /tmp && npx @panaversity/ksor@latest init fresh)
diff -ru /tmp/fresh/vercel.json ./vercel.json
```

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

## After it applies

`pnpm build` regenerates every index and writes a fresh `build.lock.json`; `pnpm check`
runs the record checker that shipped with the new tool. If you serve the record,
`ksor schema --apply` and then a full `pnpm refresh` publish a generation the new
door can read — and a calibrated `vector_floor` measured under an older serving
predicate must be re-measured with `ksor calibrate`, because a floor measured
against a different predicate is a declared-but-uncalibrated floor and the door
will refuse every search until it is replaced.
