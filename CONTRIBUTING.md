# Contributing

Thank you for your interest in KSoR.

## Before anything else

Read [`AGENTS.md`](AGENTS.md) — it is the working contract for humans and
coding agents alike, and this repo assumes coding agents perform much of the
mechanical work. `AGENTS.md` has one line per decision, and the full record is
[`docs/decisions.md`](docs/decisions.md);
implementation status in [`docs/status.md`](docs/status.md). Work that
contradicts a settled decision needs a conversation first, not a PR.

## Setup

```sh
git clone https://github.com/panaversity/ksor.git
cd ksor
pnpm install   # Node >= 24; pnpm is pinned via the packageManager field
```

### On a cloud machine

For an agent, or a person, working in a fresh Linux container such as Claude Code
on the web. The first block takes about ten seconds.

Node 24 is installed there but is not the default, and a new shell forgets
`PATH`, so begin every command with the first line:

```sh
export PATH=/opt/node24/bin:$PATH
npm install -g "$(node -p 'require("./package.json").packageManager')"
pnpm install --frozen-lockfile
pnpm build
```

The database tier needs Postgres, and Docker is installed but not running. This
starts both, and is safe to run again:

```sh
docker info >/dev/null 2>&1 || (nohup dockerd >/tmp/dockerd.log 2>&1 &)
timeout 60 sh -c 'until docker info >/dev/null 2>&1; do sleep 1; done'
docker start ksor-pg 2>/dev/null || docker run -d --name ksor-pg \
  -e POSTGRES_USER=ksor -e POSTGRES_PASSWORD=ksor -e POSTGRES_DB=ksor \
  -p 5432:5432 pgvector/pgvector:pg17
timeout 60 sh -c 'until docker exec ksor-pg pg_isready -q -h localhost -U ksor; do sleep 1; done'
KSOR_DB_URL=postgresql://ksor:ksor@localhost:5432/ksor pnpm test:db
```

- **Set `KSOR_DB_URL` for that one command, never with `export`.** Inside a test
  project, `ksor migrate` would read that database.
- **Run `pnpm test:unit`, `pnpm test:integration` and `pnpm test:db` side by
  side**, in the background, each with its own log: about five minutes in all. If
  a file fails with "Hook timed out", run that file alone before looking for a
  fault.
- **One database test fails there and passes in CI**: "a COLD BURST at a
  black-holed endpoint". It needs an address that never answers, and the
  container's network refuses the connection instead. CI decides.
- **Leave the browser suites (`pnpm test:e2e`) to CI.** They take more than nine
  minutes there. Push, and read the "Scaffold walkthrough (browser)" checks.
- **Pack a test copy with `pnpm pack`, never `npm pack`**, which leaves this
  workspace's own version references in the manifest.
- **`gh pr` may be refused.** `gh api` with the REST paths works. A full CI run
  takes about eight minutes.

## The gate

```sh
pnpm lint:ci && pnpm fmt:ci && pnpm typecheck && pnpm guard && pnpm check:corpus \
  && pnpm test:unit && pnpm build && pnpm test:integration && pnpm publint
```

Treat local runs as advisory and CI as the source of truth. The database tier
(`pnpm test:db`) needs Postgres with pgvector 0.8.0 or newer — set
`KSOR_DB_URL`; without it those suites skip rather than fail.

## When you change search

`pnpm test:search` puts 100 questions to ksor's own documents and compares each rank
with the recorded run ([decision 53](docs/decisions.md)). It needs `KSOR_DB_URL` and
`GEMINI_API_KEY`, and takes under a minute. On a pull request it is the check "Search
quality", and its page shows the score and each question that got worse.

- **The score changed and you mean it**: `KSOR_SEARCH_RECORD=1 pnpm test:search` writes the
  new run to `search-baseline.json`. Commit it, and say in the pull request what got worse.
- **A question is wrong**: delete it from `questions.ts`, and its line from
  `search-baseline.json`.
- **"This clone does not hold commit …"**: run the `git fetch` it prints.

## Changesets — how a change becomes a release note

Every PR that changes **anything under `packages/`** needs a changeset. Not
only the published package: the kernel packages are `private: true`, but they
are **bundled into** `@panaversity/ksor` ([decision 12](docs/decisions.md)), so editing
them changes what adopters install. CI enforces both halves.

```sh
pnpm changeset                              # pick @panaversity/ksor, pick a bump, write the note
pnpm changeset status --since=origin/main   # what would be released
```

The changeset always names **`@panaversity/ksor`** — the thing actually
published — even when the code you touched lives in `packages/content` or
another private package. A note attached to a private package would land in a
changelog nobody installs.

**Which bump.** `patch` by default while pre-1.0; `minor` only for a break in
the public API. Version is a compatibility signal, not a marketing one — the
release that added the entire MCP surface was a patch.

**Write the body for release-notes readers**, not for reviewers: what changed
for someone using ksor, and what they should do about it. Repo docs and
tooling outside `packages/` are exempt.

Genuinely no user-visible effect? `pnpm changeset add --empty` records that
judgement explicitly, which is different from forgetting.

## How a release actually happens

Nobody publishes from a laptop. `release.yml` runs on every push to `main`
and does one of two things depending on whether changesets are pending:

1. **You merge a feature PR.** Changesets are pending, so the action opens a
   **"Version Packages" PR**: it applies the bumps, rewrites `CHANGELOG.md`
   from the changeset bodies, and deletes the consumed changesets. **Nothing
   is published.** Merging your PR is not a release.
2. **Someone merges the Version PR.** No changesets remain, so the action
   **publishes to npm** — after running the full gate _in the same job_,
   because the Version PR is opened by `GITHUB_TOKEN`, so its own CI waits for
   an approval and shows no checks. We do not wait for it. That gate leaves out
   the database, browser, Windows, container and upgrade checks, so merge the
   Version PR only when every pull request in it had all its checks green.

Publishing uses **npm trusted publishing** (OIDC): there is no `NPM_TOKEN` in
this repository, and npm attaches provenance, so anyone can verify a release
was built by this workflow from this commit.

Two rules with teeth:

- **Never run `changeset publish` or `npm publish` locally.**
- **Never cancel a running release.** The concurrency group queues them
  deliberately; a cancelled publish cannot be un-published.

## Specs, and when you need one

A change gets a one-page spec at `specs/<area>/<feature>/spec.md` only when it
alters a public surface (CLI verbs, scaffold contents, MCP tools,
`build.lock.json`, response envelopes), crosses a package boundary, is
expensive to reverse, or will be built unattended by an agent. Where a spec
and the code disagree, **the code wins** and the spec is corrected in the same
commit.

## Tests

Pick the tightest tier that can express the assertion:

| Tier             | File                    | May use                             |
| ---------------- | ----------------------- | ----------------------------------- |
| unit             | `*.test.ts`             | pure functions; no fs/network/spawn |
| integration      | `*.integration.test.ts` | built artifacts, subprocesses, tmp  |
| database (gated) | `*.db.test.ts`          | real Postgres via `KSOR_DB_URL`     |

Three rules paid for with shipped defects: **assert on shipped bytes and
computed values, not behavior alone**; **the test tier must install the same
tree the artifact installs**; **a failing assertion must print the value it
actually saw**.

A regression test should fail if its fix is reverted — check that, rather than
assuming it. Tests that cannot detect their own subject have shipped here
before.

## What helps most right now

The project is pre-1.0 with the verbs still landing. High-quality issues with
minimal reproductions are more valuable than unsolicited feature PRs — much of
the mechanical implementation is performed by agents against recorded plans,
so a precise issue often ships faster than a patch.

## Security

See [`SECURITY.md`](SECURITY.md) — do not report vulnerabilities in public
issues.
