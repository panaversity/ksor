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

The site is unaffected: it stays a static export on whatever host serves it.

## What you need

- A Postgres database with pgvector 0.8.0 or newer that Cloudflare can reach,
  already provisioned and ingested (`pnpm provision`, `pnpm refresh` —
  [ingesting.md](./ingesting.md)). **A Worker serves; it never ingests.**
- A [Hyperdrive](https://developers.cloudflare.com/hyperdrive/) configuration
  pointing at that database, with **query caching disabled**. The door's
  answers depend on a takedown and a published generation taking effect at
  once; a cache in front of them would be a second opinion about both.
- `wrangler`, as a dev dependency of your project.

## The entry file

One file at the root of your project, beside `instance.md`:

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

## The configuration

```jsonc
// wrangler.jsonc
{
  "name": "my-record",
  "main": "worker.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "rules": [{ "type": "Text", "globs": ["**/*.md"], "fallthrough": true }],
  "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<your hyperdrive id>" }],
  "vars": {
    "KSOR_SSO_URL": "https://your-sso.example.com",
    "KSOR_MCP_RESOURCE_URL": "https://my-record.example.workers.dev/mcp",
    "KSOR_JWT_ALLOWED_AUDIENCES": "https://my-record.example.workers.dev/mcp",
    "KSOR_ALLOWED_HOSTS": "my-record.example.workers.dev",
  },
}
```

Then the one secret, and deploy:

```sh
npx wrangler secret put KSOR_SNAPSHOT_KEYS   # kid=<base64url secret>
npx wrangler deploy
```

Every `KSOR_*` variable means what it means on the container; the Worker reads
them from its bindings. Four things differ, and each refuses rather than
guessing:

| Setting              | On a Worker                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The database         | The `HYPERDRIVE` binding, never a variable. A different binding name goes in `defineWorker({ database: "…" })`. Without one the Worker answers `503` and logs the cause.                         |
| `KSOR_SNAPSHOT_KEYS` | **Required.** Each Worker instance lives for seconds; without a shared key a search token from one request would be refused by the next.                                                         |
| Auth                 | The Worker is a public endpoint, so it refuses to serve unless sign-in is configured (the three variables above) or you set `KSOR_AUTH=disabled-public` on purpose. `disabled-local` is refused. |
| `KSOR_ALLOWED_HOSTS` | Set it to the host name clients use. Requests for any other `Host` are refused.                                                                                                                  |

If your authorization server is itself a Worker on the same account's
`workers.dev`, add `"global_fetch_strictly_public"` to `compatibility_flags`,
or the door cannot fetch its signing keys.

A refusal for a missing setting is logged by the Worker (`npx wrangler tail`)
and answered as a bare `503`: the cause is the operator's to read, not the
caller's. It is retried on the next request, so fixing a setting needs no
redeploy.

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
