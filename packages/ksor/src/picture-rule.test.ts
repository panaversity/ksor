import path from "node:path";

import { fromMarkdown, type Extension } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { describe, expect, it } from "vitest";

import { animatedPng, flatPng } from "./__fixtures__/pictures.js";
import {
  isAnimatedPng,
  remarkPictureReferences,
  remarkPictures,
} from "../templates/scaffold/system/site/lib/picture-rule.js";

// Resolved, because a file on Windows is found under a drive and with `\`. What
// a page imports is written with `/` on every platform.
const SITE = path.resolve("/repo/system/site");
const DIR = path.join(SITE, ".staged-knowledge", "policies");
const COPY = path.join(SITE, ".picture-copies", "abc", "chart.webp");

/** What fumadocs' `remarkImage` leaves for one local picture. */
const pictureImport = (name: string, from: string) => ({
  type: "mdxjsEsm",
  data: {
    estree: {
      body: [
        {
          type: "ImportDeclaration",
          source: { type: "Literal", value: from },
          specifiers: [{ type: "ImportDefaultSpecifier", local: { type: "Identifier", name } }],
        },
      ],
    },
  },
});

type Tree = Parameters<ReturnType<typeof remarkPictures>>[0];

function run(nodes: readonly unknown[], exists = true) {
  const asked: string[] = [];
  const watched: string[] = [];
  const tree = { type: "root", children: structuredClone([...nodes]) } as Tree;
  remarkPictures((picture) => {
    asked.push(picture);
    return picture.endsWith(".svg") ? null : { file: COPY, exists };
  })(tree, {
    dirname: DIR,
    data: { _compiler: { addDependency: (file: string) => watched.push(file) } },
  });
  return { nodes: tree.children, asked, watched };
}

/** Every address the page now imports, in order. */
const imported = (nodes: Tree["children"]): string[] =>
  nodes.flatMap((node) =>
    (node.data?.estree?.body ?? []).flatMap((statement) =>
      statement.type === "ImportDeclaration" ? [String(statement.source?.value)] : [],
    ),
  );

describe("remarkPictures", () => {
  it("imports a picture's copy beside the author's own file", () => {
    const { nodes, asked } = run([pictureImport("__img0", "../img/chart.png")]);
    expect(asked).toEqual([path.join(SITE, ".staged-knowledge", "img", "chart.png")]);
    expect(imported(nodes)).toEqual([
      "../img/chart.png?picture",
      "../../.picture-copies/abc/chart.webp?picture",
    ]);
    // The page still draws `__img0`, so the name has to go on meaning something.
    expect(JSON.stringify(nodes)).toContain('"id":{"type":"Identifier","name":"__img0"}');
  });

  it("marks a picture with no copy too, or it is sent to every page as a script", () => {
    expect(imported(run([pictureImport("__img0", "./mark.svg")]).nodes)).toEqual([
      "./mark.svg?picture",
    ]);
    expect(imported(run([pictureImport("__img0", "./chart.png")], false).nodes)).toEqual([
      "./chart.png?picture",
    ]);
  });

  it("builds the page again when the picture, or its copy, comes or changes", () => {
    const wanted = [path.join(DIR, "chart.png"), COPY];
    expect(run([pictureImport("__img0", "./chart.png")]).watched).toEqual(wanted);
    expect(run([pictureImport("__img0", "./chart.png")], false).watched).toEqual(wanted);
  });

  it("leaves everything that is not a picture fumadocs imported", () => {
    const others = [
      { type: "paragraph", children: [{ type: "text", value: "chart.png" }] },
      pictureImport("chart", "./chart.png"),
    ];
    expect(run(others).nodes).toEqual(others);
  });
});

describe("remarkPictureReferences", () => {
  interface Node {
    readonly type: string;
    readonly children?: readonly Node[];
  }
  const parsed = (body: string, rules: readonly Extension[]): Node =>
    fromMarkdown(body, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown(), ...rules],
    }) as Node;
  /** The body as the page's parser hands it on, with the rule in it. */
  const resolved = (body: string): Node => {
    const fromMarkdownExtensions: Extension[] = [];
    remarkPictureReferences.call({ data: () => ({ fromMarkdownExtensions }) });
    return parsed(body, fromMarkdownExtensions);
  };
  const pictures = (node: Node): Node[] => [
    ...(node.type.startsWith("image") ? [node] : []),
    ...(node.children ?? []).flatMap(pictures),
  ];

  it.each([
    ["full", "![A chart][Fig 1]\n\n[fig  1]: ./chart.png\n", "A chart"],
    ["collapsed", "![Fig 1][]\n\n[fig 1]: ./chart.png\n", "Fig 1"],
    ["short", "![Fig 1]\n\n[fig 1]: ./chart.png\n", "Fig 1"],
    ["inside a link", "[![A chart][f]](../x.md)\n\n[f]: ./chart.png\n", "A chart"],
    ["in a table", "| a |\n| - |\n| ![A chart][f] |\n\n[f]: ./chart.png\n", "A chart"],
    ["defined in a quote", "![A chart][f]\n\n> [f]: ./chart.png\n", "A chart"],
  ])("makes the %s form the picture it stands for", (_form, body, alt) => {
    expect(pictures(resolved(body))).toEqual([
      expect.objectContaining({ type: "image", url: "./chart.png", alt }),
    ]);
  });

  it("takes the first of two definitions, and carries the title", () => {
    const [picture] = pictures(resolved('![x][f]\n\n[f]: ./a.png "One"\n[f]: ./b.png\n'));
    expect(picture).toMatchObject({ url: "./a.png", title: "One" });
  });

  // Resolved, one is fetched for its size, and the build stops when that site does not answer.
  it("leaves a picture on another website to the browser", () => {
    const body = "![build][b]\n\n[b]: https://example.com/build.svg\n";
    expect(resolved(body)).toEqual(parsed(body, []));
  });

  it("changes nothing else: a picture with its own address, and a link by reference", () => {
    const body = "![x](./a.png) and [the plan][p]\n\n[p]: ../plan.md\n";
    expect(resolved(body)).toEqual(parsed(body, []));
  });
});

describe("isAnimatedPng", () => {
  it("tells a moving picture, whose other frames a copy would lose, from a still one", () => {
    expect(isAnimatedPng(animatedPng())).toBe(true);
    expect(isAnimatedPng(flatPng())).toBe(false);
    expect(isAnimatedPng(animatedPng().subarray(0, 20)), "a file cut short").toBe(false);
    expect(isAnimatedPng(Buffer.from("not a png at all"))).toBe(false);
  });
});
