import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { carriesStarterText } from "@panaversity/ksor-content";

const TEMPLATE = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../templates/scaffold/instance.md"),
  "utf8",
);

describe("the starter text is recognised in the file `ksor init` writes", () => {
  // Each sentence on its own, so rewording one in the template goes red here
  // instead of silently ending the notice.
  it.each([
    ["the description", /^description: .*$/m],
    ["the scope", /This record is authoritative for[^]*?published through/],
    ["the heading", /^## This is a starter.*$/m],
  ])("%s", (_name, part) => {
    const found = part.exec(TEMPLATE)?.[0] ?? "";
    expect(found, "the template no longer has this part").not.toBe("");
    const rest = TEMPLATE.replace(found, "");
    expect(carriesStarterText(TEMPLATE)).toBe(true);
    expect(carriesStarterText(`${found}${found.startsWith("This") ? "." : ""}`)).toBe(true);
    expect(rest).not.toBe(TEMPLATE);
  });

  it("a described record is left alone", () => {
    expect(carriesStarterText("This record is authoritative for Acme's leave rules.")).toBe(false);
  });
});
