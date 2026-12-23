/**
 * Which documents this build kept from the public website and its files, and
 * why. "6 documents, 5 admitted" sent a person hunting for the sixth.
 *
 * What the clock decides is said by `lifecycle-notice.ts`, because that answer
 * also says when it stops being true. This is the rest: a decision somebody
 * made, which holds until somebody changes it.
 */
import type { Drafts, LifecycleStatus } from "@panaversity/ksor-content/record";

export interface HeldBackDoc {
  /** Relative to `knowledge/`, as the lock and the site name it. */
  readonly path: string;
  readonly status: LifecycleStatus;
  readonly audience: readonly string[];
  /** An entry in force in `.ksor/takedowns.yaml` covers it. */
  readonly withdrawn: boolean;
}

/** Enough to see which ones, and short enough that the rest of the report is still read. */
const LISTED = 20;

/** The list, cut there with the rest counted. */
export function capped(lines: readonly string[]): string[] {
  const more = lines.length - LISTED;
  return more <= 0 ? [...lines] : [...lines.slice(0, LISTED), `    … and ${more} more`];
}

/**
 * How many documents each kind of reader gets, everyone first. One total used
 * to count a restricted page beside the public ones, so restricting a page
 * looked as if it had done nothing.
 */
export function countLine(
  /** Per document, the readers it is published for (`documents[].admitted` in the lock). */
  admitted: readonly (readonly string[])[],
  viewers: readonly string[],
): string {
  const count = (viewer: string): number => admitted.filter((a) => a.includes(viewer)).length;
  return [
    `${admitted.length} document(s)`,
    `${count("public")} approved and current for everyone`,
    ...viewers.filter((v) => v !== "public").map((v) => `${count(v)} for ${v}`),
  ].join(", ");
}

/** The strongest reason alone: a withdrawn draft is withdrawn. */
function reason(doc: HeldBackDoc, drafts: Drafts): string | null {
  if (doc.withdrawn) return "withdrawn in .ksor/takedowns.yaml";
  if (doc.status === "draft") {
    return drafts === "shown"
      ? "draft: a marked page (KSOR_DRAFTS=show), and not given to assistants"
      : "draft, until somebody approves it";
  }
  if (doc.status === "deprecated") return "deprecated: still a page, and not given to assistants";
  if (!doc.audience.includes("public")) return `for ${doc.audience.join(", ")} only`;
  return null;
}

export function heldBackNotice(docs: readonly HeldBackDoc[], drafts: Drafts): string {
  const lines = docs.flatMap((doc) => {
    const why = reason(doc, drafts);
    return why === null ? [] : [`    ${doc.path} — ${why}`];
  });
  if (lines.length === 0) return "";
  return `  ${lines.length} document(s) held back from the public version, or from part of it:\n${capped(lines).join("\n")}\n`;
}
