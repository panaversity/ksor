/**
 * A withdrawal that withdraws nothing, because its name was mistyped.
 *
 * Before 0.0.76 `ksor takedown` recorded a name that matched no document as
 * already removed, so every later build agreed with it and said nothing, while
 * the page it was meant for stayed published. A notice and not a refusal: a
 * document removed before the record was in git looks the same.
 */
import { closest } from "@panaversity/ksor-content";
import { denies, type Denial } from "@panaversity/ksor-content/record";

const BUNDLE = "knowledge/";
const ANCHOR = "#section";

export function emptyWithdrawalNotice(
  inForce: readonly Pick<Denial, "id" | "stableId" | "scope" | "expected">[],
  /** Every document, bundle-relative and without `.md`. */
  documents: readonly string[],
  /** Whether any commit has this file or folder. Asked only of a likely mistake. */
  everHeld: (path: string) => boolean,
): string {
  const open = documents.filter((id) => !denies(inForce, id));
  const lines: string[] = [];
  for (const d of inForce) {
    if (d.expected !== "removed") continue;
    const folder = d.scope === "subtree";
    const named = folder ? d.stableId.slice(0, -ANCHOR.length) : d.stableId;
    const near = closest(named.slice(BUNDLE.length), folder ? foldersOf(open) : open)[0];
    if (near === undefined || everHeld(folder ? `${named}/` : `${named}.md`)) continue;
    lines.push(
      `  withdrawal \`${d.id}\` withdraws nothing: no ${folder ? "folder" : "document"} was ever at \`${named}\`. Is \`${BUNDLE}${near}\` meant? It is not withdrawn`,
      `    withdraw it:         ksor takedown --actor human:<you> --reason "<why>" ${folder ? "--scope subtree " : ""}${BUNDLE}${near}`,
      `    then lift this one:  ksor takedown --actor human:<you> --revoke ${d.id}`,
    );
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/** Every folder that holds one of these, at any depth. */
function foldersOf(ids: readonly string[]): Set<string> {
  return new Set(
    ids.flatMap((id) => {
      const parts = id.split("/").slice(0, -1);
      return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
    }),
  );
}
