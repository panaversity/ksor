---
title: Deploying
status: draft
---

# Deploying a Knowledge System of Record

A record has two surfaces, and they deploy differently. **The website** is a
folder of files. **The agent server** (the logs call it the door) is a running
program that reads Postgres and answers at `/mcp`. With
[sign-in](#sign-in-on-the-website) turned on, the website is a running program too.

Commands here are spelled for pnpm. `ksor init` writes a project for the package
manager that ran it. With npm, read:

- `npx @panaversity/ksor@latest` for `pnpm dlx` and all that follows it, up to `init`
- `npx ksor` for `pnpm exec ksor`, and `npm run build` for `pnpm build`
- `npm --prefix system/site run build` for `pnpm -C system/site build`

## Zero to live

Do these in order. **A website alone needs only steps 1, 2 and 7.**

1. **Make the project.** It starts on the branch `main`, the one the publishing job
   in step 10 watches.

   ```sh
   pnpm dlx --config.minimum-release-age=0 @panaversity/ksor@latest init my-record
   cd my-record && pnpm install
   ```

   The long option asks for the newest ksor: pnpm 11 passes over every version published
   in the last day, and says nothing.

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
   makes the server refuse every question. **Do it before step 8**: the agent server carries its
   own copy of `instance.md`. More:
   [the abstention gate](./ingesting.md#turning-the-abstention-gate-on).

   ```sh
   pnpm exec ksor calibrate --instance instance.md
   ```

6. **Put the project on GitHub.** Vercel (step 8) and the publishing job (step 10) read it
   there. Without those two you can leave this out. Make an empty repository at
   [github.com/new](https://github.com/new), with no README in it. **Make it private**,
   unless everyone may read every document: whoever can open the repository reads the
   restricted ones and the drafts too.

   ```sh
   git remote add origin https://github.com/<you>/my-record.git
   git push -u origin main
   ```

7. **Put the website up.** Write its address in `instance.md`, build, and upload
   `system/site/out/`. More: [The website](#the-website-on-any-static-host).

   ```sh
   pnpm build
   ```

8. **Put the agent server up**, with the [settings below](#settings-for-the-agent-server)
   and [a database login that can only read](#give-the-server-a-login-that-can-only-read).
   **Vercel does steps 7 and 8 from one import**: [Vercel](#vercel-both-from-one-import).
   On a Linux machine of your own, both are in [one recipe](#your-own-server). On
   Cloudflare, a [Worker](./deploying-workers.md) takes the container's place.

   ```sh
   docker build -t my-record .
   ```

9. **Check it**: `/ready` says `true`, one real search returns your document, the
   site opens. The commands: [Verifying a deployment](#verifying-a-deployment).

10. **Let every merge publish.** On GitHub, add the repository secrets `KSOR_DB_URL`
    (the login in your `.env`, not the server's) and `GEMINI_API_KEY`. More:
    [Publishing automatically](./ingesting.md#publishing-automatically).

After that, what a change needs depends on what changed:

| you changed                                      | do this                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| a document                                       | `pnpm refresh` for agents (step 10 does it for you), and rebuild the website. With [sign-in](#sign-in-on-the-website) on, restart it too |
| `instance.md`, the floor in it, the gateway file | build and deploy the agent server again. A restart is not enough                                                                         |
| a setting on the host                            | restart the agent server                                                                                                                 |
| nothing: you want the last version back          | [Undoing a publish](./ingesting.md#undoing-a-publish), and the previous site                                                             |

## Which host

Start from what you need. Moving later is a redeploy: the record, the database
and the agent server's image name no host.

| you need                                      | website                   | agent server                                 | database                     |
| --------------------------------------------- | ------------------------- | -------------------------------------------- | ---------------------------- |
| only a website                                | any static host           | none                                         | none                         |
| both, with the least to set up                | Vercel                    | Vercel, from the same import                 | a managed one, such as Neon  |
| both, and your stack is already on Cloudflare | any static host           | [a Worker](./deploying-workers.md)           | the same, through Hyperdrive |
| everything on a machine of your own           | [Caddy](#your-own-server) | the container, [beside it](#your-own-server) | your own, with pgvector      |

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
- **Readers who sign in on the website** need it to run on a server, not on a static
  host: [Sign-in on the website](#sign-in-on-the-website), and
  [on your own server](#sign-in-on-your-own-server).
- **Not tried by us:** Cloudflare Containers, and the website on GitHub Pages.

## The agent server, as a container

The `Dockerfile` in your project names no host. It installs `@panaversity/ksor` and
runs `ksor serve`, so a host that runs containers can take it. **Commit your lock
file**: the image gets exactly the versions in it, and the build stops when it does
not match `package.json`. Every change to ksor builds this image and asks it a
question on plain Docker. We have run it on Vercel too, but not since it stopped
running as root (2026-12-23). If your host does not let an ordinary user listen on
port 80, set `PORT=8080` there. To try it on your own machine
(to keep it running, see [Your own server](#your-own-server)):

```sh
docker build -t my-record .
docker run --rm -p 8080:80 --env-file .env \
  -e KSOR_AUTH=disabled-public -e KSOR_MCP_PORT=80 my-record
```

Both `-e` settings win over your `.env`, which is written for your own machine. A
container listens on every address, and `disabled-local` refuses to do that. Does your
`.env` name a group in `KSOR_AUDIENCE`? Add `-e KSOR_AUDIENCE=public` to try the public
pages: a server that is open to everyone does not start with a group. If the
container does not answer, read what it printed: it names the fault and the fix.
Usually it is one of these:

| what you see                                  | why, and what to do                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing on port 8080                          | your `.env` sets `KSOR_MCP_HOST`, so the server listens only inside the container. Take it out                                                                                                                                                                                                                  |
| `ECONNREFUSED 127.0.0.1:5432`                 | inside a container, `localhost` is the container. Put the address on the command, `-e KSOR_DB_URL=postgres://…@host.docker.internal:5432/…`, and leave `.env` as it is: `pnpm refresh` reads it on your own machine. On Linux add `--add-host=host.docker.internal:host-gateway`. The next row then applies too |
| `The server does not support SSL connections` | ksor asks for encryption on every database address except `localhost`. For a database on your own machine or **private network** that has none, add `?sslmode=disable` to `KSOR_DB_URL`                                                                                                                         |
| `ksor-dsn-invalid`                            | Docker keeps quotation marks. Write `KSOR_DB_URL=postgres://…` in `.env` without them                                                                                                                                                                                                                           |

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

1. [Put the project on GitHub](#zero-to-live) (step 6), and import it in Vercel.
2. **Set Root Directory to `./`.** Vercel fills in `system/site`, and the build
   then fails with `no services are declared`.
3. **Set Framework Preset to `Services`** if the screen offers it.
4. Add the environment variables: `KSOR_DB_URL`
   ([with a login that can only read](#give-the-server-a-login-that-can-only-read)),
   `GEMINI_API_KEY`, `KSOR_SNAPSHOT_KEYS`, and either the three sign-in variables or
   `KSOR_AUTH=disabled-public` ([what each one does](#settings-for-the-agent-server)).
5. Deploy, then [verify](#verifying-a-deployment). `/mcp` opened in a browser
   answers `405`. That is right: it means the agent server is there.
6. **Write the address Vercel gave you in `instance.md`**, as `site.url` and `mcp_url`
   ([both lines](#the-website-on-any-static-host)), commit and push. Until then
   `sitemap.xml` is empty, and the site does not tell assistants where the server is.

Deploy by merging, not with `vercel deploy`. The command leaves `.git` behind, so
the site it publishes cannot say which commit it came from.

**If every page is `404` although Vercel says Ready**, look for
`Build output contains no "functions" or "static" directory` in the build log.
Check steps 2 and 3 first. We have seen it once with both right and did not find
the cause; [what to do then](#when-vercel-ignores-the-services) is at the end of
this page.

**To go back to the website as it was**, use Vercel's
[Instant Rollback](https://vercel.com/docs/instant-rollback), on the project's page. **Never
go back to a deployment from before you withdrew a page or gave it fewer readers**: it
still holds the page. Not tried by us. What Vercel's documentation says (read 2026-12-23):

- On the free plan you can go back one deployment only.
- Afterwards new merges no longer go live. When the record is right again, press **Manage**
  on the same page and choose the newest deployment.

The agent server is in the same deployment, so it goes back too, with the `instance.md` it
had then. The documents that agents are given do not: those are in the database, and
[`ksor rollback`](./ingesting.md#undoing-a-publish) takes them back.

Before you edit `vercel.json`: keep the rule for `/(.*)` last, or it takes `/mcp`
away from the agent server. And do not add `trailingSlash`: it redirects
`POST /mcp`, which breaks every assistant.

## Your own server

The website and the agent server on one Linux machine, with https. Both come back by
themselves after a restart. We followed this text on 2026-12-23 with Docker 29 and
Caddy 2, on a test machine without a public name, so Caddy made the certificate itself.
Do your readers sign in on the website? Read
[what that changes](#sign-in-on-your-own-server) before you start.

**You need:**

- A server you reach with `ssh`, with [Docker](https://docs.docker.com/engine/install/)
  and `rsync` on it, where `docker ps` works without `sudo`. Docker starts with the
  machine on Debian and Ubuntu. On another Linux,
  [switch that on](https://docs.docker.com/engine/install/linux-postinstall/).
- `ssh` and `rsync` on your own machine too. On Windows, run the commands of this recipe in
  [WSL](https://learn.microsoft.com/windows/wsl/install).
- A name such as `records.example.com` that points at the server, and ports 80 and 443
  open to everyone.
- Steps 1 to 5 of [Zero to live](#zero-to-live), with a database the server can reach. Do
  you want the database on this machine too? Read
  [that part](#the-database-on-the-same-server) before you start.
- The two addresses in `instance.md`, [as shown below](#the-website-on-any-static-host).

The web server is [Caddy](https://caddyserver.com), which gets its https certificate and
renews it by itself. nginx works too, with [this block](#the-website-on-any-static-host)
and a certificate that you look after.

**1. Write two files in your project**, in a new folder `system/server/`. Put your own
name in place of `records.example.com`, and commit them. The first,
`system/server/compose.yaml`, says what runs:

```yaml
services:
  web:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./caddy:/etc/caddy:ro
      - ./www:/srv/www:ro
      - certificates:/data
  agent: # no `ports` line: only Caddy can reach it
    build: ./agent
    restart: unless-stopped
    env_file: agent.env
volumes:
  certificates:
```

The second, `system/server/caddy/Caddyfile`, says which address goes where:

```
(site) {
	root * {args[0]}
	header *.md Content-Type "text/markdown; charset=utf-8"
	file_server
	handle_errors 404 {
		rewrite * /404.html
		file_server
	}
}

records.example.com {
	@agent path /mcp /mcp/* /ready /health /.well-known/oauth-protected-resource*
	reverse_proxy @agent agent:80
	import site /srv/www/public
}
```

**2. Write the settings on the server.** They hold your keys, so they never go into the
project. After `ssh you@records.example.com`:

```sh
mkdir -p my-record/www/public my-record/agent
nano my-record/agent.env
chmod 600 my-record/agent.env
```

The file holds five lines ([what each one does](#settings-for-the-agent-server)):

```sh
KSOR_DB_URL=postgresql://…
GEMINI_API_KEY=…
KSOR_AUTH=disabled-public
KSOR_ALLOWED_HOSTS=records.example.com
KSOR_SNAPSHOT_KEYS=k1=<what `openssl rand -hex 32` prints>
```

- **`KSOR_DB_URL` takes [a login that can only read](#give-the-server-a-login-that-can-only-read)**,
  not the one in your own `.env`.
- **`disabled-public` lets anyone ask, on your key**, and nothing in this recipe limits how
  often. The spending limit you set with your provider is the protection, so set one. To
  ask people to sign in instead, put the three sign-in settings in its place.
- **`KSOR_ALLOWED_HOSTS` is the name only**, without `https://` and without `/mcp`.

**3. Send it and start it**, from the project on your own machine. These are also the
commands for every update:

```sh
S=you@records.example.com
ssh $S 'cd my-record && rsync -a --delete www agent before/'
rsync -a system/server/ $S:my-record/
pnpm build && rsync -a --delete system/site/out/ $S:my-record/www/public/
rsync -aR --delete Dockerfile package.json pnpm-lock.yaml pnpm-workspace.yaml instance.md system/gateways $S:my-record/agent/
ssh $S 'cd my-record && docker compose up -d --build'
```

- **In an npm project**, write `package-lock.json .npmrc` in place of
  `pnpm-lock.yaml pnpm-workspace.yaml`. In a bun project, `bun.lock` (not tried by us).
- The second line keeps a copy of what is there now, in `before/`.
- Keep the `&&` after the build. A build that is refused leaves the last one in the
  folder, and without `&&` you would send that.

**4. Check it**: [Verifying a deployment](#verifying-a-deployment). If something does not
answer, `docker compose ps` and `docker compose logs web agent` say why. Run them in
`my-record` on the server.

**Give no other service a `ports` line that is open to everyone.** Docker opens such a port
even where a firewall program such as ufw closes it.

### Changing it later

| you changed                                          | do this                                                                                                                                                          |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a document                                           | `pnpm refresh` for agents, then step 3 for the website                                                                                                           |
| `instance.md`, the version of ksor, the gateway file | step 3                                                                                                                                                           |
| `Caddyfile`                                          | step 3, then on the server `docker compose exec web caddy reload --config /etc/caddy/Caddyfile`. It names a mistake in the file, and the site stays up as it was |
| `agent.env`                                          | on the server: `docker compose up -d`                                                                                                                            |
| nothing, but you want the newest Caddy and Node.js   | on the server: `docker compose pull web && docker compose build --pull agent && docker compose up -d`                                                            |

**To go back** to the website and the agent server as they were before the last step 3:

```sh
S=you@records.example.com
ssh $S 'cd my-record && rsync -a --delete before/www before/agent . && docker compose up -d --build'
```

The documents agents are given are in the database, and go back with
[`ksor rollback`](./ingesting.md#undoing-a-publish).

**After you withdraw a page or give it fewer readers**, do step 3, and send
[the staff site](#a-staff-site-behind-a-password) again if you have one. Then delete the
copy in `before/`. It still holds the page, and going back would put it online again:

```sh
S=you@records.example.com
ssh $S 'rm -r my-record/before'
```

Open the page's old address: it must say "not found". When a build is refused, the new site
is not sent, and the page is still online.

### The database on the same server

Add a third service to `compose.yaml`, and its line under `volumes:`

```yaml
services:
  # web and agent, as above
  db:
    image: pgvector/pgvector:pg17
    restart: unless-stopped
    ports: ["127.0.0.1:5432:5432"] # this machine only
    env_file: db.env
    volumes: ["database:/var/lib/postgresql/data"]
volumes:
  certificates:
  database:
```

In step 2, write a second file, `my-record/db.env`, with a password you make with
`openssl rand -hex 24`. Close it to other accounts, as you did `agent.env`, with
`chmod 600 my-record/db.env`. Make a second password the same way for the agent server, whose
login [can only read](#give-the-server-a-login-that-can-only-read), and put it in `agent.env`:

```sh
# my-record/db.env
POSTGRES_PASSWORD=<password>

# my-record/agent.env
KSOR_DB_URL=postgresql://ksor_server:<second password>@db:5432/postgres?sslmode=disable
```

After step 3 the agent server is not ready, because its login does not exist and nothing is
published yet. Publish from your own machine, through `ssh`. Leave this running in one terminal:

```sh
S=you@records.example.com
ssh -N -L 15432:127.0.0.1:5432 $S
```

In another, put
`KSOR_DB_URL=postgresql://postgres:<password>@localhost:15432/postgres` in your own `.env`.
Then prepare the database, publish, and
[measure the floor](./ingesting.md#turning-the-abstention-gate-on):

```sh
pnpm provision
pnpm refresh
```

Now make the agent server's login. On the server, in `my-record`, this opens the database.
Paste [the two lines](#give-the-server-a-login-that-can-only-read), with the second
password, and leave with `\q`:

```sh
docker compose exec db psql -U postgres
```

The agent server begins to answer by itself a few seconds later.

- **Pasted the measured block into `instance.md`?** Do step 3 again. Until then the server
  answers every question, also one your record does not cover.
- **Open that connection again** each time you publish, withdraw or roll back. Without it
  a withdrawal is written in your project only, and the server goes on giving the text out.
- **The publishing job on GitHub cannot reach this database.** Publish as above.
- **If the database is lost**, the same two commands fill it again from your documents, and
  the two lines make the login again. Only the history of who read what is gone. To keep that
  too, save `docker compose exec db pg_dump -U postgres postgres > backup.sql` somewhere else.

## The website, on any static host

`pnpm build` writes the whole site to `system/site/out/`. It needs no database and
no key. Upload the folder, hidden files included: `.well-known/` is in it. With
[sign-in](#sign-in-on-the-website) on there is no folder: `pnpm start` runs the site.

**Replace the folder on your web server, never copy over it.** Copying leaves every
file that is no longer in the build, so a page you withdrew or gave fewer readers stays
online. Delete the old folder first, or use
`rsync -a --delete system/site/out/ <web folder>/`.

- **Tell the record its own address first**, in the frontmatter of `instance.md`.
  Without `site.url`, `sitemap.xml` is published empty. `mcp_url` is what lets an
  agent find the server from the site:

  ```yaml
  site:
    url: https://records.example.com
  mcp_url: https://records.example.com/mcp
  ```

- **Under a path**, such as `https://example.com/handbook/`: build with
  `KSOR_BASE_PATH=/handbook pnpm build`, and put what is in `system/site/out/` into a
  folder of the same name, `<web folder>/handbook/`. `pnpm preview` shows it at that
  path on your own machine first.
- **To go back**, upload the previous folder, but never one from before you withdrew a
  page or gave it fewer readers. That folder still holds the page.
- **If the build stops with `ksor-stage-changed`**, a preview, a type check or another build
  of the same project wrote its own pages while this one was reading, and no site was
  made. Close it and build again. A preview may stay open, but do not use it or save a
  page until the build has ended.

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
project has `"buildCommand": "pnpm build"` there**, or the same for npm or bun. Change
it to the line for your package manager:

| package manager | `buildCommand`                                                                     |
| --------------- | ---------------------------------------------------------------------------------- |
| pnpm            | `pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build`    |
| npm             | `npx ksor build --allow-unverifiable-ledger && npm --prefix system/site run build` |
| bun             | `bunx ksor build --allow-unverifiable-ledger && cd system/site && bun run build`   |

**What the build checks.** `pnpm build` is `ksor build`, then the site. `ksor build`
refuses a record that breaks a rule, before anything is written. Your host runs it
too, so the `build.lock.json` in git is not always the one that was published;
the `build_id` in the published `llms.txt` is. If you want a deploy to fail
until a person has committed that exact lock, make your host's build command
`pnpm -C system/site build`.

## Settings for the agent server

**It does not start without these:**

| variable         | what                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `KSOR_DB_URL`    | the database you published to, with [a login that can only read](#give-the-server-a-login-that-can-only-read) |
| `GEMINI_API_KEY` | the key you published with. `OPENAI_API_KEY` when `instance.md` says `embedding.provider: openai`             |
| who may ask      | the three sign-in variables, or `KSOR_AUTH` with one of the values below                                      |

- **Sign-in** is `KSOR_SSO_URL`, `KSOR_MCP_RESOURCE_URL` and
  `KSOR_JWT_ALLOWED_AUDIENCES`, with `KSOR_AUTH` left out:
  [authorization.md](./authorization.md).
- **`KSOR_AUTH=disabled-public` opens the record to everyone.** Anyone with the
  address can read what this server serves and ask questions on your provider
  key. That is right for a public record. It is the owner's decision, never a way to
  make a deployment start. With a group in `KSOR_AUDIENCE` the server refuses to start
  (`ksor-open-restricted`), because anybody could then read that group's pages.
- **`KSOR_AUTH=disabled-behind-gateway`** is for a server that only your own gateway can
  reach, when that gateway already checks who is asking. ksor checks nobody and
  serves every group in `KSOR_AUDIENCE`. Close the port to everything else: whoever gets
  round the gateway reads those pages. ksor's own history then says `anonymous` for every
  reader, so keep the names in your gateway's log.
- **`KSOR_AUTH=disabled-local`** is for your own machine. A host refuses it. Keep no proxy
  or tunnel in front of it: ksor cannot see one, and everybody it lets in reads what the
  server serves. With a group in `KSOR_AUDIENCE` it refuses to start when
  `KSOR_ALLOWED_HOSTS` names a host that is not this machine.

**Set this on every host:**

```sh
KSOR_SNAPSHOT_KEYS=k1=<what `openssl rand -hex 32` prints>
```

It is what lets an assistant read the same version of the record it has just
searched. Without it nothing fails visibly: after a restart, or on a second copy
of the server, `read` moves to the newest version and says `refreshed (invalid)`.
Use the same value on every copy. `k1` is only a label. To change the key, put the
new one first and keep the old one for 30 minutes: `k2=<new>,k1=<old>`.

### Give the server a login that can only read

Publishing changes the database, and the agent server only reads it. So give the server
a login of its own. Somebody who gets into the server, or sees its settings, then cannot
change, withdraw or delete a document through the database. Do this after
`pnpm provision`:

1. **Make the login.** Open the database with the login in your `.env`, in `psql` or in your
   host's SQL editor, and run these two lines. For `<password>`, use what
   `openssl rand -hex 24` prints:

   ```sql
   CREATE ROLE ksor_server LOGIN PASSWORD '<password>';
   GRANT sor_content_runtime TO ksor_server;
   ```

2. **Give it to the server.** On the host, `KSOR_DB_URL` is the address you publish with,
   with the new name and password in it:
   `postgresql://ksor_server:<password>@<host>:5432/<database>`. **Your `.env` and the
   GitHub secret keep the login you publish with.** With the server's login, `pnpm refresh`
   is refused with `permission denied to set role "sor_content_ingest"`, and a withdrawal is
   written in your project only: the server goes on giving the text out.
3. **Restart the server and [check it](#verifying-a-deployment).** If its log says
   `permission denied for table schema_meta`, the second line was not run.

A server that is already running changes over the same way. Nothing is published again.

- **Make it with SQL, not with a button at your host.** Neon's documentation says that a
  login made in its console gets administrator rights (read 2026-12-25).
- **It still reads everything that is stored**: restricted documents, and drafts and
  withdrawn ones too. Keep its password as you keep the other one.
- **It writes one thing, the log of reads.** It can add a line, a false one
  too, and cannot read, change or delete one. So do not use a read-only copy of the database,
  or a read-only connection: the server answers, marked `audit: "degraded"`, and the log
  stays empty.
- **Two records on one database server share this right.** The login can read both. Give
  them separate database servers if that matters.

Every change to ksor runs these two lines on Postgres 17 and asks a server that uses the
login. Not tried by us on a managed host.

### Set these once auth is ON

| variable                       | what                                                                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_ALLOWED_HOSTS`           | the host name clients use, without `https://`, such as `records.example.com`. A request for any other is refused. Several: commas between them |
| `KSOR_READER_LIMIT_PER_MINUTE` | how many requests each signed-in reader may send                                                                                               |
| `KSOR_ALLOWED_ORIGINS`         | web pages that may call the server, such as `https://app.example.com`                                                                          |
| `KSOR_SSO_ISSUER`              | one more check on each token                                                                                                                   |

**Set `KSOR_READER_LIMIT_PER_MINUTE` before you open a record to the public.** Each
search costs an embedding call on your key. `60` lets a person send 60 at once and
then one a second; past that the server answers `429` before it does any work.

- **Each copy of the server counts for itself**, so three copies allow three times
  the number. Set a spending limit with your provider too.
- **A service that signs in once for many people is one reader.** Leave the limit
  unset, or high enough for that service.
- With `disabled-public` or `disabled-behind-gateway` nobody is identified, so it has no
  effect. Limit by address at your host, or in your gateway.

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

The agent server has sign-in that keeps people out. The **site** has none that does,
with [its own sign-in](#sign-in-on-the-website) on or off, and the way to protect it is
to put something in front of it. Pick the row you have.

### "Everyone must sign in before reading anything"

**Put a gate in front of the whole site.** Nothing in ksor changes, and it protects
every file, because the request never reaches them.

| host            | what to turn on                                                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel          | Deployment Protection (password, or SSO on paid plans)                                                                                                                                       |
| Cloudflare      | Cloudflare Access in front of the deployment                                                                                                                                                 |
| your own server | one password for everybody: [below](#a-staff-site-behind-a-password). A name for each reader: your sign-in service in front, with oauth2-proxy, nginx `auth_request` or Caddy `forward_auth` |

### "Some documents are restricted, most are not"

**Publish two builds from one repository.** A build holds only what its readers may
see. The rest is not hidden in it, it is not there.

| build        | command                                    | where it goes                                   |
| ------------ | ------------------------------------------ | ----------------------------------------------- |
| for everyone | `pnpm build`                               | your public address                             |
| for staff    | `KSOR_AUDIENCE=public,internal pnpm build` | a second address, behind one of the gates above |

- **Name the group first**, under `audiences:` in `.ksor/governance.yaml`. A group it
  does not name is refused.
- **Both write to `system/site/out/`.** Upload each one before you build the next, or
  give each its own job. Build the public one last, so that the folder left on your machine
  is one that anybody may see.
- **A page that was public stays on the public site** until you build that site again and
  replace it. Copies that people or search engines have already taken are out of your
  hands.
- **Put `KSOR_AUDIENCE` on the command, not in `.env`.** The site build does not
  read it from there, and builds the public site.
- **`public` must be in the list.** Staff read the public pages too, so
  `KSOR_AUDIENCE=internal` alone is refused (`ksor-viewer-omits-public`).
- **The staff pages say so.** Each carries the label "not for publication", and asks search
  engines to stay away. That is not a lock.
- **To look at a restricted page while you write it**:
  `KSOR_AUDIENCE=public,internal pnpm dev`. A plain `pnpm dev` shows the public
  site, so the page is a `404` there. `pnpm dev` opens on your own computer only;
  `KSOR_DEV_HOST=0.0.0.0` in front of it opens it to everybody on your network.
- **On Vercel**, make a second project from the same repository, add
  `KSOR_AUDIENCE=public,internal` to its environment variables, and turn on
  Deployment Protection. Not tried by us.

For agents it is the same: a second copy of the agent server with
`KSOR_AUDIENCE=public,internal`, its own address, and sign-in on. It refuses to start
when it is open to everyone ([`KSOR_AUTH`](#settings-for-the-agent-server)).

### A staff site behind a password

This adds a staff site to [Your own server](#your-own-server), for a group you named
`staff`. Do it in this order, so that the password is there before the pages.

1. Point a second name, here `staff.example.com`, at the server.
2. On the server, in `my-record`, turn a long password into the form Caddy keeps. It asks
   for the password twice:

   ```sh
   docker compose exec web caddy hash-password
   ```

3. Add this to the end of `system/server/caddy/Caddyfile`, with what it printed in place of
   `<hash>`. `staff` is the user name:

   ```
   staff.example.com {
   	basic_auth {
   		staff <hash>
   	}
   	import site /srv/www/staff
   }
   ```

4. Send the file, and check that the new address asks for the password. This must print
   `401`:

   ```sh
   S=you@records.example.com
   ssh $S 'mkdir -p my-record/www/staff'
   rsync -a system/server/ $S:my-record/
   ssh $S 'cd my-record && docker compose exec web caddy reload --config /etc/caddy/Caddyfile'
   curl -s -o /dev/null -w '%{http_code}\n' https://staff.example.com/
   ```

5. Build and send the staff site, then the public one. Do both after every change, and after
   a withdrawal above all:

   ```sh
   S=you@records.example.com
   KSOR_AUDIENCE=public,staff pnpm build && rsync -a --delete system/site/out/ $S:my-record/www/staff/
   pnpm build && rsync -a --delete system/site/out/ $S:my-record/www/public/
   ```

**What one password does not give you:**

- **No names.** Everybody signs in as `staff`, so nobody can say who read what.
- **The pages are private only as long as the password is.** Somebody who leaves still knows
  it. Change it that day: steps 2 to 4 again, with the new form in place of the old one.
- **It covers the website only.** Do not put a staff agent server behind it: that one needs
  sign-in ([authorization.md](./authorization.md)).

Pages that only some signed-in readers can open, on one site and by name, are not built.

### "Different readers see different documents, decided per request"

**Run one agent server per audience.** A server serves ONE list, read from
`KSOR_AUDIENCE` when it starts; every caller with a valid token for it sees the
same documents. What it adds to the site is the record of who read what, for as
long as [you keep it](./ingesting.md#how-long-reader-history-is-kept).

**Or split the record.** Content that only some people inside one group may see
usually belongs in its own record, with its own gate.

**Or change the site.** `system/site` is yours: you can run it as a server
and filter per request. That filter is then yours to test. ksor's guarantee is
that a restricted document is **absent** from what is published, and a filter that
is bypassed serves it.

### What does NOT work

**Hiding content behind a signed-in check in the browser.** If the page was built
with the content in it, `curl` and every crawler see it.

## Sign-in on the website

Readers can sign in with your own provider, and the navigation bar shows their
name. It is off until you turn it on.

- **It makes no page private.** Every published page stays open to anyone who has its
  address. To keep people out, use one of the answers above.
- **It needs a server.** The website is then a Node.js program that you run, keep up to
  date and pay for. GitHub Pages, S3 and plain nginx cannot offer it.

### Turning it on

1. Set the site's address in the frontmatter of `instance.md`, as your readers open it:

   ```yaml
   site:
     url: https://your-site.example.com
   ```

2. At your provider, register a **web application** with these two addresses, letter for
   letter. The build prints them for you.

   | what the provider calls it          | value                                         |
   | ----------------------------------- | --------------------------------------------- |
   | callback, or redirect URI           | `https://your-site.example.com/auth/callback` |
   | logout, or post-logout redirect URI | `https://your-site.example.com/`              |

3. Set these in `.env`, or in your host's environment:

   ```sh
   KSOR_SITE_CLIENT_ID=your-client-id
   KSOR_SITE_CLIENT_SECRET=your-client-secret
   KSOR_SSO_URL=https://your-sso.example.com
   KSOR_SITE_SESSION_SECRET=          # openssl rand -hex 32
   ```

4. `pnpm build`, then `pnpm start --hostname 127.0.0.1`. With npm, the second one is
   `npm --prefix system/site start -- --hostname 127.0.0.1`. It listens on port 3000, or on
   `PORT`, and only to programs on the same machine: without the option it is open to your
   whole network. Readers come through an https proxy in front of it. **To keep it running
   on a server of your own**, follow [the next part](#sign-in-on-your-own-server).

**Build again and restart after every change, and after a takedown above all.** Until
then a running server can go on giving out a page that was withdrawn.

- **The provider** can be any that publishes `/.well-known/openid-configuration`.
  `KSOR_SSO_URL` is the address that document gives as its `issuer`. If yours gives a
  web application no secret, leave `KSOR_SITE_CLIENT_SECRET` out.
- **`KSOR_SITE_SESSION_SECRET` is needed only where the site runs.** Do not give it to
  the build.
- **On your own machine**, set `KSOR_SITE_ORIGIN=http://localhost:3000`, and register
  `http://localhost:3000/auth/callback` and `http://localhost:3000/` as well.
- **A server that reaches the internet only through a proxy** needs
  `NODE_USE_ENV_PROXY=1` beside `HTTPS_PROXY`, and `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`
  when the proxy has a certificate authority of its own. Set them where `pnpm start`
  runs, not in `.env`. Node.js takes no notice of `HTTPS_PROXY` alone.
- **A service manager** that signals only the program it started should run
  `node next-no-telemetry.mjs start` in `system/site`: package managers do not pass a
  stop signal on.

| setting                  | when you need it                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KSOR_SITE_SESSION_DAYS` | to change how long a reader stays signed in after their last visit: 1 to 400 days, 30 when unset                                                                    |
| `KSOR_SITE_SIGN_OUT_URL` | your provider's document names no `end_session_endpoint`. Give its sign-out address, with `{return}` for the way back: `https://sso.example.com/logout?to={return}` |
| `KSOR_SITE_KEEP_TOKENS`  | your own server routes [call your provider's services](#calling-your-providers-services)                                                                            |
| `KSOR_BASE_PATH`         | the site is under a path. Set it for `pnpm build`; the two addresses become `/your-path/auth/callback` and `/your-path/`                                            |

### Sign-in on your own server

This runs the signed-in website inside the recipe [Your own server](#your-own-server),
behind the same Caddy. It comes back by itself after a restart. Do that recipe with the
four changes below, whether the server is new or already runs your website as files. We
followed this text on 2026-12-23 with Docker 29, Caddy 2 and Dex as the sign-in provider,
on a test machine without a public name.

Do steps 1 to 3 [above](#turning-it-on) first, on your own machine: the site's address,
the two addresses at your provider, and the settings in your `.env`.

**1. Three files in `system/server/`.** In `compose.yaml`, add a service:

```yaml
services:
  # web and agent, as in that recipe
  site: # no `ports` line: only Caddy can reach it
    build: ./site
    restart: unless-stopped
    env_file: site.env
```

In `caddy/Caddyfile`, your own name now reads as follows. The last line took the place of
`import site /srv/www/public`:

```
records.example.com {
	@agent path /mcp /mcp/* /ready /health /.well-known/oauth-protected-resource*
	reverse_proxy @agent agent:80
	reverse_proxy site:3000
}
```

The third file is new, `system/server/site/Dockerfile`:

```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY app/package.json app/pnpm-lock.yaml app/pnpm-workspace.yaml ./
COPY app/system/site/package.json system/site/
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && \
    pnpm install --prod --frozen-lockfile --filter site && \
    rm -rf /root/.npm /root/.cache /root/.local
COPY app/ ./
WORKDIR /app/system/site
USER node
CMD ["node", "next-no-telemetry.mjs", "start"]
```

**2. One more settings file on the server.** After `ssh you@records.example.com`:

```sh
mkdir -p my-record/site
nano my-record/site.env
chmod 600 my-record/site.env
```

It holds four lines, each `NAME=value`:

| setting                    | where the value comes from                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `KSOR_SITE_CLIENT_ID`      | your provider shows it when you register the website                                                        |
| `KSOR_SITE_CLIENT_SECRET`  | the same page at your provider. If it gives you none, leave the line out                                    |
| `KSOR_SSO_URL`             | your provider's address, the same as in your own `.env`                                                     |
| `KSOR_SITE_SESSION_SECRET` | you make it: what `openssl rand -hex 32` prints. Keep it: with a new one, every reader has to sign in again |

**3. Send it and start it.** These lines take the place of step 3 of that recipe, the first
time and for every update. The website does not answer for about a second while the new one
takes over:

```sh
S=you@records.example.com
ssh $S 'cd my-record && rsync -a --delete agent site before/'
rsync -a system/server/ $S:my-record/
pnpm build && rsync -aR --delete --exclude node_modules --exclude .next/cache --exclude .next/dev package.json pnpm-lock.yaml pnpm-workspace.yaml system/site $S:my-record/site/app/
rsync -aR --delete Dockerfile package.json pnpm-lock.yaml pnpm-workspace.yaml instance.md system/gateways $S:my-record/agent/
ssh $S 'cd my-record && docker compose up -d --build'
```

Was the website already there as files? Then Caddy still has the old `Caddyfile`. Once, on
the server, in `my-record`:
`docker compose exec web caddy reload --config /etc/caddy/Caddyfile`.

**4. Check it.** This prints `{"signedIn":false}`. Then open the site and sign in:

```sh
curl -s https://records.example.com/api/me/
```

If signing in fails, `docker compose logs site` on the server says why. More:
[When something is missing](#when-something-is-missing).

**To go back** to the website and the agent server as they were before the last step 3:

```sh
S=you@records.example.com
ssh $S 'cd my-record && rsync -a --delete before/agent before/site . && docker compose up -d --build'
```

Not after the very first step 3: there is no earlier signed-in website yet, and the build
stops with `failed to read dockerfile`.

**After you withdraw a page or give it fewer readers**, do step 3, then delete the copy in
`before/`, [as in that recipe](#changing-it-later). Until step 3 has run, the website goes
on giving the page out. Was your website there as files before? Delete `my-record/www/public`
too, once: nothing serves those files now, and they still hold the page.

- **In an npm project**, write `package-lock.json .npmrc` in place of
  `pnpm-lock.yaml pnpm-workspace.yaml` in both `rsync` lines, and in the `Dockerfile` put
  these three lines in place of everything from the first `COPY` to the end of `RUN`. In a
  bun project: not tried by us.

  ```dockerfile
  COPY app/package.json app/package-lock.json app/.npmrc ./
  COPY app/system/site/package.json system/site/
  RUN npm ci --omit=dev --workspace system/site && rm -rf /root/.npm
  ```

- **[A staff site behind a password](#a-staff-site-behind-a-password) as well?** That one
  stays files. These lines take the place of its step 5. Run them before step 3 each time,
  because the next build removes the folder they send:

  ```sh
  S=you@records.example.com
  KSOR_SITE_CLIENT_ID= KSOR_AUDIENCE=public,staff pnpm build && rsync -a --delete system/site/out/ $S:my-record/www/staff/
  ```

- **The newest Node.js**: on the server, `docker compose build --pull agent site && docker compose up -d`.

### What it keeps, and for how long

One sealed cookie in the reader's browser, which no script on the page can read. It
holds their id, name and email, and the ID token that says so, which many providers ask
for at sign-out. Nothing is kept on the server, and no access token at all.

- **One person cannot be signed out from the server.** Changing
  `KSOR_SITE_SESSION_SECRET` signs everyone out.
- **Somebody you remove at the provider** keeps their name on the page for as long as they
  go on visiting, because the days start again at each visit. A copy of the cookie works
  as long. That is fine while a sign-in opens nothing. Do not build a private page on it.
- **The cookie also goes to the agent server** when both share one address. It opens
  nothing there.

Signing out ends it here and at the provider. If your provider offers no way to do that,
the reader is told they may still be signed in there. The last page is often the
provider's, with a link back to your site. And some providers keep a reader who presses
Cancel on an error page of their own: your site is as they left it.

### When something is missing

| what you see                                   | why, and what to do                                                                                                                                                                                              |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the build stops with `ksor-sign-in-incomplete` | the provider or the site's address is missing. It names which                                                                                                                                                    |
| signing in answers `ksor-sign-in-unavailable`  | the running server has no usable setting. The pages still work, and the log names it                                                                                                                             |
| `pnpm start` stops with `ksor-site-changed`    | `pnpm dev` left a draft's sim in the folder the server hands out. Build again, and do not run `pnpm dev` where the real site runs                                                                                |
| signing out answers "You were not signed out"  | a proxy sends `Referrer-Policy: no-referrer`, which hides the site a form came from. Send `same-origin` instead: it tells other sites as little                                                                  |
| "The sign-in service did not answer"           | your provider is down, or this server cannot reach it. Reading works and nobody is signed out. The log gives the reason: a name that is not found, or a certificate error, often means [a proxy](#turning-it-on) |

### Calling your provider's services

ksor needs no token after sign-in, so it keeps none. If your own server routes call
services that accept your provider's tokens, set `KSOR_SITE_KEEP_TOKENS=1`. The access
and refresh tokens then stay in the sealed cookie and are renewed.

**One condition: your provider must accept the same refresh token twice within ten
seconds or more**, or never replace one. Providers call this a reuse interval, a
rotation overlap or leeway. Without it, two renewals at the same moment can look like
theft, and the provider ends the reader's sign-in. Set it before you turn this on: both
providers we tried had it off.

Signing out ends the refresh token only if your provider's document names a
`revocation_endpoint`. Without one, a copy of the cookie goes on getting new access tokens
for as long as your provider allows.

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
signed in or another site's page sent the request. Save things under `id`, never under
the email: an email can move to another person. Never send `accessToken` to the page.

### Sign-in on Vercel

The `vercel.json` in your project serves the site as files. With sign-in on it has to be
a Next.js service. Change the `site` block to:

```json
"site": {
  "root": "system/site",
  "framework": "nextjs",
  "installCommand": "cd ../.. && pnpm install --no-frozen-lockfile",
  "buildCommand": "cd ../.. && pnpm exec ksor build --allow-unverifiable-ledger && pnpm -C system/site build"
}
```

A live project runs in this form. We have not deployed it ourselves, so check the whole
sign-in after your first deploy. A preview deployment has another address, so signing in
there takes the reader to the real site. Cloudflare Workers: not tried by us.

### Coming from the old sign-in

It ran in the browser and is gone. A build that finds its settings stops with
`ksor-sign-in-moved` and prints the new lines with your values in them. On a static host
sign-in is no longer possible: move the site to a server, or delete the old lines.

## Verifying a deployment

```sh
B=https://your-host

curl -s $B/ready                               # {"ready":true}: the database answers
curl -s -o /dev/null -w '%{http_code}\n' $B/   # 200: the site is served

curl -s $B/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search",
       "arguments":{"query":"a question your documents answer","k":1}}}' \
  | sed -n 's/^data: //p' \
  | node -p 'const r = JSON.parse(fs.readFileSync(0)); JSON.stringify(r.result?.structuredContent ?? r, null, 2)'
```

With sign-in on, add `-H "authorization: Bearer <token>"` to the last one. Its last two
lines only make the reply easy to read. `"k":1` asks for one passage.

**Do not skip the search.** It is the only one of the three that uses the
provider key: with a wrong key `/ready` is still `true`. What the reply holds
tells you what to do:

| in the reply                                                        | it means                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"ok": true`, your document under `stable_id`, no `degraded_reason` | it works                                                                                                                                                                                                                                        |
| `degraded_reason`, with or without an answer                        | the server's provider key is wrong or out of quota. An answer beside it matched words only                                                                                                                                                      |
| `"reason": "unpublished"`                                           | nothing was ever published: `pnpm refresh` ([ingesting.md](./ingesting.md))                                                                                                                                                                     |
| `"reason": "abstained"`                                             | it looked, and nothing it may show you answers the question ([more](./ingesting.md#it-says-it-does-not-know))                                                                                                                                   |
| `ksor-uncalibrated`                                                 | the floor in `instance.md` is not valid, so it declines everything: calibrate                                                                                                                                                                   |
| `Unexpected end of JSON input`                                      | something else answered. Run it again without the last two lines, and read what came. A web page: the rule that sends everything to the site comes before the one that serves `/mcp`. `host not allowed`: `KSOR_ALLOWED_HOSTS` has another name |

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
- **`generation`** is the version being served and the commit that was checked out when
  it was published. It is read again on every check, so a publish shows here without a
  restart. `-dirty` after the commit means something was not committed when it was
  published: run `ksor build`, commit, and publish again. The website's `llms.txt`
  names another commit, the last one that changed the record, so it can be older while
  both show the same record. They do when this prints nothing:
  `git log <the one in llms.txt>..<the one here> -- knowledge instance.md .ksor`.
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
