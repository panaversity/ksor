/**
 * Did somebody other than the author approve the text, or read it?
 *
 * The policy says WHO may approve and nothing says they may not have written
 * the text, because a one-person record is a record too. So this refuses
 * nothing; it says so once per actor, because the two names sit in one block of
 * frontmatter and nobody reads them together. It reports the names the record
 * gives. ksor cannot tell who typed them (decision 21).
 */
import type { Concept } from "./profile.js";

/**
 * What `ksor build` prints, or `""`. Only there: every approval is followed by
 * a build and every ingest by one, and the same line three times is not read.
 * Only `stable` is served.
 */
export function ownApprovalNotice(concepts: readonly Concept[]): string {
  const approved = new Map<string, number>();
  const reviewed = new Map<string, number>();
  for (const { status, generatedBy: author, approval, verified } of concepts) {
    if (status !== "stable" || author === null) continue;
    if (approval?.by === author) approved.set(author, (approved.get(author) ?? 0) + 1);
    if (verified.length > 0 && verified.every((act) => act.by === author)) {
      reviewed.set(author, (reviewed.get(author) ?? 0) + 1);
    }
  }
  const actors = [...new Set([...approved.keys(), ...reviewed.keys()])].sort();
  if (actors.length === 0) return "";
  const lines = actors.map((actor) => {
    const did = [
      ...(approved.has(actor) ? [`approved ${approved.get(actor)}`] : []),
      ...(reviewed.has(actor) ? [`only reviewer of ${reviewed.get(actor)}`] : []),
    ];
    return `    ${actor} — ${did.join(", ")}\n`;
  });
  return (
    "  approved by whoever wrote them, or reviewed by nobody else (the names are the record's, not proof):\n" +
    lines.join("")
  );
}
