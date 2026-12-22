---
"@panaversity/ksor": patch
---

Two fixes to the scaffolded site, both reported from a live project.

**The site staged the record five times per load instead of once.** Each of its five collections made its own filtered copy of `knowledge/`, and a build loads the configuration twice, so a fresh project staged ten times per build. On a large record that was tens of seconds, and under `pnpm dev` pages opened together could wait out the staging lock and answer 500. The collections now share one staging.

**A comment after a value in `.env` became part of the value.** `NEXT_PUBLIC_KSOR_SSO_URL=https://sso.example.com   # our issuer` built a sign-in address ending in `# our issuer`, with no warning. The site now reads the root `.env` with the same parser the `ksor` command uses, so a line means one thing to both.

Existing projects get both with `ksor migrate --write-site --write --actor human:<you>`; a project that has customised `system/site` should copy the changes to `source.config.ts`, `next.config.mjs` and the new `lib/public-env.mjs` by hand.
