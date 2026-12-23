---
"@panaversity/ksor": patch
---

**The Cloudflare Worker page now works from start to finish.** It left out the provider key, so a Worker set up exactly as written answered `503` to everything. `docs/deploying-workers.md` now has every step with its command: connect the database, two files, try it on your machine, two secrets, deploy, check, go back.

**"Verifying a deployment" in `docs/deploying.md` asks one real question.** A server with a wrong provider key looks healthy until somebody searches. The page says what each reply means and what to do about it.

**`docs/deploying.md` opens with one numbered list, from an empty folder to a live record.** It puts measuring the floor before building the agent server, because the server carries its own copy of `instance.md`. The page is more than a third shorter. It now says where to name the person who approves, before the first approval, lists what stops a container from answering, gives an nginx setup that serves both surfaces, and shows how to publish a public and a staff site from one repository. Its way out of a Vercel import that serves nothing now uses a build command that works there: Vercel fetches ten commits, and `pnpm build` refuses a history that short. A quotation about Vercel that is not in Vercel's guide is gone.

**New answers in the packaged docs.** `docs/ingesting.md` lists what to check when the record says it does not know and you think it should, and how to choose between withdrawing, replacing and restricting a document. `docs/serving.md` shows how to try the agent server with no provider key, and how to connect an assistant in each of three cases. After `ksor calibrate`, a container or a Worker has to be built and deployed again: the pages used to say "restart", which changes nothing there.

**New projects get a README more than a third shorter, and an `AGENTS.md` that points at sections.** The README holds one whole example document, a list of the words it uses, four deployment settings instead of three, and the way to preview a restricted page (`KSOR_AUDIENCE=public,<audience>`). `AGENTS.md` gives an approve command that works on a new draft, and says what an agent must ask its owner before doing. An existing project keeps its own copies: `ksor init` in an empty folder shows you the new ones.

**The upgrade page goes all the way to a live record.** `docs/upgrading.md` gives the steps for npm and for pnpm, says when to commit, and adds what was missing: the database, the publish, the redeploy, and that the running server goes on answering meanwhile. The command it gave for the database was refused as written. It now lists every file `migrate` leaves to you, and names an exact version for the project you compare with, because pnpm's `@latest` can be a day old. This package's own README now says how to upgrade and how to deploy.
