import { describe, expect, it } from "vitest";

import { ownApprovalNotice } from "./own-approval.js";
import { parseConcept, type Concept } from "./profile.js";

interface Said {
  readonly author: string;
  readonly approver: string;
  readonly reviewers?: readonly string[];
  readonly status?: string;
}

function concept({ author, approver, reviewers = [], status = "stable" }: Said): Concept {
  const at = "2026-08-20T00:00:00Z";
  const r = parseConcept("knowledge/hr/leave.md", {
    type: "Document",
    title: "Leave",
    description: "D.",
    status,
    generated: { by: author, at },
    ...(reviewers.length === 0 ? {} : { verified: reviewers.map((by) => ({ by, at })) }),
    ksor: { audience: ["public"], approval: { by: approver, at } },
  });
  if (!r.ok) throw new Error(JSON.stringify(r.refusals));
  return r.concept;
}

const linesOf = (...said: readonly Said[]): string[] =>
  ownApprovalNotice(said.map(concept)).split("\n").slice(1, -1);

describe("ownApprovalNotice (record spec §2.3)", () => {
  const own = { author: "human:you", approver: "human:you" };

  it("says nothing when somebody else approved, and reviewed", () => {
    const other = { author: "human:ada", approver: "human:kim" };
    expect(ownApprovalNotice([concept(other)])).toBe("");
    expect(ownApprovalNotice([concept({ ...other, reviewers: ["human:lee"] })])).toBe("");
    // One other reader is enough.
    expect(ownApprovalNotice([concept({ ...other, reviewers: ["human:ada", "human:lee"] })])).toBe(
      "",
    );
  });

  it("says nothing of a draft, which nobody has published", () => {
    expect(ownApprovalNotice([concept({ ...own, status: "draft" })])).toBe("");
  });

  it("gives each actor one line, however many documents", () => {
    const tool = { author: "process:bot", approver: "process:bot" };
    expect(linesOf(own, tool, tool, tool)).toEqual([
      "    human:you — approved 1",
      "    process:bot — approved 3",
    ]);
  });

  it("counts a document whose only reviewer wrote it, whoever approved it", () => {
    expect(
      linesOf({ ...own, reviewers: ["human:you"] }, own, {
        author: "human:ada",
        approver: "human:kim",
        reviewers: ["human:ada", "human:ada"],
      }),
    ).toEqual([
      "    human:ada — only reviewer of 1",
      "    human:you — approved 2, only reviewer of 1",
    ]);
  });

  it("reads as a fact about the record, and never as a refusal", () => {
    const text = ownApprovalNotice([concept(own)]);
    expect(text).not.toMatch(/error|refus|problem:|fix:/i);
    expect(text).toContain("approved by whoever wrote them");
    expect(text).toContain("not proof");
  });
});
