import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { refuse } from "./audience";
import type { LifecycleBadge } from "./lifecycle-rule";
import { stageRefusal } from "./stage-kept";
import { frontmatterText, splitFrontmatter } from "../record/frontmatter";
import { parseIndex, type IndexEntry } from "../record/index-file";

/**
 * What staging decided, for the surfaces that read the stage: which pages the
 * machine artefacts admit, the badge a human page shows, and the stamps every
 * machine artefact carries (build spec §3). Written beside the stage by
 * `stage-knowledge.ts` — the ONE place the §2.5 table is evaluated — so a
 * route cannot re-derive admission with a second rule that drifts.
 */

// Both relative to the site directory — the directory every build runs from
// (`pnpm build` is `pnpm -C system/site build`), which is also how fumadocs
// resolves a collection's `dir`.
export const STAGE_DIR = "./.staged-knowledge";
/** Where staging writes the manifest, beside the stage. */
export const STAGE_MANIFEST = "./.staged-knowledge.json";

export interface StagePage {
  /** Admitted to `llms.txt`, `llms-full.txt`, the `/md/` twin — the machine surfaces. */
  readonly machine: boolean;
  /** Why the machine surfaces declined, shown on the human page; null when they did not. */
  readonly badge: LifecycleBadge | null;
  readonly status: string;
  /** The successor's concept id, as `ksor.superseded_by` names it. */
  readonly supersededBy: string | null;
  /** The addresses it had before (`ksor.moved_from`): each answers with a pointer to this page. */
  readonly movedFrom: readonly string[];
  readonly audience: readonly string[];
}

export interface StageStamps {
  readonly build_id: string | null;
  readonly source_commit: string | null;
  readonly dirty: boolean;
  readonly ksor_version: string | null;
  /** True in development, where no lock exists and nothing is published. */
  readonly unstamped: boolean;
}

export interface StageManifest {
  readonly format: 1;
  /** Names this one writing of the stage. The next one has another, whoever does it. */
  readonly mark: string;
  /** A digest of what the stage was made from, for the next evaluation. Null when that is not certain. */
  readonly madeFrom: string | null;
  readonly name: string;
  readonly title: string;
  readonly description: string | null;
  readonly viewer: readonly string[];
  /** The instant every lifecycle decision in this build was taken at. */
  readonly asOf: string;
  readonly drafts: "hidden" | "shown";
  readonly stamps: StageStamps;
  /** Keyed by bundle-relative path (`policies/x.md`), the shape `page.path` carries. */
  readonly pages: Readonly<Record<string, StagePage>>;
  /** How many documents this viewer's site leaves out. Counts, never names: a page may read this file. */
  readonly leftOut: {
    readonly restricted: number;
    readonly drafts: number;
    readonly withdrawn: number;
  };
}

let cached: StageManifest | null = null;

const building = (): boolean => process.env.NEXT_PHASE === "phase-production-build";

/**
 * Refuses a stage that nobody chose for these readers. `next.config.mjs` stages
 * first and leaves the mark. Without it the stage on disk is an earlier one, for
 * whoever THAT was for: an owner who keeps the next.config.mjs they had before
 * Fumadocs 17 has no staging in it, so their build published exactly that, and
 * their preview showed it. A running server is not asked, because its pages were
 * made by the build.
 */
export function assertStaged(): void {
  if (!building() && process.env.NODE_ENV !== "development") return;
  if (process.env.KSOR_SITE_STAGED !== undefined) return;
  // An earlier stage's sims, which are handed out as they lie and ask nobody.
  rmSync(path.resolve(process.cwd(), "public/sims"), { recursive: true, force: true });
  refuse(
    "ksor-site-not-staged",
    "system/site/next.config.mjs did not choose the documents these readers may see",
    "what is there is left from an earlier build or preview, and may hold documents they must not see",
    "put `stageTheRecord` and the line that awaits it back into system/site/next.config.mjs, as ksor ships them",
  );
}

/** The manifest of the stage this site reads. */
export function readStageManifest(): StageManifest {
  if (cached === null) {
    assertStaged();
    const manifest = JSON.parse(
      readFileSync(path.resolve(process.cwd(), STAGE_MANIFEST), "utf8"),
    ) as StageManifest;
    // Only a build has to end with the stage it began with: a preview follows the record.
    const refusal = building() ? stageRefusal(manifest) : null;
    if (refusal !== null) throw new Error(refusal);
    cached = manifest;
  }
  return cached;
}

/** Is this page admitted to the machine surfaces? Unknown pages are not. */
export function machineAdmits(pagePath: string): boolean {
  return readStageManifest().pages[pagePath.replaceAll("\\", "/")]?.machine === true;
}

/** The page's own staging decision, or null for a path the stage does not hold. */
export function stagePageOf(pagePath: string): StagePage | null {
  return readStageManifest().pages[pagePath.replaceAll("\\", "/")] ?? null;
}

/**
 * The regenerated index of a bundle-relative directory (`""` for the root),
 * parsed — or null for a directory this viewer's stage does not hold. The
 * folder pages and the reading order read the stage's own indexes: what this
 * viewer may see, in the generator's order, and nothing else.
 */
export function readStagedIndex(dir: string): IndexEntry[] | null {
  const file = path.resolve(process.cwd(), STAGE_DIR, dir, "index.md");
  if (!existsSync(file)) return null;
  return parseIndex(readFileSync(file, "utf8"));
}

/**
 * The staged concept's own frontmatter as the stage holds it — what its markdown
 * twin and its `llms-full.txt` block republish (build spec §3).
 *
 * Read from the STAGE rather than from `page.data`, because the stage holds
 * the author's own bytes, less the notes and the policy's `private_keys`:
 * re-serialising the parsed object could only
 * emit the keys this shell knows about, and record spec §2.7 keeps the ones it
 * does not. Empty string for a concept with no frontmatter — a checker refusal,
 * so unreachable on a built record, but the twin must not crash on it.
 */
export function stagedFrontmatter(pagePath: string): string {
  const file = path.resolve(process.cwd(), STAGE_DIR, pagePath.replaceAll("\\", "/"));
  return frontmatterText(readFileSync(file, "utf8")) ?? "";
}

/**
 * The staged concept's BODY as the stage holds it — what its markdown twin and
 * its `llms-full.txt` block republish under the frontmatter above.
 *
 * Read from the STAGE for the same reason the frontmatter is, and for one more:
 * the twin used to be built from fumadocs' PROCESSED markdown, which is the
 * mdast serialized after every remark plugin has run. `remarkImage` replaces a
 * local image with a generated import binding, so `![pub](../pub.png)` reached
 * `/md/` and `llms-full.txt` as `<img alt="pub" src="__img0" />` — a variable
 * name no consumer can resolve, while the MCP door over the SAME build returned
 * the record's own bytes. Two machine surfaces of one publication disagreeing
 * about one document is product principle 2, and `lib/alert-rule.ts` records
 * the same discipline for alerts: nothing of this shell's dialect reaches the
 * agent surfaces.
 */
export function stagedBody(pagePath: string): string {
  const rel = pagePath.replaceAll("\\", "/");
  const file = path.resolve(process.cwd(), STAGE_DIR, rel);
  const split = splitFrontmatter(readFileSync(file, "utf8"), rel);
  // A concept with no frontmatter is a checker refusal, so unreachable on a
  // built record — but the twin must not crash on it.
  return split.ok ? split.body : "";
}
