---
title: Deploying
status: draft
---

# Deploying a Knowledge System of Record

## Which host

Start from what you need. Moving later is a redeploy: the record, the database
and the agent server's image name no host.

| you need                                      | website             | agent server                                 | database                     |
| --------------------------------------------- | ------------------- | -------------------------------------------- | ---------------------------- |
| only a website                                | any static host     | none                                         | none                         |
| both, with the least to set up                | Vercel              | Vercel, from the same import                 | a managed one, such as Neon  |
| both, and your stack is already on Cloudflare | any static host     | [a Worker](./deploying-workers.md)           | the same, through Hyperdrive |
| everything on infrastructure you control      | your own web server | the container, on any runtime that takes one | your own, with pgvector      |

- **Start with the website alone** if you are not sure. It needs no database,
  key or sign-in, and the agent server can be added to the same record later.
- **The container is the default agent server** and the one tested on every
  change. The Worker serves the same answers with nothing to keep running, but
  it is newer and is not yet tested on every change.
- **Put the agent server near its database.** A question makes several trips to
  it, so distance costs more than the choice of host.
- **Decide who may ask before you choose.** Everything the website publishes is
  readable by whoever can reach the host, so a private record needs a host that
  controls access ([Keeping people out of the site](#keeping-people-out-of-the-site)).
  The agent server needs a sign-in service, or a stated decision to be open
  ([authorization.md](./authorization.md)).

Then make publishing automatic: the scaffold's
[publishing job](./ingesting.md#publishing-automatically) updates the agent
server after each merge.

## Before you start

Commands on this page use the pnpm spelling (`pnpm build`, `pnpm serve`).
Since 0.0.36, `ksor init` emits the scaffold for the manager that ran it —
npm and bun included — and your scaffold's own README speaks that manager;
translate accordingly (`npm run build`, `bun run build`).

Four things must exist, and the order matters. Nothing below works without them,
and three of the four are outside this page.

|     | what                                                 | where                                                                                    |
| --- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | **A Postgres with pgvector** — a managed one is fine | your provider; `CREATE EXTENSION vector;`                                                |
| 2   | **A provider key** for embeddings — `GEMINI_API_KEY` | [aistudio.google.com](https://aistudio.google.com/apikey) — free tier is enough to start |
| 3   | **The schema applied, and ingest authorized**        | `pnpm provision` (runs `ksor schema` + `ksor grant`)                                     |
| 4   | **A published generation**                           | `pnpm refresh` (runs `ksor ingest --flip`)                                               |

Steps 3 and 4 are [ingesting.md](./ingesting.md), and **they come before your
first deploy, not after**. A door with no published generation boots healthy and
serves an empty record — the single most common "it deployed but does not work".

The whole sequence, end to end:

```
provision the database  →  ksor schema  →  ksor grant  →  ksor ingest --flip
       →  set environment variables  →  deploy  →  verify  →  calibrate
```

Calibration is last on purpose: it measures the corpus, so the corpus has to be
in there first. Until you run it, `/health` will report `abstain OFF` and the
record will answer out-of-corpus questions instead of declining — honest, and
not what most people want to ship.

---

A KSoR publishes two surfaces from one record, and they deploy differently
because they are different things:

| surface      | what it is                                       | how it deploys                         |
| ------------ | ------------------------------------------------ | -------------------------------------- |
| **the site** | a fully static export — HTML, `llms.txt`, search | upload a folder to any static host     |
| **the door** | the MCP server, a live process reading Postgres  | run a container that listens on a port |

With [sign-in](#sign-in-on-the-website) turned on, the site is a Node.js server
instead of a folder. That section says what is different.

`ksor init` emits everything both need: `Dockerfile` and `.dockerignore` for the
door, and a `vercel.json` that puts the two behind one domain. This page is the
walkthrough, executed rather than described.

**Publishing is a third thing, and it is not on this page's critical path.**
Neither surface ingests. The door serves whatever generation is already active
in the database, and the site renders `knowledge/` from the repository. Getting
content INTO the database is [ingesting.md](./ingesting.md), and it is a deploy
step you run, never something a booting container does.

## The shape

```
                     ┌───────────────────────────────┐
   a reader  ────────▶  /            the site        │  static files
                     │  /docs/…                      │
                     ├───────────────────────────────┤
   an agent  ────────▶  /mcp         the door        │  container ──▶ Postgres
                     │  /health /ready               │
                     │  /.well-known/oauth-…         │
                     └───────────────────────────────┘
```

One domain, two services. An agent that finds `https://your-host/mcp` and a
person who opens `https://your-host/` are reading the same record.

## The container is the portable artifact

The emitted `Dockerfile` names no host. It installs the pinned
`@panaversity/ksor` from your `package.json`, honours `$PORT`, and runs
`ksor serve`:

```sh
docker build -t my-record .
docker run --rm -p 8080:80 --env-file .env \
  -e KSOR_AUTH=disabled-public my-record
```

Two things about that command, both of which bite:

- **The image listens on 80**, which is why the mapping is `8080:80`. If your
  `.env` sets `PORT`, change the right-hand side to match.
- **`KSOR_AUTH=disabled-public` is required, even locally.** A container gets
  `$PORT` and therefore binds `0.0.0.0` — a public bind — and the
  `disabled-local` a scaffolded `.env` carries refuses there by design. Your
  laptop is not the exception. Pass it with `-e` rather than editing `.env`, so
  a plain `ksor serve` outside the container keeps its loopback posture; `-e`
  overrides `--env-file`. A real deployment sets it — or the SSO variables — in
  the host's environment, since `.dockerignore` keeps `.env` out of the image.

That runs on Cloud Run, Fly, Render, ECS, Kubernetes, or a VPS with no changes.
`vercel.json` **points at this same file** rather than replacing it, which is
what keeps the host a choice — the artifact is yours, and moving it is a
redeploy, not a rewrite.

What the image deliberately does NOT contain (see `.dockerignore`):

- **`.env`** — configuration arrives from the environment at run time. A DSN
  baked into a layer is published to anyone who can pull the image.
- **`knowledge/`** — the door reads Postgres. Copying the corpus in would
  suggest the container reads it, and it never does.
- **`system/`** — that is the other surface, built and hosted separately.

## Deploying both surfaces to Vercel

> **Importing from the Vercel dashboard: clear the Root Directory first.**
> Vercel auto-detects a root directory by looking for a framework, finds the
> Next app, and fills the field with **`system/site`**. The build then reads
> `system/site/vercel.json`, which does not exist, and fails with:
>
> ```
> Error: Project framework is set to "services", but no services are declared.
> ```
>
> The services ARE declared — in `vercel.json` at the repository root, which is
> the only place they can be, because one of them builds the site and the other
> builds a container from the root `Dockerfile`. The import screen even lists
> both, because that step reads the root file; the BUILD step uses the Root
> Directory override instead.
>
> **Set Root Directory to the repository root (`./`) and redeploy.** Nothing in
> the record changes. Found by an adopter on 2026-08-26, and it will happen on
> every dashboard import until Vercel's detection changes — the layout that
> triggers it, code under `system/`, is decision 8 and is not moving.
>
> ---
>
> **The emitted `vercel.json` is verified working on the Git path.** Measured on
> two live Git-linked projects, 2026-08-27: both built the `services` block's
> `site` and `door`, and both serve — `/` 200, `/llms.txt` 200, and `/mcp` 405,
> which is the door answering "Method Not Allowed" to a GET rather than a static
> 404, and is how you tell the door is routed at all.
>
> **Set the Framework Preset to `Services` on the import screen.** Vercel's own
> guide states it as one of two necessary conditions:
>
> > "A project builds as services only when two conditions are both true: the
> > project's framework is set to Services, and `vercel.json` contains a
> > `services` key. If either is missing, Vercel falls back to its default
> > framework detection and ignores your services configuration."
> > — [vercel.com/kb/guide/vercel-services](https://vercel.com/kb/guide/vercel-services)
>
> That is the silent-404 shape exactly: preset `Other` → fallback detection →
> nothing detected → an empty output that deploys, reports Ready and takes the
> alias. And no file in your repository can set it for you: `framework` is not
> a valid top-level key while `services` is present, so this is a project
> setting or nothing.
>
> **One measurement here disagrees with that guide, and is recorded rather than
> reconciled.** On 2026-08-27 two projects were read back from the Vercel API,
> one reading preset `Services` and one reading `Other`, and BOTH built the
> `services` block and served:
>
> | project's preset | `services` block built | serves                                 |
> | ---------------- | ---------------------- | -------------------------------------- |
> | `Services`       | `site` + `door`        | `/` 200 · `/llms.txt` 200 · `/mcp` 405 |
> | `Other`          | `site` + `door`        | `/` 200 · `/llms.txt` 200 · `/mcp` 405 |
>
> Both facts are real and they cannot both be the whole rule. Possible readings
> — the API's `framework` field being derived rather than the project setting,
> or Beta behaviour changing between the guide's 2026-08-12 revision and that
> measurement — are unverified, and guessing between them is what produced the
> earlier version of this page, which told you the preset was RULED OUT and so
> steered you away from the one step the vendor calls required. Set the preset.
>
> **One failure has been seen that none of this explains.** On a 205-document
> record (2026-08-26, issue #197) the install ran, `ksor build` ran, every route
> prerendered — and Vercel collected nothing. The deployment reported **Ready**,
> took the production alias, and served `404: NOT_FOUND` at every path,
> `llms.txt` included. The only signal anywhere was one build-log line:
>
> ```
> WARNING! Build output contains no "functions" or "static" directory;
> the build may not have produced any deployable output.
> ```
>
> **Its cause is not established**, and that is written here rather than guessed
> at, because a wrong cause costs the reader the evening the right one would
> have saved. What is ruled out: the preset (above), and the project's own
> `outputDirectory` / `buildCommand` / `installCommand` — patching all three,
> confirming they read back, and taking a fresh Git-sourced production
> deployment (not a redeploy, which reuses the original settings snapshot)
> produced the same warning and the same 404.
>
> If you hit it, the one thing worth checking is the **Root Directory** above,
> because it is the one mechanism known to make a build read a `vercel.json`
> that is not there — though it normally fails LOUDLY, so it would be a
> different shape of the same cause rather than a match. Then please add what
> you saw to issue #197, with the deployment's `services` array from the API if
> you can: empty means the block genuinely was not read, populated moves the
> search elsewhere.
>
> **The fallback, if you need to ship before that is answered:** replace the
> `services` block with the classic top-level keys.
>
> ```json
> {
>   "$schema": "https://openapi.vercel.sh/vercel.json",
>   "installCommand": "pnpm install --no-frozen-lockfile",
>   "buildCommand": "pnpm build",
>   "outputDirectory": "system/site/out"
> }
> ```
>
> Verified live on the same repository and machine: root `200`, `llms.txt` with
> every entry, deep pages `200`, `source_commit` stamped.
>
> **It moves the door off your domain, and two values have to move with it.**
> The classic keys cannot express two services — which is the whole reason the
> emitted file uses `services` — so dropping the block also drops the rewrites
> for `/mcp`, `/health`, `/ready` and `/.well-known/oauth-protected-resource`.
> The door is then deployed separately from the same `Dockerfile`, on its own
> hostname, and `KSOR_MCP_RESOURCE_URL` plus the API Identifier registered with
> your SSO provider must both name that new origin, character for character —
> see [Authorization](./authorization.md), where a mismatch there is the failure
> that costs an afternoon.
>
> This is `buildCommand: "pnpm build"`, so it is still the DEFAULT posture of
> decision 29 — the host regenerates the lock on every deploy. The stricter one,
> where the shipped `build_id` is a reviewed one, is a different command and is
> [below](#the-site-build-runs-ksor-build-first).
>
> **Prefer the Git connection over `vercel deploy` while you work this out.** A
> CLI upload excludes `.git`, so `ksor build` cannot resolve a commit and every
> deploy publishes a record whose `build.lock.json` carries
> `"source_commit": null` — on a product whose claim is governed provenance.
> `build.lock.json` never spells it `unspecified`: that word is what the build
> prints, on **stdout** with the rest of its summary, so a step that inspects
> only stderr sees nothing at all. (`ksor ingest` is the other way round — a
> generation stores the literal string `unspecified` in `ingestion_runs`.) The
> Git path is the one that keeps the commit.

The emitted `vercel.json` declares both services and routes between them:

```json
{
  "services": {
    "site": { "root": ".", "buildCommand": "pnpm build", "outputDirectory": "system/site/out" },
    "door": { "root": ".", "runtime": "container", "entrypoint": "Dockerfile" }
  },
  "rewrites": [
    { "source": "/mcp", "destination": { "service": "door" } },
    { "source": "/mcp/(.*)", "destination": { "service": "door" } },
    { "source": "/.well-known/oauth-protected-resource(.*)", "destination": { "service": "door" } },
    { "source": "/health", "destination": { "service": "door" } },
    { "source": "/ready", "destination": { "service": "door" } },
    { "source": "/(.*)", "destination": { "service": "site" } }
  ]
}
```

Deploy from the repository **root**, never from `system/site/`:

```sh
vercel deploy --prod
```

Two things about this file are worth knowing before you edit it.

**The catch-all must stay last.** Rewrites match in order, so a `/(.*)` rule
moved above the door's routes silently sends `POST /mcp` to the static site,
where it becomes a 404 and reads like the door is down.

**Do not add a project-level `trailingSlash`.** The site's own Next config
already sets it and exports `index.html` directories, so it buys nothing — and
at the project level it applies to the door too, where it redirects `POST /mcp`
to `/mcp/` with a 308. Found exactly that way: every door route 308ed until the
setting came out.

## Configuration

Three tiers, because listing them as one table reads as "set all of these or you
are doing it wrong" — and only the first tier is true.

### Required — the door will not boot without these

| variable                                  | why                                                  |
| ----------------------------------------- | ---------------------------------------------------- |
| `KSOR_DB_URL`                             | the record's Postgres store                          |
| the provider key                          | embeds the incoming query, so retrieval works at all |
| `KSOR_AUTH`, **or** a configured SSO door | see below                                            |

The provider key is whichever variable `embedding.provider` in `instance.md`
names — `GEMINI_API_KEY` for `gemini` (the default), `OPENAI_API_KEY` for
`openai`. A record reads exactly one, and the boot refusal names the one it
wanted: `embedding provider "openai" needs an API key and none was supplied —
set OPENAI_API_KEY`.

`KSOR_AUTH` takes one of two values, and the value IS the decision:

```sh
KSOR_AUTH=disabled-local    # no auth, loopback only — a public bind REFUSES
KSOR_AUTH=disabled-public   # no auth, and served to anyone who can reach the port
```

`KSOR_AUTH` has no "on" value. Auth is on when the SSO door is configured and
`KSOR_AUTH` is **absent**; setting it to either value turns auth off. If you
move from a disabled posture to a real provider, deleting the variable is part
of the change.

**A container sets `$PORT`, so the door binds `0.0.0.0` — a public bind.**
`disabled-local` refuses there, deliberately: copying a dev `.env` into a hosting
dashboard must not quietly open your record to the internet. `disabled-public` is
correct for a genuinely public record or one behind your own gateway; it is not a
way to make a deploy go green.

The alternative is a real authorization server — `KSOR_SSO_URL`,
`KSOR_MCP_RESOURCE_URL`, `KSOR_JWT_ALLOWED_AUDIENCES`, with worked recipes for
four of them in [authorization.md](./authorization.md).

### Set this on any container host

| variable             | why                                      |
| -------------------- | ---------------------------------------- |
| `KSOR_SNAPSHOT_KEYS` | `kid=secret`, identical on every replica |

Unset mints an **ephemeral per-process key**. A `search` hands back a snapshot
token pinning the generation it answered from; `read` honours that pin so a
conversation stays on one version of the record. With a per-process key, a token
minted by one instance is unverifiable by the next — so `read` silently drops to
the ACTIVE generation and reports `refreshed (invalid)`.

It fails **soft**, so nothing errors and nothing logs. The only symptom is an
agent reading a generation it did not search, seen as roughly one read in three
coming back unpinned. Generate one with `openssl rand -hex 32`:

```sh
KSOR_SNAPSHOT_KEYS="k1=$(openssl rand -hex 32)"
```

`k1` is a label, not a secret — it appears in the token as `key_id` so you can
rotate later. Rotation is comma-separated, newest first, keeping the old key
until outstanding tokens age out (30 minutes):

```sh
KSOR_SNAPSHOT_KEYS="k2=<new secret>,k1=<old secret>"
```

The secret is used as literal text, never hex-decoded, and must be
byte-identical across every instance of one deployment. Set it once and leave it
alone: rotating invalidates every outstanding pin, and a compromised snapshot key
cannot read a withdrawn document, cross an audience boundary, or authenticate
anything.

The boot report now says so out loud when it matters:

```
snapshot EPHEMERAL key — generation pins will NOT survive a restart or a
         second instance; set KSOR_SNAPSHOT_KEYS to a value shared by every replica
```

### Set these once auth is ON

| variable                       | why                                              |
| ------------------------------ | ------------------------------------------------ |
| `KSOR_ALLOWED_HOSTS`           | Host allow-list — DNS-rebind defence             |
| `KSOR_ALLOWED_ORIGINS`         | browser Origin allow-list, and CORS for it       |
| `KSOR_SSO_ISSUER`              | one more check per token, for one variable       |
| `KSOR_READER_LIMIT_PER_MINUTE` | how many requests each signed-in reader may send |

Unset, Host validation is simply off on a public bind — permissive, not refusing,
so it is never the reason a deploy fails. It earns its place when auth is on:
rebinding is worth an attacker's effort only when it reaches something they could
not reach directly. With `KSOR_AUTH=disabled-public` the record is already served
to anyone who types the URL, so there is nothing for rebinding to steal.

**Set `KSOR_READER_LIMIT_PER_MINUTE` before you open a record to the public.**
Each search costs an embedding call on your key, and without a limit one reader
can make as many as they like. `KSOR_READER_LIMIT_PER_MINUTE=60` lets each person
send 60 at once and then one a second; past that the door answers `429` with a
`retry-after` header, before it does any work. It counts the verified person,
not their address, because assistants call from shared addresses.

- **Each running instance counts for itself**, so three replicas allow up to
  three times the number. Set a spending limit with your embedding provider too:
  that is the one that cannot be exceeded.
- **A program with one identity is one reader.** If a service signs in once and
  asks for many people, the limit covers all of them together. Leave it unset, or
  set it high enough for that service.
- It has no effect with `KSOR_AUTH=disabled-public`: nobody is identified. Limit
  by address at your host or proxy there.

**`KSOR_ALLOWED_ORIGINS` is also what lets a browser-based MCP client in.** A
coding agent or a hosted assistant calls the door from a server and sends no
`Origin`, so none of this touches it. A client running in a web page is
different: the browser refuses to show it any reply unless the door grants that
page's origin. The door grants exactly the origins you list here, comma-separated
— `https://app.example.com`, scheme and port included — and only on `/mcp` and
the sign-in metadata document. It answers the browser's preflight, and it exposes
the `WWW-Authenticate` header, without which a page cannot read where to sign in.

Unset, the door sends no CORS headers at all, as before: a page gets nothing.
There is no wildcard, deliberately. A grant to every origin would let any page a
signed-in reader happens to open ask this record questions through their
browser, so the list is always one you wrote.

### The site build runs `ksor build` first

`pnpm build` is `ksor build` followed by the site build. `ksor build` needs no
database: it regenerates every `index.md`, runs the record checker, and writes
`build.lock.json` — commit it — which every machine artefact stamps. A refusal
stops the build before a byte is written; `--strict` also refuses an
uncommitted input. One refusal reads git: a `stable` document whose body
changed while its `generated.at` did not ADVANCE — left alone, or moved
backward — is `ksor-generated-stale`, compared against every committed version
of the file, so when you edit a published document, move the stamp forward and
re-approve. A checkout without history cannot
read those versions; the build then prints `change-control: not checked` (or,
on a shallow clone, how many versions it did read) beside the `source:` line
instead of passing quietly. Takedowns reach the site through the committed ledger
(`.ksor/takedowns.yaml`), which is a file in the repository — so the site build
needs no `KSOR_DB_URL` at all.

That is the design working. A takedown reaches the door instantly (it is a row)
and reaches the site at its next build (it reads the ledger), so the act that
withdraws a document is the same merged commit on both surfaces. Merge the
ledger entry, rebuild, redeploy.

**Your deploy runs it too, and that is deliberate.** `vercel.json` builds with
`pnpm build`, so the host regenerates the indexes and the lock before building
the site. The consequence is worth knowing in both directions: you can deploy
without ever having run `ksor build` yourself — the record checker still runs
there, so a record that breaks the profile still fails the deploy — but the
`build.lock.json` in your repository is not necessarily the one that shipped.
The `build_id` that DID ship is stamped into the deployed `llms.txt`.

If you want the stricter property — the deployed build_id is one a human
reviewed in a pull request — build the site alone instead:

```json
"buildCommand": "pnpm -C system/site build"
```

The site refuses `ksor-lock-missing` or `ksor-lock-stale` when the committed
lock does not describe the tree, so a deploy then fails until someone runs
`ksor build` and commits the result. That is your file to change; ksor does not
choose it for you.

## Keeping people out of the site

The door has auth ([authorization.md](./authorization.md)). The **site** has none,
with sign-in on or off — and the way to protect it is not to add code, it is to put
something in front of it.

Three requirements, three different answers. Pick the row you actually have.

### "Everyone must sign in before reading anything"

**Put a gate in front of the origin.** Nothing in ksor changes, and it protects
every byte — HTML, `llms.txt`, images, the search index — because the request
never reaches the files.

| host          | what to turn on                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Vercel        | Deployment Protection (password, or SSO on paid plans)                                               |
| Cloudflare    | Cloudflare Access in front of the deployment                                                         |
| anything else | an authenticating reverse proxy — nginx with `auth_request`, oauth2-proxy, Caddy with `forward_auth` |

This is the strongest gate available to the site, and the only one that
holds against `curl`. It is coarse — whole deployment, all or nothing — which is
exactly right when the answer is "this record is internal".

**[Sign-in on the website](#sign-in-on-the-website) is not an alternative to
this.** It shows a name and protects nothing.

### "Some documents are restricted, most are not"

**Build per audience.** `KSOR_AUDIENCE=public,internal pnpm build` stages only
what that viewer may see, so the concepts it may not are **never written into
the artifact** — enforcement by absence, which is the only kind a static host
can honour. Publish the public artifact openly and the wider one behind the
gate above.

The value is a comma list of registered audiences and it must include `public`
— a bare `KSOR_AUDIENCE=internal` is refused (`ksor-viewer-omits-public`),
because every reader of a restricted build is also a reader of the open one and
a build for the restricted audience alone would silently drop every public
concept. A concept is staged when its `ksor.audience` list overlaps the
viewer's; there is no ordering between audiences to be narrower or wider than.

Plain `pnpm build` is `[public]`, so the safe thing is the default.

### "Different readers see different documents, decided per request"

Two supported answers, and a third that is yours.

**Run a door per audience.** The door does NOT decide per request: it serves
ONE viewer list, read from `KSOR_AUDIENCE` once at boot
(`content-gateway/src/compose.ts`) and validated against the policy before it
widens past `public`. Every caller holding a valid token for that door gets the
same view of the record — `docs/authorization.md` says so plainly, and
per-request visibility filtering is named out of scope in
`specs/ksor/serve/spec.md`. So the answer is one process per viewer list, each
with its own `KSOR_AUDIENCE`, behind whatever routing already decides who
reaches which URL.

What the door gives that a static site cannot is the **audit**, not the
authorization: every read writes a `retrieval_log` row naming the verified
caller, so "who read what" is answerable afterwards, for as long as
[you keep it](./ingesting.md#how-long-reader-history-is-kept). That is worth having, and
it is a different thing from "were they allowed to", which is still decided by
which door they can reach.

**Or split the record.** Content needing per-person confidentiality inside one
tier is usually content that belongs in its own record, with its own gate. That
is what the audience model and the second-record design anticipate.

**Or fork the site — you already own it.** `system/site` is yours outright
(decision 4). Nothing stops you running it as a server and filtering per request
in your own repository. ksor's contract is unaffected; this is a
directory you own, changed the way you want it.

What you take on if you do:

> ksor's guarantee is **enforcement by absence** — a restricted document is
> never written into the artifact, and a conformance suite asserts that against
> a positive control that proves the check is not blind. A request-time filter
> is a **different** guarantee, and it becomes yours to test, because those
> suites will no longer be testing it for you. A filter that is bypassed serves
> the document; an absent file cannot be.

That is the whole trade. It is a reasonable thing to do with your eyes open, and
a bad thing to drift into because a login button suggested it.

### What does NOT work

**Hiding rendered content behind a signed-in check in the browser.** If the page
was built with the content in it, the content is in the response before any
JavaScript runs — `curl` and every crawler see it. A component that blurs or
collapses it is presenting, not protecting. If you build one, say so in its own
comment, or the next reader will take it for a gate.

## Sign-in on the website

The site can let readers sign in with your own provider and show their name in
the navbar. It is off until you turn it on.

**It makes no page private.** Every published page stays open to anyone who has
its address. To keep people out, use one of the answers above; sign-in is not a
step toward them.

**It needs a server.** With sign-in off, the site is files that any static host
can serve. With it on, the site is a Node.js server you run, patch and pay for.
GitHub Pages, S3 and plain nginx cannot offer it.

### Turning it on

1. Set `site.url` in `instance.md` to the address your readers open.
2. At your provider, register a **web application** with these two addresses,
   written exactly like this. The build prints them for you.

   | What the provider calls it          | Value                                         |
   | ----------------------------------- | --------------------------------------------- |
   | callback, or redirect URI           | `https://your-site.example.com/auth/callback` |
   | logout, or post-logout redirect URI | `https://your-site.example.com/`              |

3. Set these in the project's `.env`, or in your host's environment:

   ```sh
   KSOR_SITE_CLIENT_ID=your-client-id
   KSOR_SITE_CLIENT_SECRET=your-client-secret
   KSOR_SSO_URL=https://your-sso.example.com
   KSOR_SITE_SESSION_SECRET=          # openssl rand -hex 32
   ```

4. `pnpm build`, then `pnpm start`. It listens on port 3000, or on `PORT`. Put your
   own https proxy in front of it. A service manager that signals only the process it
   started should run `node next-no-telemetry.mjs start` in `system/site` instead:
   package managers do not pass a stop signal on.

**Build again and restart after every change, and after a takedown above all.** Until
it is restarted, a running server can go on giving out a page that was withdrawn.

`KSOR_SITE_SESSION_SECRET` is needed only where the site runs. Do not give it to
the build. A provider that gives a web application no secret works too: leave
`KSOR_SITE_CLIENT_SECRET` out.

Any provider that publishes OpenID Connect discovery
(`/.well-known/openid-configuration`) works, and there is no setting for a vendor.
`KSOR_SSO_URL` is the address that document gives as its `issuer`.

To try it on a laptop, set `KSOR_SITE_ORIGIN=http://localhost:3000`, and register
`http://localhost:3000/auth/callback` and `http://localhost:3000/` as well.

| Setting                  | When you need it                                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_SITE_SESSION_DAYS` | To change how long a reader stays signed in after their last visit. 1 to 400 days; 30 when unset                                                                                 |
| `KSOR_SITE_SIGN_OUT_URL` | Your provider's document names no `end_session_endpoint`. Give its sign-out address, with `{return}` where the way back goes: `https://sso.example.com/logout?returnTo={return}` |
| `KSOR_SITE_KEEP_TOKENS`  | Your own server routes call your provider's services. See [below](#calling-your-providers-services)                                                                              |
| `KSOR_BASE_PATH`         | The site is under a sub-path. Set it for `pnpm build`; the addresses above become `/your-path/auth/callback` and `/your-path/`                                                   |

### What it keeps, and for how long

One sealed cookie in the reader's browser, which no script on the page can read.
It holds the reader's id, name and email, and the ID token that says so, which
many providers ask for at sign-out. Nothing about the reader is kept on the
server, and no access token is kept at all.

- **One session cannot be ended from the server.** To sign everyone out at once,
  change `KSOR_SITE_SESSION_SECRET`.
- **Somebody you remove at the provider** keeps their name on the page until their
  cookie ends. This is fine while a sign-in opens nothing. Do not build a private
  page on it.
- **The cookie also goes to the MCP server** when both share one domain. It opens
  nothing there.

Sign out ends the session here and at the provider. If your provider offers no
way to do that, the reader is told they may still be signed in there.

### When something is missing

The build stops if the provider or the site's address is missing
(`ksor-sign-in-incomplete`). A running server without its secret still serves every
page; only sign-in answers with `ksor-sign-in-unavailable`, and the log names what
to set. If your provider is down, reading works and nobody is signed out.

`pnpm start` stops with `ksor-site-changed` when `pnpm dev` left a draft's sim in the
folder the server hands out. Build again. Better, do not run `pnpm dev` where the
real site runs.

If signing out answers "You were not signed out", look for a proxy that sends
`Referrer-Policy: no-referrer`. A browser then hides which site a form came from, and
the server refuses it. `same-origin` tells other sites as little, and works.

### Calling your provider's services

ksor needs no token after sign-in, so it keeps none. If your own server routes call
services that accept your provider's tokens, set `KSOR_SITE_KEEP_TOKENS=1`. The
access and refresh tokens then stay in the sealed cookie and are renewed.

**One condition.** Your provider must accept the same refresh token twice within a
short time, ten seconds or more. Providers call this a reuse interval, a rotation
overlap or leeway. Without it, two copies of your server renewing at the same moment
can look like theft, and the provider ends the reader's sign-in. Set it at the
provider before you turn this on. A provider that never replaces a refresh token is
fine as it is.

Name the route `route.server.ts`, so that a build without sign-in leaves it out, and
keep it under `app/api/`, where no cache may store what it answers:

```ts
// system/site/app/api/scores/route.server.ts
import { currentReader } from "@/lib/server/reader";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const reader = await currentReader();
  if (reader === null) return new Response(null, { status: 401 });
  if (reader.accessToken === null) return new Response(null, { status: 503 });
  return fetch("https://scores.example.com/", {
    method: "POST",
    headers: { authorization: `Bearer ${reader.accessToken}` },
    body: await request.text(),
  });
}
```

`currentReader()` gives `{ id, name, email, accessToken }`, or `null` when nobody is
signed in or another site's page sent the request. Save things under `id`, never
under the email: an email can move to another person. Never send `accessToken` to the
page.

### On Vercel

The emitted `vercel.json` serves the static site. With sign-in on, the site has to
be a Next.js service instead. Change the `site` block to:

```json
"site": {
  "root": "system/site",
  "framework": "nextjs",
  "installCommand": "cd ../.. && pnpm install --no-frozen-lockfile",
  "buildCommand": "cd ../.. && pnpm build"
}
```

A live project runs in this form. ksor itself has not deployed it, so check the
whole sign-in after your first deploy. A preview deployment has another address, and
your provider sends readers to the registered one, so signing in from a preview
takes the reader to the real site.

Not tried: Cloudflare Workers.

### Coming from the old sign-in

It ran in the browser and is gone. A build that finds its settings stops with
`ksor-sign-in-moved` and prints the new lines with your values in them. If your site
is on a static host, it can no longer offer sign-in: move the site to a server, or
delete the old lines.

## Authorization, or the deliberate absence of it

`ksor serve` **refuses to boot unauthenticated on a public bind.** There is no
auth-off default, and that refusal is the last real step of a deployment. Two
ways past it:

- **Configure the SSO door** — `KSOR_SSO_URL`, `KSOR_MCP_RESOURCE_URL`,
  `KSOR_JWT_ALLOWED_AUDIENCES`. Worked recipes for four different authorization
  servers: [authorization.md](./authorization.md).
- **Set `KSOR_AUTH=disabled-public`** — a deliberate decision that
  serves your whole record to anyone who can reach the port. Correct for a
  genuinely public record, or behind your own gateway. Never as a way to get a
  deploy green.

Check which one you got. `/health` says so plainly:

```json
{
  "corpus_id": "book",
  "generation": "1 · 81 nodes · source 3807493d3f2f1b4c2e6b0a9d8c7f6e5d4c3b2a10",
  "published_at": "2026-12-23T07:32:15.412Z",
  "abstain_gate": "OFF — no floor calibrated; out-of-corpus questions will be answered, not refused",
  "embedding_space": "gemini-embedding-001/d1536 ok",
  "auth": "disabled"
}
```

`"auth":"disabled"` on a public host means the second option is in effect.
`"generation"` is what the door is serving — `NONE — nothing published; run
pnpm refresh` on a record that was provisioned and never ingested, which is
where skipping the publish step leaves it — and it is re-read on every
readiness probe, so a `refresh` after boot shows here without a restart.

**To notice a publish that has stopped working,** have your monitor find the oldest
merge that is not being served yet. `<source>` is the first 40 characters of the
commit `/health` prints:

```sh
git log --first-parent --reverse --format=%ci <source>..origin/main | head -1
```

It prints nothing when the newest commit is live. When it prints a date more than
a day old, the daily job has had its chance and publishing is failing. It says so
during a rollback too, because the newest version is being held back.

`-dirty` after the commit means it was published, but its committed `index.md`
files were out of date: run `ksor build` and commit the result.

`published_at` is when the version being served went live, by a publish or a
rollback, and `null` when nothing is published. An old time is not a fault on its
own, because a record nobody commits to is not published again. With sign-in on,
`/health` needs a bearer token, like `/mcp`.

## What a cold start costs

The door is built for a runtime that suspends it. It holds **no idle database
connections** — the pool minimum is 0 and an unused connection closes after 10s
— so a quiet instance keeps nothing open against a serverless Postgres, and the
first request after a suspend both wakes the database and retries the connect
rather than failing.

Measured 2026-08-23 against a live deployment on Vercel, Neon behind it, an
81-document record of 6,963 chunks, and not re-measured since:

|                                        |           |
| -------------------------------------- | --------- |
| warm request                           | **~1.7s** |
| cold start (container + database wake) | **~9.1s** |

Most of the cold number is the two wakes, not ksor. If that matters for your
readers, the levers are your host's minimum instance count and your database's
suspend delay — both outside this tool.

`SIGTERM` drains and exits within 8s (`KSOR_DRAIN_TIMEOUT_MS`), inside the ~10s
a scale-to-zero runtime usually allows before `SIGKILL`.

## Verifying a deployment

In order, because each answers a different question:

```sh
B=https://your-host

curl -s $B/health          # the door booted, and on which posture
curl -s $B/ready           # the database answers
curl -s -o /dev/null -w '%{http_code}\n' $B/   # the site is served

curl -s -X POST $B/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{
       "protocolVersion":"2025-11-25","capabilities":{},
       "clientInfo":{"name":"probe","version":"1"}}}'
```

If `/health` answers but a search returns nothing, the door is fine and the
**record was never published** — go to [ingesting.md](./ingesting.md). A first
deploy with no ingest serves an empty record, which is the single most common
"it deployed but does not work".

If `/mcp` returns HTML, the catch-all rewrite is matching before the door's
route.

## Deploying anywhere else

Nothing above is Vercel-specific except `vercel.json`. On any other host:

1. Build the site — `pnpm build` — and upload `system/site/out/` as static files.
   With [sign-in](#sign-in-on-the-website) on, run `pnpm start` there instead.
2. Build and run the container, giving it the environment above.
3. Put the door at `/mcp` on the same domain, or a different one; if it is a
   different domain, set `KSOR_MCP_RESOURCE_URL` to the door's real URL, since
   that value is the record's identity in a token's audience, not a guess.
