import { describe, expect, it } from "vitest";

import { CORPUS_COMMIT, corpusPages, flat, isCorpusFile, pageIdOf } from "./corpus.js";

const pagesOf = (files: Record<string, string>) => corpusPages(new Map(Object.entries(files)));

describe("which files the search check's record is made of", () => {
  it.each([
    ["packages/ksor/docs/serving.md", "guide/serving"],
    ["packages/ksor/docs/index.md", "guide/overview"],
    ["docs/tutorials/04-serve-it.md", "tutorials/04-serve-it"],
    ["docs/tutorials/README.md", "tutorials/overview"],
    ["docs/THREAT-MODEL.md", "product/threat-model"],
    ["specs/ksor/rollback/spec.md", "specs/rollback"],
    ["specs/base-env/spec.md", "specs/base-env"],
  ])("%s is the page %s", (path, id) => {
    expect(pageIdOf(path)).toBe(id);
    expect(isCorpusFile(path)).toBe(true);
  });

  it.each(["docs/status.md", "specs/ksor/record/okf-SPEC.md", "README.md", "research/plan.md"])(
    "%s is left out",
    (path) => expect(isCorpusFile(path)).toBe(false),
  );
});

describe("a repository file as a page of the record", () => {
  it("takes the title from the heading, and drops the file's own frontmatter", () => {
    expect(
      pagesOf({ "docs/PRODUCT.md": "---\nstatus: x\n---\n\n# The `product`\n\nText.\n" }),
    ).toEqual([{ id: "product/product", title: "The product", body: "Text." }]);
  });

  it("makes one page of each decision, and none of the text around them", () => {
    const pages = pagesOf({
      "docs/decisions.md":
        "# Decisions\n\nIntro.\n\n## 1. First\n\nOne.\n\n## 14. Second\n\nTwo.\n\n### 2. Not one\n\n## Open questions\n\nQ.\n",
    });
    expect(pages.map((p) => p.id)).toEqual(["decisions/1", "decisions/14"]);
    expect(pages[1]!.body).toContain("### 2. Not one");
    expect(JSON.stringify(pages)).not.toMatch(/Intro|Open questions/);
  });

  it("points a link at the file on GitHub, and leaves samples and web links alone", () => {
    const [page] = pagesOf({
      "docs/PRODUCT.md":
        "# P\n\n[a](decisions.md#x) [b](https://e.com/) ![c](../i.png) `[d](d.md)` [e](#here)\n\n[f]: ./f.md\n",
    });
    const at = `https://github.com/panaversity/ksor/blob/${CORPUS_COMMIT}`;
    expect(page!.body).toBe(
      `[a](${at}/docs/decisions.md#x) [b](https://e.com/) ![c](${at}/i.png) \`[d](d.md)\` ` +
        `[e](${at}/docs/PRODUCT.md#here)\n\n[f]: ${at}/docs/f.md`,
    );
  });
});

it("compares a quotation across line breaks", () => {
  expect(flat("one\n  two\n\nthree ")).toBe("one two three");
});
