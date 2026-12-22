import { describe, expect, it } from "vitest";

import { rehypeMermaid } from "../templates/scaffold/system/site/lib/mermaid-rule.js";

const fence = (lang: string, text: string) => ({
  type: "element",
  tagName: "pre",
  position: { start: { line: 12 } },
  children: [
    {
      type: "element",
      tagName: "code",
      properties: { className: [`language-${lang}`] },
      children: [{ type: "text", value: text }],
    },
  ],
});

type Options = Parameters<typeof rehypeMermaid>[0];
async function run(
  children: readonly unknown[],
  draw: Options["draw"] = (id, _source, theme) =>
    Promise.resolve(`<svg id="${id}" class="${theme}"/>`),
) {
  const tree = { type: "root", children: structuredClone([...children]) } as Parameters<
    ReturnType<typeof rehypeMermaid>
  >[0];
  const warnings: string[] = [];
  await rehypeMermaid({ draw, warn: (m) => warnings.push(m) })(tree, {
    path: "/repo/system/site/.staged-knowledge/policies/refunds.md",
  });
  return { nodes: tree.children ?? [], warnings };
}

describe("rehypeMermaid", () => {
  it("draws a fence once per theme and carries the author's source beside it", async () => {
    const { nodes, warnings } = await run([fence("mermaid", "flowchart TB\n  A --> B\n")]);
    const attributes = Object.fromEntries(
      (nodes[0]?.attributes ?? []).map((a) => [a.name, a.value]),
    );
    expect(nodes[0]?.name).toBe("Diagram");
    expect(attributes["light"]).toContain('class="default"');
    expect(attributes["dark"]).toContain('class="dark"');
    expect(attributes["source"]).toBe("flowchart TB\n  A --> B");
    expect(warnings).toEqual([]);
  });

  it("gives every drawing on a page its own id, the same on every run", async () => {
    const same = fence("mermaid", "flowchart TB\n  A --> B");
    const page = [same, { type: "element", tagName: "li", children: [same] }];
    const seen: string[] = [];
    const draw: Options["draw"] = (id) => {
      seen.push(id);
      return Promise.resolve("<svg/>");
    };
    await run(page, draw);
    expect(new Set(seen).size, seen.join(" ")).toBe(4);
    const first = [...seen];
    seen.length = 0;
    await run(page, draw);
    expect(seen).toEqual(first);
  });

  it("leaves every other fence, and an empty one, as code", async () => {
    const others = [fence("ts", "const a = 1;"), fence("mermaid", "  \n")];
    expect((await run(others)).nodes).toEqual(others);
  });

  it("keeps the source of one it cannot draw, and names the author's file and line", async () => {
    const bad = fence("mermaid", "flowchart TB\n  A -->");
    const { nodes, warnings } = await run([bad], () =>
      Promise.reject(new Error("Expected a node")),
    );
    expect(nodes).toEqual([bad]);
    expect(warnings[0]).toContain("knowledge/policies/refunds.md:12");
    expect(warnings[0]).toContain("Expected a node");
  });

  it.each([
    '<svg><image href="https://example.com/p.png"/></svg>',
    "<svg><style>@import url(https://example.com/a.css)</style></svg>",
    '<svg><rect fill="url(https://example.com/x)"/></svg>',
  ])("does not show a drawing the browser would fetch something for: %s", async (svg) => {
    const { nodes, warnings } = await run([fence("mermaid", "x")], () => Promise.resolve(svg));
    expect(nodes[0]?.tagName).toBe("pre");
    expect(warnings).toHaveLength(1);
  });

  it("shows one that only refers to itself", async () => {
    const { nodes } = await run([fence("mermaid", "x")], () =>
      Promise.resolve('<svg><path marker-end="url(#arrow)"/></svg>'),
    );
    expect(nodes[0]?.name).toBe("Diagram");
  });
});
