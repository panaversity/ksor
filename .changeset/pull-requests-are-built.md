---
"@panaversity/ksor": patch
---

**Pull requests in a new project are built before you merge them.** The checks in `.github/workflows/validate.yml` gain a second job, `Full build`, which runs your project's own build on every pull request. It finds what the quick checker does not read, and what used to stop your website only after the merge: an approved page edited without a new approval, and a quiz, slide deck or formula the site refuses. It needs no secrets. The quick `Format checker` job is unchanged.

**New projects ask Dependabot to keep pinned versions current.** `.github/dependabot.yml` proposes new versions of the GitHub actions your workflows use, once a month. Under pnpm and npm it also gathers security fixes for packages into one pull request, once you turn on "Dependabot security updates" in the repository's settings. Dependabot has no security updates for bun, and the file says so.

**What to do in an existing project:** `ksor migrate` does not touch `.github`, so copy both files from a fresh `ksor init`, as `docs/upgrading.md` shows. If you approve pages after merging, change that first: with the new job, a pull request that edits an approved page fails until `ksor approve` has run on its branch.
