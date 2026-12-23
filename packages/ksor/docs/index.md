---
title: ksor documentation
status: draft
---

# ksor documentation

These docs ship inside the npm package (`node_modules/@panaversity/ksor/docs/`)
so that coding agents read documentation matching the **installed** version
instead of their training memory. The corpus grows with each implemented verb.

| you want to…                             | open                                                    |
| ---------------------------------------- | ------------------------------------------------------- |
| go from an empty folder to a live record | [deploying.md](./deploying.md#zero-to-live)             |
| put both on a Linux machine of your own  | [deploying.md](./deploying.md#your-own-server)          |
| see the agent server work, with no key   | [serving.md](./serving.md#try-it-without-a-key)         |
| connect an assistant                     | [serving.md](./serving.md#connecting-an-assistant)      |
| find out why it said it does not know    | [ingesting.md](./ingesting.md#it-says-it-does-not-know) |

## What exists in this build

- **`ksor init <name>` works.** One command emits a complete governed
  project: the record (`knowledge/`, plain Markdown), a working
  documentation site (`system/site/`, Next.js + Fumadocs — static export,
  hot reload, static search, `llms.txt`), the agent kit (`AGENTS.md`,
  a `CLAUDE.md` pointer, skills under `.agents/skills/` with byte-identical
  `.claude/skills/` copies), adopter CI, and a dependency-free format
  checker (`pnpm check`). `ksor init .` scaffolds into an empty directory
  whose name passes the project-name grammar. Everything emitted belongs to
  the adopter (templates are MIT-0). The scaffold is emitted for the package
  manager that ran init — `npx …` yields an npm project, `bunx …` a bun one,
  `pnpm dlx …` (or a bare `ksor`) the pnpm shape — so the commands below use
  the pnpm spelling and your own scaffold's README speaks your manager.
- Inside a scaffolded project, `pnpm install && pnpm dev` serves the record
  at `http://localhost:3000`; `pnpm build` writes a fully static export to
  `system/site/out/`, or, with [sign-in](./deploying.md#sign-in-on-the-website)
  on, a site that `pnpm start` runs. `KSOR_BASE_PATH=/repo pnpm build` targets sub-path
  hosting.
- `ksor serve` runs the MCP server over a built record — the climbed rung,
  needing Postgres and a provider key — alongside the write plane that keeps
  the record current: `ksor schema` (provision or migrate the database),
  `ksor grant` (authorize a tenant for ingest), `ksor ingest` (build and publish
  a generation), `ksor takedown` (withdraw a document from EVERY
  surface — the committed ledger first, the denylist row second, so a record
  with no database can withdraw one), `ksor calibrate` (measure the
  abstention floor), `ksor gc` (reap retired generations, and reader history past
  its retention) and `ksor rollback` (serve the previous generation again). `ksor build`
  (check the record, generate its indexes, write `build.lock.json`),
  `ksor approve` (write a named actor's approval into a document) and
  `ksor migrate` (bring a project made by an older ksor up to this one — a diff
  first, `--write` to apply) need no database. Only `ksor dev` remains designed, not implemented: it prints an
  honest notice and exits `2`.
  - **[writing.md](./writing.md)** — what a document can hold beyond prose:
    summaries, flashcards, quizzes, slides, tabs, callouts, diagrams, tables,
    maths and embeds, what each frontmatter key does on the page, and how to make
    approval hold on GitHub.
  - **[serving.md](./serving.md)** — standing the MCP server up for the first
    time: the database, the key, the commands, the abstention gate, and
    connecting an assistant to it.
  - **[tool-surface.md](./tool-surface.md)** — shaping what agents see.
    `system/gateways/content.ts` is emitted, adopter-owned and deletable; it
    decides tool names, what the record says it covers, and how much of the
    caller's context an answer costs. Includes the measurements.
  - **[building.md](./building.md)** — `ksor build`, and `--bundles`: one OKF
    bundle per viewer under `.ksor/out/bundles/`, holding only what that
    viewer's assistants are given, for handing the record to another
    system with no ksor in the loop. Includes how the lock records each one.
  - **[deploying.md](./deploying.md)** — getting both surfaces onto a host, as one
    numbered list, then each part in detail: which host, the container, Vercel,
    any static host, the settings, keeping people out, and checking that it works.
  - **[deploying-workers.md](./deploying-workers.md)** — the MCP door on
    Cloudflare Workers instead of a container: opt-in, with what it costs.
  - **[ingesting.md](./ingesting.md)** — publishing the record and keeping it
    current. Serving does not publish, so a first deploy with no ingest serves
    an empty record; this is the page that explains why, where ingest belongs
    (never inside the container), how to undo a publish, how to publish without
    GitHub, how the abstention gate gets turned on, how to withdraw a document,
    and what to check when it says it does not know.
  - **[upgrading.md](./upgrading.md)** — moving an existing record onto a newer
    ksor. `ksor migrate` offers a diff and changes nothing without `--write`;
    `--write-site` is the one flag to remember, because it is the only path by
    which a dependency bump reaches a project already scaffolded. It updates the
    files you never changed, and names those it leaves to you.
  - **[authorization.md](./authorization.md)** — putting the record behind an
    authorization server, with worked recipes for four of them — two self-hosted,
    one hosted, one an organisation's own — executed rather than written. `ksor serve` refuses to boot unauthenticated on a public bind,
    so this is the last step of a deployment, not an optional hardening pass.
- Exit codes are a contract: `1` refused (first stderr line is a stable
  slug such as `error: bad-name`, followed by a remedy; the last line may say how
  `ksor` is typed in this project), `2` designed but
  not implemented, `3` the environment cannot run ksor
  (`error: unsupported-platform`, `error: broken-install`,
  `error: environment`, and for the served record: `error: ksor-dsn-missing`,
  `error: ksor-dsn-invalid`, `error: ksor-database-unreachable`,
  `error: ksor-database-missing`, `error: ksor-provider-key-missing`,
  `error: ksor-provider-key-rejected`, `error: ksor-embedding-failed`,
  `error: ksor-takedown-dsn-missing`).
- The package root exports the CLI contract: `exitCodes`, `verbs`, and
  `resolveCommand`.

## For the agent operating a scaffolded project

Read the scaffold's own `AGENTS.md` first — it is the working contract.
Knowledge lives in `knowledge/` and never inside the site. A document is an
OKF concept in the KSoR Profile: `type`, `title`, `description`, `status`
(`draft | stable | deprecated`) and `ksor.audience` are required, and a
`stable` one additionally carries `generated` and a `ksor.approval` by an
actor the Governance Policy authorises. That approval covers the text, the title, the
description and who may read the page: after a change to one of them the document needs a
new one, unless fewer people may read it (`writing.md`, "What an approval covers"). Keys the profile does not know are
PRESERVED rather than refused; the pre-profile ones (`visibility`, `owner`,
`provenance`, `effective`, `superseded`, `sor_id`) are refused by name, each
naming its replacement. `pnpm check` explains any violation and how to fix it.
Reading order is the governed `order:` frontmatter key — never `meta.json` or
`sidebar_position` — and it drives every surface: the sidebar, `llms.txt`, and
the MCP `outline` tool.

Audience is a LIST, matched by overlap. `.ksor/governance.yaml` registers the
audiences; each concept lists the ones it is for; a build names its viewer as a
comma list that must include `public`
(`KSOR_AUDIENCE=public,internal pnpm build`) and stages only the concepts whose
list overlaps it. It is publication, not authorship: anyone who can clone reads
everything.

A document's frontmatter is published whole, your own keys included. To keep
one of yours for the team, name it in `.ksor/governance.yaml`:

```yaml
private_keys: [editors, review_notes]
```

The site, the bundles and the MCP server then carry the document without that
key, with a comment saying it was withheld. It must be a key of your own: what
the record says about status, sources and approval is always published. The key
is still readable by anyone who can clone the repository, and a generation
ingested before you named it keeps the value until `ksor gc` removes it.

Editors' notes are never published: `<!-- … -->` and an unused `[//]: # (…)` in
the text, and `# …` in the frontmatter. The site, the bundles and the MCP server
carry an empty mark, such as `<!-- -->`, where a note was in the text. Comments
inside code samples are kept, since the page shows them. Anyone who can clone
still reads every note. The body of `instance.md` is different: it is the MCP
server's instructions, and it is sent as you wrote it.

The site shell
at `system/site/` is replaceable behind a five-clause surface contract — the
shell is a slot, and the contract (render the record, `llms.txt`, per-page md
artifacts, browser smoke, no authored content) is what a replacement must meet.

## Where truth lives

- [`docs/status.md`](https://github.com/panaversity/ksor/blob/main/docs/status.md)
  in the repository is authoritative for implemented functionality.
- The repository [`README`](https://github.com/panaversity/ksor#readme) is the
  concept document, not a capability claim.
