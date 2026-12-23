import { describe, expect, it } from "vitest";

import { checkRecord } from "./check.js";
import { parseConcept } from "./profile.js";
import type { Refusal } from "./refusal.js";

const POLICY = `version: "0.1"
audiences: {}
approval_authorities:
  - actors: [human:cfo]
takedown_authorities:
  actors: [human:ciso]
`;
const INSTANCE = `---
format: 2
name: acme
title: Acme
description: The Acme record.
---

Instructions.
`;

function doc(moved?: string, body = "Body.\n"): string {
  return `---
type: Document
title: Refunds
description: One sentence.
status: stable
generated: { by: "x/1", at: 2026-08-20T09:00:00Z }
ksor:
  audience: [public]
  approval: { by: "human:cfo", at: 2026-08-21T09:00:00Z }
${moved === undefined ? "" : `  moved_from: ${moved}\n`}---

${body}`;
}

function check(files: Record<string, string>, dirs: string[] = [], ledger = ""): Refusal[] {
  return [
    ...checkRecord(
      {
        files: new Map(
          Object.entries({
            "instance.md": INSTANCE,
            ".ksor/governance.yaml": POLICY,
            ...(ledger === "" ? {} : { ".ksor/takedowns.yaml": ledger }),
            ...files,
          }),
        ),
        dirs: ["knowledge/money", ...dirs],
      },
      { mode: "build", ledgerBaselines: [] },
    ).refusals,
  ];
}
const slugs = (r: readonly Refusal[]): string[] => r.map((x) => `${x.slug} ${x.path}`);

const denial = (stableId: string, scope: string, expected = "present"): string =>
  `- id: "2026-08-22T09:00:00Z-aaaaaa"
  stable_id: "${stableId}"
  scope: ${scope}
  expected: ${expected}
  by: "human:ciso"
  at: "2026-08-22T09:00:00Z"
  reason: "withdrawn"
`;
const lifted = `- id: "2026-08-23T09:00:00Z-bbbbbb"
  revokes: "2026-08-22T09:00:00Z-aaaaaa"
  by: "human:ciso"
  at: "2026-08-23T09:00:00Z"
  reason: "cleared"
`;

describe("ksor.moved_from — the addresses a document had before", () => {
  it("is read, and the document's id is still its path", () => {
    const fm = {
      type: "Document",
      title: "Refunds",
      description: "One sentence.",
      status: "draft",
      ksor: { audience: ["public"], moved_from: ["policies/refunds", "refunds"] },
    };
    const read = parseConcept("knowledge/money/refunds.md", fm);
    if (!read.ok) throw new Error(JSON.stringify(read.refusals));
    expect(read.concept.movedFrom).toEqual(["policies/refunds", "refunds"]);
    expect(read.concept.id).toBe("money/refunds");
    expect(check({ "knowledge/money/refunds.md": doc("[policies/refunds, refunds]") })).toEqual([]);
  });

  it.each([
    ["one address that is not in a list", "policies/refunds"],
    ["a number", "[2026]"],
    ["an empty address", '[""]'],
    ["the id agents use", "[knowledge/policies/refunds]"],
    ["the file's name", "[policies/refunds.md]"],
    ["a leading slash", "[/policies/refunds]"],
    ["a trailing slash", "[policies/refunds/]"],
    ["an empty step", "[policies//refunds]"],
    ["a step out of the record", "[../refunds]"],
    ["a step to itself", "[./refunds]"],
    ["a heading", '["policies/refunds#late"]'],
    ["a folder's own page", "[policies/index]"],
    ["an attachment", "[policies/refunds.summary]"],
    ["a web address", '["https://example.com/refunds"]'],
    ["a capital letter", "[Policies/refunds]"],
    ["a space", "[old policies/refunds]"],
    ["an escape", '["policies/50%20off"]'],
  ])("refuses %s, by name", (_, moved) => {
    const refusals = check({ "knowledge/money/refunds.md": doc(moved) });
    expect(slugs(refusals)).toEqual(["ksor-moved-from-form knowledge/money/refunds.md"]);
  });

  it.each([
    ["its own address", "[money/refunds]", {}, []],
    ["another document's", "[policies/refunds]", { "knowledge/policies/refunds.md": doc() }, []],
    [
      "another document's in another case",
      "[policies/con-tract]",
      { "knowledge/policies/Con-tract.md": doc() },
      [],
    ],
    [
      "a document nobody can read yet",
      "[policies/refunds]",
      { "knowledge/policies/refunds.md": "---\ntitle: [\n---\n" },
      [],
    ],
    ["a folder", "[policies]", {}, ["knowledge/policies"]],
  ] as const)("refuses an address that is still in the record: %s", (_, moved, files, dirs) => {
    const refusals = check({ "knowledge/money/refunds.md": doc(moved), ...files }, [...dirs]);
    expect(slugs(refusals)).toContain("ksor-moved-from-live knowledge/money/refunds.md");
  });

  it("refuses one address claimed twice, and names both documents", () => {
    const refusals = check({
      "knowledge/money/refunds.md": doc("[policies/refunds]"),
      "knowledge/money/returns.md": doc("[policies/refunds]"),
    });
    expect(slugs(refusals)).toEqual(["ksor-moved-from-duplicate knowledge/money/returns.md"]);
    expect(refusals[0]?.why).toContain("knowledge/money/refunds.md");
    expect(slugs(check({ "knowledge/money/refunds.md": doc("[a/b, a/b]") }))).toEqual([
      "ksor-moved-from-duplicate knowledge/money/refunds.md",
    ]);
  });

  it.each([
    ["the page", denial("knowledge/policies/refunds", "node", "removed")],
    ["its folder", denial("knowledge/policies#section", "subtree", "removed")],
    ["the page, in another case", denial("knowledge/Policies/Refunds", "node", "removed")],
  ])("refuses an address whose text was withdrawn: %s", (_, ledger) => {
    const files = { "knowledge/money/refunds.md": doc("[policies/refunds]") };
    const refusals = check(files, [], ledger);
    expect(slugs(refusals)).toEqual(["ksor-moved-from-denied knowledge/money/refunds.md"]);
    expect(refusals[0]?.why, "it names the entry to look up").toContain(
      "2026-08-22T09:00:00Z-aaaaaa",
    );
    expect(check(files, [], ledger + lifted), "after it is lifted").toEqual([]);
  });

  // Otherwise withdrawing a folder that holds a renamed page would stop the
  // very build that takes the folder off the site.
  it("accepts it while the document itself is withdrawn, so a withdrawal can be published", () => {
    const files = { "knowledge/money/refunds.md": doc("[money/old]") };
    expect(check(files, [], denial("knowledge/money#section", "subtree"))).toEqual([]);
    expect(
      slugs(
        check(
          { "knowledge/cash/refunds.md": doc("[money/old]") },
          ["knowledge/cash"],
          denial("knowledge/money#section", "subtree"),
        ),
      ),
      "and refuses it the moment the page leaves that folder",
    ).toEqual(["ksor-moved-from-denied knowledge/cash/refunds.md"]);
  });

  // Typed as given: an assistant is told to obey a printed fix literally.
  it.each([
    [
      "from another folder",
      "knowledge/cash/fees.md",
      "../policies/refunds.md",
      "../money/refunds.md",
    ],
    ["from the folder it left", "knowledge/policies/fees.md", "refunds", "../money/refunds.md"],
    [
      "from the folder it went to",
      "knowledge/money/fees.md",
      "/policies/refunds",
      "/money/refunds.md",
    ],
    [
      "from the top",
      "knowledge/fees.md",
      "policies/refunds.md#holidays",
      "money/refunds.md#holidays",
    ],
  ])("a dead link %s to an old address is told the link to write", (_, from, dead, link) => {
    const record = (href: string) => ({
      "knowledge/money/refunds.md": doc("[policies/refunds]", "Refunds.\n\n## Holidays\n\nNone.\n"),
      [from]: doc(undefined, `See [refunds](${href}).\n`),
    });
    const refusals = check(record(dead));
    expect(slugs(refusals)).toEqual([`ksor-link-dead ${from}`]);
    expect(refusals[0]?.fix).toBe(`that page moved: write \`${link}\` instead`);
    expect(slugs(check(record(link)))).toEqual([]);
  });

  it("each dead link to it is told its own, so no heading is lost", () => {
    const body = "See [a](policies/refunds.md#holidays) and [b](policies/refunds.md#fees).\n";
    const refusals = check({
      "knowledge/money/refunds.md": doc("[policies/refunds]"),
      "knowledge/fees.md": doc(undefined, body),
    });
    expect(refusals.map((r) => /`(.+)`/.exec(r.fix)?.[1]).sort()).toEqual([
      "money/refunds.md#fees",
      "money/refunds.md#holidays",
    ]);
  });
});
