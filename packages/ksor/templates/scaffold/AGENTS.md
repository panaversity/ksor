# AGENTS.md

The working contract for this Knowledge System of Record. CLAUDE.md points
here; every coding agent reads this file first, so it holds only what applies to
every task. The long how-to pages ship inside the installed tool and match its
version. **Read the section for the job before you start it, not the whole page:**

| before you…                                                                     | in `node_modules/@panaversity/ksor/docs/`                         |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| add a summary, flashcards, quiz, slides, tabs, callout, diagram, maths or embed | `writing.md`                                                      |
| set up the agent server, or try it without a key                                | `serving.md` → "The steps", "Try it without a key"                |
| connect it to an assistant                                                      | `serving.md` → "Connecting an assistant"                          |
| explain why it said it does not know                                            | `ingesting.md` → "It says it does not know"                       |
| withdraw a document, or undo a publish                                          | `ingesting.md` → "Withdrawing a document", "Undoing a publish"    |
| put it online, or publish a public and a staff site                             | `deploying.md` → "Zero to live", "Keeping people out of the site" |
| run the agent server on Cloudflare                                              | `deploying-workers.md`                                            |
| require sign-in on the agent server                                             | `authorization.md`                                                |
| let readers sign in on the website                                              | `deploying.md` → "Sign-in on the website"                         |
| change what agents see in `system/gateways/content.ts`                          | `tool-surface.md`                                                 |
| move to a newer ksor                                                            | `upgrading.md`                                                    |

**`instance.md` still describes KSoR itself?** Run the intake interview before you
publish: its text is what every assistant is told this record is about.

No `node_modules/` yet? Run `pnpm install`.

## The two worlds

| Path          | What it is                                                                     |
| ------------- | ------------------------------------------------------------------------------ |
| `knowledge/`  | **the record** — governed markdown, the owner's world, the product             |
| `system/`     | **the system** — all code that serves the record                               |
| `instance.md` | what this SoR is authoritative for; its prose IS the MCP server's instructions |

`knowledge/` must stay readable and complete even if `system/` is deleted: the
system reads the record; the record never references the system.

`instance.md` (`format: 2`) carries a closed key set: `name` (public, in every
citation: the owner chooses it before the first publish), `title` (the display title), `description`, `language` (the default
for its documents), `toolchain`, `site`, `mcp_url`, `version`, and, once you
serve agents, `database` / `embedding` / `retrieval` / `budgets`. `pnpm check`
refuses any other key. It is read when the server or build STARTS, so restart
`pnpm dev` after changing it.

Authority lives in `.ksor/governance.yaml`: the audiences a document may name
(`public` is implicit), who may approve one, and who may take one down.
Takedowns are `.ksor/takedowns.yaml`, an append-only ledger written by
`ksor takedown`; never edit or delete a line. `.ksor/people.yaml` maps an actor
to the name a page prints (`"human:bashiraziz": Bashir Aziz`) and gives no
authority; offer to add an actor it does not know.

## Critical rules

1. **The site never contains authored content.** Knowledge goes in
   `knowledge/`, always. Never create markdown, MDX, or content pages inside
   `system/site` — the site _renders_ the record, it never _holds_ it.
2. **`knowledge/` is CommonMark `.md` only.** No `.mdx`, no `meta.json`, no
   `sidebar_position`, nothing of a framework's. A document must read cleanly in any markdown viewer.
3. **Never edit generated files** — every `index.md` under `knowledge/`,
   `build.lock.json`, `system/site/.source/`, `.next/`, `out/`,
   `system/site/.staged-knowledge/` (a build's per-audience copy of the
   record — edit `knowledge/`, or the next build erases the change),
   lockfiles by hand.

## Commands (run at the repo root)

```sh
pnpm install     # once, after cloning or scaffolding
pnpm dev         # the site, hot-reloading, at http://localhost:3000, on this computer only
pnpm build       # static site into system/site/out/
pnpm check       # the format checker
```

## Writing knowledge

- **The record says only what its source says.** A gap is an open question
  written into the document — never filled from general knowledge — and two
  sources that disagree stay two cited statements: flag the disagreement to
  the owner rather than choosing. That boundary is the product.
- Copy load-bearing values (numbers, thresholds, dates) exactly from their
  source, name the source in `sources`, and cite it from the claim with a GFM
  footnote whose label is that source's `id`. The owner decided it? They are the
  source: `resource: "human:<id> (<role>), <instant>"`.
- One document per file under `knowledge/`; the path is its identity and its
  URL — ascii lowercase, digits, hyphens; no two files differing only in case;
  never both `foo.md` and a folder `foo/`. `log.md` and `README.md` are
  reserved names.
- When you move or rename a published document, add its old address to it, so
  links and citations still lead there: `ksor.moved_from: [policies/refunds]`. Fix
  the links to it in other documents: each approved one needs approving again.
- The frontmatter `title` IS the page heading, in any language. Never repeat it
  as an `# h1`, and quote any value containing a colon.
- Images live beside the document that uses them, referenced by relative links
  that never leave `knowledge/`.
- Run `pnpm check` before handing off, and `pnpm build` when a document has
  maths, a diagram or a quiz: `check` does not read those.

### Frontmatter

The KSoR Profile of OKF. `pnpm check` and `pnpm build` refuse a violation and
say how to fix it.

- **Every document:** `type`, `title`, `description` (one sentence), `status`
  (`draft | stable | deprecated`) and `ksor.audience`. `type` is `Document`
  unless the knowledge is a `Policy`, `Procedure`, `Control`, `Standard`,
  `Definition`, `Decision Record`, `Example` or `Attested Computation`; those
  also require `sources` and `ksor.owner`.
- **`ksor.audience`** is a list — `[public]`, or audiences registered in
  `.ksor/governance.yaml`. Never omit it, infer it or change it: ask. A document may
  not link to one that some of its readers cannot read (`ksor-link-widens`).
  **Restricting a page that was public?** The old page stays online until the site is
  rebuilt and its folder replaced, not copied over. Then `pnpm refresh`.
  **Anyone who can clone the repository reads every document, whatever its
  audience: if somebody must not, use a second repository.**
- **`stable`** also carries `generated: { by, at }` and
  `ksor.approval: { by, at }` by an actor the policy authorises. `generated.at`
  dates the TEXT, and is no later than the approval: edit a stable document's
  body and `ksor build` and `ksor ingest` refuse `ksor-generated-stale` until the
  owner approves it again (`ksor approve`, below, moves both dates). A changed
  title, description or readers (`ksor.audience`) is not refused: ask first.
- **`deprecated`** carries `ksor.deprecated: { by, at }` and usually
  `ksor.superseded_by: <id>`, a stable document every reader of this one may
  read. A replaced document is deprecated, never deleted.
- **`verified`** (`[{ by, at }]`) says who checked the text and sets the trust
  tier: none → unverified, machine actors → machine-confirmed, any `human:` →
  human-reviewed. Approved and unverified is normal: approval only says it may be
  published. Unlike `ksor.approval`, the policy does not gate WHO may appear here,
  so the pull request that adds an entry is the only thing behind it. Never add a
  `human:` entry for someone who did not read it. An edit after
  the review keeps the tier, and `ksor build` names the document: have it read
  again, or remove the entry.
- **Optional:** `order` (reading position), `sources`
  (`{ id, resource, title }`), `stale_after`, `ksor.effective_from`, `language`
  (`ur`, `en`: a short code, for a document in a language other than the one in
  `instance.md`; Urdu, Arabic and Hebrew then read from right to left).
- **Actors** are `human:<id>`, `process:<id>` or `<producer>/<version>`.
  `ksor.owner` is not checked for its shape: write an actor or `team:<id>`,
  because a bare word can never deprecate the document.
- **Timestamps** are ISO 8601 instants with an offset
  (`2026-08-25T09:00:00Z`), never a bare date.
- **Keys of your own are kept, and published** with the rest. One meant for the
  team only (`editors:`) goes in `private_keys:` in `.ksor/governance.yaml`;
  never put a secret in one. `id`, `name`, `visibility`, `owner` and `sor_id` at
  the top level are refused by name.
- **A link to a heading** (`[fees](returns.md#late-fees)`) is refused when that
  page has no such heading (`ksor-link-heading-missing`). Reword a heading, and
  fix the links to it in the same change.
- **Notes to the team are not published:** `<!-- … -->` in the text and `# …` in
  the frontmatter. Anyone who can clone the repository still reads them, and
  the body of `instance.md` is sent to agents whole, notes included.

### Structuring the record

- A folder per topic. Its `index.md` is GENERATED by `ksor build`, so a folder's own
  introduction is a named document inside it, such as `overview.md`, and the
  folder sorts where its lowest-`order:` document does.
- A folder is named after the title of its `overview.md`, everywhere. Without one,
  or when that title is only "Overview", it is named after its directory
  (`ai-worker/` is "Ai worker").
- Sidebar position is the governed `order:` key: documents that declare it come
  first, ascending; the rest follow in name order.
- One order drives every surface: the sidebar, `llms.txt`, the home page's first
  link and the MCP `outline` tool.

## Approving and publishing

**A draft reaches no built surface** — not the page, the sidebar, search or
`llms.txt`. A build of drafts alone reports `0 approved and current for everyone`
and is correct. `pnpm dev` shows drafts. `KSOR_DRAFTS=show pnpm build` makes a
`noindex` review copy for people, never a way to ship.

**Approving is a person's act**: anyone `approval_authorities` names. Never approve
on their behalf to make a build look fuller. Ask, and when they say yes, write down
who said it, and what wrote the text if that was you:

```sh
pnpm exec ksor approve knowledge/policies/refunds.md --by human:<who> --generated-by <your-tool>/<version>
```

Always through the command: never type `ksor.approval` into a document. Started
in this folder, Claude Code asks the owner before it runs this, `ksor takedown`
or `ksor rollback --apply` (`.claude/settings.json`). If they refuse, stop there.

Then `pnpm exec ksor build`, then commit. **Not online yet?** Nobody else can see
what you built: say so, and offer `deploying.md` → "Zero to live". **Ask the owner before you** add an approver
to the policy, push or merge, publish to a server people use (`pnpm refresh`), or open
one to everyone.

On GitHub a pull request is also built (`Full build`), so an edit to an approved
document needs its new approval in that same pull request.

**The five starter documents publish until you replace them.** They describe KSoR,
not this organisation, and are approved by `ksor-starter/KSOR-STAMP-VERSION`, which
is not a person. Replace them first. When the last one goes, delete that actor from
`approval_authorities`: nothing the owner wrote should be approved by a tool.

`pnpm build` runs `ksor build` first: it regenerates every `index.md`, checks the
record and writes `build.lock.json`. Commit both. The site is static files in
`system/site/out/`, for any host; with sign-in on, a server that `pnpm start` runs.
`KSOR_BASE_PATH=/repo pnpm build` targets a sub-path. Plain `pnpm build` is `public`.
`KSOR_AUDIENCE=public,<audience> pnpm build` includes restricted documents, so
**that build goes behind that audience's own access control, never on a public
host**. To see a restricted page: `KSOR_AUDIENCE=public,<audience> pnpm dev`.

**What a build admits is decided when it runs.** A document whose `stale_after`
passes later stays on the site and in `llms.txt` until the next rebuild, while
the MCP server already refuses it. If this record uses `stale_after` or
`ksor.effective_from`, have the owner add the `KSOR_SITE_DEPLOY_HOOK` secret, and
`.github/workflows/publish.yml` asks the host for a rebuild every day.

## Serving to agents

The MCP server answers with citations and declines what the record does not
cover. It needs Postgres with pgvector 0.8.0 or newer and an embedding key; the
website needs neither. Once it is set up:

```sh
pnpm refresh     # publish: build, ingest what changed, collect old generations
pnpm serve       # the MCP server; it never publishes
```

- **An edit reaches the server at the next `pnpm refresh`**, which embeds only what
  changed. Once `KSOR_DB_URL` and the provider key are repository secrets,
  `publish.yml` does this after every merge to `main` and once a day.
- **`instance.md` or the floor changed?** A deployed server carries its own copy:
  build and deploy it again.
- **A bad publish?** `pnpm exec ksor rollback --instance instance.md` shows what
  serving the previous version would change; `--apply --actor human:<owner>` does
  it, once the owner says so. Then correct the record in git.
- **Only the owner can create `GEMINI_API_KEY`**, at
  [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (the free tier is
  enough). It goes in `.env`. Never print a key or commit one.
- **`.env` holds the owner's keys: never open it.** To save a value, copy
  `.env.example` to `.env` if there is none, then add a line at the end from the
  shell: `printf '\n%s\n' 'KSOR_DB_URL=…' >> .env`. The last line for a name is
  the one that counts.
- **`.mcp.json` declares two servers for you**, and the owner may delete either.
  `Neon` creates the database, and can create and delete projects in the whole
  Neon ACCOUNT, so show your plan first. `agentfactory-system-of-record` is
  Panaversity's example record, not this project's.
- **Never open the server by accident.** `KSOR_AUTH=disabled-local` is for this
  machine only. `KSOR_AUTH=disabled-public` serves the whole record to anyone who
  can reach the port: it is the owner's decision, never a way to make a
  deployment start.
- **Never write a `vector_floor` you did not measure** with
  `pnpm exec ksor calibrate --instance instance.md`, and never copy one from
  another record.
- `system/gateways/content.ts` decides what agents see: ~4,532 tokens of tool
  definitions, always resident. Its `FLOOR` text must stay; the server refuses
  to start without it.

## Withdrawing a document

Wrong, or nobody may read it: a takedown. Replaced by a newer one: `deprecated`.

```sh
pnpm exec ksor takedown --instance instance.md --actor human:<who> <stable-id> --reason "legal request 2026-08"
```

The stable id is `knowledge/<path-without-.md>`. The MCP server stops serving it
at once; **the site stops at its next build**, so merge the ledger entry, rebuild,
replace the site's folder, and `pnpm refresh`. `--actor` is the person who decided, named in
`takedown_authorities`; never guess one. No database yet: add `--file-only`.
`--scope subtree` withdraws a folder and everything ever added beneath it.

## Skills

- `.agents/skills/intake-interview/` — first run: interview the owner and
  write `instance.md` together.
- `.agents/skills/add-sources/` — turn what the owner has into governed
  knowledge: a document, a page, notes, or what they tell you that nobody
  wrote down. Converts files with a verified extraction, interviews a person
  for the rest, and ends with the owner's approval.
- `.agents/skills/format-checker/` — the rules above, as a program;
  `pnpm check` runs it and its errors explain how to fix themselves.

## Customizing the site

You own `system/site/` outright — these are the seams, cheapest first:

- **Display title** — `instance.md`'s `title:` key. Headline, navbar, and
  browser title follow on restart.
- **Accent color** — the one brand pair in `system/site/app/global.css`
  (`--primary` and `--primary-foreground`, light and dark); everything
  accented follows.
- **Logo and favicon** — replace `system/site/app/icon.png`, which is
  both.
- **Components** — the site is a shadcn/ui project (`system/site/components.json`),
  so `pnpm dlx shadcn@latest add <name> -c system/site` writes one into
  `system/site/components/ui/`, in the site's colours. Look there first: badge,
  button, card, dropdown-menu, progress and separator are in use. A new one can add
  a package: commit `package.json` and the lockfile with it.

<!-- ksor:pm pnpm -->

- **A package for the site** — `pnpm -C system/site add <name>`, from the project folder.

<!-- /ksor:pm -->
<!-- ksor:pm npm -->

- **A package for the site** — `npm install -w system/site <name>`, from the project
  folder. `--prefix`, as the scripts use it, writes a second lockfile.

<!-- /ksor:pm -->
<!-- ksor:pm bun -->

- **A package for the site** — `bun add --cwd system/site <name>`, from the project folder.

<!-- /ksor:pm -->

- **Anything deeper** — edit the site like the Next.js app it is; critical
  rule 1 still holds. The whole shell is replaceable behind a five-clause contract:
  render the record, `llms.txt`, per-page md artifacts, browser smoke, and no
  authored content.

## What this project owns

Everything. `ksor init` wrote it (the version is in `instance.md`).
