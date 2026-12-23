---
"@panaversity/ksor": patch
---

Upgrading an older project leaves you much less to do by hand.

- **`ksor migrate --write-site --write` now also updates the files outside the website
  that you never changed**: `AGENTS.md`, `README.md`, the skills, `Dockerfile`,
  `vercel.json`, `.env.example` and others. A file counts as unchanged only when it is
  byte for byte what ksor wrote for your project. The new one has your project's name,
  your package manager's commands and the sample approver your policy names. A file you
  changed is never touched: it is named, now with "(you changed it)".
- **It says why it leaves a file.** A workflow whose new version does something else is
  left to you, and so is `.mcp.json`, because the new ones would start to act by themselves.
- **It does not take away what it cannot read or see.** A `package.json` it could not read
  was replaced by ksor's, and your packages were gone: now it stops and writes nothing. It
  does not write through a link into another folder, and it no longer writes over changes
  you had not committed when it does not know which version your site came from.
- **An upgrade that was interrupted can be run again.** It used to say that there was
  nothing left to do.
- **It asks about a file it cannot merge well.** If you and ksor both added the same thing,
  the file is named and the command stops, instead of the build stopping later. What you
  wrote at the end of a file stays there, with nothing to settle.
- **Your newer versions stay.** A package you had moved past ksor's version is no longer
  put back to the older one.
- **A site with its own sign-in, or its own 404 page, keeps it.** ksor's files for the same
  thing are left out, and named. Such a site runs on a server after one changed line in
  `next.config.mjs`, and the guide gives it.
- **It names pages of your record that exchange messages with your site**, because those
  stopped working in 0.0.75 with nothing to say so. The upgrade guide says what to change.
- **Your changes to the `format-checker` skill text stay.** Only the program beside it is
  replaced.
- **It prints the steps that are left**, once nothing is left to settle, and lists the
  scripts it added to your `package.json`. One step is new: `typecheck` in `system/site`
  names a file that does not fit in seconds, before the long build.
- **It names an old `buildCommand` in `vercel.json`** and gives the one for your package
  manager, for a file it leaves to you.
- **It no longer warns a project that has no database** about withdrawals in one.
- **`ksor build` says when a withdrawal withdraws nothing.** Before 0.0.76 a mistyped name
  was recorded as a withdrawal, and the page stayed published. The build now names it,
  the page probably meant, and the two commands that put it right.
- **`ksor build` says when `site.url` is missing**, because the website's `sitemap.xml` is
  then empty.
- **On Vercel, a build that passes no longer prints a line that looks like a failure.** It
  still says how much of the history it compared with.
- The upgrade guide gives the npm command that keeps the exact version, and reminds you to
  read it again after you install the new one.

You have nothing to do beyond the upgrade itself. If you moved a page file of ksor's, or
your project approves documents with a script of its own, read what the guide says about it.
