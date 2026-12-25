---
title: Deploying the MCP door on Cloudflare Workers
status: draft
---

# Deploying the MCP door on Cloudflare Workers

The MCP door normally ships as a container ([deploying.md](./deploying.md)).
This page is the other host: the same door as a Cloudflare Worker. It is
**opt-in** — `ksor init` does not scaffold it — and it serves exactly what the
container serves: the same tools, the same refusals, the same audit trail.

Choose it when your stack already lives on Workers, or when you want an MCP
endpoint with nothing to keep running. Choose the container when you want the
host ksor is tested on every day, or when your database is not reachable from
Cloudflare.

The site is unaffected: it stays on whatever host serves it.

## What you need

- **A Postgres database with pgvector 0.8.0 or newer that Cloudflare can reach**,
  already set up and published (`pnpm provision`, `pnpm refresh`:
  [ingesting.md](./ingesting.md)). **A Worker serves; it never ingests.**
- **The provider key** your record publishes with: `GEMINI_API_KEY`, or
  `OPENAI_API_KEY` if `instance.md` names `openai`.
- **A Cloudflare account and `wrangler`**: `pnpm add -w -D wrangler`, or in an npm
  project `npm install -D wrangler`. Then `npx wrangler login`. If pnpm stops with
  `ERR_PNPM_IGNORED_BUILDS`, your project is from before ksor 0.0.80. pnpm has added a
  line for `workerd` to `pnpm-workspace.yaml`: make it `workerd: false`, and run
  `pnpm install`.

## 1. Connect the database

[Hyperdrive](https://developers.cloudflare.com/hyperdrive/) is Cloudflare's
connection to your database. Create it with its cache **off**:

```sh
npx wrangler hyperdrive create my-record \
  --connection-string="postgres://user:password@host:5432/database" \
  --caching-disabled
```

Use a login that can only read here, not the one you publish with:
[how to make it](./deploying.md#give-the-server-a-login-that-can-only-read).

A withdrawal or a new version must be visible at once, and a cache in between
would go on giving the old answer. The command prints an id for step 2.

## 2. Add two files

Both go at the root of your project, beside `instance.md`.

```ts
// worker.ts
import instance from "./instance.md";
import registration from "./system/gateways/content.ts";
import { defineWorker } from "@panaversity/ksor/worker";

export default defineWorker({ instance, registration });
```

`instance.md` is bundled as text when you deploy, so the agent's instructions
change only through a commit and a deploy — the same as on the container.
`registration` is your own `system/gateways/content.ts`, unchanged.

```jsonc
// wrangler.jsonc
{
  "name": "my-record",
  "main": "worker.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "rules": [{ "type": "Text", "globs": ["**/*.md"], "fallthrough": true }],
  "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<the id from step 1>" }],
  "vars": {
    "KSOR_SSO_URL": "https://your-sso.example.com",
    "KSOR_MCP_RESOURCE_URL": "https://my-record.example.workers.dev/mcp",
    "KSOR_JWT_ALLOWED_AUDIENCES": "https://my-record.example.workers.dev/mcp",
    "KSOR_ALLOWED_HOSTS": "my-record.example.workers.dev",
  },
}
```

The first three are the sign-in service ([authorization.md](./authorization.md)).
To open the record to everyone instead, put `"KSOR_AUTH": "disabled-public"` in
their place. Anyone with the address can then read what it serves and ask
questions on your provider key, so that is the owner's decision. The Worker refuses it when
`KSOR_AUDIENCE` also names a group (`ksor-open-restricted`).

## 3. Try it on your machine

Put the settings for your own machine in a file named `.dev.vars`. It holds
keys: check that `.gitignore` lists `.dev.vars` and `.wrangler/` before you commit.

```sh
KSOR_AUTH=disabled-public
KSOR_ALLOWED_HOSTS=localhost:8787
KSOR_SNAPSHOT_KEYS=k1=<what `openssl rand -hex 32` prints>
GEMINI_API_KEY=<your key>
```

With a group in `KSOR_AUDIENCE` this trial is refused. Put `KSOR_AUDIENCE=public` in
`.dev.vars` to try the public pages.

Add the database address to `.env`, where `wrangler` looks for it. The end of
the name is the binding's name:

```sh
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgres://user:password@host:5432/database
```

Then start it, and ask from a second terminal:

```sh
npx wrangler dev                      # serves http://localhost:8787
curl -s http://localhost:8787/ready   # {"ready":true}
```

## 4. Set two secrets, and deploy

```sh
npx wrangler secret put KSOR_SNAPSHOT_KEYS   # k1= and what `openssl rand -hex 32` prints
npx wrangler secret put GEMINI_API_KEY       # the key you publish with
npx wrangler deploy
```

Without either one the Worker answers `503` to every request.

## 5. Check it

```sh
curl -s https://my-record.example.workers.dev/ready   # {"ready":true}
```

Then run one real search: [Verifying a deployment](./deploying.md#verifying-a-deployment).
Give a monitor `/ready`; `/health` needs a token when sign-in is on.

If every answer is `503`, a setting is missing or refused. `npx wrangler tail`
prints which one. The caller is not told, because it is yours to know. The
Worker tries again on the next request, so setting a secret is the whole fix.

## 6. Change it, or go back

- **New or changed documents**: `pnpm refresh`. The Worker needs no deploy.
- **`instance.md`, the floor in it, or your gateway file**: `npx wrangler deploy`.
- **Back to the Worker you had before**: `npx wrangler rollback`. It does not
  touch the database.
- **Back to the documents you had before**: `ksor rollback`
  ([Undoing a publish](./ingesting.md#undoing-a-publish)). What you withdrew stays
  withdrawn either way.

## How it differs from the container

Every `KSOR_*` variable means what it means on the container. Four things
differ, and each refuses rather than guessing:

| Setting              | On a Worker                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The database         | The `HYPERDRIVE` binding, never a variable. A different binding name goes in `defineWorker({ database: "…" })`. Without one the Worker answers `503` and logs the cause.                                                                                      |
| `KSOR_SNAPSHOT_KEYS` | **Required.** Each Worker instance lives for seconds; without a shared key a search token from one request would be refused by the next. Use at least 32 random characters: the server warns about a shorter one.                                             |
| Auth                 | The Worker is a public endpoint, so it refuses to serve unless sign-in is configured (the three variables above) or you set `KSOR_AUTH=disabled-public` on purpose. `disabled-local` is refused, and so is `disabled-public` with a group in `KSOR_AUDIENCE`. |
| `KSOR_ALLOWED_HOSTS` | Set it to the host name clients use. Requests for any other `Host` are refused, except on `/live` and `/ready`.                                                                                                                                               |

If your authorization server is itself a Worker on the same account's
`workers.dev`, add `"global_fetch_strictly_public"` to `compatibility_flags`,
or the door cannot fetch its signing keys.

## What it costs, measured

Taken on 2026-12-22 with this package deployed from a packed tarball: Workers
Free, Hyperdrive in front of a Neon database in the same region, a small
fixture record. They are one deployment's numbers, not a promise about yours.

| Measure                                                 | Result                                         |
| ------------------------------------------------------- | ---------------------------------------------- |
| A warm `search` / `read` / `outline`, server-side       | about 320 / 340 / 230 ms                       |
| Starting a fresh instance                               | about 115 ms                                   |
| 10, 25 and 50 concurrent callers, 15 s each, sign-in on | 40, 81 and 101 requests/s, every call answered |

Two limits are Cloudflare's, and both are worth knowing before you rely on it:

- **Workers Free allows 100,000 Hyperdrive queries a day.** A call makes about
  ten, so that is roughly 10,000 calls. Past it the door refuses every call
  until 00:00 UTC — it fails closed, but it fails. A record with real traffic
  needs a paid plan.
- **A statement through Hyperdrive costs time of its own**, about 20 ms each
  even when several travel together, which is most of the warm-call figures
  above. The container beside its database does not pay it.

`KSOR_READER_LIMIT_PER_MINUTE` counts within one Worker instance, and Cloudflare
runs many and replaces them often, so here it slows one reader down rather than
stopping them at an exact number.

## What has not been tested

Sustained load on a paid plan, and a record of realistic size. The load
figures above are short bursts against six documents.

Step 3 was run as written on 2026-12-23, with `wrangler` 4.176. The deploy itself
was last run on 2026-12-22, for the figures above. `npx wrangler rollback` has not
been tried by us.
