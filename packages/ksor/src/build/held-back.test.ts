import { describe, expect, it } from "vitest";

import { countLine, heldBackNotice, type HeldBackDoc } from "./held-back.js";

const doc = (path: string, extra: Partial<HeldBackDoc> = {}): HeldBackDoc => ({
  path,
  status: "stable",
  audience: ["public"],
  withdrawn: false,
  ...extra,
});

describe("countLine", () => {
  // One number for every reader counted a restricted page as published, so
  // restricting one looked as if it had done nothing.
  it("counts for everyone first, then once for each audience", () => {
    const admitted = [["public", "management"], ["public", "management"], ["management"], []];
    expect(countLine(admitted, ["management", "public"])).toBe(
      "4 document(s), 2 approved and current for everyone, 3 for management",
    );
    expect(countLine([[]], ["public"])).toBe("1 document(s), 0 approved and current for everyone");
  });
});

describe("heldBackNotice", () => {
  it("says nothing when everything is published to everybody", () => {
    expect(heldBackNotice([doc("a.md")], "hidden")).toBe("");
  });

  it("does not say a draft is hidden in a build that shows it", () => {
    const text = heldBackNotice([doc("leave.md", { status: "draft" })], "shown");
    expect(text).toContain("leave.md — draft: a marked page (KSOR_DRAFTS=show)");
  });

  it("names each document and why", () => {
    const text = heldBackNotice(
      [
        doc("a.md"),
        doc("leave.md", { status: "draft" }),
        doc("old.md", { status: "deprecated" }),
        doc("gone.md", { withdrawn: true }),
        doc("pay.md", { audience: ["staff", "board"] }),
      ],
      "hidden",
    );
    expect(text).toMatch(/^ {2}4 document\(s\) held back/);
    expect(text).toMatch(/leave\.md — draft/);
    expect(text).toMatch(/old\.md — deprecated/);
    expect(text).toMatch(/gone\.md — withdrawn/);
    expect(text).toMatch(/pay\.md — for staff, board only/);
    expect(text).not.toContain("a.md —");
  });

  it("gives a withdrawn document that reason, whatever else is true of it", () => {
    const text = heldBackNotice(
      [doc("gone.md", { withdrawn: true, status: "draft", audience: ["staff"] })],
      "hidden",
    );
    expect(text).toMatch(/gone\.md — withdrawn/);
    expect(text).not.toMatch(/draft|staff/);
  });

  it("stops at twenty and counts the rest", () => {
    const many = Array.from({ length: 27 }, (_, i) => doc(`d${i}.md`, { status: "draft" }));
    const text = heldBackNotice(many, "hidden");
    expect(text).toMatch(/^ {2}27 document/);
    expect(text.match(/— draft/g)).toHaveLength(20);
    expect(text).toContain("and 7 more");
  });
});
