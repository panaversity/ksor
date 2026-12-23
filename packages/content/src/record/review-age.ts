/**
 * Has the text changed since the review that set its trust tier?
 *
 * `verified` is independent of `generated.at` (OKF §5.2), so an edited and
 * re-approved document keeps the tier an earlier review earned. That rule
 * stands: the tier is not lowered, and nothing here refuses. What must not
 * happen is that nobody is told (issue #280).
 *
 * The review compared is the latest one OF THE KIND THAT SET THE TIER. A
 * nightly machine pass over a human-reviewed document is newer than the text
 * and says nothing about whether the human read it.
 *
 * `system/site/lib/governance.ts` states the same rule for the page and the
 * markdown twins; both are held to `REVIEW_AGE_CASES`.
 */
import type { Concept } from "./profile.js";

/** The latest act that set the tier, when it is older than the text; else null. */
export function outdatedReview(
  concept: Pick<Concept, "verified" | "generatedAt">,
): { readonly by: string; readonly at: number } | null {
  const { verified, generatedAt } = concept;
  const human = verified.filter((act) => act.by.startsWith("human:"));
  const deciding = human.length > 0 ? human : verified;
  if (deciding.length === 0 || generatedAt === null) return null;
  const latest = deciding.reduce((best, act) => (act.at >= best.at ? act : best));
  return latest.at < generatedAt ? latest : null;
}

/** What `ksor build`, `ksor ingest` and `ksor approve` print, or `""`. Only `stable` is served. */
export function reviewNotice(concepts: readonly Concept[]): string {
  const lines = concepts.flatMap((concept) => {
    const review = concept.status === "stable" ? outdatedReview(concept) : null;
    if (review === null || concept.generatedAt === null) return [];
    return [
      `    ${concept.path.slice("knowledge/".length)} — ${concept.trustTier} by ${review.by} at ${iso(review.at)}, text dated ${iso(concept.generatedAt)}`,
    ];
  });
  if (lines.length === 0) return "";
  return (
    `  ${lines.length} document(s) changed after their latest review, and keep the trust tier it gave them:\n` +
    `${lines.join("\n")}\n` +
    "    fix: have the text read again and add that review to `verified`, or remove the old entry\n"
  );
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");
