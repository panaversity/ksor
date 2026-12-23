import { describe, expect, it } from "vitest";

import type { LockDocument } from "@panaversity/ksor-content/record";

import { narrowedNotice, type NarrowedDoc } from "./narrowed-notice.js";

const was = (
  path: string,
  audience: readonly string[] = ["public"],
  status: LockDocument["status"] = "stable",
): LockDocument => ({ path, sha256: "1", status, audience, admitted: audience });

const now = (id: string, extra: Partial<NarrowedDoc> = {}): NarrowedDoc => ({
  id,
  audience: ["public"],
  movedFrom: [],
  withdrawn: false,
  ...extra,
});

describe("narrowedNotice", () => {
  it("names a page everyone could read and says where it can still be read", () => {
    const text = narrowedNotice([was("salaries.md")], [now("salaries", { audience: ["board"] })]);
    expect(text).toMatch(/^ {2}1 page\(s\) that everyone could read/);
    expect(text).toContain("    salaries.md — now for board only\n");
    expect(text).toMatch(/online until you publish the website again/);
    expect(text).toMatch(/until the next `.*(refresh|--flip)`/);
  });

  it("follows a page that moved in the same change", () => {
    const moved = now("people/pay", { audience: ["board"], movedFrom: ["salaries"] });
    expect(narrowedNotice([was("salaries.md")], [moved])).toContain("    people/pay.md — now for");
  });

  it("says nothing of a page that was never public, still is, was a draft, or is withdrawn", () => {
    const narrow = { audience: ["board"] };
    expect(narrowedNotice([], [now("a", narrow)])).toBe("");
    expect(narrowedNotice([was("a.md", ["staff"])], [now("a", narrow)])).toBe("");
    expect(narrowedNotice([was("a.md")], [now("a")])).toBe("");
    expect(narrowedNotice([was("a.md", ["public"], "draft")], [now("a", narrow)])).toBe("");
    expect(narrowedNotice([was("a.md")], [now("a", { ...narrow, withdrawn: true })])).toBe("");
  });
});
