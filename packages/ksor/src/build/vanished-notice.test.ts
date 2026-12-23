import type { LockDocument } from "@panaversity/ksor-content/record";
import { describe, expect, it } from "vitest";

import { vanishedNotice, type CurrentDoc } from "./vanished-notice.js";

const published = (
  path: string,
  sha256: string,
  status: LockDocument["status"] = "stable",
): LockDocument => ({ path, sha256, status, audience: ["public"], admitted: ["public"] });
const doc = (id: string, sha256: string, movedFrom: readonly string[] = []): CurrentDoc => ({
  id,
  sha256,
  movedFrom,
});
const denied = [{ stableId: "knowledge/policies/refunds", scope: "node" }] as const;

describe("vanishedNotice", () => {
  it("says nothing when every published address is still there", () => {
    expect(vanishedNotice([published("a.md", "1")], [doc("a", "2"), doc("b", "1")], [])).toBe("");
  });

  it("names an address that is gone, and where the same text is now", () => {
    const text = vanishedNotice(
      [published("policies/refunds.md", "1"), published("fees.md", "2")],
      [doc("money/refunds", "1")],
      [],
    );
    expect(text).toContain("2 published address(es)");
    expect(text).toContain(
      "knowledge/policies/refunds — its text is now at knowledge/money/refunds",
    );
    expect(text).toContain("knowledge/fees\n");
    expect(text).toContain("moved_from: [policies/refunds]");
  });

  it("says nothing about one that a document claims, that was a draft, or that was withdrawn", () => {
    const now = [doc("money/refunds", "2", ["policies/refunds"])];
    expect(vanishedNotice([published("policies/refunds.md", "1")], now, [])).toBe("");
    expect(vanishedNotice([published("policies/refunds.md", "1", "draft")], [], [])).toBe("");
    expect(vanishedNotice([published("policies/refunds.md", "1")], [], denied)).toBe("");
  });

  it("says when withdrawn text is at another address, and stops once that is withdrawn too", () => {
    const now = [doc("money/refunds", "1")];
    const text = vanishedNotice([published("policies/refunds.md", "1")], now, denied);
    expect(text).toContain("knowledge/policies/refunds was withdrawn");
    expect(text).toContain("ksor takedown --actor <who> --reason <why> knowledge/money/refunds");
    expect(text).not.toContain("moved_from");
    const both = [...denied, { stableId: "knowledge/money/refunds", scope: "node" } as const];
    expect(vanishedNotice([published("policies/refunds.md", "1")], now, both)).toBe("");
  });
});
