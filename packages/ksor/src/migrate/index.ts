/**
 * `ksor migrate` (research/okf-native.md §1.8): the update vehicle decision 4
 * promised, for a record written before the KSoR Profile and — with
 * `--write-site` — for the adopter-owned site's byte-copied rule modules.
 *
 * It SHOWS before it writes. Without `--write` it prints a unified diff and
 * exits 0, because the mapping makes governance decisions (a tier expands, an
 * approval becomes a draft, a denylist row becomes a committed ledger entry)
 * and every one of them is something the owner has to see.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { Document, isCollection } from "yaml";

import {
  formatRefusal,
  loadRecord,
  parseInstant,
  parseLedger,
  parseLock,
  parsePolicy,
  resolveInstanceDir,
  sortRefusals,
  splitFrontmatter,
  type Refusal,
} from "@panaversity/ksor-content/record";

import { attachmentKindOf, howToSet } from "@panaversity/ksor-content";

import { exitCodes } from "../index.js";
import { applyProse, transformManifest, type PackageManager } from "../init/manager.js";
import { ACTOR_FORM, isWritableActor } from "./actor.js";
import { DenialReadError, readDbDenials, type DbDenial } from "./denials.js";
import {
  renderEntries,
  renderLedger,
  toLedgerEntries,
  type LedgerDenial,
  type ReservedFate,
} from "./ledger-out.js";
import { renderDiff, type FileChange } from "./diff.js";
import { parseManifest, rewritten, tableIn } from "./manifest.js";
import {
  baseTemplates,
  isVersion,
  managerOf,
  SiteBaseError,
  siteUpdate,
  siteVersion,
  uncommitted,
  type SiteBase,
  type SiteUpdate,
} from "./site.js";
import {
  instanceNameOf,
  migrateConcept,
  migrateInstance,
  migrateSummary,
  modelOf,
  LOST_AUDIENCE_MODEL,
  type AudienceModel,
  type InstanceNameResult,
} from "./rules.js";

export interface MigrateIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export interface MigrateOptions {
  readonly version: string;
  /** The CLI's own `templates/scaffold` directory — where `--write-site` copies from. */
  readonly templatesDir: string;
}

export const MIGRATE_USAGE = `Usage: ksor migrate [--write] [--instance <path>] [--actor human:<id>]
                    [--approve-by human:<id>] [--attribute <stable_id>=<actor>]...
                    [--generated-at <instant>]
                    [--write-site [--site-from <version>]]

Brings a project made by an older ksor up to this one. The record: audiences
expanded upward from the old ordered model, provenance into sources, the instance
into format 2, authority into .ksor/governance.yaml, and every denylist row in the
database into the committed takedown ledger. With --write-site, the website too.

Without --write it prints a unified diff and changes nothing. It never authors
knowledge: a document whose title or description it cannot derive is refused by
name (ksor-migrate-underivable), and so is a denial it cannot attribute.

  --write             apply the diff
  --instance <path>   instance.md, or a directory at or below the record root
  --actor human:<id>  the person running this migration — recorded on every
                      deprecation, and named in a policy migrate has to write
  --approve-by human:<id>
                      every \`approved\` document becomes \`stable\` with this
                      approval; without it they become drafts (R25)
  --attribute <stable_id>=<actor>
                      who denied this document, where the log no longer says
  --generated-at <instant>
                      stamp every document's \`generated.at\` with this instant
                      instead of the last commit that touched it
  --write-site        bring system/site up to this ksor, keeping your changes:
                      what ksor changed since your site's version is merged
                      into your files, and where both changed the same lines
                      they are marked for you to settle (exit 1). A file
                      outside the site gets the new version if you never
                      changed it; the others are named, and left to you. Adds
                      .claude/settings.json if you have none, so that Claude
                      Code asks you before it approves
  --site-from <version>
                      the ksor version your system/site came from, when it is
                      not the one in system/site/lib/rules-version.ts
`;

interface Parsed {
  readonly instance: string | null;
  readonly write: boolean;
  readonly actor: string | null;
  readonly approveBy: string | null;
  readonly generatedAt: string | null;
  readonly writeSite: boolean;
  readonly siteFrom: string | null;
  readonly attributions: ReadonlyMap<string, string>;
}

/** A rejected value is quoted back to the operator; an unbounded one is not printed whole. */
function cap(value: string): string {
  const oneLine = value.replace(/[\r\n\u2028\u2029]/g, "\u23ce");
  return oneLine.length > 80 ? `${oneLine.slice(0, 80)}\u2026` : oneLine;
}

function parseArgs(args: readonly string[]): Parsed | string {
  let instance: string | null = null;
  let write = false;
  let actor: string | null = null;
  let approveBy: string | null = null;
  let generatedAt: string | null = null;
  let writeSite = false;
  let siteFrom: string | null = null;
  const attributions = new Map<string, string>();
  const VALUED = [
    "--instance",
    "--actor",
    "--approve-by",
    "--attribute",
    "--generated-at",
    "--site-from",
  ];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (VALUED.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("-")) return `${arg} needs a value`;
      i += 1;
      if (arg === "--instance") instance = value;
      else if (arg === "--actor" || arg === "--approve-by") {
        // Decision 21: a governance act NAMES its actor. Guarding only that
        // the flag was PRESENT let any wrong string through to the Governance
        // Policy — `--actor ""` (an unset CI variable) wrote a policy
        // authorising nobody, and `--actor "human:jane, human:john"` rendered
        // as TWO authorities, granting approval to an identity the operator
        // never named. Both exited 0. Reproduced live, 2026-08-25.
        //
        // `isIndividualActor` was then applied here and closed those two and
        // not the rest: its id is `\S+`, so `human:a]`, `human:a,b`, `human:a#c`
        // and `human:"a"` all passed it and went on to be interpolated into a
        // YAML flow sequence. `isWritableActor` is the WRITING rule (actor.ts).
        if (!isWritableActor(value)) {
          return `${arg} must name ONE individual — ${ACTOR_FORM} — got "${cap(value)}"`;
        }
        if (arg === "--actor") actor = value;
        else approveBy = value;
      } else if (arg === "--generated-at") {
        if (parseInstant(value) === null) {
          return `--generated-at must be an ISO 8601 instant with an offset (e.g. 2026-08-25T12:00:00Z), got "${value}"`;
        }
        generatedAt = value;
      } else if (arg === "--site-from") {
        if (!isVersion(value)) {
          return `--site-from is a ksor version (e.g. 0.0.60), got "${cap(value)}"`;
        }
        siteFrom = value;
      } else {
        const at = value.indexOf("=");
        if (at <= 0 || at === value.length - 1) {
          return `--attribute is <stable_id>=<actor>, got "${cap(value)}"`;
        }
        // The half after `=` is an actor like any other, and it lands in the
        // ledger AND in the policy's `takedown_authorities`. It was the one
        // actor seam with no validation at all.
        const asserted = value.slice(at + 1);
        if (!isWritableActor(asserted)) {
          return `--attribute names the actor who denied a document — ${ACTOR_FORM} — got "${cap(asserted)}"`;
        }
        attributions.set(value.slice(0, at), asserted);
      }
    } else if (arg === "--write") write = true;
    else if (arg === "--write-site") writeSite = true;
    else return `unknown argument "${arg}"`;
  }
  if (siteFrom !== null && !writeSite) return "--site-from says what --write-site updates from";
  return { instance, write, actor, approveBy, generatedAt, writeSite, siteFrom, attributions };
}

// `.md` only. `loadRecord` reads `.md` and `.yaml` as text and nothing else, so
// an `.mdx` never enters `record.files` at all — and the record checker refuses
// one under `knowledge/` by name (`ksor-file-type`: the bundle is CommonMark,
// decision 8). The `index.mdx` and `.mdx` branches this file used to carry were
// unreachable in both directions.
const RESERVED = new Set(["index.md", "README.md"]);

/** Stands in for `--actor` in a dry run, and is never written to a file. */
const PLACEHOLDER_ACTOR = "human:<you>";

/** A generated index: no governance frontmatter, and every body line a heading or a bullet. */
function isGeneratedIndex(text: string, path: string): boolean {
  const split = splitFrontmatter(text, path);
  if (!split.ok) return false;
  const fm = split.frontmatter ?? {};
  if (Object.keys(fm).some((k) => k !== "okf_version")) return false;
  return split.body
    .split("\n")
    .every((line) => line.trim() === "" || /^#\s/.test(line) || /^\*\s+\[/.test(line));
}

function refusal(io: MigrateIo, refusals: readonly Refusal[]): number {
  const sorted = sortRefusals([...refusals]);
  io.err(`error: ${sorted[0]?.slug ?? "ksor-migrate-underivable"}\n`);
  io.err(`ksor migrate: ${sorted.length} problem(s) — nothing written:\n\n`);
  for (const r of sorted) io.err(`  ${formatRefusal(r)}\n\n`);
  return exitCodes.refused;
}

function badArgs(io: MigrateIo, why: string): number {
  io.err(`error: bad-args\n${why}\n${MIGRATE_USAGE}`);
  return exitCodes.refused;
}

export async function runMigrate(
  args: readonly string[],
  cwd: string,
  io: MigrateIo,
  options: MigrateOptions,
): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    io.out(MIGRATE_USAGE);
    return 0;
  }
  const parsed = parseArgs(args);
  if (typeof parsed === "string") return badArgs(io, parsed);

  const start =
    parsed.instance === null
      ? cwd
      : existsSync(parsed.instance) && statSync(parsed.instance).isFile()
        ? path.dirname(path.resolve(cwd, parsed.instance))
        : path.resolve(cwd, parsed.instance);
  const root = resolveInstanceDir(start);
  if (root === null) {
    io.err(
      "error: ksor-instance-missing\n" +
        `no instance.md at or above ${start} — the record root is the directory holding it\n` +
        "  fix: run from inside the record, or pass --instance <path>\n",
    );
    return exitCodes.refused;
  }

  const record = loadRecord(root);
  const instanceText = record.files.get("instance.md") ?? "";
  const instanceSplit = splitFrontmatter(instanceText, "instance.md");
  const oldFm = instanceSplit.ok ? (instanceSplit.frontmatter ?? {}) : {};
  const policyPath = ".ksor/governance.yaml";
  const hadPolicy = record.files.has(policyPath);
  if (!hadPolicy && parsed.actor === null && parsed.write) {
    return badArgs(
      io,
      "this record has no `.ksor/governance.yaml`, so migrate has to write one — and a policy names\n" +
        "who may approve and who may take down. Pass --actor human:<id>: the person running this\n" +
        "migration. A governance act never names an actor the tool guessed (decision 21).",
    );
  }
  // The dry run writes nothing, so it needs an actor to APPLY the migration,
  // not to SHOW it — and the documented first step of the upgrade path is the
  // bare form. The placeholder is only ever substituted when nothing will be
  // written, so no file can carry it, and it is rendered in the diff rather
  // than hidden, because "who" is the one thing the owner is being asked for.
  const actor = parsed.actor ?? (parsed.write ? null : PLACEHOLDER_ACTOR);

  const identity = instanceNameOf(oldFm, path.basename(root));
  const changes: FileChange[] = [];
  const refusals: Refusal[] = [];
  const registry = new Set<string>();
  // A `format: 2` instance no longer carries `audiences:`/`default_visibility:`
  // — this command deleted them — so a pre-profile document arriving now has no
  // model to expand against, and that absence is REFUSED rather than defaulted
  // (`migrateConcept`; the widening it prevents is decision 18's leak, reached
  // by re-running the documented command).
  const model: AudienceModel = oldFm["format"] === 2 ? LOST_AUDIENCE_MODEL : modelOf(oldFm);

  // ── instance.md ────────────────────────────────────────────────────────
  const instance = migrateInstance(instanceText, { directory: path.basename(root) });
  if (!instance.ok) refusals.push(...instance.refusals);
  else if (instance.outcome.changed) {
    changes.push({ path: "instance.md", before: instanceText, after: instance.outcome.text });
  }

  // ── the bundle ─────────────────────────────────────────────────────────
  const instantNow = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const ctx = {
    version: options.version,
    actor,
    approveBy: parsed.approveBy,
    instant: parsed.generatedAt ?? instantNow,
    model,
  };
  const conceptIds = new Set<string>();
  /** Reserved-name targets THIS run has already claimed, so two sources cannot share one. */
  const claimed = new Map<string, string>();
  /** What became of every reserved name walked, for the denials that name one. */
  const fate = new Map<string, "moved" | "kept">();
  /** Concept id → path, for every `approved` document this run turns into a `draft`. */
  const demoted = new Map<string, string>();
  /** Every `ksor.superseded_by` this run would write, by the document writing it. */
  const pointers: {
    readonly path: string;
    readonly successor: string;
    readonly raw: string;
  }[] = [];
  for (const [rel, text] of [...record.files].sort()) {
    if (!rel.startsWith("knowledge/") || !rel.endsWith(".md")) continue;
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    if (name === "log.md") continue;
    // The canonical rule, never a copy of the suffix list (decision 18): this
    // was the FIFTH hand copy, with the same `.summary.mdx` gap as the rest.
    const kind = attachmentKindOf(name);
    if (kind !== null) {
      // Every other kind is `.yaml` and cannot reach here anyway — the loop
      // takes `.md` only — but the rule decides that, not this branch.
      if (kind !== "summary") continue;
      const out = migrateSummary(rel, text);
      // Its refusals were DROPPED here, so a summary declaring governance was
      // silently left alone by the one branch that had just decided to refuse
      // it — the whole point of decision 24's class refusal, discarded one line
      // after it was raised.
      if (!out.ok) refusals.push(...out.refusals);
      else if (out.outcome.changed) {
        changes.push({ path: rel, before: text, after: out.outcome.text });
      }
      continue;
    }
    let target = rel;
    if (RESERVED.has(name)) {
      const reservedId = rel.replace(/\.md$/, "");
      if (isGeneratedIndex(text, rel)) {
        // Left exactly where it is: `ksor build` regenerates it, and it carries
        // no prose to move. A denial that names it has nothing to follow.
        fate.set(reservedId, "kept");
        continue;
      }
      const dir = rel.slice(0, rel.lastIndexOf("/"));
      target = `${dir}/overview.md`;
      if (record.files.has(target)) {
        refusals.push({
          slug: "ksor-migrate-underivable",
          path: rel,
          why: `\`${name}\` is a name the profile reserves and carries prose, but \`${target}\` already exists — migrate will not choose which of the two governs`,
          fix: `move ${rel}'s prose into ${target} by hand and delete it, then run \`ksor migrate\` again`,
        });
        continue;
      }
      // BOTH reserved names can carry prose in one directory, and
      // README-beside-index is an ordinary layout — precisely the population
      // migrate exists to convert. Asking only whether the target was already
      // on DISK missed the case where THIS run had just claimed it: both
      // originals were emptied, both writes went to one path, the second won,
      // and one document's prose was deleted with exit 0 and nothing printed
      // (reproduced live, 2026-08-25). Which of two documents governs a
      // directory is an authoring decision, so migrate refuses it the same way
      // it refuses to invent a `description`.
      const claimant = claimed.get(target);
      if (claimant !== undefined) {
        refusals.push({
          slug: "ksor-migrate-underivable",
          path: rel,
          why: `\`${rel}\` and \`${claimant}\` both carry prose and both map to \`${target}\` — migrate will not choose which of the two governs this directory`,
          fix: `merge the two by hand into one of them (or into ${target}) and delete the other, then run \`ksor migrate\` again`,
        });
        continue;
      }
      claimed.set(target, rel);
      fate.set(reservedId, "moved");
    }
    const out = migrateConcept(target, text, generatedAtOf(root, rel, parsed.generatedAt), ctx);
    if (!out.ok) {
      refusals.push(...out.refusals);
      continue;
    }
    for (const a of out.outcome.audiences) registry.add(a);
    const conceptId = target.slice("knowledge/".length).replace(/\.md$/, "");
    conceptIds.add(conceptId);
    if (out.outcome.demoted) demoted.set(conceptId, target);
    if (out.outcome.successor !== null) {
      pointers.push({
        path: target,
        successor: out.outcome.successor,
        raw: out.outcome.successorRaw ?? out.outcome.successor,
      });
    }
    if (target !== rel) {
      // A reserved name is emptied and its prose lands in a concept beside it;
      // `ksor build` regenerates index.md from the tree at the next build.
      changes.push({ path: rel, before: text, after: null });
      changes.push({ path: target, before: null, after: out.outcome.text });
    } else if (out.outcome.changed) {
      changes.push({ path: rel, before: text, after: out.outcome.text });
    }
  }

  // The commonest pre-profile shape is a withdrawn document pointing at the
  // approved one that replaced it. Demoting that successor to `draft` — which
  // is what happens without `--approve-by` — leaves a tree `ksor build` refuses
  // as `ksor-supersession-strands`, so the published runbook ended RED on it.
  // Migrate already refuses the neighbouring stray-pointer case up front; this
  // is the one it creates itself, so it refuses it the same way.
  for (const pointer of pointers) {
    const target = demoted.get(pointer.successor);
    if (target !== undefined) {
      refusals.push({
        slug: "ksor-migrate-underivable",
        path: target,
        why: `\`${pointer.path}\` is withdrawn in favour of this document, and without \`--approve-by\` an \`approved\` document becomes a \`draft\` (R25) — the checker then refuses that tree as \`ksor-supersession-strands\`, because a reader sent to a draft successor is stranded`,
        fix: "re-run with `--approve-by human:<id>` — the person approving these documents — so every `approved` document becomes `stable` and the pointer resolves",
      });
      continue;
    }
    // The neighbouring case, and the one that never reached the guard above: a
    // successor that is not in this record AT ALL. `demoted.get()` can only
    // answer for a document this run walked, so a pointer resolving to nothing
    // fell straight through — migrate wrote it, printed "Run `ksor build`", and
    // `ksor build` refused migrate's own output as `ksor-supersession-strands`,
    // with `ksor migrate` answering "nothing to migrate" from then on. The
    // concept-id set is right here (found live, 2026-08-26).
    //
    // Judged for EVERY pointer, not only the ones this run rewrites: a reserved
    // name migrate moves changes the id an untouched document was pointing at,
    // so migrate can strand a pointer it never wrote a line of.
    if (conceptIds.has(pointer.successor)) continue;
    // The successor's document is right there and merely REFUSED by this run,
    // so it is absent from `conceptIds` without being absent from the record.
    // Saying "no such concept" about a file the operator can see is a lie, and
    // it would send them editing a pointer that is fine — the same distinction
    // `check.ts` draws for an unparseable successor. Fixing the refusal that
    // did fire puts the concept back, and the next run judges this pointer
    // against a real one.
    if (record.files.has(`knowledge/${pointer.successor}.md`)) continue;
    // `superseded_by: refunds` inside `knowledge/handbook/` resolves against the
    // document's own folder, which is the commonest way to land here — so name
    // the concept that IS there under that name, in the root-relative form that
    // fixes it.
    const base = pointer.successor.slice(pointer.successor.lastIndexOf("/") + 1);
    const nearby = [...conceptIds]
      .filter((id) => id === base || id.endsWith(`/${base}`))
      .sort()
      .slice(0, 3);
    refusals.push({
      slug: "ksor-migrate-underivable",
      path: pointer.path,
      why: `\`superseded_by: ${pointer.raw}\` resolves to \`${pointer.successor}\`, and this record has no such concept — \`ksor build\` refuses that tree as \`ksor-supersession-strands\`, and migrate would have written it`,
      fix:
        nearby.length > 0
          ? `point it at the concept you meant — ${nearby.map((id) => `\`superseded_by: /${id}\``).join(" or ")} (a leading \`/\` is read from the record root, a bare name from this document's own folder) — or delete the key`
          : "point `superseded_by:` at a concept this record has (a leading `/` is read from the record root, a bare name from this document's own folder), or delete the key",
    });
  }

  // ── the takedown ledger ────────────────────────────────────────────────
  // Regenerating the file from the database is the one thing an append-only
  // ledger must never suffer: `ksor takedown` may have appended to it since the
  // migration, and a rewrite would delete those entries. That rule used to be
  // enforced by not reading the database AT ALL once a ledger existed — which
  // also stopped migrate accounting for the rows it had REPOINTED, and those
  // rows are what `ksor ingest` and `ksor serve` refuse on. Both of their
  // refusals print `ksor migrate --write` as the remedy, and it answered
  // "nothing to migrate" (found live, 2026-08-26).
  //
  // So the file is read instead of skipped: what it already names is left
  // untouched, and only rows nothing accounts for are APPENDED.
  const ledgerPath = ".ksor/takedowns.yaml";
  const ledgerBefore = record.files.get(ledgerPath) ?? null;
  const accounted = accountedIn(ledgerBefore, refusals);
  const denials =
    accounted === null
      ? []
      : await collectDenials(
          identity,
          oldFm,
          parsed.attributions,
          fate,
          accounted,
          ledgerBefore !== null,
          refusals,
          io,
        );
  const takedownActors = new Set<string>(denials.map((d) => d.by));
  if (denials.length > 0) {
    // The tree as it will be AFTER this run — the one the next `ksor build`
    // judges the ledger against. Migrate renames files inside a directory and
    // never adds or removes one, so the loaded `dirs` are already that tree's.
    const tree = {
      documentIds: conceptIds,
      dirs: new Set(
        record.dirs
          .filter((d) => d.startsWith("knowledge/"))
          .map((d) => d.slice("knowledge/".length)),
      ),
    };
    changes.push({
      path: ledgerPath,
      before: ledgerBefore,
      after:
        ledgerBefore === null
          ? renderLedger(denials, tree)
          : `${ledgerBefore.endsWith("\n") ? ledgerBefore : `${ledgerBefore}\n`}${renderEntries(denials, tree)}`,
    });
  }

  // ── the governance policy ──────────────────────────────────────────────
  const policyBefore = record.files.get(policyPath) ?? null;
  const policyAfter = renderPolicy({
    before: policyBefore,
    actor,
    approveBy: parsed.approveBy,
    registry: [...registry].sort(),
    takedownActors: [...takedownActors].sort(),
    refusals,
  });
  if (policyAfter !== null && policyAfter !== policyBefore) {
    changes.push({ path: policyPath, before: policyBefore, after: policyAfter });
  }

  // ── the emitted checker and the manifest that runs it ──────────────────
  // Neither is behind a flag: a stale checker REFUSES the record this run
  // writes (and the shipped validate.yml runs that exact file), and the root
  // `build` script calls a `ksor takedown` flag this release removed. An
  // upgrade that leaves the adopter's own gate red is not an upgrade.
  const checkers = checkerChanges(root, options.templatesDir);
  changes.push(...checkers);
  const staleLock = staleLockChange(root);
  if (staleLock !== null) changes.push(staleLock);

  // ── the site, which the adopter owns and only this can update ──────────
  let site: SiteUpdate | null = null;
  if (parsed.writeSite) {
    // The site already says it is at this version, so nothing else would notice.
    const unsettled = filesWithMarks(root);
    if (unsettled.length > 0) return conflictsLeft(io, root, unsettled, null);
    for (const rel of ["package.json", "system/site/package.json"]) {
      const file = path.join(root, rel);
      if (existsSync(file) && parseManifest(readFileSync(file, "utf8")) === null) {
        io.err(
          `error: ksor-site-manifest-unreadable\n${rel} is not JSON that can be read, so nothing written\n` +
            "  why: ksor's versions are put in between yours, and what cannot be read cannot be kept\n" +
            "  fix: correct it, then run this again. A comment, or a comma after the last entry, can be the cause\n",
        );
        return exitCodes.refused;
      }
    }
    const name = identity.ok ? identity.name : path.basename(root);
    const scaffolded = scaffoldedVersion(oldFm);
    const recorded = parsed.siteFrom ?? siteVersion(root) ?? scaffolded;
    const current = { version: options.version, templatesDir: options.templatesDir };
    let base: SiteBase | null = null;
    let began: SiteBase | null = null;
    try {
      if (recorded !== null) base = baseTemplates(recorded, current);
      // Asked only when there is something to bring: a second run needs no network.
      if (scaffolded !== null && scaffolded !== recorded && recorded !== options.version) {
        began = beganWith(scaffolded, current, io);
      }
      site = siteUpdate(root, options.templatesDir, { name, version: options.version }, base, {
        began,
        starter: starterOf(policyBefore) ?? `ksor-starter/${scaffolded ?? options.version}`,
        checkers: checkers.map((c) => c.path),
      });
    } catch (error) {
      if (!(error instanceof SiteBaseError)) throw error;
      io.err(`error: ksor-site-base-unavailable\n${error.message}\n`);
      return exitCodes.environment;
    } finally {
      base?.dispose();
      began?.dispose();
    }
    if (site.changes.length > 0 && parsed.write) {
      const held = uncommitted(
        root,
        site.changes.map((c) => c.path),
      );
      // With no git and no old version, whole files would go for good.
      const lost = recorded !== null ? [] : site.changes.filter((c) => c.before !== null);
      const dirty = held ?? lost.map((c) => c.path);
      if (dirty.length > 0) {
        io.err(
          `error: ksor-site-uncommitted\nthese files have uncommitted changes: ${dirty.slice(0, 5).join(", ")}\n` +
            "  why: the update writes into your files in place, and git is how you would get the old ones back\n" +
            `  fix: ${held === null ? "put the project in git and commit it" : "commit or stash them"}, then run this again\n`,
        );
        return exitCodes.refused;
      }
    }
    changes.push(...site.changes);
  }
  // ── .gitignore, unless the whole new one is coming ─────────────────────
  const gitignore = gitignoreChange(root);
  if (gitignore !== null && !changes.some((c) => c.path === ".gitignore")) changes.push(gitignore);

  // After the site, because what the site brings is what the scripts need.
  const manifest = manifestChange(root, options.templatesDir, site);
  if (manifest !== null) changes.push(manifest);

  if (refusals.length > 0) return refusal(io, refusals);
  if (changes.length === 0) {
    io.out("ksor migrate: nothing to migrate — this record is already in the KSoR Profile.\n");
    if (site !== null) io.out(site.advice);
    return 0;
  }
  if (!parsed.write) {
    io.out(renderDiff(changes));
    if (site !== null) io.out(site.summary + manifestNews(manifest) + site.advice);
    io.out(
      `\nksor migrate: ${changes.length} file(s) would change. Re-run with --write to apply.\n` +
        // The page an owner opened first is the one their old version came with.
        `The steps are in node_modules/@panaversity/ksor/docs/upgrading.md. If you read it before you\n` +
        `installed ksor ${options.version}, read it again: each version brings its own.\n` +
        (namesPlaceholder(changes)
          ? `The diff names \`${PLACEHOLDER_ACTOR}\` where the person running this migration goes;\n` +
            "applying it needs --actor human:<id> (a governance act never names an actor the tool\n" +
            "guessed — decision 21).\n"
          : ""),
    );
    return 0;
  }
  // WRITES FIRST, DELETIONS LAST — the same set either way, but never a moment
  // where a document's prose exists in neither file. A reserved name is emptied
  // and its prose lands beside it, so applying in list order put the delete of
  // `index.md` before the write of `overview.md`: interrupt it there — Ctrl-C,
  // a full disk, a killed CI step — and the text is gone from a tree that never
  // received its replacement. Recoverable from git IF the adopter had committed,
  // which migrate does not check and cannot assume.
  //
  // And `instance.md` LAST OF ALL, after the deletions, for the same reason one
  // step out: it is the only file carrying the audience model, and rewriting it
  // to `format: 2` DESTROYS that model. Applying it first left every interrupted
  // run with pre-profile documents and nothing to expand them against — the
  // state `migrateConcept` now refuses rather than defaulting to `[public]`.
  // Written last, an interrupted run is simply re-runnable: the documents this
  // run did reach are already in the profile, and the model is still there for
  // the ones it did not.
  //
  // So is the version the site says it is at: with that written first, an
  // interrupted update reads as a finished one, and nothing brings the rest.
  const LAST = ["instance.md", "system/site/lib/rules-version.ts"];
  const ordered = [
    ...changes.filter((c) => c.after !== null && !LAST.includes(c.path)),
    ...changes.filter((c) => c.after === null),
    ...LAST.flatMap((rel) => changes.filter((c) => c.after !== null && c.path === rel)),
  ];
  for (const change of ordered) {
    const abs = path.join(root, change.path);
    if (change.after === null) {
      rmSync(abs, { force: true });
      io.out(`deleted ${change.path}\n`);
      continue;
    }
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, change.after);
    io.out(`${change.before === null ? "wrote" : "rewrote"} ${change.path}\n`);
  }
  if (site !== null) io.out(site.summary + manifestNews(manifest) + site.advice);
  io.out(`\nksor migrate: ${changes.length} file(s) written.`);
  if (site !== null && site.conflicts.length > 0) {
    io.out("\n");
    return conflictsLeft(io, root, site.conflicts, changes);
  }
  io.out(` Next:\n${numbered(nextSteps(root, changes, site?.checkTypes === true), "  ")}`);
  return 0;
}

/** The steps are given here and nowhere else, because none of them works before the first. */
function conflictsLeft(
  io: MigrateIo,
  root: string,
  files: readonly string[],
  changes: readonly FileChange[] | null,
): number {
  const marked = filesWithMarks(root);
  const twice = files.filter((file) => !marked.includes(file));
  const steps = [
    ...(marked.length === 0
      ? []
      : [
          "settle the marked files. Each `<<<<<<< yours` block shows your lines, then ksor's; keep what\n" +
            "          you want of the two. This finds them: git grep -n '^<<<<<<< ' -- system/site",
        ]),
    ...(twice.length === 0
      ? []
      : [
          `keep one of what the list above says is there twice. No marks show it: ${twice.join(", ")}`,
        ]),
    ...nextSteps(root, changes, true),
  ];
  io.err(
    `error: ksor-site-conflicts\n${files.length} file(s) in system/site need you to choose: ${files.join(", ")}\n` +
      `  why: you and ksor ${marked.length === 0 ? "added the same thing" : "changed the same lines"}, and only you know what yours are for\n` +
      `  fix: ${numbered(steps, "       ").trimStart()}`,
  );
  return exitCodes.refused;
}

const numbered = (steps: readonly string[], indent: string): string =>
  steps.map((step, i) => `${indent}${i + 1}. ${step}\n`).join("");

/** Site files where an earlier update still waits for somebody to choose. */
function filesWithMarks(root: string): string[] {
  // `--no-index`, because a project need not be in git.
  const args = ["grep", "--no-index", "--exclude-standard", "-lE", "^>>>>>>> ksor [0-9]"];
  args.push("--", "system/site");
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.split("\n").filter((file) => file !== "") : [];
}

/** What this run did to the package.json at the root, whose lines are the owner's. */
function manifestNews(change: FileChange | null): string {
  if (change === null) return "";
  const lines = (["scripts", "overrides"] as const).flatMap((key) => {
    const [before, after] = [tableIn(change.before, key), tableIn(change.after, key)];
    const what = `the ${key.slice(0, -1)}`;
    return [
      ...Object.keys(after)
        .filter((name) => after[name] !== before[name])
        .map((name) => {
          const did = name in before ? "changed" : "added";
          return `    ${did} ${what} ${name}: ${String(after[name])}\n`;
        }),
      ...Object.keys(before)
        .filter((name) => !(name in after))
        .map((name) => `    removed ${what} ${name}\n`),
    ];
  });
  return lines.length === 0 ? "" : `  in your own package.json:\n${lines.join("")}`;
}

/** Whether what would be written still says `human:<you>` where a person goes. */
function namesPlaceholder(changes: readonly FileChange[]): boolean {
  // The record's own files only: ksor's instructions print the same words.
  return changes.some(
    ({ path: rel, before, after }) =>
      /^(?:knowledge|\.ksor)\//.test(rel) &&
      after !== null &&
      after.includes(PLACEHOLDER_ACTOR) &&
      before?.includes(PLACEHOLDER_ACTOR) !== true,
  );
}

const INSTALL: Readonly<Record<PackageManager, string>> = {
  pnpm: "pnpm install",
  npm: "delete node_modules, system/site/node_modules and package-lock.json, then npm install",
  bun: "delete node_modules, system/site/node_modules and bun.lock, then bun install",
};

/**
 * What is left to do, with this project's own commands. `changes` is null for
 * an earlier run's, which nothing here remembers.
 */
function nextSteps(
  root: string,
  changes: readonly FileChange[] | null,
  checkTypes: boolean,
): string[] {
  const manager = managerOf(root);
  const scriptsOf = (rel: string): Record<string, unknown> => {
    const file = path.join(root, rel);
    return tableIn(existsSync(file) ? readFileSync(file, "utf8") : null, "scripts");
  };
  const scripts = scriptsOf("package.json");
  const own = (script: string, otherwise: string | null): string | null =>
    script in scripts ? applyProse(`pnpm ${script}`, manager) : otherwise;
  // The root manifest's scripts need no install; the versions it holds do.
  const needsInstall =
    changes === null ||
    changes.some(
      (c) =>
        c.path === "system/site/package.json" ||
        c.path === "pnpm-workspace.yaml" ||
        (c.path === "package.json" &&
          JSON.stringify(tableIn(c.before, "overrides")) !==
            JSON.stringify(tableIn(c.after, "overrides"))),
    );
  // The build checks the types as well, after minutes of other work in a large record.
  const typecheck = String(scriptsOf("system/site/package.json")["typecheck"]);
  return [
    needsInstall ? INSTALL[manager] : null,
    checkTypes && typecheck.includes("next-no-telemetry.mjs typegen")
      ? // In brackets, so that bun's, which begins with `cd`, does not leave them there.
        `(${applyProse("pnpm -C system/site typecheck", manager)})   names a file that does not fit, in seconds`
      : null,
    own("build", "ksor build"),
    own("check", null),
    ignoredButTracked(root, NEXT_ENV)
      ? `git rm --cached ${NEXT_ENV}, because every build writes that file again`
      : null,
    "commit the result",
  ].filter((step) => step !== null);
}

/** Next.js writes it, and every scaffold before 0.0.76 left it to be committed. */
const NEXT_ENV = "system/site/next-env.d.ts";

function ignoredButTracked(root: string, rel: string): boolean {
  const ok = (...args: string[]): boolean => spawnSync("git", args, { cwd: root }).status === 0;
  return (
    ok("ls-files", "--error-unmatch", "--", rel) && ok("check-ignore", "-q", "--no-index", rel)
  );
}

/** The version instance.md says its site came from: format 2's `toolchain`, or format 1's `ksor`. */
function scaffoldedVersion(fm: Readonly<Record<string, unknown>>): string | null {
  for (const key of ["toolchain", "ksor"]) {
    const group = fm[key];
    if (typeof group !== "object" || group === null) continue;
    const version = (group as Record<string, unknown>)["scaffolded"];
    if (typeof version === "string" && isVersion(version)) return version;
  }
  return null;
}

/** The approver of the starter's samples, as this project's own policy names it. */
function starterOf(policy: string | null): string | null {
  const parsed = policy === null ? null : parsePolicy(policy, ".ksor/governance.yaml");
  if (parsed?.ok !== true) return null;
  const approvers = parsed.policy.approvalRules.flatMap((rule) => rule.actors);
  return approvers.find((actor) => actor.startsWith("ksor-starter/")) ?? null;
}

/**
 * The version the project was made with, for the files an earlier upgrade left
 * at it. Not worth stopping for: without it, those are left once more.
 */
function beganWith(
  version: string,
  current: { readonly version: string; readonly templatesDir: string },
  io: MigrateIo,
): SiteBase | null {
  try {
    return baseTemplates(version, current);
  } catch (error) {
    if (!(error instanceof SiteBaseError)) throw error;
    io.err(
      `ksor ${version}, which this project began with, could not be fetched, so a file from it that\n` +
        "you never changed may be listed below as one you changed.\n",
    );
    return null;
  }
}

/** The last commit that touched the file — `generated.at` is when the text was produced, not when it was migrated. */
function generatedAtOf(root: string, rel: string, override: string | null): string | null {
  if (override !== null) return override;
  const r = spawnSync("git", ["log", "-1", "--format=%cI", "--", rel], {
    cwd: root,
    encoding: "utf8",
  });
  if (r.status !== 0) return null;
  const at = r.stdout.trim();
  return at === "" ? null : at;
}

/**
 * Every stable_id the committed ledger already names, or null when the file is
 * there and unreadable — in which case the refusal is raised here and the
 * database is not consulted, because "what does this record already account
 * for" has no answer and appending past an unparsed file would guess at one.
 */
function accountedIn(text: string | null, refusals: Refusal[]): ReadonlySet<string> | null {
  if (text === null) return new Set();
  const parsed = parseLedger(text, ".ksor/takedowns.yaml");
  if (!parsed.ok) {
    refusals.push(...parsed.refusals);
    return null;
  }
  return new Set(parsed.ledger.entries.filter((e) => e.kind === "denial").map((e) => e.stableId));
}

/** Reads the database's denylist, or refuses; an empty list when the record declares none. */
async function collectDenials(
  identity: InstanceNameResult,
  fm: Readonly<Record<string, unknown>>,
  attributions: ReadonlyMap<string, string>,
  fate: ReservedFate,
  accounted: ReadonlySet<string>,
  hasLedger: boolean,
  refusals: Refusal[],
  io: MigrateIo,
): Promise<readonly LedgerDenial[]> {
  const database = fm["database"];
  if (typeof database !== "object" || database === null || Array.isArray(database)) return [];
  const dsnEnv = (database as Record<string, unknown>)["dsn_env"];
  if (typeof dsnEnv !== "string" || dsnEnv === "") return [];
  // A record with no readable identity has no rows to scope a query by;
  // `migrateInstance` has already refused it by name, so say nothing twice.
  if (!identity.ok) return [];
  const dsn = process.env[dsnEnv];
  if (dsn === undefined || dsn === "") {
    // With NO ledger, an unreadable database means migrating a record whose
    // denials exist nowhere else — every withdrawn document republished. With
    // one, the denials are already in the file and nothing is republished; all
    // that can be missed is a row the ledger does not yet account for. That is
    // worth saying and not worth refusing over, because the commonest run in
    // that state is an offline `--write-site` (a `.ksor/takedowns.yaml` cannot
    // be worked out from a DSN nobody exported).
    //
    // A record already at format 2 is in the same position without a ledger: it
    // is not being migrated, its site has built from the committed ledger all
    // along, and ingest and the door both refuse a row no entry accounts for.
    // Refusing it kept a project with no database from every site update,
    // security ones included (found live on 0.0.70, 2026-12-22).
    if (hasLedger || fm["format"] === 2) {
      io.err(
        `No database was read, because ${dsnEnv} is not set. That is right if you have never run an\n` +
          "agent server. If you have, a withdrawal that only its database knows is not in this record yet,\n" +
          "and `ksor ingest` stops at it (ksor-takedown-unledgered). To record it now,\n" +
          `${howToSet(dsnEnv, "postgresql://...")}.\n`,
      );
      return [];
    }
    refusals.push({
      slug: "ksor-migrate-underivable",
      path: "instance.md",
      why: `this record declares \`database.dsn_env: ${dsnEnv}\`, and its takedown denials live only in that database — migrating without reading them would republish every withdrawn document`,
      fix: `${howToSet(dsnEnv, "postgresql://...")}, or remove \`database:\` from instance.md if this record no longer has one`,
    });
    return [];
  }
  let rows: readonly DbDenial[] | null;
  try {
    rows = await readDbDenials({ tenantId: identity.name, corpusId: identity.name }, dsn);
  } catch (error) {
    // A refusal raised by the transcription itself is already a what/why/fix;
    // nesting it inside another one's `why:` printed two `why:` lines at two
    // indents and blamed the database for a decision about a row.
    if (error instanceof DenialReadError) {
      refusals.push({
        slug: "ksor-migrate-underivable",
        path: ".ksor/takedowns.yaml",
        why: error.why,
        fix: error.fix,
      });
      return [];
    }
    refusals.push({
      slug: "ksor-migrate-underivable",
      path: "instance.md",
      // One line: a driver error's own multi-line detail nested inside a
      // refusal reads as a second, malformed refusal.
      why: `the takedown denials could not be read from ${dsnEnv}: ${firstLine(error)}`,
      fix: `make the database reachable and run it again — the ledger is the record's copy of those rows and cannot be derived without them`,
    });
    return [];
  }
  if (rows === null) {
    // The same line as for an unset variable: only a record from before the
    // ledger can have withdrawals this file does not hold.
    if (hasLedger || fm["format"] === 2) {
      io.err(`the database in ${dsnEnv} has no ksor tables, so it holds no withdrawal to record\n`);
      return [];
    }
    refusals.push({
      slug: "ksor-migrate-underivable",
      path: "instance.md",
      why: `the database in ${dsnEnv} has no ksor tables, so it is not the one this record was published to, and withdrawals from before the ledger live only there`,
      fix: `point ${dsnEnv} at the database that was published to, or remove \`database:\` from instance.md if this record never had one`,
    });
    return [];
  }
  io.err(`read ${rows.length} denylist row(s) from ${dsnEnv}\n`);
  const outcome = toLedgerEntries(rows, attributions, fate, accounted);
  refusals.push(...outcome.refusals);
  return outcome.entries;
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? "";
}

interface PolicyInput {
  readonly before: string | null;
  readonly actor: string | null;
  readonly approveBy: string | null;
  readonly registry: readonly string[];
  readonly takedownActors: readonly string[];
  readonly refusals: Refusal[];
}

/** null when the existing policy already says everything the migrated record needs. */
function renderPolicy(input: PolicyInput): string | null {
  const approvers = [
    ...new Set([input.approveBy, input.actor].filter((a): a is string => a !== null)),
  ];
  if (input.before !== null) {
    const parsed = parsePolicy(input.before, ".ksor/governance.yaml");
    if (!parsed.ok) {
      input.refusals.push(...parsed.refusals);
      return null;
    }
    const missingAudiences = input.registry.filter((a) => !parsed.policy.audiences.includes(a));
    const missingActors = input.takedownActors.filter(
      (a) => !parsed.policy.takedownActors.includes(a),
    );
    if (missingAudiences.length === 0 && missingActors.length === 0) return null;
    // Adding to an existing policy is a decision, not a merge: say so and stop.
    input.refusals.push({
      slug: "ksor-migrate-underivable",
      path: ".ksor/governance.yaml",
      why:
        `this record already has a policy, and the migration needs it to declare ` +
        [
          missingAudiences.length > 0 ? `audience(s) ${missingAudiences.join(", ")}` : "",
          missingActors.length > 0 ? `takedown actor(s) ${missingActors.join(", ")}` : "",
        ]
          .filter((s) => s !== "")
          .join(" and ") +
        " — migrate will not edit an authority set that a human already wrote",
      fix: "add them to `.ksor/governance.yaml` in a reviewed change, then run `ksor migrate` again",
    });
    return null;
  }
  const takedown = [
    ...new Set([...input.takedownActors, ...(input.actor === null ? [] : [input.actor])]),
  ];
  const audiences: Record<string, unknown> = {};
  for (const a of input.registry) {
    audiences[a] = { description: "Migrated from the record's `audiences:` model." };
  }
  // Built as a DOCUMENT and stringified, never interpolated. `actors:
  // [${xs.join(", ")}]` is only YAML while nothing in `xs` is an indicator, and
  // an actor is a string this tool did not write: `human:a]` closed the
  // sequence, `human:a,b` became two authorities, `human:a#c` commented the
  // rest of the line out. The seams now refuse those (actor.ts), and this makes
  // the refusal the only thing standing between them and a broken file rather
  // than the last thing (decision 26: the record is real YAML, one parser —
  // written by that parser too).
  const doc = new Document(
    {
      version: "0.1",
      ...(input.registry.length > 0 ? { audiences } : {}),
      approval_authorities: [{ actors: [...approvers] }],
      takedown_authorities: { actors: [...takedown] },
    },
    // Two authority lists with the same members are the COMMON case, and
    // `yaml` would otherwise emit the second as `*a1` — legal, and unreadable
    // in the one file a human is being asked to review.
    { aliasDuplicateObjects: false },
  );
  // (named `at`, not `path`: `path` is the node:path import in this module)
  for (const at of [
    ["approval_authorities", 0, "actors"],
    ["takedown_authorities", "actors"],
  ]) {
    const node: unknown = doc.getIn(at, true);
    if (isCollection(node)) node.flow = true;
  }
  doc.commentBefore = [
    " The Governance Policy: who has authority over this record (record spec §4).",
    " Written by `ksor migrate` from the actors it was given; review it before merging.",
  ].join("\n");
  const text = doc.toString({ lineWidth: 0, flowCollectionPadding: false });

  // Read back what was written, with the record's OWN reader, before it is
  // offered as a change. This is the posture decision 23 records for the
  // served tool surface: hand the rendering over, then refuse to proceed on a
  // state that breaks it. Nothing should be able to reach here and fail — and
  // that is exactly the claim worth checking on the file that decides who may
  // approve and who may take down.
  const readBack = parsePolicy(text, ".ksor/governance.yaml");
  if (!readBack.ok) {
    input.refusals.push({
      slug: "ksor-migrate-underivable",
      path: ".ksor/governance.yaml",
      why: `migrate rendered a policy its own reader will not accept (${readBack.refusals[0]?.why ?? "unknown"}) — it will not write a governance file the record refuses`,
      fix: `re-run with plainer actors than ${JSON.stringify([...approvers, ...takedown])}, and report this: an actor that passed the argument guard should never render an unreadable policy`,
    });
    return null;
  }
  return text;
}

/** Every spelling of "ignore the whole `.ksor` directory" a pre-profile scaffold carried. */
const BARE_DOTKSOR_PATTERNS = new Set([".ksor/", ".ksor", "/.ksor/", "/.ksor"]);

const UN_IGNORED = [
  "!.ksor/governance.yaml",
  // Ignored, this one is invisible to a clone while still changing what the
  // local site publishes — and it is hashed into `build_id`, so the two would
  // disagree about the approver on every page.
  "!.ksor/people.yaml",
  "!.ksor/takedowns.yaml",
];

const GOVERNANCE_IGNORE_BLOCK = [
  "# ksor's working directory — build output and scratch, never the record.",
  "# The governance files inside it ARE the record (the policy, the takedown",
  "# ledger, and the phone book the site publishes names from) and are",
  "# un-ignored by name: the directory form `.ksor/` cannot be negated, so the",
  "# glob is `.ksor/*`.",
  ".ksor/*",
  ...UN_IGNORED,
];

/**
 * The one adopter-owned file the migration itself invalidates. Every scaffold
 * ever emitted ignores `.ksor/` WHOLESALE, and this migration writes the
 * policy and (from the denylist) the ledger into that directory — so `git add
 * -A` stages neither, the migration commits green locally, and the clone CI
 * builds from refuses `ksor-policy-missing`. A directory pattern cannot be
 * negated, so the bare line is replaced rather than appended to, and the stale
 * comment above it goes with it.
 *
 * A later scaffold has the glob and is only missing a file ksor has started to
 * read since, which `ksor build` then refuses and sends the owner here for.
 */
function gitignoreChange(root: string): FileChange | null {
  const abs = path.join(root, ".gitignore");
  if (!existsSync(abs)) return null;
  const before = readFileSync(abs, "utf8");
  const lines = before.split("\n");
  const at = lines.findIndex((line) => BARE_DOTKSOR_PATTERNS.has(line.trim()));
  if (at === -1) {
    const said = lines.map((line) => line.trim().replace(/^(!?)\//, "$1"));
    const missing = UN_IGNORED.filter((line) => !said.includes(line));
    const glob = said.lastIndexOf(".ksor/*");
    if (glob === -1 || missing.length === 0) return null;
    const last = Math.max(glob, ...UN_IGNORED.map((line) => said.lastIndexOf(line)));
    const eol = lines[last]!.endsWith("\r") ? "\r" : "";
    lines.splice(last + 1, 0, ...missing.map((line) => `${line}${eol}`));
    return { path: ".gitignore", before, after: lines.join("\n") };
  }
  let from = at;
  while (from > 0 && lines[from - 1]!.trimStart().startsWith("#")) from -= 1;
  const after = [...lines.slice(0, from), ...GOVERNANCE_IGNORE_BLOCK, ...lines.slice(at + 1)].join(
    "\n",
  );
  return { path: ".gitignore", before, after };
}

/**
 * The emitted format checker, in BOTH skill trees. It is a build product of
 * the CLI, generated from the same rule set `ksor build` runs, and its own
 * skill tells the adopter never to edit it because a ksor upgrade replaces
 * it — which nothing did. So a migrated record was refused by the adopter's
 * own `check` script and by their shipped `validate.yml`, with printed fixes
 * that undo the migration key by key.
 *
 * The program only: the SKILL.md beside it is prose, and a team had written its
 * own into one. That page is updated like any other file outside the site.
 *
 * Never a creation: a record that does not carry the skill is not handed one.
 */
function checkerChanges(root: string, templatesDir: string): FileChange[] {
  const out: FileChange[] = [];
  for (const tree of [".agents", ".claude"]) {
    const rel = `${tree}/skills/format-checker/check.mjs`;
    const src = path.join(templatesDir, rel);
    const abs = path.join(root, rel);
    if (!existsSync(src) || !existsSync(abs)) continue;
    const before = readFileSync(abs, "utf8");
    const after = applyProse(readFileSync(src, "utf8"), managerOf(root));
    if (before !== after) out.push({ path: rel, before, after, generated: true });
  }
  return out;
}

/**
 * A committed `build.lock.json` this ksor cannot read. The lock gains keys as
 * the record's surfaces grow, and `ksor build` REFUSES one that is missing any
 * of them rather than regenerating it — a lock nothing can read is a takedown
 * baseline that quietly holds nothing (record spec §4), which is the state
 * `ksor-lock-invalid` exists to stop. So the refusal is right and the upgrade
 * still has to get past it: `pnpm build` is `ksor build && <site build>`, the
 * deploy command under decision 29, so an adopter who took a new ksor would
 * find their build and their deploy red on a file only a human could delete.
 *
 * Decision 28 permits removing a shape only when the removal is paired with a
 * MIGRATION, and this is the pairing: migrate offers exactly the deletion the
 * refusal asks for, so `docs/upgrading.md`'s four steps carry it. Deleted and
 * never rewritten — only a build can compute a lock, and inventing one here
 * would forge the provenance the file exists to hold.
 */
function staleLockChange(root: string): FileChange | null {
  const abs = path.join(root, "build.lock.json");
  if (!existsSync(abs)) return null;
  const before = readFileSync(abs, "utf8");
  if (parseLock(before).ok) return null;
  return { path: "build.lock.json", before, after: null, generated: true };
}

/**
 * The root scripts this release breaks. `export-denylist` ran
 * `ksor takedown --export`, a flag the committed ledger retired, and the
 * scaffold's own `build` calls it first — so the adopter's build died on
 * `error: bad-args` with nothing saying the flag was removed. Structured, not
 * string surgery: the manifest is the one file where a half-applied edit
 * would still parse and then lie.
 *
 * With the site updated, also what the new site needs of the root: the script
 * its README names, and the versions npm and bun must be told to hold. An entry
 * the owner already has under either name is theirs.
 */
function manifestChange(
  root: string,
  templatesDir: string,
  site: SiteUpdate | null,
): FileChange | null {
  const abs = path.join(root, "package.json");
  if (!existsSync(abs)) return null;
  const before = readFileSync(abs, "utf8");
  const manifest = parseManifest(before);
  if (manifest === null) return null;
  const scripts = manifest["scripts"];
  if (typeof scripts !== "object" || scripts === null || Array.isArray(scripts)) return null;
  const table = scripts as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(table)) {
    if (key === "export-denylist") continue;
    if (typeof value !== "string") {
      next[key] = value;
      continue;
    }
    // `--knowledge` is gone too: the record root beside instance.md supplies
    // it, and the flag now refuses like any other unknown one — so a script
    // left carrying it would fail the adopter's first `ingest` after upgrading.
    // A quoted value is matched explicitly. `[^\s"]+` alone could not match a
    // value that STARTS with a quote, so `--knowledge "my knowledge"` — a path
    // with a space, the commonest reason to quote one — was left in the script
    // whole, which is the one case this strip exists for.
    const stripped = value.replace(/\s+--knowledge(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/g, "");
    // `refresh` needs the same prefix `build` gets, for a different reason.
    // `build` carried a REMOVED token (`export-denylist`); `refresh` is merely
    // now-INSUFFICIENT — `ksor ingest` gained a lock gate on this branch
    // (`ingest/lock-gate.ts`), so a refresh that does not build first refuses
    // `ksor-lock-stale` the first time the record is edited. Matched by the
    // script it CALLS, not by its name: the manager prefix differs per
    // scaffold (`pnpm ingest` / `npm run ingest` / `bun run ingest`), and
    // matching that never touches the `ingest` script itself, whose value is
    // `ksor ingest …`. Found by audit, 2026-08-26: the scaffold's own
    // `refresh` was fixed and migrate was not, so the upgrade left the
    // adopter's gate red — which `:519` says an upgrade may not do.
    const callsIngestScript = /\b(?:pnpm|npm run|bun run)\s+ingest\b/.test(stripped);
    next[key] =
      key === "build"
        ? stripped.replace(/^.*?export-denylist\s*&&\s*/, "ksor build && ")
        : callsIngestScript && !stripped.includes("ksor build")
          ? `ksor build && ${stripped}`
          : stripped;
  }
  const added: Record<string, unknown> = {};
  const brought = site?.changes ?? [];
  if (brought.some((c) => c.path.startsWith("system/site/"))) {
    const shipped = JSON.parse(
      transformManifest(
        readFileSync(path.join(templatesDir, "package.json"), "utf8"),
        managerOf(root),
      ),
    ) as { scripts: Record<string, string>; overrides?: Record<string, string> };
    const server = "system/site/preview.mjs";
    if (existsSync(path.join(root, server)) || brought.some((c) => c.path === server)) {
      next["preview"] ??= shipped.scripts["preview"];
    }
    if (shipped.overrides !== undefined) {
      // Theirs first and theirs last: their order, and their version.
      const held = tableIn(before, "overrides");
      added["overrides"] = { ...held, ...shipped.overrides, ...held };
    }
  }
  // A site built with sign-in is started, not uploaded. Spelled as the project
  // spells its own `dev`, which is where its package manager can be read.
  const dev = table["dev"];
  if (
    site?.startIsNew === true &&
    !("start" in table) &&
    typeof dev === "string" &&
    /system\/site.*\bdev$/.test(dev)
  ) {
    next["start"] = dev.replace(/\bdev$/, "start");
  }
  const after = rewritten(before, { ...manifest, scripts: next, ...added });
  return before === after ? null : { path: "package.json", before, after };
}
