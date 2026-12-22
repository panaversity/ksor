---
status: draft
date: 2026-12-22
claim: one source, two surfaces — a process an author draws is text in the record, so a person sees the picture and an agent reads and cites exactly what it was drawn from
---

# Diagrams, and wide tables on a phone

## 1 · Diagrams

An ordinary fence whose language is `mermaid`. Already CommonMark, and the
block GitHub draws, so `knowledge/` gains no grammar.

| Surface                           | Behaviour                                                       |
| --------------------------------- | --------------------------------------------------------------- |
| site pages                        | an SVG drawn at build time, once per theme; no script, no fetch |
| `/md/`, `llms-full.txt`, MCP door | the author's source, unchanged                                  |
| screen reader                     | the author's source, beside the picture                         |
| record checker, chunker, ingest   | nothing new: it is code                                         |

- **One that cannot be drawn is shown as its source**, and the build warns with
  the record's file and line. It does not refuse, unlike maths: the source is
  readable, and a diagram GitHub accepts must not stop a site.
- **One that would make the browser fetch something** (an image node pointing
  at another host) is not drawn either.
- mermaid runs at `securityLevel: strict`, which a diagram cannot loosen:
  markup in a label is shown as text and a `javascript:` link is dropped.
- A diagram narrows with its column by a quarter at most, then scrolls in its
  own frame.

## 2 · Tables

In a column under 36rem, a table of three or more columns is one card per row:
the first cell is the title, every other value sits under its column's name.
Nothing changes in the Markdown, or in a wider column. Table roles are written
out, because `display: block` drops them in some browsers.

## 3 · Acceptance

`packages/ksor/src/mermaid-rule.test.ts`, `table-rule.test.ts`, and the browser
case in `scaffold-e2e.integration.test.ts`.

## 4 · Out of scope

Editing or zooming a diagram, other diagram languages, and a refusal in the
record checker, which would put mermaid in the kernel.
