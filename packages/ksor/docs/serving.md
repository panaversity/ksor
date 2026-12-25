---
title: Serving
status: draft
---

# Serving the record to agents, the first time

`ksor serve` runs an MCP server over the record so agents get cited retrieval
with honest abstention. It is not needed for `pnpm dev` or for the website.
Stand it up in this order; each step's errors explain how to fix themselves.
Commands use the pnpm spelling: with npm, `npm run serve` for `pnpm serve` and
`npx ksor` for `pnpm exec ksor`.

## Try it without a key

You can run everything on this page before you have a provider key. Put this in
`instance.md`, beside `database:`

```yaml
embedding:
  provider: fake
```

It is a stand-in that matches words and not meaning, so it finds a document when
the question uses the document's own words. **It is for a look around, never for
real readers.** Use a database you can throw away: when you have a key, take the two
lines out and start on an empty one, because a database holds the vectors of one model
only.

**At first it answers every question**, also one your record does not cover. To see it
decline without a key, write two files of questions and run `ksor calibrate` with both:
[how](./ingesting.md#turning-the-abstention-gate-on). Use the documents' own words in the
first file. The number you get is for this trial only. Measure again when you have a key.

## The steps

1. **Check `instance.md`.** The one required block is already filled in — it
   names the environment variable holding your DSN (never the DSN itself), and
   there is nothing to do here unless you want a different variable name:

   ```yaml
   database:
     dsn_env: KSOR_DB_URL
   ```

   That is enough. `embedding:` is optional and already defaults to
   `provider: gemini`, `model: gemini-embedding-001`, `dim: 1536`. The other
   shipped vendor is OpenAI — `provider: openai`, `model:
text-embedding-3-small`, `dim: 1536`, key in `OPENAI_API_KEY` — and each
   provider names its own key variable, so nothing else changes. Write the block
   out only to pin the space explicitly or to change it — and note that model and
   dim are the PERSISTED identity of the embedding space, so changing either
   later means re-embedding the whole corpus. Keep `dim` at or below 2000 — the
   schema indexes a `vector` column directly and pgvector's HNSW takes a
   `vector` to 2000. `gemini-embedding-001` emits 3072 by default, so ksor asks
   it for 1536, which the provider's own dimensionality table shows costs
   nothing measurable against the ceiling — going the other way trades a little
   quality for storage. Whether to move is priced in ksor's decision 30, which
   carries the figures and their source.

   Leave `retrieval:` out for now — the gate is off and the server says so.
   Turning it on is step 5, once the record is published.

2. **Get the database — your agent can do this one.** `.mcp.json` at the repo
   root declares the MCP servers this project may reach. It ships with two:
   `Neon`, which provisions the Postgres this step needs, and
   `agentfactory-system-of-record`, a read-only KSoR record Panaversity operates
   as an example of the surface being built here — not this project's record,
   and not needed by anything below. Either can be deleted; the file is the
   adopter's.

   The Neon server acts on the whole Neon ACCOUNT, not on one database: it can
   create and delete projects and branches. Show the plan before running it.
   With it connected, ask:

   > Using the Neon MCP server, create a project called `<your-record>` and
   > enable the pgvector extension on it. Then create a branch called `dev`,
   > and save that branch's connection string to `.env` as `KSOR_DB_URL`.
   > Never print my API key. Show me the plan before you run anything.

   That is `create_project`, `run_sql` (`CREATE EXTENSION vector`),
   `create_branch` and `get_connection_string` — four real tools, no dashboard.
   Prefer the OAuth flow: an API key pasted into `.mcp.json` would be committed,
   because that file carries no secret and is not gitignored.

   Any Postgres with pgvector 0.8.0 or newer works — Neon is the path with an
   MCP server, not a requirement. Locally:
   `docker run -e POSTGRES_PASSWORD=x -p 5432:5432 pgvector/pgvector:pg17`.

   **`GEMINI_API_KEY` is the one step no agent can do.** No vendor mints an API
   key over a protocol; it comes from a browser at
   [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and a human
   pastes it. An agent working through this list should ask for it by name and
   stop, rather than trying — and should say that the FREE TIER is enough:
   embedding input on `gemini-embedding-001` is free of charge, so this is a
   signup, not a bill.

3. **Copy `.env.example` to `.env`** and fill it in — `ksor` reads it
   automatically, so nothing needs exporting, and `.env` is already gitignored.
   A real environment variable still wins over the file, so CI and production
   overrides behave normally. Claude Code can add a line to `.env`, but
   `.claude/settings.json` stops it from opening the file, because your keys are
   in it.

   ```sh
   cp .env.example .env
   ```

   Three values matter:

   - `KSOR_DB_URL` — the Postgres store named by `instance.md`'s `dsn_env`. It
     needs the pgvector extension, pgvector 0.8.0 or newer:
     `CREATE EXTENSION vector;` A value set in your shell wins over `.env`:
     `provision` and `refresh` say so when the two differ, and `serve` does not.
     They also name the database they changed, except in CI, where a log can be
     public.
   - `GEMINI_API_KEY` — the embedding provider key.
   - `KSOR_AUTH=disabled-local` — **required for a local run.** `ksor serve`
     refuses to boot unauthenticated without it, deliberately, so a server is
     never left open by accident. It binds loopback, where auth off is the
     intended dev shape. A PUBLIC deployment configures the SSO door instead —
     see the comments in `.env.example` and "Keeping it closed" below.

4. **Bring it up.** Once, then every time:

   ```sh
   pnpm provision  # schema (or migrate) + grant — the privileged acts, run once
   pnpm refresh    # build, ingest the record, collect retired generations
   pnpm serve      # the MCP server (one supervised process)
   ```

   `provision` is separate on purpose: applying DDL and granting ingest are acts
   an operator performs, not side effects of starting a server. (It is not
   called `setup` because package managers claim that word for commands of
   their own, which would shadow
   it — the step would print "No changes to the environment were made" and do
   nothing.)

   **`pnpm serve` serves; it does not publish**, so a restart or an autoscaling
   event never republishes your record. Publishing is `pnpm refresh`:
   [ingesting.md](./ingesting.md). Putting both on a host:
   [deploying.md](./deploying.md).

   Every step is re-runnable, so this is also how you **refresh after editing
   `knowledge/`**: an applied schema reports "already applied", an existing
   grant reports "already granted", and ingest builds a fresh generation.

   A refresh on an unchanged record costs **nothing at all**: ingest compares
   the corpus it just read against the generation already serving and, when
   they are identical at the same commit, consumes no generation and writes no
   rows ("unchanged — nothing to publish: assistants already get exactly this"). Edit a
   document and the next refresh builds a generation for it, re-embedding only
   what changed and carrying the rest forward by content hash — so an ordinary
   edit makes a handful of provider calls, not a corpus-worth.

   Generations do accumulate as you edit. Reap the superseded ones when you
   think of it, or on a schedule:

   ```sh
   pnpm exec ksor gc --instance instance.md
   ```

   The individual verbs (`pnpm schema`, `pnpm grant`, `pnpm ingest`,
   `pnpm gc`) are what `provision` and `refresh` are made of. Reach for them
   when duties are split — a deploy step that ingests while a different process
   serves, or a DBA who holds the credentials that authorize ingest — not as a
   daily choice.

5. **Turn the abstention gate on — deliberately, once it is published.** This is the
   step that makes "not in this corpus" a real answer, and it is measured, never
   guessed:

   ```sh
   pnpm exec ksor calibrate --instance instance.md
   ```

   It ends with a `retrieval:` block for THIS corpus in THIS embedding space,
   ready to paste into instance.md's frontmatter exactly as printed. If the first
   line says `NO usable floor`, do not:
   [what to do then](./ingesting.md#turning-the-abstention-gate-on). Otherwise paste
   it and restart. A container or a Worker carries its own copy of `instance.md`, so
   build and deploy that one again:

   ```yaml
   retrieval:
     vector_floor: 0.55 # calibrated <date> on generation 3, model <model>/d1536, door: synthesized
     floor_digest: 8bfb07d0e6f5
   ```

   If instance.md already has a `retrieval:` block, merge the keys into it — a
   second `retrieval:` is a duplicate key and is refused.

   Never copy a floor from another corpus — recalibrate, and record the
   measurement beside the number. Writing `vector_floor: uncalibrated` declares
   the intent to gate WITHOUT a measurement, and every serve refuses until a
   number replaces it; that is the fail-closed posture, not a starting point.

   **The same applies across TIME, not only across corpora.** A floor measured
   against 5 documents is a copied constant once the record holds 200, and it
   weakens in silence: questions that used to be out-of-corpus start scoring
   above a fixed number, so the record answers what it used to refuse.

   ```sh
   pnpm exec ksor calibrate --instance instance.md --check
   ```

   reads the record's own logged searches and reports how the declared floor is
   holding — no provider key, no LLM, one query, and it always exits 0. Run it
   on a schedule; when it says WATCH, re-run `ksor calibrate` to get a new
   number. It is a monitor, not a measurement: it can say the floor has gone
   permissive against real traffic, never that it is too strict for questions
   nobody asked.

## Connecting an assistant

Which case is yours depends on where the assistant runs and whether the server asks
people to sign in.

| the assistant                  | the server                                           | what to give it                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a coding agent on your machine | `pnpm serve` on the same machine                     | `http://127.0.0.1:8080/mcp`, in `.mcp.json`                                                                                                                 |
| any, including a hosted one    | on a host, open to all (`KSOR_AUTH=disabled-public`) | `https://<your-host>/mcp`, and no client ID or secret                                                                                                       |
| any, including a hosted one    | on a host, with sign-in                              | the same address, and a client from your sign-in service: [authorization.md](./authorization.md#connecting-an-assistant--the-way-most-people-will-use-this) |

**On your machine**, add your record to the `.mcp.json` at the root of the project.
The whole file, with the two servers it came with:

```json
{
  "mcpServers": {
    "Neon": { "type": "http", "url": "https://mcp.neon.tech/mcp" },
    "agentfactory-system-of-record": {
      "type": "http",
      "url": "https://sor.panaversity.org/mcp",
      "oauth": { "clientId": "zia-tutor-ai", "callbackPort": 3118 }
    },
    "my-record": { "type": "http", "url": "http://127.0.0.1:8080/mcp" }
  }
}
```

Then start a new session of the agent: it reads the file when it starts. An agent
that does not read `.mcp.json` has its own place for an MCP server's address.

**A hosted assistant** connects from its maker's computers, so `127.0.0.1` never
works for it, and the address has to be `https`. Add it where the assistant lets you
add a custom connector or a remote MCP server.

Then ask it three things, in this order: something the record answers, in words the
document does not use; something close that the record does **not** answer; and
something far outside it. It should answer the first with a citation and decline the
other two. If it answers the second, [the floor is not measured](#the-steps), step 5.

## The name a reply gives a document

In every reply `slug` is the document's full id: its path without `.md`, such as
`knowledge/travel/visas`. A folder in an outline is `knowledge/travel#section`.
Pass it back as it came: `read` opens that document and `outline` lists that
folder, whatever else in the record has the same file name.

A person can still type less. `visas` or `travel/visas` works while only one
document answers to it. Where several do, nothing is guessed: the tool refuses
and lists their full ids, at most twenty of them.

Before 0.0.75 `slug` was the file name alone. Anything of yours that compares it
with a short name has to change.

## Keeping it closed

`pnpm serve` **refuses to boot unauthenticated** — there is no auth-off
default. A local run says so deliberately with `KSOR_AUTH=disabled-local` and binds
loopback, which is the intended dev shape. A **public**
bind refuses to boot unless auth is configured (`KSOR_SSO_URL` +
`KSOR_MCP_RESOURCE_URL` + `KSOR_JWT_ALLOWED_AUDIENCES`, making it an OAuth
Resource Server) OR you deliberately set `KSOR_AUTH=disabled-public`, or
`KSOR_AUTH=disabled-behind-gateway` when your own gateway checks who is asking.
Never let a dropped auth variable silently ship an open door. On a non-loopback
bind, set `KSOR_ALLOWED_HOSTS` to the name clients use, without `https://`
(`records.example.com`), and `KSOR_ALLOWED_ORIGINS` to the web pages that may call
the server, with it (`https://app.example.com`). The server does not start with either
written the other way. The origins listed are
also the only ones granted CORS, which is what a browser-based MCP client needs;
unset, the door sends none); on more than one
replica, set a shared `KSOR_SNAPSHOT_KEYS` (unset ⇒ a per-process key, so a
search token minted by one replica fails on another).

Four things worth being deliberate about:

- **`KSOR_AUTH=disabled-public` serves your public pages to anyone who can reach the
  port.** It is for a record that everybody may read. The server refuses to start with it
  when `KSOR_AUDIENCE` also names a group (`ksor-open-restricted`): strangers would read
  that group's pages.
- **`KSOR_AUTH=disabled-behind-gateway` is for a server behind your own gateway**, one
  that checks who is asking before it passes a request on. ksor then checks nobody and
  serves every group in `KSOR_AUDIENCE`, so nothing may reach the port except through the
  gateway. ksor cannot test that there is one.
- **Set `KSOR_SSO_ISSUER` when your SSO stamps a stable `iss`.** Audience is
  always enforced against `KSOR_JWT_ALLOWED_AUDIENCES`; naming the issuer adds
  one more check for the cost of one variable.
- **The signing keys are DISCOVERED; you rarely set `KSOR_JWKS_URL`.** The door
  reads your SSO's own metadata document — RFC 8414
  (`/.well-known/oauth-authorization-server`), then OpenID Discovery
  (`/.well-known/openid-configuration`) — so Auth0, Okta, Entra, Keycloak,
  Cognito, Google and Better Auth all work unmodified. The boot report's `keys`
  line names which document answered and where the keys came from; set
  `KSOR_JWKS_URL` only to override that, or when your SSO publishes no metadata
  at all.

What a client does to get a token, and every refusal it can meet, is in
[authorization.md](./authorization.md).
