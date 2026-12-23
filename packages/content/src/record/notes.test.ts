import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { bodyWithoutNotes, yamlWithoutNotes } from "./notes.js";

interface Node {
  readonly type: string;
  readonly value?: string;
  readonly children?: readonly Node[];
}

/** What a page shows of a body: its tree, less raw HTML and link definitions. */
function shown(body: string): unknown {
  const strip = (node: Node): unknown => {
    const { position: _, children, ...rest } = node as Node & { position?: unknown };
    if (children === undefined) return rest;
    return {
      ...rest,
      children: children
        .filter((c) => c.type !== "html" && c.type !== "definition")
        .map((c) => strip(c)),
    };
  };
  return strip(
    fromMarkdown(body, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    }) as Node,
  );
}

describe("bodyWithoutNotes", () => {
  it.each([
    ["on a line of its own", "One.\n\n<!-- SECRET -->\n\nTwo.\n", "One.\n\n<!-- -->\n\nTwo.\n"],
    [
      "over several lines",
      "One.\n\n<!--\nSECRET\n\n## SECRET\n-->\n\nTwo.\n",
      "One.\n\n<!-- -->\n\nTwo.\n",
    ],
    ["inside a sentence", "One <!-- SECRET --> two.\n", "One <!-- --> two.\n"],
    [
      "inside a sentence, across lines",
      "One <!-- SECRET\nSECRET --> two.\n",
      "One <!-- --> two.\n",
    ],
    ["two on one line", "<!-- SECRET --> <!-- SECRET -->\n", "<!-- --> <!-- -->\n"],
    ["in a quote", "> One.\n> <!-- SECRET\n> SECRET -->\n> Two.\n", "> One.\n> <!-- -->\n> Two.\n"],
    ["in a list item", "- One <!-- SECRET -->\n- Two\n", "- One <!-- -->\n- Two\n"],
    ["in a table cell", "| a |\n| - |\n| 1 <!-- SECRET --> |\n", "| a |\n| - |\n| 1 <!-- --> |\n"],
    ["in a link's text", "[x <!-- SECRET -->](y.md)\n", "[x <!-- -->](y.md)\n"],
    ["alone in a footnote", "One.[^a]\n\n[^a]: <!-- SECRET -->\n", "One.[^a]\n\n[^a]: <!-- -->\n"],
    ["never closed", "One.\n\n<!-- SECRET\n\nSECRET\n", "One.\n\n<!-- -->\n"],
    [
      "inside HTML",
      "<div>\n<!-- SECRET -->\n</div>\n\nTwo.\n",
      "<div>\n<!-- -->\n</div>\n\nTwo.\n",
    ],
    ["a definition to `#`", "[//]: # (SECRET)\n", "[//]: # ()\n"],
    ["a definition to nothing", "[comment]: <> (SECRET)\n", "[//]: # ()\n"],
    ["a definition whose label is the note", "[SECRET, all of it]: #\n", "[//]: # ()\n"],
    ["a definition whose target is the note", "[//]: <SECRET, all of it>\n", "[//]: # ()\n"],
    ["a definition over several lines", '- [//]: #\n  "SECRET\n  SECRET"\n', "- [//]: # ()\n"],
  ])("empties a note %s, and changes nothing the page shows", (_name, body, expected) => {
    const out = bodyWithoutNotes(body);
    expect(out).toBe(expected);
    expect(shown(out)).toEqual(shown(body));
    expect(bodyWithoutNotes(out), "a second pass finds nothing").toBe(out);
  });

  // Each of these reads differently once a comment is CUT, which is why it is
  // emptied instead.
  it.each([
    ["two lists a comment keeps apart", "- a\n- b\n\n<!-- SECRET -->\n\n- c\n"],
    ["code after a list", "- a\n\n<!-- SECRET -->\n\n    code\n"],
    ["emphasis ending on a comment", "**bold <!-- SECRET -->** text\n"],
    ["a hard line break after a comment", "One <!-- SECRET -->  \ntwo\n"],
    ["text the page hides behind a comment", "<!-- SECRET --># Not a heading\n"],
    ["a line of dashes under a comment", "One\n<!-- SECRET -->\n---\n"],
    ["words that carry on after a definition", "> [//]: # (SECRET)\nstill the quote\n"],
    ["deep words after a definition", "[//]: # (SECRET)\n    a paragraph, not code\n"],
    ["a bracketed line after a definition", "[//]: # (SECRET)\n(shown)\n"],
    ["words that name the form itself", "Write [//] for one.\n\n[x]: <> (SECRET)\n"],
    // The block these open ends at a mark of its own. Taken with the note, it
    // would leave the page after it inside the block.
    ["a script that opens a comment", '<script>\nx = "<!-- SECRET";\n</script>\n\nShown.\n'],
    ["a comment holding the closing tag", "<pre><!-- SECRET </pre> SECRET -->\n\nShown.\n"],
    ["a comment holding another tag", "<pre>\n<!-- SECRET <b>SECRET</b> -->\n</pre>\n\nShown.\n"],
    ["a comment holding the end of a block", "<?x\n<!-- SECRET ?> SECRET -->\n\nShown.\n"],
  ])("keeps the page as it was: %s", (_name, body) => {
    const out = bodyWithoutNotes(body);
    expect(shown(out)).toEqual(shown(body));
    expect(out).not.toContain("SECRET");
  });

  // A comment left in a heading stops the site build, so there it goes whole.
  it.each([
    ["at the end", "## Shipping <!-- SECRET -->\n", "## Shipping\n"],
    ["in the middle", "## Shipping <!-- SECRET --> rates\n", "## Shipping rates\n"],
    ["at the start", "## <!-- SECRET --> Shipping\n", "## Shipping\n"],
    ["against a word", "## Shipping <!-- SECRET -->rates\n", "## Shipping rates\n"],
    ["in emphasis", "## *Shipping <!-- SECRET -->* rates\n", "## *Shipping* rates\n"],
    ["opening emphasis", "## *<!-- SECRET --> Shipping*\n", "## *Shipping*\n"],
    ["in an underlined heading", "Shipping\n    <!-- SECRET -->\n===\n", "Shipping\n===\n"],
    ["in a quote", "> ## Shipping <!-- SECRET -->\n", "> ## Shipping\n"],
    ["twice", "## Shipping <!-- SECRET --> <!-- SECRET --> rates\n", "## Shipping rates\n"],
  ])("removes a note from a heading: %s", (_name, body, expected) => {
    expect(bodyWithoutNotes(body)).toBe(expected);
  });

  it.each([
    ["fenced code", "```html\n<!-- shown -->\n[//]: # (shown)\n```\n"],
    ["a tilde fence", "~~~\n<!-- shown -->\n~~~\n"],
    ["indented code", "One.\n\n    <!-- shown -->\n"],
    ["a code span", "Write `<!-- shown -->` to hide a word.\n"],
    ["an escaped comment", "Write \\<!-- shown --> here.\n"],
    ["a comment opened mid-sentence and never closed", "One <!-- shown\n"],
    ["a definition something uses", "[Top][t]\n\n[t]: # (shown)\n"],
    ["a definition that goes somewhere", "[t]: https://example.test (kept)\n"],
    ["a footnote", "One.[^a]\n\n[^a]: # shown\n"],
    ["no note at all", "One.\n"],
  ])("leaves %s byte for byte", (_name, body) => {
    expect(bodyWithoutNotes(body)).toBe(body);
  });

  it("is not thrown off by a byte-order mark", () => {
    expect(bodyWithoutNotes("\uFEFFOne <!-- SECRET --> two.\n")).toBe("\uFEFFOne <!-- --> two.\n");
  });
});

describe("yamlWithoutNotes", () => {
  it("removes every comment, and nothing else", () => {
    const text = [
      "# SECRET",
      "title: 'Refunds'   # SECRET",
      "  # SECRET",
      "tags: [a,   b] # SECRET",
      "",
      "nested: # SECRET",
      "  key: 1",
      "# SECRET",
    ].join("\n");
    expect(yamlWithoutNotes(text)).toBe(
      ["title: 'Refunds'", "tags: [a,   b]", "", "nested:", "  key: 1"].join("\n"),
    );
  });

  it.each([
    ["a double-quoted value", 'title: "a # b"'],
    ["a single-quoted value", "title: 'a # b'"],
    ["a plain value with a # inside", "title: a#b"],
    ["a colour", 'colour: "#fff"'],
    ["a block scalar", "note: |\n  # Shown\n  text # shown\nb: 1"],
    ["a folded scalar", "note: >-\n  # Shown\n\n  text\nb: 1"],
    ["a HTML comment in a value", "front: 'What does <!-- --> do?'"],
  ])("leaves %s byte for byte", (_name, text) => {
    expect(yamlWithoutNotes(text)).toBe(text);
  });

  it("keeps the header and the words of a block scalar whose header carries a note", () => {
    expect(yamlWithoutNotes("note: | # SECRET\n  # Shown\nb: 1\n")).toBe(
      "note: |\n  # Shown\nb: 1\n",
    );
  });

  it("leaves a bare # where taking the line would change a value", () => {
    const text = "a: |+\n  x\n# SECRET\n\nb: 1\n";
    const out = yamlWithoutNotes(text);
    expect(out).not.toContain("SECRET");
    expect(parse(out)).toEqual(parse(text));
  });

  it("keeps the line that says a key was withheld: it is ksor's, not a note", () => {
    const text = "a: 1\n# withheld by .ksor/governance.yaml: editors";
    expect(yamlWithoutNotes(text)).toBe(text);
  });

  it("reads a file with Windows line endings", () => {
    expect(yamlWithoutNotes("# SECRET\r\na: 1 # SECRET\r\nb: 2\r\n")).toBe("a: 1\r\nb: 2\r\n");
  });
});
