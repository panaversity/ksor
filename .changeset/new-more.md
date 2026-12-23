---
"@panaversity/ksor": patch
---

**`ksor migrate --write-site` tells you what it leaves to you.** An owner who came from 0.0.41 found eleven kinds of file that ksor had changed and the upgrade had not mentioned. It now names each file outside the website that changed since your project's version, and says whether you have it and whether you ever changed it. It ends with the next steps, in your own package manager's words: install, build, check, commit.

It also does more of the work itself:

- It adds `.ksor/people.yaml`, `.gemini/settings.json` and the program that checks a converted document, if your project never had them. A file you deleted stays deleted.
- It lets git see `.ksor/people.yaml` in a project whose `.gitignore` hid it. `ksor build` refuses that state.
- With the website, it gives your root `package.json` the `preview` and `start` scripts, and in an npm or bun project the `overrides` the new site needs. An entry of yours stays as it is.
- It asks for `--actor` only when what it would write needs a name.

**A website build says what it made**: how many documents, which readers they are for, how many were left out and why, and the folder they are in, or for a site built with sign-in, that `start` runs it. If `KSOR_AUDIENCE` stands in your `.env`, it says that the website was still built for everyone: that file is for the agent server. To build for other readers, put it on the command: `KSOR_AUDIENCE=public,staff npm run build`.

**`pnpm dev` names a page that was withdrawn**, and how to bring it back. It already named the restricted ones.

**A picture written as `![alt][name]`, with its file named further down, now shows on the website.** It was left out of the page, and its address stopped `pnpm dev`. The build also checks that the file exists, as it does for `![alt](file.png)`.

**`ksor build` now checks a link or a picture wherever Markdown lets its address stand**: in a quote, in a list, or on the line below the name. It read only an address on a line of its own, so a link to a missing page, or to one its readers may not open, could pass unseen. **What you need to do:** if the build now refuses such a link or picture, correct its address, add the file, or remove it.

**A slide with two bullets no longer runs into the slide's footer on a phone.**

The tutorials and both READMEs show what the commands print today, and `docs/index.md` lists the first lines of a refused start.
