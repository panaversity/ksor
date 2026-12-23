import { describe, expect, it } from "vitest";

import { doubled } from "./doubled.js";

/** What both sides began from, and what each made of it; the merge holds both. */
const progress = (props: readonly string[]): string =>
  `function Progress({ value, ...props }) {\n  return (\n    <Root\n${props
    .map((p) => `      ${p}\n`)
    .join("")}    >\n      <Bar\n        value={value}\n      />\n    </Root>\n  );\n}\n`;

describe("doubled", () => {
  it("names a prop one element was given twice, by you and by ksor", () => {
    const yours = progress(["value={value}", 'data-slot="progress"', "{...props}"]);
    const ours = progress(['data-slot="progress"', "{...props}", "value={value}"]);
    const merged = progress([
      "value={value}",
      'data-slot="progress"',
      "{...props}",
      "value={value}",
    ]);
    expect(doubled(merged, yours, ours)).toEqual(["value"]);
    expect(doubled(ours, yours, ours), "the same prop on two elements").toEqual([]);
  });

  it("names a function, a type or an import that both of you added", () => {
    const base = 'import a from "a";\n';
    const siteUrl = (body: string): string =>
      `export function siteUrl(): string {\n  return ${body};\n}\n`;
    expect(
      doubled(`${siteUrl("1")}${base}${siteUrl("2")}`, siteUrl("1") + base, base + siteUrl("2")),
    ).toEqual(["siteUrl"]);
    const one = 'import { cn, type Row } from "@/lib/utils";\n';
    const two = 'import {\n  cn,\n  Row as Line,\n} from "../lib/utils";\n';
    expect(doubled(one + base + two, one + base, base + two)).toEqual(["cn"]);
    const row = "interface Row {}\n";
    expect(doubled(row + base + row, row + base, base + row)).toEqual(["Row"]);
  });

  it("leaves what TypeScript allows: a type and a value of one name, and a name inside a function", () => {
    const type = "export type Row = { id: string };\n";
    const value = "export const Row = 1;\n";
    expect(doubled(type + value, type, value)).toEqual([]);
    const inside = (name: string): string => `function ${name}() {\n  const url = 1;\n}\n`;
    expect(doubled(inside("a") + inside("b"), inside("a"), inside("b"))).toEqual([]);
  });

  it("does not blame the merge for what was there twice already", () => {
    const overloads =
      "export function f(a: string): void;\nexport function f(a: number): void;\nexport function f(a: unknown): void {}\n";
    expect(doubled(`${overloads}// theirs\n`, `${overloads}// theirs\n`, overloads)).toEqual([]);
  });

  // In a config file the second one wins, and nothing says so.
  it("names a setting an object was given twice, not the same one in two objects", () => {
    const config = (...lines: string[]): string =>
      `const shared = {\n${lines.map((l) => `  ${l}\n`).join("")}};\nconst other = {\n  basePath,\n  output: "export",\n};\n`;
    const yours = config("experimental: { globalNotFound: true },", "trailingSlash: true,");
    const ours = config("trailingSlash: true,", "experimental: { agentUpgrade: false },");
    const merged = config(
      "experimental: { globalNotFound: true },",
      "trailingSlash: true,",
      'output: "export",',
      "experimental: { agentUpgrade: false },",
    );
    expect(doubled(merged, yours, ours)).toEqual(["experimental"]);
  });
});
