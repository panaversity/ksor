/**
 * What a build says about the addresses it no longer publishes.
 *
 * A bookmark, a link from another site and an agent's citation all hold the old
 * address, and nothing goes red when it stops working. A notice, never a
 * refusal: removing a document is an ordinary thing to do, and the record
 * cannot tell a removal from a move except where the text is the same.
 */
import { denies, type Denial, type LockDocument } from "@panaversity/ksor-content/record";

export interface CurrentDoc {
  /** Bundle-relative, without `.md`. */
  readonly id: string;
  readonly sha256: string;
  readonly movedFrom: readonly string[];
}

export function vanishedNotice(
  /** What the last committed build published; outside git, the last build. */
  before: readonly LockDocument[],
  now: readonly CurrentDoc[],
  denials: readonly Pick<Denial, "stableId" | "scope">[],
  inGit = true,
): string {
  const known = new Set(now.flatMap((d) => [d.id, ...d.movedFrom]));
  const gone: string[] = [];
  const example: string[] = [];
  const withdrawn: string[] = [];
  for (const { path, sha256, status } of before) {
    const id = path.replace(/\.md$/, "");
    if (known.has(id) || status === "draft") continue;
    const same = now.find((d) => d.sha256 === sha256 && !denies(denials, d.id));
    if (denies(denials, id)) {
      if (same === undefined) continue;
      withdrawn.push(
        `  knowledge/${id} was withdrawn, and the same text is published at knowledge/${same.id}`,
        `    if that is not meant: ksor takedown --actor <who> --reason <why> knowledge/${same.id}`,
      );
      continue;
    }
    gone.push(
      `    knowledge/${id}${same === undefined ? "" : ` — its text is now at knowledge/${same.id}`}`,
    );
    if (same !== undefined && example.length === 0) {
      example.push(`    for example, in knowledge/${same.id}.md: moved_from: [${id}]`);
    }
  }
  if (gone.length > 0) {
    gone.unshift(
      `  ${gone.length} published address(es) are gone since the last ${inGit ? "committed " : ""}build, and a link to one no longer finds its page:`,
    );
    gone.push(
      "    where a page moved, add its old address to `ksor.moved_from` on the document, and the old address leads to it",
      ...example,
    );
  }
  const lines = [...withdrawn, ...gone];
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
