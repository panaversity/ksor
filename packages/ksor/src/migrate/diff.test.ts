import { describe, expect, it } from "vitest";

import { renderDiff, unifiedDiff } from "./diff.js";

describe("unifiedDiff", () => {
  it("says nothing about an unchanged file", () => {
    expect(unifiedDiff({ path: "a.md", before: "x\n", after: "x\n" })).toBe("");
  });

  it("names /dev/null on the side that does not exist", () => {
    expect(unifiedDiff({ path: "a.md", before: null, after: "x\n" })).toBe(
      "--- /dev/null\n+++ b/a.md\n@@ -1,0 +1,1 @@\n+x\n",
    );
    expect(unifiedDiff({ path: "a.md", before: "x\n", after: null })).toBe(
      "--- a/a.md\n+++ /dev/null\n@@ -1,1 +1,0 @@\n-x\n",
    );
  });

  it("keeps three lines of context around a change", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n") + "\n";
    const after = before.replace("5", "five");
    expect(unifiedDiff({ path: "a.md", before, after })).toBe(
      [
        "--- a/a.md",
        "+++ b/a.md",
        "@@ -2,7 +2,7 @@",
        " 2",
        " 3",
        " 4",
        "-5",
        "+five",
        " 6",
        " 7",
        " 8",
        "",
      ].join("\n"),
    );
  });

  it("shows only what changed in a file of thousands of lines", () => {
    const old = Array.from({ length: 7_615 }, (_, i) => `line ${i % 40}`);
    const now = [...old.slice(0, 300), "new a", ...old.slice(300, 7_000), "new b", "new c"];
    const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
    const out = unifiedDiff({
      path: "app/global.css",
      before: text(old),
      after: text([...now, ...old.slice(7_001)]),
    });
    const changed = out.split("\n").filter((line) => /^[+-](?![+-])/.test(line));
    expect(changed).toEqual(["+new a", "-line 0", "+new b", "+new c"]);
    expect(out.split("\n").length, "three lines around each change").toBeLessThan(25);
  });

  it("says a file is another one, when nothing in it is the same", () => {
    const text = (word: string): string => `${word}\n`.repeat(9_000);
    const out = unifiedDiff({ path: "a.css", before: text("a"), after: text("b") });
    expect(out.split("\n")[2]).toBe("@@ -1,9000 +1,9000 @@");
    expect(out.split("\n")).toHaveLength(3 + 18_000 + 1);
  });

  it("does not treat a trailing newline as one more line", () => {
    expect(unifiedDiff({ path: "a.md", before: "a\nb\n", after: "a\nb\nc\n" })).toContain(
      "@@ -1,2 +1,3 @@",
    );
  });

  it("summarises a generated file rather than printing it, deleted or replaced", () => {
    const before = "a\nb\nc\n";
    const replaced = unifiedDiff({ path: "check.mjs", before, after: "a\n", generated: true });
    expect(replaced).toContain("3 line(s) become 1");
    // A generated file DELETED — a build.lock.json this ksor cannot read —
    // said "3 line(s) become 0", which is not what happened to it.
    const deleted = unifiedDiff({ path: "build.lock.json", before, after: null, generated: true });
    expect(deleted, deleted).toContain("+++ /dev/null");
    expect(deleted, deleted).toContain("@@ generated @@ deleted: 3 line(s).");
    expect(deleted).not.toContain("become");
  });

  it("renders every change in path order and drops the unchanged ones", () => {
    const out = renderDiff([
      { path: "b.md", before: "1\n", after: "2\n" },
      { path: "same.md", before: "1\n", after: "1\n" },
      { path: "a.md", before: null, after: "1\n" },
    ]);
    expect(out.indexOf("b/a.md")).toBeLessThan(out.indexOf("b/b.md"));
    expect(out).not.toContain("same.md");
  });
});
