---
status: draft
date: 2026-12-23
claim: one source, two surfaces — a picture beside a document reaches a phone at a size a phone can load, while the author's own file is still published and the Markdown an agent reads does not change
---

# Pictures that open quickly on a phone

A static export has no image server, so every reader was sent the author's own
file, often a PNG of a megabyte or more. And the address of every picture in the
record sat in a script that every page loads.

## 1 · What a build does

It makes one WebP copy of each PNG and JPEG, at most 1344 pixels wide (about two
for each one of the page's 688px column), quality 80, and offers it beside the
author's file. The browser takes the copy, or the original if it reads no WebP.

| Surface                           | Behaviour                                              |
| --------------------------------- | ------------------------------------------------------ |
| site pages                        | `<picture>`: the copy, then the author's file          |
| `out/`                            | both files; the author's is byte for byte what it was  |
| page scripts                      | name no picture of the record                          |
| `/md/`, `llms-full.txt`, MCP door | the author's link, unchanged                           |
| `pnpm dev`                        | the same copies; a picture added later waits a restart |

- **Both ways of writing a picture are the same picture**: `![alt](file.png)`, and
  `![alt][name]` with `[name]: file.png` anywhere in the document. Both are
  checked, staged and copied, in the preview and in a build. A name that stands
  for a picture on another website is left to the browser.
- **Not copied:** SVG, GIF, WebP, AVIF, an animated PNG, which would keep its
  first frame only, and any picture whose copy would not be smaller.
- **A photo stored on its side** is turned upright before it is copied.
- **Copies come from the stage**, never from `knowledge/`, so a picture only an
  internal or withdrawn document uses has neither file in `out/`.
- **A missing copy never stops a build.** Where the site's own `sharp` is not
  installed, one message says so and the originals are published. A picture that
  cannot be a WebP, such as one more than 16,383 pixels tall, is named and sent
  as it is.
- **Next needs `sharp` too**, for a small preview of each PNG, JPEG, WebP and
  AVIF, and did before this. On a machine with no `sharp` binary at all, that
  step stops the build, and its error says what to install.

## 2 · Where copies live

Kept in `system/site/.next/cache/picture-copies`, which many hosts carry between
builds, under a name made from the picture's bytes and the recipe. Those a build
serves are put in `system/site/.picture-copies` before any page compiles: the
preview's bundler reads nothing under `.next`. That folder ignores itself in
git, so a project made by an older ksor needs no edit.

## 3 · What it costs

- The first build is slower. 51 real pictures, 61 MB, took 10 to 26 seconds on
  four busy cores and made 5 MB of copies; the next build took none. A CI job
  that keeps no cache pays it every time.
- `out/` grows by the copies, because the originals are still published.
- A reader who saves or enlarges a picture gets the copy.
- Copies of pictures since changed or removed stay in both folders. Neither is
  published, and both can be deleted.

## 4 · Acceptance

`packages/ksor/src/picture-rule.test.ts`; the picture and preview cases in
`scaffold-e2e.integration.test.ts`, which also build with `sharp` gone; and the
narrower-viewer case in `visibility-conformance.integration.test.ts`, with a warm
cache.

## 5 · Out of scope

A second size, AVIF, pictures on another host, and a control to open the
author's file.
