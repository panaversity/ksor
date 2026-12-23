import path from "node:path";

import { describe, expect, it } from "vitest";

import { animatedPng, flatPng } from "./__fixtures__/pictures.js";
import {
  isAnimatedPng,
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

describe("isAnimatedPng", () => {
  it("tells a moving picture, whose other frames a copy would lose, from a still one", () => {
    expect(isAnimatedPng(animatedPng())).toBe(true);
    expect(isAnimatedPng(flatPng())).toBe(false);
    expect(isAnimatedPng(animatedPng().subarray(0, 20)), "a file cut short").toBe(false);
    expect(isAnimatedPng(Buffer.from("not a png at all"))).toBe(false);
  });
});
