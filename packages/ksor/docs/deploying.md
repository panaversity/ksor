---
title: Deploying
status: draft
---

# Deploying a Knowledge System of Record

A record has two surfaces, and they deploy differently. **The website** is a
folder of files. **The agent server** (the logs call it the door) is a running
program that reads Postgres and answers at `/mcp`.

Commands here are spelled for pnpm. `ksor init` writes a project for the package
manager that ran it. With npm, read:

- `npx @panaversity/ksor@latest` for `pnpm dlx @panaversity/ksor@latest`
- `npx ksor` for `pnpm exec ksor`, and `npm run build` for `pnpm build`
- `npm --prefix system/site run build` for `pnpm -C system/site build`

## Zero to live

Do these in order. **A website alone needs only steps 1, 2 and 6.**

1. **Make the project.** It starts on the branch `main`, the one the publishing job
   in step 9 watches.

   ```sh
   pnpm dlx @panaversity/ksor@latest init my-record
   cd my-record && pnpm install
   ```

2. **Write documents in `knowledge/`, approve them, commit.** First say who you are:
   put `human:<you>` in place of `human:you` in `.ksor/governance.yaml`, or your
   approval is refused. Say in `instance.md` what the record is for. Build before you
   commit: the build writes index files that belong in the same commit.
   More: [writing.md](./writing.md).

   ```sh
   pnpm exec ksor approve knowledge/leave.md --by human:<you> --generated-by human:<you>
   pnpm exec ksor build
   git add -A && git commit -m "Leave policy"
   ```

3. **Get a database and a key.** Any Postgres with pgvector 0.8.0 or newer, and a
   Gemini key from [aistudio.google.com](https://aistudio.google.com/apikey). Copy
   `.env.example` to `.env` and set `KSOR_DB_URL`, `GEMINI_API_KEY` and
   `KSOR_AUTH=disabled-local`.

4. **Prepare the database once, then publish.** More: [ingesting.md](./ingesting.md).

   ```sh
   pnpm provision
   pnpm refresh
   ```

5. **Measure when it should say "I don't know".** Paste the block this prints into
   `instance.md` and commit, unless its first line says `NO usable floor`: that block
   makes the server refuse every question. **Do it before step 7**: the agent server carries its
   own copy of `instance.md`. More:
   [the abstention gate](./ingesting.md#turning-the-abstention-gate-on).

   ```sh
   pnpm exec ksor calibrate --instance instance.md
   ```

6. **Put the website up.** Build it and upload `system/site/out/`. More:
   [The website](#the-website-on-any-static-host).

   ```sh
   pnpm build
   ```

7. **Put the agent server up**, with the [settings below](#settings-for-the-agent-server).
   **Vercel does steps 6 and 7 from one import**: [Vercel](#vercel-both-from-one-import).
   On Cloudflare, a [Worker](./deploying-workers.md) takes the container's place.

   ```sh
   docker build -t my-record .
   ```

8. **Check it**: `/ready` says `true`, one real search returns your document, the
   site opens. The commands: [Verifying a deployment](#verifying-a-deployment).

9. **Let every merge publish.** On GitHub, add the repository secrets `KSOR_DB_URL`
   and `GEMINI_API_KEY`. More:
   [Publishing automatically](./ingesting.md#publishing-automatically).

After that, what a change needs depends on what changed:

| you changed                                      | do this                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| a document                                       | `pnpm refresh` for agents (step 9 does it for you), and rebuild the website  |
| `instance.md`, the floor in it, the gateway file | build and deploy the agent server again. A restart is not enough             |
| a setting on the host                            | restart the agent server                                                     |
| nothing: you want the last version back          | [Undoing a publish](./ingesting.md#undoing-a-publish), and the previous site |

## Which host

Start from what you need. Moving later is a redeploy: the record, the database
and the agent server's image name no host.

| you need                                      | website             | agent server                                 | database                     |
| --------------------------------------------- | ------------------- | -------------------------------------------- | ---------------------------- |
| only a website                                | any static host     | none                                         | none                         |
| both, with the least to set up                | Vercel              | Vercel, from the same import                 | a managed one, such as Neon  |
| both, and your stack is already on Cloudflare | any static host     | [a Worker](./deploying-workers.md)           | the same, through Hyperdrive |
| everything on infrastructure you control      | your own web server | the container, on any runtime that takes one | your own, with pgvector      |

- **Start with the website alone** if you are not sure. The agent server can be
  added to the same record later.
- **The container is the default agent server**, and it is tested on every change
  to ksor. A Worker gives the same answers with nothing to keep running, but
  it is newer and is not yet tested on every change.
- **Put the agent server near its database.** A question makes several trips to
  it, so distance costs more than the choice of host.
- **Decide who may read before you choose.** Whoever can reach the website can
  read all of it, so a private record needs a host that controls access
  ([Keeping people out of the site](#keeping-people-out-of-the-site)). The agent
  server needs a sign-in service, or the owner's decision to be open to everyone.
- **Not tried by us:** Cloudflare Containers, and the website on GitHub Pages.

## The agent server, as a container

The `Dockerfile` in your project names no host. It installs `@panaversity/ksor` and
runs `ksor serve`, so a host that runs containers can take it. **Commit your lock
file**: the image gets exactly the versions in it, and the build stops when it does
not match `package.json`. Every change to ksor builds this image and asks it a
question on plain Docker. We have run it on Vercel too, but not since it stopped
running as root (2026-12-23). If your host does not let an ordinary user listen on
port 80, set `PORT=8080` there. To try it on your own machine:

```sh
docker build -t my-record .
docker run --rm -p 8080:80 --env-file .env \
  -e KSOR_AUTH=disabled-public -e KSOR_MCP_PORT=80 my-record
```

Both `-e` settings win over your `.env`, which is written for your own machine. A
container listens on every address, and `disabled-local` refuses to do that. If the
container does not answer, read what it printed: it names the fault and the fix.
Usually it is one of these:

| what you see                                  | why, and what to do                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing on port 8080                          | your `.env` sets `KSOR_MCP_HOST`, so the server listens only inside the container. Take it out                                                                                                  |
| `ECONNREFUSED 127.0.0.1:5432`                 | inside a container, `localhost` is the container. Write `host.docker.internal` in `KSOR_DB_URL`, and on Linux add `--add-host=host.docker.internal:host-gateway`. The next row then applies too |
| `The server does not support SSL connections` | ksor asks for encryption on every database address except `localhost`. For a database on your own machine or **private network** that has none, add `?sslmode=disable` to `KSOR_DB_URL`         |
| `ksor-dsn-invalid`                            | Docker keeps quotation marks. Write `KSOR_DB_URL=postgres://…` in `.env` without them                                                                                                           |

The image holds neither `.env` nor `knowledge/`. Settings come from the host, and
the documents come from Postgres.

**Point the host's health check at `/ready`**, not `/health`. `/live` and `/ready`
answer under any host name, because a host asks a server by its address:

| address   | what it says                                                                                                                | use it for                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `/live`   | the process is running                                                                                                      | deciding to restart it        |
| `/ready`  | the database answers and every start check passed; `503` with the reason when not                                           | sending it traffic; a monitor |
| `/health` | what is being served, the floor, the sign-in mode, whether the provider key works. With sign-in on it needs a token (`401`) | a person finding a fault      |

## Vercel: both from one import

`vercel.json` in your project describes two services, the website and the
container, and which addresses go to which.

1. Push the repository to GitHub and import it in Vercel.
2. **Set Root Directory to `./`.** Vercel fills in `system/site`, and the build
   then fails with `no services are declared`.
3. **Set Framework Preset to `Services`** if the screen offers it.
4. Add the environment variables: `KSOR_DB_URL`, `GEMINI_API_KEY`,
   `KSOR_SNAPSHOT_KEYS`, and either the three sign-in variables or
   `KSOR_AUTH=disabled-public` ([what each one does](#settings-for-the-agent-server)).
5. Deploy, then [verify](#verifying-a-deployment). `/mcp` opened in a browser
   answers `405`. That is right: it means the agent server is there.

Deploy by merging, not with `vercel deploy`. The command leaves `.git` behind, so
the site it publishes cannot say which commit it came from.

**If every page is `404` although Vercel says Ready**, look for
`Build output contains no "functions" or "static" directory` in the build log.
Check steps 2 and 3 first. We have seen it once with both right and did not find
the cause; [what to do then](#when-vercel-ignores-the-services) is at the end of
this page.

Before you edit `vercel.json`: keep the rule for `/(.*)` last, or it takes `/mcp`
away from the agent server. And do not add `trailingSlash`: it redirects
`POST /mcp`, which breaks every assistant.

## The website, on any static host

`pnpm build` writes the whole site to `system/site/out/`. It needs no database and
no key. Upload the folder, hidden files included: `.well-known/` is in it.

- **Tell the record its own address first**, in the frontmatter of `instance.md`.
  Without `site.url`, `sitemap.xml` is published empty. `mcp_url` is what lets an
  agent find the server from the site:

  ```yaml
  site:
    url: https://records.example.com
  mcp_url: https://records.example.com/mcp
  ```

- **Under a path**, such as `https://example.com/handbook/`: build with
  `KSOR_BASE_PATH=/handbook pnpm build`.
- **To go back**, upload the previous folder.

With nginx, this serves the site with its own "not found" page and readable
Markdown copies, and puts the agent server on the same domain (tried on
2026-12-23):

```nginx
server {
  listen 80;
  server_name records.example.com;
  root /var/www/my-record;           # the contents of system/site/out/
  charset utf-8;
  error_page 404 /404.html;

  location / { try_files $uri $uri/ =404; }
  location ~ \.md$ { types { } default_type text/markdown; charset_types text/markdown; }

  location ~ ^/(mcp|ready|health|\.well-known/oauth-protected-resource)(/|$) {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
  }
}
```

**GitHub Pages: not tried by us.** Two things its documentation says to watch.
A project's pages live under the repository's name, so build with
`KSOR_BASE_PATH=/<repository>`. If you publish from a workflow,
`actions/upload-pages-artifact` leaves hidden files out unless you set
`include-hidden-files: true`. If you publish from a branch, GitHub needs a file named
`.nojekyll`, and the build writes it for you.

**A host that fetches only your newest commits** stops the build with
`ksor-ledger-unverifiable`: without the history, the build cannot see whether somebody
deleted a withdrawal. Set the host to fetch everything. Vercel's documentation says it
fetches ten commits, so the `vercel.json` in your project builds with
`--allow-unverifiable-ledger`. The build then compares with the committed
`build.lock.json` instead, and still refuses when a withdrawal is gone. **An older
project has `"buildCommand": "pnpm build"` there.** Change it to
`"pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build"`.

**What the build checks.** `pnpm build` is `ksor build`, then the site. `ksor build`
refuses a record that breaks a rule, before anything is written. Your host runs it
too, so the `build.lock.json` in git is not always the one that was published;
the `build_id` in the published `llms.txt` is. If you want a deploy to fail
until a person has committed that exact lock, make your host's build command
`pnpm -C system/site build`.

## Settings for the agent server

**It does not start without these:**

| variable         | what                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `KSOR_DB_URL`    | the database you published to                                                                     |
| `GEMINI_API_KEY` | the key you published with. `OPENAI_API_KEY` when `instance.md` says `embedding.provider: openai` |
| who may ask      | the three sign-in variables, or `KSOR_AUTH=disabled-public`                                       |

- **Sign-in** is `KSOR_SSO_URL`, `KSOR_MCP_RESOURCE_URL` and
  `KSOR_JWT_ALLOWED_AUDIENCES`, with `KSOR_AUTH` left out:
  [authorization.md](./authorization.md).
- **`KSOR_AUTH=disabled-public` opens the record to everyone.** Anyone with the
  address can read what this server serves and ask questions on your provider
  key. That is right for a public record, or behind your own gateway. It is the
  owner's decision, never a way to make a deployment start.
- **`KSOR_AUTH=disabled-local`** is for your own machine. A host refuses it.

**Set this on every host:**

```sh
KSOR_SNAPSHOT_KEYS=k1=<what `openssl rand -hex 32` prints>
```

It is what lets an assistant read the same version of the record it has just
searched. Without it nothing fails visibly: after a restart, or on a second copy
of the server, `read` moves to the newest version and says `refreshed (invalid)`.
Use the same value on every copy. `k1` is only a label. To change the key, put the
new one first and keep the old one for 30 minutes: `k2=<new>,k1=<old>`.

### Set these once auth is ON

| variable                       | what                                                                  |
| ------------------------------ | --------------------------------------------------------------------- |
| `KSOR_ALLOWED_HOSTS`           | the host names clients use; a request for any other is refused        |
| `KSOR_READER_LIMIT_PER_MINUTE` | how many requests each signed-in reader may send                      |
| `KSOR_ALLOWED_ORIGINS`         | web pages that may call the server, such as `https://app.example.com` |
| `KSOR_SSO_ISSUER`              | one more check on each token                                          |

**Set `KSOR_READER_LIMIT_PER_MINUTE` before you open a record to the public.** Each
search costs an embedding call on your key. `60` lets a person send 60 at once and
then one a second; past that the server answers `429` before it does any work.

- **Each copy of the server counts for itself**, so three copies allow three times
  the number. Set a spending limit with your provider too.
- **A service that signs in once for many people is one reader.** Leave the limit
  unset, or high enough for that service.
- With `disabled-public` nobody is identified, so it has no effect. Limit by
  address at your host instead.

`KSOR_ALLOWED_ORIGINS` matters only to a client that runs inside a web page.
Coding agents and hosted assistants do not need it. List each origin in full,
separated by commas. There is no "every origin": it would let any page a signed-in
reader opens ask this record questions in their name.

### What a large record needs from a host

The build writes six files for each document, one of them for search, and more
for folders and pictures: about eight a document on a real record of 723. A
search fetches only the few files it needs, so it works on any host that takes
the rest of the site.

- **The number of files.** Some hosts have a limit. Cloudflare Pages takes
  20,000 on its free plan and 100,000 on a paid one, so the free plan is enough
  for about 2,500 documents like those.
- **The size of one file.** Cloudflare Pages refuses a file over 25 MiB. The
  build names every file over 20 MB when it finishes. The one to watch is
  `llms-full.txt`, which holds the whole text of the record. If your host
  refuses it, delete it from `system/site/out/` before you upload: agents still
  have `llms.txt` and a Markdown copy of each document under `/md/`.

## Keeping people out of the site

The agent server has sign-in. The **site** is static files, so it has none, and
the way to protect it is to put something in front of it. Pick the row you have.

### "Everyone must sign in before reading anything"

**Put a gate in front of the whole site.** Nothing in ksor changes, and it protects
every file, because the request never reaches them.

| host          | what to turn on                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Vercel        | Deployment Protection (password, or SSO on paid plans)                                               |
| Cloudflare    | Cloudflare Access in front of the deployment                                                         |
| anything else | an authenticating reverse proxy — nginx with `auth_request`, oauth2-proxy, Caddy with `forward_auth` |

### "Some documents are restricted, most are not"

**Publish two builds from one repository.** A build holds only what its readers may
see. The rest is not hidden in it, it is not there.

| build        | command                                    | where it goes                                   |
| ------------ | ------------------------------------------ | ----------------------------------------------- |
| for everyone | `pnpm build`                               | your public address                             |
| for staff    | `KSOR_AUDIENCE=public,internal pnpm build` | a second address, behind one of the gates above |

- **Name the group first**, under `audiences:` in `.ksor/governance.yaml`. A group it
  does not name is refused.
- **Both write to `system/site/out/`.** Upload the first before you start the
  second, or give each its own job.
- **Put `KSOR_AUDIENCE` on the command, not in `.env`.** The site build does not
  read it from there, and builds the public site.
- **`public` must be in the list.** Staff read the public pages too, so
  `KSOR_AUDIENCE=internal` alone is refused (`ksor-viewer-omits-public`).
- **The staff pages say so.** Each carries the label "not for publication".
- **To look at a restricted page while you write it**:
  `KSOR_AUDIENCE=public,internal pnpm dev`. A plain `pnpm dev` shows the public
  site, so the page is a `404` there.
- **On Vercel**, make a second project from the same repository, add
  `KSOR_AUDIENCE=public,internal` to its environment variables, and turn on
  Deployment Protection. Not tried by us.

For agents it is the same: a second copy of the agent server with
`KSOR_AUDIENCE=public,internal`, its own address, and sign-in on.

### "Different readers see different documents, decided per request"

**Run one agent server per audience.** A server serves ONE list, read from
`KSOR_AUDIENCE` when it starts; every caller with a valid token for it sees the
same documents. What it adds to the site is the record of who read what, for as
long as [you keep it](./ingesting.md#how-long-reader-history-is-kept).

**Or split the record.** Content that only some people inside one group may see
usually belongs in its own record, with its own gate.

**Or change the site.** `system/site` is yours: you can remove `output: "export"`
and filter per request. That filter is then yours to test. ksor's guarantee is
that a restricted document is **absent** from what is published, and a filter that
is bypassed serves it.

### What does NOT work

**Hiding content behind a signed-in check in the browser.** If the page was built
with the content in it, `curl` and every crawler see it.

## Naming the reader — the sign-in control

The site has an optional sign-in control. It puts the reader's name in the
navigation bar. **It restricts nothing**: use it on a site that is already behind
a gate, to show who is signed in and offer a way out.

Register a **public** client (PKCE, no secret) at the authorization server in
`KSOR_SSO_URL`, then set three variables in `.env` before `pnpm build`:

```sh
NEXT_PUBLIC_KSOR_SSO_URL=https://your-sso.example.com
NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID=your-client-id
NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI=https://your-site.example.com/auth/callback
```

- With any of them missing the control does not appear. None of them is a secret.
- **The redirect address must match exactly** what you register, down to the
  trailing slash. Locally it is `http://localhost:3000/auth/callback`.
- **Add the site to the provider's allowed web origins**, or the sign-in fails as a
  CORS error.
- The provider's own addresses are discovered. Tried with Auth0 and Better Auth.
- The session lasts until the tab closes, and no refresh token is asked for.

## Verifying a deployment

```sh
B=https://your-host

curl -s $B/ready                               # {"ready":true}: the database answers
curl -s -o /dev/null -w '%{http_code}\n' $B/   # 200: the site is served

curl -s $B/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search",
       "arguments":{"query":"a question your documents answer"}}}'
```

With sign-in on, add `-H "authorization: Bearer <token>"` to the last one.

**Do not skip the search.** It is the only one of the three that uses the
provider key: with a wrong key `/ready` is still `true`. What the reply holds
tells you what to do:

| in the reply                                                       | it means                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `"ok":true`, your document under `stable_id`, no `degraded_reason` | it works                                                                                   |
| `degraded_reason`, with or without an answer                       | the server's provider key is wrong or out of quota. An answer beside it matched words only |
| `"reason":"unpublished"`                                           | nothing was ever published: `pnpm refresh` ([ingesting.md](./ingesting.md))                |
| `"reason":"abstained"`                                             | it looked, and nothing it may show you answers the question                                |
| `ksor-uncalibrated`                                                | the floor in `instance.md` is not valid, so it declines everything: calibrate              |
| a web page                                                         | the rule that sends everything to the site comes before the one that serves `/mcp`         |

`/health` tells a person what is being served:

```json
{
  "corpus_id": "book",
  "generation": "1 · 81 nodes · source 3807493d3f2f1b4c2e6b0a9d8c7f6e5d4c3b2a10",
  "published_at": "2026-12-23T07:32:15.412Z",
  "abstain_gate": "OFF — no floor calibrated; out-of-corpus questions will be answered, not refused",
  "embedding_space": "gemini-embedding-001/d1536 ok",
  "embedding_provider": "ok",
  "auth": "disabled"
}
```

- **`"auth":"public"` means sign-in is ON**: it is the mode for a public address.
  `"auth":"disabled"` means anyone can ask.
- **`generation`** is the version being served and the commit it came from. It is
  read again on every check, so a publish shows here without a restart. `-dirty`
  after the commit means something was not committed when it was published: run
  `ksor build`, commit, and publish again.
- **`embedding_provider`** is how your provider answered the last question.
  `KEY REFUSED` means the key is wrong or was withdrawn. `not asked yet` means nobody
  has searched since the server started, which is one more reason to send a search.
- **`published_at`** is when that version went live. An old time is not a fault: a
  record nobody changes is not published again.

**To notice that publishing has stopped working**, have your monitor look for the
oldest merge that is not being served yet. `<source>` is the first 40 characters of
the commit `/health` prints:

```sh
git log --first-parent --reverse --format=%ci <source>..origin/main | head -1
```

It prints nothing when the newest commit is live. A date more than a day old means
the daily job has had its chance and is failing, or that a rollback is holding the
newest version back.

## What a cold start costs

The agent server keeps no database connection open while it is idle, so it suits a
host that suspends it. The first request after a pause wakes the database and
tries again rather than failing.

Measured on 2026-08-23 on Vercel with Neon, for an 81-document record: a warm
request took about 1.7 seconds, and the first after a pause about 9.1. Most of
that is the two wake-ups. Your host's minimum number of instances and your
database's suspend delay are what change it.

It stops cleanly within 8 seconds (`KSOR_DRAIN_TIMEOUT_MS`).

## When Vercel ignores the services

On 2026-08-26 a 205-document record built without an error on Vercel, was marked
Ready, and answered `404` everywhere ([issue 197](https://github.com/panaversity/ksor/issues/197)).
The preset and the project's own build settings were ruled out, and the cause was
not found. The way out was to replace the `services` block in `vercel.json`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "installCommand": "pnpm install --no-frozen-lockfile",
  "buildCommand": "pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build",
  "outputDirectory": "system/site/out"
}
```

That deploys the website only. Run the agent server elsewhere from the same
`Dockerfile`, and set `KSOR_MCP_RESOURCE_URL`, and the API identifier at your
sign-in service, to its new address, letter for letter.

About the preset: on 2026-08-27 two projects built both services, one with the
preset `Services` and one with `Other`. Vercel's documentation asks only for the
`services` block in `vercel.json` (read 2026-12-23), so the preset is a precaution.
