import { describe, expect, it } from "vitest";

import { REVIEW_AGE_CASES } from "../lib/trust-conformance.js";
import { parseConcept, type Concept } from "./profile.js";
import { outdatedReview, reviewNotice } from "./review-age.js";

function concept(verified: readonly unknown[], text: string, status = "stable"): Concept {
  const r = parseConcept("knowledge/hr/leave.md", {
    type: "Document",
    title: "Leave",
    description: "D.",
    status,
    generated: { by: "human:ada", at: text },
    verified,
    ksor: { audience: ["public"], approval: { by: "human:kim", at: "2026-08-30T00:00:00Z" } },
  });
  if (!r.ok) throw new Error(JSON.stringify(r.refusals));
  return r.concept;
}

/** The kernel half; `packages/ksor/src/site-governance.test.ts` runs the site's. */
describe("outdatedReview (record spec §2.3)", () => {
  for (const c of REVIEW_AGE_CASES) {
    it(c.name, () => {
      const verified = c.verified.map(({ by, at }) => ({ by, at: Date.parse(at) }));
      const generatedAt = c.text === null ? null : Date.parse(c.text);
      expect(outdatedReview({ verified, generatedAt }) !== null).toBe(c.outdated);
    });
  }
});

describe("reviewNotice", () => {
  const OLD = [{ by: "human:kim", at: "2026-08-19T00:00:00Z" }];

  it("names the document, the reviewer and both instants", () => {
    const text = reviewNotice([concept(OLD, "2026-08-20T00:00:00Z")]);
    expect(text).toContain(
      "hr/leave.md — human-reviewed by human:kim at 2026-08-19T00:00:00Z, text dated 2026-08-20T00:00:00Z",
    );
    expect(text).not.toMatch(/error|refus|problem:/i);
  });

  it("says nothing of a current review, or of a draft, which no surface vouches for", () => {
    expect(reviewNotice([concept(OLD, "2026-08-18T00:00:00Z")])).toBe("");
    expect(reviewNotice([concept(OLD, "2026-08-20T00:00:00Z", "draft")])).toBe("");
  });
});
