---
"@panaversity/ksor": patch
---

**Pictures open much faster, above all on a phone.** The site now sends readers a light WebP copy of each PNG and JPEG, at most 1344 pixels wide, made while it builds. On 51 real pictures that is 5 MB in place of 61 MB. Your own files are still published, and agents still get your Markdown and its links unchanged. Pages also stop loading a list of every picture in the record.

**What you need to do:** update the site with `ksor migrate --write-site --write`, then install and commit the lockfile, because the site now names `sharp` in its `package.json`. With pnpm, a host that installs with `--frozen-lockfile` refuses to build while the lockfile is behind.

The first build of a record with many pictures takes longer. Later builds reuse the copies when your host keeps `system/site/.next/cache`.

If your project replaced `img` in `system/site/components/mdx.tsx`, your version stays and shows the full-size files, until you use `Picture` from `components/picture.tsx`.
