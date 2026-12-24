---
"@panaversity/ksor": patch
---

**`pnpm dev` shows its first page sooner on a large record.** The preview runs in several processes, and each prepared the whole record in turn. Now a process that waited for another takes its result, when nothing has changed since. On a record of 724 pages the first page came after about 65 seconds, where 0.0.79 took about 115. What is published is the same, byte for byte. Your site has this after `ksor migrate --write-site --write`.

**`ksor migrate --write-site` is easier to read, and says more:**

- A long file is shown as the lines that changed. A style sheet of 7,600 lines with 325 new ones was shown as a whole removed file and a whole new one.
- It names your scripts and workflows that look for `ksor-generated-stale` and not for `ksor-approval-outdated`. Such a script stops at a page whose title alone changed: let it look for both.
- It gives the command that shows ksor's change for each file you deleted or moved, not only for the first.
- It lists both copies of the format checker's program among the files it updates.
- Its note about an old `buildCommand` in `vercel.json` now says when it matters: when Vercel builds from your Git repository, and not for an upload with the `vercel` command.

**A build says when sign-in on the website is off by mistake.** With a setting such as `KSOR_SITE_CLIENT_SECRET` or `KSOR_SITE_SESSION_SECRET` there, and no `KSOR_SITE_CLIENT_ID`, the site has no sign-in. The build now says so in one line. A project that sets only `KSOR_SSO_URL`, for its agent server, sees nothing new.

**`pnpm start` before the first build says to run `pnpm build`**, and no longer prints a stack trace (`ksor-site-not-built`).
