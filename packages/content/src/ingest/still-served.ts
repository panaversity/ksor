/**
 * What a denial left agents reading.
 *
 * A denial names an address, and what is published can hold the page at another
 * one: this checkout is newer or older than the publication, and nobody declared
 * the move. "No agent is served it" was said then as well, and in an emergency
 * that is the last thing anybody reads.
 */
import type pg from "pg";

import type { ContentInstance } from "../instance.js";
import { attachmentKindOf } from "../lib/attachment-rule.js";
import { DENIED_CTE } from "../lib/takedown.js";
import { splitFrontmatter } from "../record/frontmatter.js";
import { git } from "../record/git-ledger.js";
import { denies, type Denial } from "../record/ledger.js";
import { publishedText } from "../record/private-keys.js";
import { conceptIdOf } from "../record/profile.js";
import { cleanBody } from "./chunking.js";
import type { Moves } from "./ledger-apply.js";
import { contentHash, NO_WORDS } from "./markdown.js";

type Denied = readonly Pick<Denial, "stableId" | "scope">[];

export interface StillServed {
  /** Agents were served a document at an address this withdraws; false also says that none is any more. */
  readonly reached: boolean;
  /** Something is published. */
  readonly published: boolean;
  /** Where agents are served the withdrawn text all the same. */
  readonly elsewhere: readonly string[];
}

/** `sources.content_hash` as publishing this file would write it. */
function hashOf(text: string, path: string): string {
  const split = splitFrontmatter(publishedText(text, []), path);
  return contentHash(cleanBody(split.ok ? split.body : text));
}

export async function stillServed(
  client: pg.PoolClient,
  instance: ContentInstance,
  denials: Denied,
  /** The checkout's files: it may hold the text under a name nothing published has. */
  files: ReadonlyMap<string, string>,
  /** The old addresses that went with it (`LedgerApplyReport.oldAddresses`). */
  oldAddresses: readonly string[],
): Promise<StillServed> {
  const { rows } = await client.query<{ id: string; hash: string; withdrawn: boolean }>(
    "WITH RECURSIVE g AS (SELECT active_generation AS gen FROM corpora" +
      ` WHERE tenant_id = $1 AND corpus_id = $2), ${DENIED_CTE}` +
      " SELECT n.stable_id AS id, s.content_hash AS hash," +
      "        n.node_id IN (SELECT node_id FROM denied) AS withdrawn" +
      "   FROM content_nodes n JOIN g ON n.generation = g.gen" +
      "   JOIN sources s ON s.node_id = n.node_id AND s.tenant_id = n.tenant_id" +
      "  WHERE n.tenant_id = $1 AND n.corpus_id = $2 AND n.doc_status = 'stable'" +
      "  ORDER BY n.stable_id",
    [instance.tenantId, instance.corpusId],
  );
  const old = new Set(oldAddresses);
  const gone = rows.filter(
    (r) => r.withdrawn && (old.has(r.id) || denies(denials, conceptIdOf(r.id))),
  );
  const texts = new Set(gone.map((r) => r.hash));
  for (const [path, text] of files) {
    if (!path.startsWith("knowledge/") || !path.endsWith(".md")) continue;
    if (attachmentKindOf(path) !== null || !denies(denials, conceptIdOf(path))) continue;
    texts.add(hashOf(text, path));
  }
  return {
    reached: gone.length > 0,
    published: rows.length > 0,
    elsewhere: rows
      .filter((r) => !r.withdrawn && texts.has(r.hash) && !NO_WORDS.has(r.hash))
      .map((r) => r.id),
  };
}

/** The command that withdraws a published document from THIS checkout, which may not hold it. */
export interface Remedy {
  readonly command: string;
  /** The checkout is older than the page: nothing can name it here until it is brought up to date. */
  readonly pull: boolean;
}

export function withdrawFrom(
  root: string,
  files: ReadonlyMap<string, string>,
  moves: Moves,
  stableId: string,
): Remedy {
  const command = (id: string): string => `ksor takedown --actor <who> --reason <why> ${id}`;
  if (files.has(`${stableId}.md`)) return { command: command(stableId), pull: false };
  const now = [...moves].find(([, old]) => old.includes(conceptIdOf(stableId)))?.[0];
  if (now !== undefined) return { command: command(`knowledge/${now}`), pull: false };
  const was = git(root, ["log", "-1", "--format=%H", "HEAD", "--", `:(literal)${stableId}.md`]);
  return (was ?? "").trim() === ""
    ? { command: command(stableId), pull: true }
    : { command: command(`--already-removed ${stableId}`), pull: false };
}

/** The command as a fix line prints it. */
export const remedyText = ({ command, pull }: Remedy): string =>
  pull
    ? `that page is not in this checkout, so run \`git pull\` first, and then\n       ${command}\n` +
      "       (still not there: the page has gone since, so add --already-removed)"
    : command;

/** What to say about {@link StillServed.elsewhere}, as loudly as the act itself. */
export function stillServedLines(
  elsewhere: readonly string[],
  remedy: (id: string) => Remedy,
): string[] {
  return elsewhere.map(
    (id) =>
      `ksor-takedown-still-served: agents are still served the same text, at ${id}\n` +
      "  why: an entry withdraws an address, and that is another one: a second page with this text, or where\n" +
      "       the page is in what is published, if it moved and no `ksor.moved_from` says so\n" +
      `  fix: withdraw it there too: ${remedyText(remedy(id))}`,
  );
}
