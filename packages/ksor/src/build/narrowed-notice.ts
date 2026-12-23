/**
 * What a build says when it closes a page that everyone could read.
 *
 * The lock and the pull request both look finished at that point, and the page
 * is still online: a build changes files, not the website that is up nor what
 * a server already holds. A notice, never a refusal: closing a page is right.
 */
import { projectScript } from "@panaversity/ksor-content";
import type { LockDocument } from "@panaversity/ksor-content/record";

import { capped } from "./held-back.js";

export interface NarrowedDoc {
  /** Bundle-relative, without `.md`. */
  readonly id: string;
  readonly audience: readonly string[];
  readonly movedFrom: readonly string[];
  /** A withdrawal has its own notices, and its own act. */
  readonly withdrawn: boolean;
}

export function narrowedNotice(
  /** What the last committed build published; outside git, the last build. */
  before: readonly LockDocument[],
  now: readonly NarrowedDoc[],
  inGit = true,
): string {
  const wasPublic = new Set(
    before
      .filter((d) => d.status !== "draft" && d.audience.includes("public"))
      .map((d) => d.path.replace(/\.md$/, "")),
  );
  const lines = now
    .filter((d) => !d.withdrawn && !d.audience.includes("public"))
    .filter((d) => [d.id, ...d.movedFrom].some((id) => wasPublic.has(id)))
    .map((d) => `    ${d.id}.md — now for ${d.audience.join(", ")} only`);
  if (lines.length === 0) return "";
  return (
    `  ${lines.length} page(s) that everyone could read at the last ${inGit ? "committed " : ""}build are now for fewer readers:\n` +
    `${capped(lines).join("\n")}\n` +
    "    What was public stays online until you publish the website again. If you run a server for\n" +
    `    assistants, they get it until the next \`${projectScript("refresh", "ksor ingest --flip")}\`.${inGit ? " Earlier copies stay in git." : ""}\n`
  );
}
