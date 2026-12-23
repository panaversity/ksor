import { describe, expect, it } from "vitest";

import { composeLock, type Lock } from "@panaversity/ksor-content/record";

import { keptLock, lockText } from "./kept-lock.js";

const at = (iso: string): number => Date.parse(iso);
const EMBARGO = {
  effectiveFrom: at("2026-09-01T00:00:00Z"),
  staleAfter: at("2026-09-02T00:00:00Z"),
};

function lockAt(asOf: string, over: Partial<Parameters<typeof composeLock>[0]> = {}): Lock {
  return composeLock({
    ksorVersion: "1.0.0",
    sourceCommit: "a".repeat(40),
    dirty: false,
    asOf: at(asOf),
    drafts: "hidden",
    instanceText: "",
    policyText: "",
    peopleText: null,
    ledgerText: null,
    ledgerEntries: [],
    audiences: [],
    concepts: [{ id: "sale", status: "stable", audience: ["public"], text: "x", ...EMBARGO }],
    companions: [],
    assets: [],
    indexes: [],
    denials: [],
    bundles: [],
    ...over,
  });
}
const DOCS = [{ status: "stable" as const, ...EMBARGO }];
const MONDAY = "2026-08-24T00:00:00Z";
const TUESDAY = "2026-08-25T00:00:00Z";

describe("keptLock", () => {
  it("keeps the file when only the time of the build is new", () => {
    const disk = lockText(lockAt(MONDAY));
    expect(keptLock(disk, lockAt(TUESDAY), DOCS)?.as_of).toBe("2026-08-24T00:00:00.000Z");
  });

  it("does not keep it when anything else is, the commit included", () => {
    const disk = lockText(lockAt(MONDAY));
    expect(keptLock(null, lockAt(TUESDAY), DOCS)).toBeNull();
    expect(keptLock(disk, lockAt(TUESDAY, { sourceCommit: "b".repeat(40) }), DOCS)).toBeNull();
    expect(keptLock(disk, lockAt(TUESDAY, { dirty: true }), DOCS)).toBeNull();
    expect(keptLock(disk, lockAt(TUESDAY, { policyText: "x" }), DOCS)).toBeNull();
  });

  // The site reads each page's badge at the lock's instant. This page goes from
  // "not yet in force" to "past its review" with no reader gaining or losing it,
  // so the build_id is the same and the badge is not.
  it("does not keep it when a date has changed what a page says about itself", () => {
    const later = lockAt("2026-09-10T00:00:00Z");
    const disk = lockText(lockAt(MONDAY));
    expect(later.build_id).toBe(lockAt(MONDAY).build_id);
    expect(keptLock(disk, later, DOCS)).toBeNull();
  });

  it("does not keep a lock from a later instant than this build", () => {
    expect(keptLock(lockText(lockAt(TUESDAY)), lockAt(MONDAY), DOCS)).toBeNull();
    const unreadable = lockText({ ...lockAt(MONDAY), as_of: "soon" });
    expect(keptLock(unreadable, lockAt(TUESDAY), [])).toBeNull();
  });
});
