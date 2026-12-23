#!/usr/bin/env node
// Did the document keep its source's load-bearing values?
//
//   node verify.mjs <extraction.txt> <document.md>
//
// Exit 0 when every load-bearing token in the document's BODY appears in the
// extraction; exit 1 and print each one that does not, with its lines.
//
// What "load-bearing" means here: numbers (with their separators — 10,000 and
// 10000 are different claims about the source), a day or year with its English
// month (1 July), codes (HR-14), and runs of two or more capitalised words (a
// name). Matched case-folded and with whitespace collapsed, because an
// extraction shouts its headings and wraps its lines.
//
// Each is compared WHOLE, never as a piece of something longer: a source that
// says 2026 and 12 days does not say 20 weeks or 2 days. Three figures count as
// said without standing alone: either end of a range (10-20), the year of a
// full date, and the figure in a code. So a value written another way than the
// source wrote it (9:30 for 09:30) is reported too: copy it as it stands.
//
// What this proves, and no more: a token that PASSES is present in the source.
// It cannot tell which sentence it came from, or its unit. A token that FAILS was changed or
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

const textOf = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(
      error.code === "ENOENT"
        ? `there is no file ${file}: check the name, and the folder you are in`
        : `${file} cannot be read as a file (${error.code})`,
    );
    process.exit(1);
  }
};

// One spelling for what a PDF and a person write differently: the end of a
// line, an accent stored as its own character, and the dash of a range or a
// code, which is rarely a hyphen.
const read = (file) =>
  textOf(file)
    .replace(/\r\n?/g, "\n")
    .normalize("NFC")
    .replace(/(?<=[\p{Lu}\p{Nd}])[\u2010-\u2015\u2212](?=\p{Nd})/gu, "-");
const fold = (s) => s.toLowerCase().replace(/\s+/g, " ");

// \p{Nd}, not \d: a record may be written with any script's digits.
const NUMBER = /\p{Nd}[\p{Nd},.:/-]*\p{Nd}|\p{Nd}/gu;
const CODE = new RegExp(`(?<![\\p{L}\\p{Nd}])\\p{Lu}+[-/]?(?:${NUMBER.source})`, "gu");
// Capitalised, because the "may" in "level 3 may approve" is not a month. `\s`
// and not a space, because a paragraph wraps between a day and its month.
const MONTH = `(?:Sept|${"January February March April May June July August September October November December"
  .split(" ")
  .flatMap((m) => [m, m.slice(0, 3)])
  .flatMap((m) => [m, m.toUpperCase()])
  .join("|")})`;
const NTH = "\\p{Nd}{1,4}(?:st|nd|rd|th)?";
const DATE = new RegExp(
  `(?<![\\p{L}\\p{Nd}])(?:${NTH}\\s${MONTH}|${MONTH}\\s${NTH})(?![\\p{L}\\p{Nd}])`,
  "gu",
);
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
const inWord = /[\p{L}\p{Nd}]/u;
const said = (words) => {
  for (let at = folded.indexOf(words); at !== -1; at = folded.indexOf(words, at + 1)) {
    if (!inWord.test(folded[at - 1] ?? "") && !inWord.test(folded[at + words.length] ?? "")) {
      return true;
    }
  }
  return false;
};

// Body only: frontmatter is the agent's own words by design (title,
// description, ids). Footnote labels and definition prefixes are ids too, a
// relative link names a file, and the number that opens a list item is a
// position. No line is dropped, so that a value can be named by its own.
const body = read(documentPath)
  .replace(/^---\n[\s\S]*?\n---\n?/, (frontmatter) => frontmatter.replace(/[^\n]/g, ""))
  .replace(/\[\^[^\]]+\]:?/g, " ")
  .replace(/\]\((?!\w+:)[^)\n]*\)/g, "]")
  .replace(/^(?:[^\S\n]|>)*\d{1,3}[.)](?=\s)/gm, " ");

/** Each value the source does not hold, and the lines it stands on. */
const missing = new Map();
const report = ({ 0: token, index }) => {
  const value = token.replace(/\s+/g, " ");
  const line = body.slice(0, index).split("\n").length;
  missing.set(value, (missing.get(value) ?? new Set()).add(line));
};
for (const match of body.matchAll(NUMBER)) if (!numbers.has(match[0])) report(match);
for (const pattern of [CODE, DATE, NAME]) {
  for (const match of body.matchAll(pattern)) if (!said(fold(match[0]))) report(match);
}
if (missing.size === 0) {
  console.log("ok: every number, date and name is in the source");
  process.exit(0);
}
console.log(`not in the source, by line of ${documentPath}:`);
const inOrder = [...missing].map(([value, lines]) => [value, [...lines].sort((a, b) => a - b)]);
for (const [value, lines] of inOrder.sort(([, [a]], [, [b]]) => a - b)) {
  console.log(`  line ${lines.join(", ")}: ${value}`);
}
process.exit(1);
