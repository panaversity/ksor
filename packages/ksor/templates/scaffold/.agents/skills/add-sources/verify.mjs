#!/usr/bin/env node
// Did the document keep its source's load-bearing values?
//
//   node verify.mjs <extraction.txt> <document.md>
//
// Exit 0 when every load-bearing token in the document's BODY appears in the
// extraction; exit 1 and print each one that does not, one per line.
//
// What "load-bearing" means here: numbers (with their separators — 10,000 and
// 10000 are different claims about the source), dates, codes, and runs of two
// or more capitalised words (a name). Matched case-folded and with whitespace
// collapsed, because an extraction shouts its headings and wraps its lines.
//
// Each is compared WHOLE, never as a piece of something longer: a source that
// says 2026 and 12 days does not say 20 weeks or 2 days. Three things count as
// said without standing alone: both ends of a range (10-20), and the year of a
// full date. So a value written another way than the source wrote it (9:30 for
// 09:30) is reported too: copy it as it stands.
//
// What this proves, and no more: a token that PASSES is present in the source.
// It cannot tell which sentence it came from. A token that FAILS was changed or
// introduced — either way, look at it. It cannot tell a paraphrase from an
// invention, and it cannot see a value that was dropped. It is a floor under
// model-driven conversion, which is highest fidelity for layout and lowest for
// exact values (issue #31).
//
// Plain Node, no dependencies, safe to copy: `.agents/skills/` is the owner's.

import { readFileSync } from "node:fs";

const [, , extractionPath, documentPath] = process.argv;
if (!extractionPath || !documentPath) {
  console.error("usage: node verify.mjs <extraction.txt> <document.md>");
  process.exit(2);
}

// One spelling for what a PDF and a person write differently: an accent stored
// as its own character, and the dash of a range, which is rarely a hyphen.
const read = (file) =>
  readFileSync(file, "utf8")
    .normalize("NFC")
    .replace(/(?<=\p{Nd})[\u2010-\u2015\u2212](?=\p{Nd})/gu, "-");
const fold = (s) => s.toLowerCase().replace(/\s+/g, " ");

// \p{Nd}, not \d: a record may be written with any script's digits.
const NUMBER = /\p{Nd}[\p{Nd},.:/-]*\p{Nd}|\p{Nd}/gu;
// A name is capitalised words on ONE line. `\s+` here would cross a blank
// line, so a `## Meals` heading followed by a paragraph opening `On travel…`
// was extracted as the name "Meals On" and reported as invented — a false
// positive on ordinary markdown, hit on the first document an agent writes
// (found by walking the published 0.0.59).
const NAME = /(?<!\p{L})\p{Lu}\p{Ll}+(?:[^\S\r\n]+\p{Lu}\p{Ll}+)+(?!\p{L})/gu;

const extraction = read(extractionPath);
const numbers = new Set();
for (const [token] of extraction.matchAll(NUMBER)) {
  numbers.add(token);
  const range = token.split("-");
  if (range.length === 2) for (const end of range) numbers.add(end);
  const date = token.split(/[-/.]/);
  if (date.length === 3) for (const part of date) if (part.length === 4) numbers.add(part);
}
const folded = fold(extraction);
const letter = /\p{L}/u;
const named = (name) => {
  for (let at = folded.indexOf(name); at !== -1; at = folded.indexOf(name, at + 1)) {
    if (!letter.test(folded[at - 1] ?? "") && !letter.test(folded[at + name.length] ?? "")) {
      return true;
    }
  }
  return false;
};

// Body only: frontmatter is the agent's own words by design (title,
// description, ids). Footnote labels and definition prefixes are ids too, and
// the number that opens a list item is a position.
const body = read(documentPath)
  .replace(/^---\n[\s\S]*?\n---\n?/, "")
  .replace(/\[\^[^\]]+\]:?/g, " ")
  .replace(/^[\s>]*\d{1,3}[.)](?=\s)/gm, " ");

const missing = new Set();
for (const [token] of body.matchAll(NUMBER)) if (!numbers.has(token)) missing.add(token);
for (const [token] of body.matchAll(NAME)) if (!named(fold(token))) missing.add(token);
for (const token of [...missing].sort()) console.log(token);
process.exit(missing.size === 0 ? 0 : 1);
