import GithubSlugger, { slug } from "github-slugger";
import { describe, expect, it } from "vitest";

import { headingIds, NEWER_LETTERS, slugOf } from "./headings.js";

const ids = (body: string): readonly string[] => headingIds(body).ids;

/**
 * The site makes these with fumadocs' `remark-heading` and github-slugger. That
 * they agree on a built page is `scaffold-e2e.integration.test.ts`'s to hold.
 */
describe("headingIds: the addresses the site gives a document's headings", () => {
  it("lowercases, drops punctuation and keeps `_`, one hyphen per space", () => {
    expect(ids("# Returns & refunds: 1.2 - what's new?\n\n## Why `max_tokens`  is hard\n")).toEqual(
      ["returns--refunds-12---whats-new", "why-max_tokens--is-hard"],
    );
  });

  it("numbers a repeat, and a heading already called by a numbered name", () => {
    expect(ids("# Same\n\n# Same\n\n# Same 1\n\n# Same\n")).toEqual([
      "same",
      "same-1",
      "same-1-1",
      "same-2",
    ]);
  });

  it("takes an id of the author's own, which is then not counted as a repeat", () => {
    expect(ids("## Returns [#our-returns]\n\n## Returns\n")).toEqual(["our-returns", "returns"]);
  });

  it("reads the words a reader sees: emphasis, links, code, entities, escapes", () => {
    expect(
      ids(
        [
          "## The **bold** _word_ and [a link](https://x.example)",
          "## Run `ksor build` now",
          "## Terms &amp; Q\\&A",
          "## See [the policy][p]",
          "## A picture ![alt words](a.png) here",
          "[p]: /policies/x.md",
        ].join("\n\n"),
      ),
    ).toEqual([
      "the-bold-word-and-a-link",
      "run-ksor-build-now",
      "terms--qa",
      "see-the-policy",
      "a-picture--here",
    ]);
  });

  it("leaves a footnote mark out of the words", () => {
    expect(ids("## Limits[^fin]\n\n[^fin]: Handbook.\n")).toEqual(["limits"]);
  });

  it("finds underlined headings, and ones inside quotes and lists", () => {
    expect(ids("Over the line\n===\n\nUnder\n---\n\n> ## In a quote\n\n- ## In a list\n")).toEqual([
      "over-the-line",
      "under",
      "in-a-quote",
      "in-a-list",
    ]);
  });

  it("is not taken in by a `#` that is no heading", () => {
    expect(
      ids(
        "```sh\n# install\n```\n\n    # indented code\n\n<div>\n# in raw HTML\n</div>\n\n#hashtag\n\n## Real\n",
      ),
    ).toEqual(["real"]);
  });

  it("reads the text as it is published: a note in a heading is no part of its address", () => {
    expect(ids("## Shipping <!-- ask Kim --> rates\n\n<!--\n## Old\n-->\n")).toEqual([
      "shipping-rates",
    ]);
  });

  it("keeps Urdu, Arabic and Chinese as they are", () => {
    expect(ids("## واپسی کی پالیسی\n\n## الإرجاع\n\n## 退货 政策\n")).toEqual([
      "واپسی-کی-پالیسی",
      "الإرجاع",
      "退货-政策",
    ]);
  });
});

describe("the letters an address keeps", () => {
  /** Every character but the halves of a pair, which no text holds alone, 256 at a time. */
  const BLOCKS = Array.from({ length: 0x1100 }, (_, block) => block * 256)
    .filter((start) => start < 0xd800 || start > 0xdfff)
    .map((start) => String.fromCodePoint(...Array.from({ length: 256 }, (_, i) => start + i)));
  const listed = new RegExp(NEWER_LETTERS.source, "gu");

  it("are github-slugger's for every character, but for letters newer than its table", () => {
    const differ = BLOCKS.filter((block) => slugOf(block).replace(listed, "") !== slug(block));
    const named = differ.map(
      (block) => `U+${block.codePointAt(0)!.toString(16)} and the 255 after`,
    );
    expect(named, "NEWER_LETTERS is missing some of these").toEqual([]);
    const kept = slug(BLOCKS.flatMap((block) => block.match(listed) ?? []).join(""));
    expect(kept, "github-slugger keeps these: take them out of NEWER_LETTERS").toBe("");
  });

  it("number repeats as github-slugger does", () => {
    const words = ["Same", "Same", "Same 1", "Same 1", "same", "SAME-1", "", "", "Same 1 1"];
    const theirs = new GithubSlugger();
    expect(ids(words.map((w) => `# ${w}`).join("\n\n"))).toEqual(words.map((w) => theirs.slug(w)));
  });

  it("says so when a heading holds a letter it cannot be sure of", () => {
    expect(headingIds("## Plain\n").certain).toBe(true);
    expect(headingIds("## Plain\n\n## \u0870 added in 2021\n").certain).toBe(false);
  });
});
