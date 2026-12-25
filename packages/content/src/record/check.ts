/**
 * The record checker — ONE rule set (record spec §6), run by `ksor build`,
 * `ksor ingest` and the emitted `check.mjs`. It reads an in-memory tree so
 * the same function judges a checkout, a staged projection and a test
 * fixture identically; `load.ts` is the one place the filesystem is touched.
 */
import { ATTACHMENT_SUFFIXES, attachmentKindOf, parentDocumentOf } from "../lib/attachment-rule.js";
import { mayReach } from "../lib/audience-rule.js";
import { checkFootnotes, linkTargets, linkTo, resolveLink } from "./citations.js";
import { splitFrontmatter, type Page } from "./frontmatter.js";
import { checkHeadingLinks, pageHeadings } from "./headings.js";
import { checkHygiene } from "./hygiene.js";
import { generateIndexes } from "./index-file.js";
import { parseInstanceDocument } from "./instance.js";
import {
  checkLedgerActors,
  checkLedgerAgainstTree,
  checkLedgerAppendOnly,
  inForce,
  ledgerDigests,
  parseLedger,
  type Denial,
  type LedgerBaseline,
  type TreeShape,
} from "./ledger.js";
import { checkMoved, movedTo } from "./moved.js";
import {
  parsePolicy,
  resolveApprovers,
  resolveOwner,
  resolveReviewers,
  verificationRulesFor,
  type Policy,
} from "./policy.js";
import { conceptIdOf, parseConcept, type Concept } from "./profile.js";
import { sortRefusals, type Refusal } from "./refusal.js";

export interface RecordFiles {
  /** Record-relative path → text, for every file the checker reads (`knowledge/**`, `.ksor/*.yaml`, `instance.md`). */
  readonly files: ReadonlyMap<string, string>;
  /** Record-relative directories under `knowledge/`, each holding a file somewhere below it. */
  readonly dirs: readonly string[];
  /** Every other file under `knowledge/` (images, strays) with its bytes; OS junk excluded. */
  readonly assets?: ReadonlyMap<string, Uint8Array>;
  /** Symbolic links the loader met and did not follow. */
  readonly symlinks?: readonly string[];
}

export interface CheckOptions {
  /** `check` is read-only and refuses a stale index; `build` regenerates and never does. */
  readonly mode: "check" | "build";
  /** What the ledger must still contain, entry by entry (git history, the committed lock). */
  /** Required, not optional: a caller that forgets these silently gets the STRICT rule, which is how ingest came to refuse a departed authority the site had published. */
  readonly ledgerBaselines: readonly LedgerBaseline[];
}

export interface CheckResult {
  readonly refusals: readonly Refusal[];
  /** Record-relative index path → bytes, generated from the tree. */
  readonly indexes: ReadonlyMap<string, string>;
  readonly concepts: readonly Concept[];
  /** Every document and summary as it was read, by path: parsing one again is most of a site's staging. */
  readonly pages: ReadonlyMap<string, Page>;
  /** `(id, digest)` per entry, in file order — what the lock records so the next build can compare text. */
  readonly ledgerEntries: readonly { readonly id: string; readonly digest: string }[];
  readonly policy: Policy | null;
}

const KNOWLEDGE = "knowledge/";
const POLICY_PATH = ".ksor/governance.yaml";
const LEDGER_PATH = ".ksor/takedowns.yaml";
const INSTANCE_PATH = "instance.md";
/** What a link may resolve to besides a concept: companions, assets, directories, indexes, the root. */
interface LinkTargets {
  readonly concepts: ReadonlyMap<string, Concept>;
  readonly exists: (id: string) => boolean;
  /** Bundle-relative ids of the record's asset files — `secret/org-chart.png`. */
  readonly assets: ReadonlySet<string>;
  /** Bundle-relative directories — `secret`. A link may name one, and it inherits by POSITION. */
  readonly directories: ReadonlySet<string>;
}

/** Reserved names are the profile's, `index.md` is generated, a companion is its parent's, and any other extension is a stray. */
function isDocumentName(name: string): boolean {
  if (name === "log.md" || name === "README.md" || name === "index.md") return false;
  return name.endsWith(".md") && attachmentKindOf(name) === null;
}

/**
 * What the tree holds, as the ledger asks about it: every document, readable or
 * not, and every directory. ONE definition, so `ksor takedown` cannot accept an
 * id that the next build says is not there.
 */
export function treeShapeOf(record: Pick<RecordFiles, "files" | "dirs">): TreeShape {
  return {
    documentIds: new Set(
      [...record.files.keys()]
        .filter((p) => p.startsWith(KNOWLEDGE))
        .filter((p) => isDocumentName(p.slice(p.lastIndexOf("/") + 1)))
        .map(conceptIdOf),
    ),
    dirs: new Set(
      record.dirs.filter((d) => d.startsWith(KNOWLEDGE)).map((d) => d.slice(KNOWLEDGE.length)),
    ),
  };
}

export function checkRecord(record: RecordFiles, options: CheckOptions): CheckResult {
  const refusals: Refusal[] = [];
  const paths = [...record.files.keys()].sort();

  const policyResult = parsePolicy(record.files.get(POLICY_PATH) ?? null, POLICY_PATH);
  const policy = policyResult.ok ? policyResult.policy : null;
  if (!policyResult.ok) refusals.push(...policyResult.refusals);

  // `null` when instance.md could not be read: the index generator still needs
  // a heading, and the staleness block still needs to know it is guessing.
  const instanceTitle = checkInstance(record.files.get(INSTANCE_PATH) ?? null, refusals);
  const title = instanceTitle ?? "Index";

  const assets = record.assets ?? new Map<string, Uint8Array>();

  // ── the bundle: concepts, companions, reserved names ───────────────────
  // A document that fails to parse is not a concept, so the indexes generated
  // below are the indexes of a DIFFERENT tree — see the staleness block. Its
  // id is kept, because every rule that asks "is this in the tree?" must not
  // read the absence of a CONCEPT as the absence of a DOCUMENT: the ledger and
  // the supersession pointer both did, and both fabricated a refusal about a
  // file still sitting in the checkout (2026-08-25 review).
  const unreadable = new Set<string>();
  const concepts = new Map<string, Concept>();
  const pages = new Map<string, Page>();
  const bodies = new Map<string, string>();
  /** By the concept each belongs to: a page is a document and its summary. */
  const summaries = new Map<string, { readonly path: string; readonly body: string }>();
  for (const path of paths) {
    if (!path.startsWith(KNOWLEDGE)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (name === "log.md" || name === "README.md") {
      refusals.push({
        slug: "ksor-reserved-name",
        path,
        why: `\`${name}\` is reserved — \`log.md\` by OKF §9 and \`README.md\` by this profile; neither is a concept`,
        fix: "move the prose into a named concept such as `overview.md` and delete the file",
      });
      continue;
    }
    if (!isDocumentName(name)) continue;
    // `.mdx` and every other stray are the hygiene rules' to name.
    const text = record.files.get(path) ?? "";
    const split = splitFrontmatter(text, path);
    if (!split.ok) {
      refusals.push(split.refusal);
      unreadable.add(conceptIdOf(path));
      continue;
    }
    pages.set(path, split);
    const parsed = parseConcept(path, split.frontmatter ?? {});
    if (!parsed.ok) {
      refusals.push(...parsed.refusals);
      unreadable.add(conceptIdOf(path));
      continue;
    }
    concepts.set(parsed.concept.id, parsed.concept);
    bodies.set(parsed.concept.id, split.body);
  }

  // ── indexes ────────────────────────────────────────────────────────────
  const dirs = record.dirs
    .filter((d) => d.startsWith(KNOWLEDGE))
    .map((d) => d.slice(KNOWLEDGE.length));
  const generated = generateIndexes({
    title,
    concepts: [...concepts.values()].map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      order: c.order,
    })),
    dirs,
  });
  const indexes = new Map([...generated].map(([p, text]) => [`${KNOWLEDGE}${p}`, text]));
  const dirSet = new Set(record.dirs);
  const targets: LinkTargets = {
    concepts,
    assets: new Set([...assets.keys()].map((p) => p.slice(KNOWLEDGE.length))),
    directories: new Set(dirs),
    exists: (id) =>
      id === "" ||
      concepts.has(id) ||
      record.files.has(`${KNOWLEDGE}${id}.md`) ||
      record.files.has(`${KNOWLEDGE}${id}`) ||
      assets.has(`${KNOWLEDGE}${id}`) ||
      dirSet.has(`${KNOWLEDGE}${id}`) ||
      indexes.has(`${KNOWLEDGE}${id}.md`),
  };

  for (const path of paths) {
    if (!path.startsWith(KNOWLEDGE)) continue;
    const base = path.slice(path.lastIndexOf("/") + 1);
    // The canonical rule (`lib/attachment-rule.ts`), never a copy of it. The
    // regex that used to sit here was a THIRD hand-written list and had already
    // drifted — `.summary.mdx` was in the canonical one and not in it, so an
    // `.mdx` summary got no orphan check, no `type: Summary` check and none of
    // its parent's governance. `hygiene.ts` happens to refuse every `.mdx`, but
    // the mask was in another module from the drift, which is the arrangement
    // decision 18 exists to end.
    const kind = attachmentKindOf(base);
    if (kind === null) continue;
    const dir = path.slice(0, path.lastIndexOf("/") + 1);
    const parentName = parentDocumentOf(base)!;
    const parentId = conceptIdOf(`${dir}${parentName}`);
    // A generated index is not a document (record spec §1): no route, no node,
    // no llms.txt line, no governance of its own — so nothing can attach to it,
    // and decision 27 retires the `index.summary.md` row from the canonical
    // table with the authored index. Refused BY NAME rather than left to the
    // orphan rule, which cannot see it: the orphan rule asks whether the parent
    // FILE is in the tree, and the generated `index.md` is committed, so it
    // passed. Everything downstream then declined to publish it — staging
    // gathers companions of admitted CONCEPTS only, and `index.md` is not one —
    // so the file was accepted, stamped into the lock's `companions[]` and into
    // `build_id`, and rendered nowhere, ever, in silence.
    if (parentName === "index.md") {
      refusals.push({
        slug: "ksor-attachment-of-index",
        path,
        why: `\`${dir}index.md\` is a GENERATED index, not a document — it has no route, no node and no governance of its own, so nothing can be attached to it; this file would be accepted here, stamped into \`build.lock.json\` and published on no surface at all`,
        fix: `attach it to a document instead: move the prose into a named concept such as \`${dir}overview.md\` and rename this to \`${dir}overview.summary.md\`, or delete it`,
      });
      continue;
    }
    if (!concepts.has(parentId) && !record.files.has(`${KNOWLEDGE}${parentId}.md`)) {
      refusals.push({
        slug: "ksor-attachment-orphan",
        path,
        why: `no \`${parentId}.md\` exists for this attachment to belong to — it has no identity of its own`,
        fix: "restore the parent document, or delete the attachment",
      });
    }
    if (kind !== "summary") continue;
    const text = record.files.get(path) ?? "";
    const split = splitFrontmatter(text, path);
    // One that does not parse still has the headings a link may name.
    summaries.set(parentId, { path, body: split.ok ? split.body : text });
    if (!split.ok) {
      refusals.push(split.refusal);
      continue;
    }
    pages.set(path, split);
    const fm = split.frontmatter;
    const keys = fm === null ? [] : Object.keys(fm);
    if (fm === null || keys.length !== 1 || fm["type"] !== "Summary") {
      refusals.push({
        slug: "ksor-attachment-frontmatter",
        path,
        why: `a summary's frontmatter is exactly \`type: Summary\` — it inherits its parent's audience, status and takedown, and any other key would claim governance a non-node cannot carry (found: ${keys.length === 0 ? "none" : keys.join(", ")})`,
        fix: "write exactly these three lines:\n---\ntype: Summary\n---",
      });
      continue;
    }
    const parent = concepts.get(parentId);
    if (parent !== undefined)
      checkLinks(path, parent.audience, split.body, parentId, targets, refusals);
  }

  refusals.push(
    ...checkHygiene({
      textPaths: paths.filter((p) => p.startsWith(KNOWLEDGE)),
      assets,
      dirs: record.dirs,
      symlinks: record.symlinks ?? [],
      conceptIds: new Set(concepts.keys()),
    }),
  );

  // ── rules that need the policy ─────────────────────────────────────────
  const headings = pageHeadings((id) => ({
    body: bodies.get(id) ?? "",
    summary: summaries.get(id)?.body ?? null,
  }));
  for (const concept of concepts.values()) {
    const body = bodies.get(concept.id) ?? "";
    refusals.push(...checkFootnotes(concept.path, body, concept.sourceIds));
    checkLinks(concept.path, concept.audience, body, concept.id, targets, refusals);
    const opens = (id: string): boolean => {
      const target = concepts.get(id);
      return target !== undefined && mayReach(concept.audience, target.audience);
    };
    const summary = summaries.get(concept.id);
    for (const text of [{ path: concept.path, body }, ...(summary === undefined ? [] : [summary])])
      refusals.push(...checkHeadingLinks(text.path, text.body, concept.id, opens, headings));
    checkSupersession(concept, concepts, unreadable, refusals);
    if (policy !== null) checkAgainstPolicy(concept, policy, refusals);
  }

  // Staleness is only answerable when the generator's inputs were ALL readable
  // — every document, and the instance whose title is the root index's heading.
  // A refused document is not a concept, so its directory generates a different
  // index or none at all, and comparing against that produced one extra refusal
  // per affected directory AND per ancestor — each prescribing "run `ksor
  // build`", which refuses on the real error and writes nothing, and each
  // saying of a correct index that it belongs to "a directory that earns none".
  // A refused instance did the same to the root index through the fallback
  // heading, so a single typo in instance.md printed two errors and sent the
  // operator at the one they cannot act on (2026-08-25 review). One bad input,
  // one problem; fix it and the next run answers this honestly.
  if (options.mode === "check" && unreadable.size === 0 && instanceTitle !== null) {
    const expected = new Set(indexes.keys());
    const committed = paths.filter((p) => p.startsWith(KNOWLEDGE) && p.endsWith("/index.md"));
    for (const path of new Set([...expected, ...committed])) {
      if (record.files.get(path) === indexes.get(path)) continue;
      refusals.push({
        slug: "ksor-index-stale",
        path,
        why: indexes.has(path)
          ? "the committed index does not match what the tree generates — an index is never authored"
          : "an index exists for a directory that earns none",
        fix: "run `ksor build`, which regenerates every index, and commit the result",
      });
    }
  }

  // ── the ledger ─────────────────────────────────────────────────────────
  const ledgerResult = parseLedger(record.files.get(LEDGER_PATH) ?? null, LEDGER_PATH);
  let ledgerEntries: readonly { readonly id: string; readonly digest: string }[] = [];
  let denials: readonly Denial[] = [];
  if (!ledgerResult.ok) {
    refusals.push(...ledgerResult.refusals);
  } else {
    const ledger = ledgerResult.ledger;
    ledgerEntries = ledgerDigests(ledger);
    denials = inForce(ledger);
    // The baselines are the WHOLE of the departed-authority rule, and this call
    // used to omit them — two arguments, so `baselines` took its default and the
    // accepted set was always empty, while `options.ledgerBaselines` sat right
    // here and was forwarded to `checkLedgerAppendOnly` one line below. The
    // BOTH the parameter and `CheckOptions.ledgerBaselines` are required now,
    // so a caller that forgets does not compile. Requiring only the inner
    // parameter left the public seam optional, and the next caller did forget:
    // ingest passed `{ mode: "build" }` and got the strict rule in silence.
    if (policy !== null) {
      refusals.push(...checkLedgerActors(ledger, policy.takedownActors, options.ledgerBaselines));
    }
    refusals.push(...checkLedgerAgainstTree(ledger, treeShapeOf(record)));
    refusals.push(...checkLedgerAppendOnly(ledger, options.ledgerBaselines));
  }

  // A document that does not parse is still at its address, and so is a file
  // that is no document: the page an old address is given would replace it.
  const present = [...paths, ...assets.keys()]
    .filter((p) => p.startsWith(KNOWLEDGE))
    .map(conceptIdOf);
  refusals.push(...checkMoved(concepts.values(), [...present, ...dirs], denials));

  return {
    refusals: sortRefusals(refusals),
    indexes,
    concepts: [...concepts.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    pages,
    ledgerEntries,
    policy,
  };
}

/**
 * The instance title for the root index, or `null` when the instance could not
 * be read — a distinction the caller needs, not decoration: the fallback
 * heading generates a root index nothing in the tree matches, and reporting
 * THAT as staleness prints a second refusal whose remedy cannot run.
 * Refuses a pre-profile instance (one reader: `record/instance.ts`).
 */
function checkInstance(text: string | null, refusals: Refusal[]): string | null {
  if (text === null) {
    refusals.push({
      slug: "ksor-instance-format",
      path: INSTANCE_PATH,
      why: "instance.md is missing — it says what this record is authoritative for; without it nothing states the record's scope and the MCP server has no instructions",
      fix: "restore instance.md from git history, or run the intake-interview skill to write it",
    });
    return null;
  }
  const parsed = parseInstanceDocument(text, INSTANCE_PATH);
  if (!parsed.ok) {
    refusals.push(...parsed.refusals);
    return null;
  }
  return parsed.instance.title;
}

function checkLinks(
  path: string,
  audience: readonly string[],
  body: string,
  sourceId: string,
  targets: LinkTargets,
  refusals: Refusal[],
): void {
  const seen = new Set<string>();
  for (const target of linkTargets(body)) {
    const id = resolveLink(sourceId, target);
    if (id === null) {
      if (seen.has(target)) continue;
      seen.add(target);
      refusals.push({
        slug: "ksor-link-escapes",
        path,
        why: `\`${target}\` leaves the record — the record must survive without the system, and an outward link breaks the walk-away promise`,
        fix: "move the file into knowledge/ beside the document, or use an absolute URL",
      });
      continue;
    }
    const dead = !targets.exists(id);
    // A dead link is reported as written: two to one page may name two headings.
    const key = dead ? `dead: ${target}` : id;
    if (seen.has(key)) continue;
    seen.add(key);
    if (dead) {
      const moved = movedTo(targets.concepts.values(), id);
      refusals.push({
        slug: "ksor-link-dead",
        path,
        why: `dead link \`${target}\` — nothing at \`knowledge/${id}\`; a record with dead internal links serves different truths by path`,
        fix:
          moved === undefined
            ? "fix the path (it resolves against this document's directory, or against knowledge/ when it starts with `/`) or remove the link"
            : `that page moved: write \`${linkTo(sourceId, moved.id, target)}\` instead`,
      });
      continue;
    }
    const found = targets.concepts.get(id);
    if (found === undefined) {
      nonConceptWidens(path, audience, id, targets, refusals);
      continue;
    }
    if (mayReach(audience, found.audience)) continue;
    refusals.push({
      slug: "ksor-link-widens",
      path,
      why: `links to \`${id}\` (audience [${found.audience.join(", ")}]), which not every reader of this document (audience [${audience.join(", ")}]) may read`,
      fix: "widen the target's audience, narrow this document's, or remove the link",
    });
  }
}

/**
 * A companion's id → its parent concept's, in both shapes `resolveLink`
 * produces: it strips a trailing `.md` and nothing else (`citations.ts`), so
 * `x.summary.md` arrives as `x.summary` and `x.flashcards.yaml` arrives whole.
 *
 * DERIVED from the canonical suffix list for the same reason the companion pass
 * above is — this was the FOURTH hand-written copy of "what is a companion" and
 * it carried the same `.summary.mdx` gap.
 */
const COMPANION_TARGET = new RegExp(
  `(${[...new Set(ATTACHMENT_SUFFIXES.map((e) => e.suffix.replace(/\.md$/, "")))]
    .map((s) => s.replace(/\./g, "\\."))
    .join("|")})$`,
);

/**
 * Every link target that is NOT a concept, judged by the same audience rule a
 * concept target is — because `targets.exists` admits five kinds and only one
 * of them used to be judged at all.
 *
 * A COMPANION inherits its parent's audience entirely (decision 24), so a link
 * to `secret/plan.summary.md` is a link to `secret/plan` under another name;
 * refusing the second while publishing the first was one branch's worth of
 * difference in a public build (found live: the id and the directory name both
 * reached the page HTML, the `/md/` twin and `llms-full.txt`).
 *
 * Everything else declares no audience, so it inherits one by POSITION — the
 * directory it names or sits in. If every concept under that directory is out
 * of the linking document's reach, then linking it publishes the directory's
 * NAME (and, for an asset, its bytes) into a build that excludes everything
 * else in it. Reproduced: a public policy with `![chart](/secret/org-chart.png)`
 * put `secret/org-chart.png` in the public `out/`, past a sweep that asserts no
 * byte of `secret/` appears.
 *
 * A directory holding NO concept says nothing about audience — an `images/`
 * folder is shared furniture — so the question is passed UP to the nearest
 * ancestor that does hold one. Found live: checking only the immediate
 * directory was defeated by nesting the asset one level deeper
 * (`secret/img/chart.svg`) — that directory holds no concept, so the rule said
 * nothing and the public build carried `secret/img/` and its bytes. The walk
 * stops below the bundle root, which stays furniture like `images/`: the root
 * holds the linking document itself, so testing it could only ever pass.
 */
function nonConceptWidens(
  path: string,
  audience: readonly string[],
  id: string,
  targets: LinkTargets,
  refusals: Refusal[],
): void {
  // The bundle root is the linking document's own directory.
  if (id === "") return;

  const parentId = id.replace(COMPANION_TARGET, "");
  const parent = parentId === id ? undefined : targets.concepts.get(parentId);
  if (parent !== undefined) {
    if (mayReach(audience, parent.audience)) return;
    refusals.push({
      slug: "ksor-link-widens",
      path,
      why: `links to \`${id}\`, which is the companion of \`${parentId}\` (audience [${parent.audience.join(", ")}]) and inherits its audience entirely, which not every reader of this document (audience [${audience.join(", ")}]) may read`,
      fix: "widen the parent's audience, narrow this document's, or remove the link",
    });
    return;
  }

  // Where the target sits: a directory (or its generated index) IS its own
  // position; anything else takes the directory it lives in.
  const asset = targets.assets.has(id);
  const dirOfId = id.slice(0, Math.max(id.lastIndexOf("/"), 0));
  const named = targets.directories.has(id);
  const indexDir = id.endsWith("/index") ? id.slice(0, -"/index".length) : null;
  const start = named ? id : (indexDir ?? dirOfId);
  const what = named
    ? `the directory \`${id}/\``
    : indexDir !== null
      ? `the generated index of \`${indexDir}/\``
      : asset
        ? `the asset \`${id}\``
        : `the file \`${id}\``;
  const carries = asset ? "that directory's name and its bytes" : "that directory's name";

  const concepts = [...targets.concepts.values()];
  for (let dir = start; dir !== ""; dir = dir.slice(0, Math.max(dir.lastIndexOf("/"), 0))) {
    const inside = concepts.filter((c) => c.id === dir || c.id.startsWith(`${dir}/`));
    if (inside.length === 0) continue;
    if (inside.some((c) => mayReach(audience, c.audience))) return;
    refusals.push({
      slug: "ksor-link-widens",
      path,
      why: `links to ${what} — \`${dir}/\` holds ${inside.length} concept${inside.length === 1 ? "" : "s"} and not one this document's readers (audience [${audience.join(", ")}]) may read, so publishing it puts ${carries} in a build that excludes everything else in it`,
      fix: `move it beside this document (or into a directory its readers may enter), or widen something under \`${dir}/\``,
    });
    return;
  }
}

function checkSupersession(
  concept: Concept,
  concepts: ReadonlyMap<string, Concept>,
  unreadable: ReadonlySet<string>,
  refusals: Refusal[],
): void {
  if (concept.supersededBy === null) return;
  if (concept.status !== "deprecated") {
    // The key goes "with deprecated" (§2.2). On a live concept it announces a
    // replacement no surface shows and no reader follows — the old checker
    // refused it, and a silent acceptance would be a governance claim nothing
    // enforces.
    refusals.push({
      slug: "ksor-supersession-strands",
      path: concept.path,
      why: `\`ksor.superseded_by: ${concept.supersededBy}\` on a \`${concept.status}\` concept — supersession is what \`deprecated\` means, so no surface will show this pointer and no reader will follow it`,
      fix: "set `status: deprecated` with `ksor.deprecated: { by, at }`, or drop the pointer",
    });
    return;
  }
  // The successor's document is right there and merely unreadable, so "names
  // no concept" would be false and its remedy — drop the pointer — throws away
  // a correct one. Its own parse refusal is the error, and it is already
  // pushed; the next run judges this pointer against a real successor.
  if (unreadable.has(concept.supersededBy)) return;
  const target = concepts.get(concept.supersededBy);
  const reason =
    target === undefined
      ? "names no concept"
      : target.status !== "stable"
        ? `is \`${target.status}\`, not \`stable\``
        : !mayReach(concept.audience, target.audience)
          ? `has audience [${target.audience.join(", ")}], which not every reader of this document may read`
          : null;
  if (reason === null) return;
  refusals.push({
    slug: "ksor-supersession-strands",
    path: concept.path,
    why: `\`ksor.superseded_by: ${concept.supersededBy}\` ${reason} — a reader sent to the successor would be stranded`,
    fix: "point at a stable successor every reader of this document may read, or drop the pointer",
  });
}

function checkAgainstPolicy(concept: Concept, policy: Policy, refusals: Refusal[]): void {
  for (const a of concept.audience) {
    if (a === "public" || policy.audiences.includes(a)) continue;
    refusals.push({
      slug: "ksor-audience-unregistered",
      path: concept.path,
      why: `\`ksor.audience\` names \`${a}\`, which the policy's registry does not declare — an unknown identifier is a typo, and a typo reads as a restriction`,
      fix: `use \`public\` or a registered audience (${policy.audiences.join(", ") || "none registered"}), or register it in \`.ksor/governance.yaml\``,
    });
  }
  if (concept.approval !== null) {
    const approvers = resolveApprovers(policy, concept.id, concept.type);
    if (!approvers.ok) refusals.push(approvers.refusal);
    else if (!approvers.actors.includes(concept.approval.by)) {
      refusals.push({
        slug: "ksor-approver-unauthorised",
        path: concept.path,
        why: `\`ksor.approval.by: ${concept.approval.by}\` is not in the approval authority set the policy resolves for this concept (${approvers.actors.join(", ")})`,
        fix:
          concept.status === "stable"
            ? `have an actor the policy names approve it, then run \`ksor approve ${concept.path} --by human:<you>\`, or extend the policy in a reviewed change`
            : `take \`ksor.approval\` out of it: a page that is \`${concept.status}\` needs none. Or extend the policy in a reviewed change`,
      });
    }
  }
  if (concept.verified.length > 0) checkReviewers(concept, policy, refusals);
  if (concept.deprecated !== null) {
    const resolved = resolveOwner(policy, concept.id, concept.type);
    if (!resolved.ok) {
      refusals.push(resolved.refusal);
      return;
    }
    const by = concept.deprecated.by;
    // The owner is whoever the POLICY resolves, and ONLY that. It used to fall
    // back to `concept.owner` when no `ownership` rule matched — but
    // `ksor.owner` is free text the DOCUMENT writes about itself (the profile
    // does not even form-check it), so `ksor.owner: human:mallory` beside
    // `ksor.deprecated.by: human:mallory` withdrew a document on nobody's
    // authority but its own, in any record whose policy declares no
    // `ownership:` at all — which is the default shape `ksor migrate` emits.
    // Withdrawal is a governance act; an act a document attests for itself is
    // not one. This is the same rule `resolveApprovers` has always enforced by
    // REFUSING when no rule matches, and decision 21's — a slot that records
    // WHO is never filled from ambient state, the document included.
    if (by !== resolved.owner && !policy.takedownActors.includes(by)) {
      const authorities = policy.takedownActors.join(", ");
      refusals.push({
        slug: "ksor-deprecator-unauthorised",
        path: concept.path,
        why:
          resolved.owner === null
            ? `\`ksor.deprecated.by: ${by}\` is not a takedown authority (${authorities}), and no \`ownership\` rule in \`${POLICY_PATH}\` binds this concept — so the record names no owner who could withdraw it. \`ksor.owner\` is not that owner: it is a string this document writes about itself`
            : `\`ksor.deprecated.by: ${by}\` is neither the owner the policy resolves (${resolved.owner}) nor a takedown authority (${authorities})`,
        fix:
          resolved.owner === null
            ? `record the deprecation by a takedown authority, or add an \`ownership:\` rule to \`${POLICY_PATH}\` naming who owns this path (R23)`
            : "record the deprecation by the owner or a takedown authority (R23)",
      });
    }
  }
}

/**
 * Every name in `verified`, one refusal for each that the policy does not name.
 *
 * Refused, not ignored: an entry that silently stopped counting would leave the
 * page's frontmatter saying somebody reviewed it and its tier saying nobody did.
 * Machines are held to it as well, because a `process:` entry lifts a document
 * out of `unverified` just as a person's lifts it further.
 */
function checkReviewers(concept: Concept, policy: Policy, refusals: Refusal[]): void {
  const reviewers = resolveReviewers(policy, concept.id, concept.type);
  if (!reviewers.ok) {
    refusals.push(reviewers.refusal);
    return;
  }
  const unnamed = [...new Set(concept.verified.map((act) => act.by))].filter(
    (by) => !reviewers.actors.includes(by),
  );
  // One list with every name: rules of one scope admit only the names they share,
  // so a new rule for each name would leave nobody.
  const rules = verificationRulesFor(policy, concept.id, concept.type);
  const add =
    rules.length === 0
      ? `add \`verification_authorities: [{ actors: [${unnamed.map((by) => `"${by}"`).join(", ")}] }]\` to \`${POLICY_PATH}\`, with every reviewer in that one \`actors\` list`
      : `add the name to ${rules.length === 1 ? "the" : "each"} \`verification_authorities\` rule whose \`actors\` are ${rules.map((r) => r.actors.join(", ")).join("; or ")} in \`${POLICY_PATH}\`, and not as a new rule`;
  for (const by of unnamed) {
    refusals.push({
      slug: "ksor-reviewer-unauthorised",
      path: concept.path,
      why: `\`verified\` names \`${by}\`, whom the policy does not name as a reviewer of this concept (${reviewers.actors.join(", ") || "it names nobody"}) — a review sets the trust tier readers and agents are shown, so it counts only from somebody the owner named`,
      fix: `if \`${by}\` did check this text and may review, ${add}, in a reviewed change. If not, take the entry out of \`verified\``,
    });
  }
}
