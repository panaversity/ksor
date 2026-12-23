import { describe, expect, it } from "vitest";

import { parsePolicy } from "./policy.js";
import { publishedBlock, publishedText } from "./private-keys.js";
import { splitFrontmatter } from "./frontmatter.js";

const doc = (block: string): string => `---\n${block}\n---\n\nThe body.\n`;
const dataOf = (text: string): unknown => {
  const split = splitFrontmatter(text, "x.md");
  if (!split.ok) throw new Error(split.refusal.why);
  return split.frontmatter;
};

describe("publishedText", () => {
  it("removes a private key, its nested value and every note, keeps the rest, and says so", () => {
    const text = doc(
      [
        "type: Document",
        'title: "Refunds"   # the author\'s own spacing',
        "# who looks after this page",
        "editors:",
        "  - name: Kim",
        "    email: kim@secret.example",
        "status: stable",
        "campus: north",
      ].join("\n"),
    );
    expect(publishedText(text, ["editors"])).toBe(
      doc(
        [
          "type: Document",
          'title: "Refunds"',
          "status: stable",
          "campus: north",
          "# withheld by .ksor/governance.yaml: editors",
        ].join("\n"),
      ),
    );
  });

  it("returns a document holding none of them byte for byte", () => {
    const text = "---\r\ntype: Document\r\n---\r\nBody\r\n";
    expect(publishedText(text, ["editors"])).toBe(text);
    expect(publishedText(text, [])).toBe(text);
    expect(publishedText("No frontmatter\n", ["editors"])).toBe("No frontmatter\n");
  });

  it("empties the notes of a record that keeps no key private", () => {
    const text = doc("# SECRET\ntype: Document").replace("The body.", "The <!-- SECRET --> body.");
    expect(publishedText(text, [])).toBe(
      doc("type: Document").replace("The body.", "The <!-- --> body."),
    );
  });

  it("empties the notes of a file with no frontmatter", () => {
    expect(publishedText("One <!-- SECRET --> two.\n", [])).toBe("One <!-- --> two.\n");
  });

  // Every way a value can be written that a line-based cut would get wrong.
  it.each([
    ["quoted key", '"editors": SECRET\ntitle: T'],
    ["last key", "title: T\neditors: SECRET"],
    ["block scalar holding a blank line", "editors: |\n  SECRET\n\n  SECRET\ntitle: T"],
    ["folded plain scalar", "editors: SECRET\n  SECRET\ntitle: T"],
    ["comment after the value", "editors: x # SECRET\n# SECRET too\ntitle: T"],
    ["one-line mapping", "{ editors: SECRET, title: T }"],
    ["explicit key", "? editors\n: SECRET\ntitle: T"],
    ["anchored value another key uses", "editors: &e [SECRET]\nn: 1\ntitle: T"],
  ])("leaves nothing behind: %s", (_name, block) => {
    const out = publishedText(doc(block), ["editors"]);
    expect(out).not.toContain("SECRET");
    expect(out).toContain("withheld by .ksor/governance.yaml: editors");
    expect(dataOf(out)).toMatchObject({ title: "T" });
    expect(dataOf(out)).not.toHaveProperty("editors");
  });

  it("keeps a value another key points at, because that key publishes it", () => {
    const out = publishedText(doc("editors: &e [Kim]\nthanks: *e\ntitle: T"), ["editors"]);
    expect(dataOf(out)).toEqual({ thanks: ["Kim"], title: "T" });
  });

  it("names several, and a block of nothing else is only the note", () => {
    expect(publishedBlock("a_x: 1\nb_x: 2", ["b_x", "a_x"])).toBe(
      "# withheld by .ksor/governance.yaml: b_x, a_x",
    );
  });
});

describe("private_keys in the policy", () => {
  const policy = (line: string): ReturnType<typeof parsePolicy> =>
    parsePolicy(
      `version: "0.1"\n${line}\napproval_authorities: [{ actors: [human:kim] }]\ntakedown_authorities: { actors: [human:kim] }\n`,
      ".ksor/governance.yaml",
    );

  it("is read, and absent means none", () => {
    const set = policy("private_keys: [editors, owner_email]");
    expect(set.ok && set.policy.privateKeys).toEqual(["editors", "owner_email"]);
    const none = policy("");
    expect(none.ok && none.policy.privateKeys).toEqual([]);
  });

  // `status` hidden is a draft nobody can tell from an approved page; `ksor`
  // hidden is governance hidden. The profile's keys are the record's public word.
  it.each([
    "status",
    "ksor",
    "sources",
    "verified",
    "generated",
    "language",
    "build_id",
    "ksor.owner",
  ])("refuses `%s`: governance is never private", (key) => {
    const result = policy(`private_keys: [${key}]`);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusals[0]?.slug).toBe("ksor-policy-invalid");
      expect(result.refusals[0]?.why).toContain(key);
    }
  });
});
