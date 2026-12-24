/**
 * GitHub's code-shaped maths -> KaTeX on the site (specs/ksor/math/spec.md).
 *
 * Two halves, like the alert rule: what becomes maths, and — the half that
 * matters more — what must NOT. Every code span this converted by mistake
 * would be the site changing what the record appears to say, and every `$`
 * it ate would be a price that silently vanished from a page.
 */
import { describe, expect, it } from "vitest";

import {
  INLINE_MATH_CASES,
  isInlineMath,
  mathMarks,
  rehypeMath,
  remarkGithubMath,
} from "../templates/scaffold/system/site/lib/math-rule.js";

interface Node {
  type: string;
  value?: string;
  lang?: string | null;
  children?: Node[];
  position?: { start: { line: number; offset: number }; end: { line: number; offset: number } };
  data?: { hName?: string; hProperties?: { className?: string[] }; hChildren?: Node[] };
}

/** A paragraph `before` + `code` + `after`, positioned against its own source. */
function paragraph(before: string, code: string, after: string): { tree: Node; source: string } {
  const source = `${before}\`${code}\`${after}`;
  const codeStart = before.length;
  const codeEnd = codeStart + code.length + 2;
  const at = (offset: number) => ({ line: 1, offset });
  return {
    source,
    tree: {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: before, position: { start: at(0), end: at(codeStart) } },
            {
              type: "inlineCode",
              value: code,
              position: { start: at(codeStart), end: at(codeEnd) },
            },
            {
              type: "text",
              value: after,
              position: { start: at(codeEnd), end: at(source.length) },
            },
          ],
        },
      ],
    },
  };
}

function fence(lang: string | null, value: string, line = 3): Node {
  return {
    type: "root",
    children: [
      {
        type: "code",
        lang,
        value,
        position: { start: { line, offset: 0 }, end: { line: line + 2, offset: 0 } },
      },
    ],
  };
}

const STAGED = "/project/system/site/.staged-knowledge/algebra/quadratics.md";

function run(tree: Node, source: string, validate = (_tex: string, _display: boolean) => {}) {
  remarkGithubMath({ validate })(tree, { path: STAGED, value: source });
  return tree;
}

describe("which code spans are maths", () => {
  for (const testCase of INLINE_MATH_CASES) {
    it(`${JSON.stringify(testCase.source)} -> ${testCase.math ? "maths" : "code"}`, () => {
      const start = testCase.source.indexOf("`");
      const end = testCase.source.lastIndexOf("`") + 1;
      expect(isInlineMath(testCase.source, start, end)).toBe(testCase.math);
    });
  }

  it("covers GitHub's form, both kinds of currency, and an escaped dollar", () => {
    const sources = INLINE_MATH_CASES.map((c) => c.source);
    expect(sources).toContain("so $`x^2`$ grows");
    expect(sources.some((s) => s.includes("\\$"))).toBe(true);
    expect(INLINE_MATH_CASES.filter((c) => !c.math).length).toBeGreaterThanOrEqual(4);
  });
});

describe("display maths: a fence whose info string is `math`", () => {
  it("becomes a math-display element holding the author's TeX", () => {
    const tree = run(fence("math", "x = \\frac{-b}{2a}"), "");
    const code = tree.children![0]!;
    expect(code.type).toBe("code");
    expect(code.data?.hName).toBe("div");
    expect(code.data?.hProperties?.className).toEqual(["math", "math-display"]);
    expect(code.data?.hChildren).toEqual([{ type: "text", value: "x = \\frac{-b}{2a}" }]);
  });

  it("leaves every other fence to the highlighter", () => {
    for (const lang of ["ts", "Math", "latex", "tex", null]) {
      const tree = run(fence(lang, "x^2"), "");
      expect(tree.children![0]!.data, String(lang)).toBeUndefined();
    }
  });

  it("asks the validator to render it in display mode", () => {
    const seen: [string, boolean][] = [];
    run(fence("math", "a^2 + b^2"), "", (tex, display) => {
      seen.push([tex, display]);
    });
    expect(seen).toEqual([["a^2 + b^2", true]]);
  });
});

describe("inline maths: $`…`$", () => {
  it("becomes a math-inline element and the dollars stop being text", () => {
    const { tree, source } = paragraph("so $", "x^2", "$ grows");
    run(tree, source);
    const [before, code, after] = tree.children![0]!.children!;
    expect(code!.data?.hName).toBe("span");
    expect(code!.data?.hProperties?.className).toEqual(["math", "math-inline"]);
    expect(code!.data?.hChildren).toEqual([{ type: "text", value: "x^2" }]);
    expect(before!.value).toBe("so ");
    expect(after!.value).toBe(" grows");
  });

  it("leaves an ordinary code span, and the prices beside it, exactly as written", () => {
    const { tree, source } = paragraph("costs $5 and ", "x", " $10");
    run(tree, source);
    const [before, code, after] = tree.children![0]!.children!;
    expect(code!.data).toBeUndefined();
    expect(before!.value).toBe("costs $5 and ");
    expect(after!.value).toBe(" $10");
  });

  it("asks the validator to render it inline", () => {
    const { tree, source } = paragraph("so $", "x^2", "$ grows");
    const seen: [string, boolean][] = [];
    run(tree, source, (tex, display) => {
      seen.push([tex, display]);
    });
    expect(seen).toEqual([["x^2", false]]);
  });
});

describe("the dollars of a formula, in the author's own bytes", () => {
  /** A line as a search result shows it. A comment is a node of its own, and shows nothing. */
  const shown = (source: string): string => {
    const children: Node[] = [];
    for (const part of source.matchAll(/`[^`]*`|<!--.*?-->|(?:(?!<!--)[^`])+/g)) {
      const code = part[0].startsWith("`");
      const at = (offset: number) => ({ line: 1, offset });
      children.push({
        type: code ? "inlineCode" : part[0].startsWith("<!--") ? "html" : "text",
        value: code ? part[0].slice(1, -1) : part[0],
        position: { start: at(part.index), end: at(part.index + part[0].length) },
      });
    }
    const tree: Node = { type: "root", children: [{ type: "paragraph", children }] };
    remarkGithubMath({ validate: () => undefined })(tree, { value: source });
    // GFM leaves a text it has rebuilt around a web address without a position.
    for (const child of children) if (child.type === "text") delete child.position;
    let out = source;
    for (const mark of children.flatMap((_, i) => mathMarks(children, i)).toReversed())
      out =
        out.slice(0, mark.position.start.offset) + mark.value + out.slice(mark.position.end.offset);
    return out.replaceAll(/<!--.*?-->/g, "");
  };

  it("go from both sides", () => {
    expect(shown("so $`x`$ grows")).toBe("so `x` grows");
    expect(shown("$`a`$ or $`b`$.")).toBe("`a` or `b`.");
  });

  it("leave one space where two code spans would become one", () => {
    expect(shown("$`a`$$`b`$$`c`$")).toBe("`a` `b` `c`");
    expect(shown("$`a`$`code` and `code`$`b`$")).toBe("`a` `code` and `code` `b`");
    expect(shown("$`a`$<!-- a note -->$`b`$")).toBe("`a` `b`");
  });

  it("stay where they are a price, or beside ordinary code", () => {
    expect(shown("costs $5 and `x` $10")).toBe("costs $5 and `x` $10");
    expect(shown("costs $`5`")).toBe("costs $`5`");
    expect(shown("costs $5, $`x`$ $10")).toBe("costs $5, `x` $10");
  });
});

describe("invalid TeX refuses the build", () => {
  const broken = (tex: string) => {
    throw new Error(`KaTeX parse error: Expected '}', got 'EOF' in ${tex}`);
  };

  it("names the slug, the record's own path and line, and the expression", () => {
    let message = "";
    try {
      run(fence("math", "\\frac{1}{", 7), "", broken);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message.split("\n")[0], message).toMatch(/^ksor-math-invalid: /);
    expect(message).toContain("knowledge/algebra/quadratics.md:7");
    expect(message).not.toContain(".staged-knowledge");
    expect(message).toContain("`\\frac{1}{`");
    expect(message).toContain("Expected '}'");
    expect(message).toMatch(/\n {2}why: /);
    expect(message).toMatch(/\n {2}fix: /);
  });

  it("refuses inline maths the same way", () => {
    const { tree, source } = paragraph("so $", "\\sqrt{", "$ grows");
    expect(() => run(tree, source, broken)).toThrow(/^ksor-math-invalid: .*quadratics\.md:1/);
  });
});

describe("drawing what was marked", () => {
  const marked = (kind: string, tex: string) => ({
    type: "element",
    properties: { className: ["math", `math-${kind}`] },
    children: [{ type: "text", value: tex }],
  });

  it("replaces each marked element, at any depth, and nothing else", () => {
    const code = { type: "element", properties: { className: ["language-ts"] }, children: [] };
    const tree = {
      type: "root",
      children: [
        marked("display", "a"),
        { type: "element", children: [{ type: "text", value: "so " }, marked("inline", "b")] },
        code,
      ],
    };
    rehypeMath({ render: (tex, display) => [{ type: "drawn", value: `${tex} ${display}` }] })(tree);
    expect(tree.children).toEqual([
      { type: "drawn", value: "a true" },
      {
        type: "element",
        children: [
          { type: "text", value: "so " },
          { type: "drawn", value: "b false" },
        ],
      },
      code,
    ]);
  });
});
