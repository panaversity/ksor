import type { Denial } from "@panaversity/ksor-content/record";
import { describe, expect, it } from "vitest";

import { emptyWithdrawalNotice } from "./empty-withdrawal-notice.js";

type Entry = Pick<Denial, "id" | "stableId" | "scope" | "expected">;
const entry = (stableId: string, more: Partial<Entry> = {}): Entry => ({
  id: "tk-1",
  stableId,
  scope: "node",
  expected: "removed",
  ...more,
});
const ids = ["policies/old-pricing", "policies/returns", "hours"];
const never = (): boolean => false;

describe("emptyWithdrawalNotice", () => {
  it("names a withdrawal of a page that never was, the likely page, and both commands", () => {
    const text = emptyWithdrawalNotice([entry("knowledge/policies/old-pricng")], ids, never);
    expect(text).toContain("`tk-1` withdraws nothing");
    expect(text).toContain("no document was ever at `knowledge/policies/old-pricng`");
    expect(text).toMatch(
      /ksor takedown --actor \S+ --reason "<why>" knowledge\/policies\/old-pricing\n/,
    );
    expect(text).toMatch(/ksor takedown --actor \S+ --revoke tk-1\n/);
  });

  it("does the same for a folder", () => {
    const folder = entry("knowledge/polices#section", { scope: "subtree" });
    const text = emptyWithdrawalNotice([folder], ids, never);
    expect(text).toContain("no folder was ever at `knowledge/polices`");
    expect(text).toMatch(/--scope subtree knowledge\/policies\n/);
  });

  it("says nothing where the document was once there, and was deleted", () => {
    const asked: string[] = [];
    const text = emptyWithdrawalNotice([entry("knowledge/policies/old-pricng")], ids, (p) => {
      asked.push(p);
      return true;
    });
    expect(text).toBe("");
    expect(asked).toEqual(["knowledge/policies/old-pricng.md"]);
  });

  it("says nothing once the likely page is withdrawn too, or when no name is close", () => {
    const mistyped = entry("knowledge/policies/old-pricng");
    const right = entry("knowledge/policies/old-pricing", { id: "tk-2", expected: "present" });
    expect(emptyWithdrawalNotice([mistyped, right], ids, never)).toBe("");
    expect(emptyWithdrawalNotice([entry("knowledge/salaries/2019")], ids, never)).toBe("");
  });

  it("leaves a withdrawal that found its document alone", () => {
    const found = entry("knowledge/hours", { expected: "present" });
    expect(emptyWithdrawalNotice([found], ids, never)).toBe("");
  });
});
