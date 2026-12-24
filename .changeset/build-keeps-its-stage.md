---
"@panaversity/ksor": patch
---

**A build stops when a preview or another build of the same project gets in its way.** All of them keep their pages in one working folder, each what its own readers may see, so a site built at the same moment could hold drafts or pages for other readers. The build now notices, stops with `ksor-stage-changed` and leaves no site behind. Close the preview and build again. A preview may stay open, but do not use it or save a page until the build has ended.

Your site has this after `ksor migrate --write-site --write`. Until then, close the preview before you build a site to publish.
