/**
 * `ksor approve` (specs/ksor/approve/spec.md): write a named actor's approval
 * into a document. It is a writer and never a judge — the record checker
 * decides whether the result is legal, so who may approve is one rule, not a
 * second copy of it. Database-free. A refusal writes nothing.
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  changedSinceApproval,
  checkRecord,
  checkStillApproved,
  committedNow,
  committedVersions,
  formatRefusal,
  loadRecord,
  normalizeText,
  parseInstant,
  reviewNotice,
  splitFrontmatter,
  type CommittedVersion,
  type Concept,
  type Refusal,
} from "@panaversity/ksor-content/record";
import { attachmentKindOf } from "@panaversity/ksor-content";

import { recordRootOf, type BuildIo } from "../build/index.js";
import { exitCodes } from "../index.js";
import { setIn, stampText } from "./edit.js";

export const APPROVE_USAGE = `Usage: ksor approve <document>... --by <actor> [--generated-by <actor>] [--instance <path>]

Writes an approval into each document: \`ksor.approval\` becomes that actor and
this instant, and a draft becomes stable. \`generated.at\` moves to this instant
when the text differs from a committed version carrying the same stamp, which
is what \`ksor build\` refuses otherwise (ksor-generated-stale).

A new title, a new description or more readers need an approval too
(ksor-approval-outdated). The text did not change, so its date stays, and the
command prints what the approval now covers.

A page the same actor already approved is left as it is when git shows no change
since that needs an approval. The command says so, and how to approve it anyway.

It approves only what it is given, as the actor it is given. The policy decides
whether that actor may: .ksor/governance.yaml, \`approval_authorities\`. If any
document is refused, none is written.

  <document>             a file under knowledge/, e.g. knowledge/policies/refunds.md
  --by <actor>           who approves: human:<id>, process:<id>. Required, and
                         never guessed
  --generated-by <actor> who or what wrote the text now being approved; also
                         moves \`generated.at\` to this instant
  --instance <path>      instance.md, or a directory at or below the record root
                         (default: the nearest ancestor instance.md of the cwd)

It says so when the text changed after its latest review: an approval is not a
review, and the trust tier keeps the old one.

Needs no database. Run \`ksor build\` afterwards to publish it.
Exit codes: 1 refused
`;

const KNOWLEDGE = "knowledge/";

interface Parsed {
  readonly documents: readonly string[];
  readonly by: string | null;
  readonly generatedBy: string | null;
  readonly instance: string | null;
}

function parseArgs(args: readonly string[]): Parsed | string {
  const documents: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--by" || arg === "--generated-by" || arg === "--instance") {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("-") || value.trim() === "") {
        return `${arg} needs a value`;
      }
      flags.set(arg, value.trim());
      i += 1;
    } else if (arg.startsWith("-")) return `unknown argument "${arg}"`;
    else documents.push(arg);
  }
  if (documents.length === 0) return "name at least one document to approve";
  return {
    documents,
    by: flags.get("--by") ?? null,
    generatedBy: flags.get("--generated-by") ?? null,
    instance: flags.get("--instance") ?? null,
  };
}

function refuse(io: BuildIo, slug: string, why: string, fix: string): number {
  io.err(`error: ${slug}\n${why}\n  fix: ${fix}\n`);
  return exitCodes.refused;
}

/**
 * Does this text differ from a committed version whose stamp is not older?
 * That is the state in which `generated.at` misdates the text. Of ANY status,
 * wider than the build's own rule: a draft edited after it was committed is
 * about to be approved, and its stamp should say when it was written.
 */
function textMovedOn(
  body: string,
  stamp: number | null,
  versions: readonly CommittedVersion[],
): boolean {
  const text = normalizeText(body).trimEnd();
  return versions.some((version) => {
    const split = splitFrontmatter(version.text, "(history)");
    if (!split.ok || split.frontmatter === null) return false;
    const generated = split.frontmatter["generated"] as { readonly at?: unknown } | undefined;
    const at = typeof generated?.at === "string" ? parseInstant(generated.at) : null;
    return at !== null && stamp !== null && at >= stamp && split.body.trimEnd() !== text;
  });
}

export function runApprove(
  args: readonly string[],
  cwd: string,
  io: BuildIo,
  /** How this person types `ksor` (local-command.ts). */
  command: string,
): number {
  if (args.includes("--help") || args.includes("-h")) {
    io.out(APPROVE_USAGE);
    return 0;
  }
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    io.err(`error: bad-args\n${parsed}\n${APPROVE_USAGE}`);
    return exitCodes.refused;
  }
  if (parsed.by === null) {
    return refuse(
      io,
      "ksor-approve-unattributed",
      "an approval names the actor who approved, and this one names nobody — the tool never guesses one from the machine it runs on",
      "pass --by with the actor who read the document, e.g. --by human:kim",
    );
  }
  const root = recordRootOf(parsed.instance, cwd);
  if (root === null) {
    return refuse(
      io,
      "ksor-instance-missing",
      `no instance.md at or above ${cwd} — the record root is the directory holding it`,
      "run from inside the record, or pass --instance <path>",
    );
  }

  const record = loadRecord(root);
  const targets: string[] = [];
  for (const given of parsed.documents) {
    const rel = path.relative(root, path.resolve(cwd, given)).split(path.sep).join("/");
    const base = path.basename(rel);
    const file = path.join(root, rel);
    if (
      !rel.startsWith(KNOWLEDGE) ||
      !base.endsWith(".md") ||
      base === "index.md" ||
      attachmentKindOf(base) !== null ||
      !record.files.has(rel) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      return refuse(
        io,
        "ksor-approve-target",
        `${given} is not a document of this record — an approval is written into a concept under knowledge/, never into a generated index or a file attached to a document`,
        "name the document's own file, e.g. knowledge/policies/refunds.md",
      );
    }
    if (!targets.includes(rel)) targets.push(rel);
  }

  const history = committedVersions(root, targets);
  const versionsOf = (rel: string): readonly CommittedVersion[] => history.versions?.get(rel) ?? [];
  // Milliseconds are noise in a file a person reads, until a commit already
  // holds an act of this same second: this one has to be the later of the two.
  const instant = new Date().toISOString();
  const second = instant.replace(/\.\d{3}Z$/, "Z");
  const taken = targets.some((rel) => versionsOf(rel).some((v) => v.text.includes(second)));
  const now = taken ? instant : second;
  const left = leftAsTheyAre(root, record, targets, parsed.by, parsed.generatedBy, history);
  const targeted = targets.filter((rel) => !left.has(rel));
  if (targeted.length === 0) {
    io.out(`ksor approve: no document needed approving, so nothing was written\n${saidOf(left)}`);
    return 0;
  }
  const files = new Map(record.files);
  const lines: string[] = [];
  for (const rel of targeted) {
    const split = splitFrontmatter(record.files.get(rel) ?? "", rel);
    if (!split.ok) {
      return refuse(io, split.refusal.slug, `${rel}: ${split.refusal.why}`, split.refusal.fix);
    }
    if (split.frontmatter === null) {
      return refuse(
        io,
        "ksor-frontmatter-invalid",
        `${rel} has no frontmatter to write an approval into`,
        "add the document's frontmatter first; `pnpm check` names every key it needs",
      );
    }
    if (split.frontmatter["status"] === "deprecated") {
      return refuse(
        io,
        "ksor-approve-deprecated",
        `${rel} is deprecated — approving it would put a withdrawn document back in force`,
        "if that is meant, set `status: draft`, remove `ksor.deprecated`, and approve it again",
      );
    }
    const block = approvedBlock(rel, split.frontmatter, split.block, split.body, {
      by: parsed.by,
      generatedBy: parsed.generatedBy,
      now,
      versions: versionsOf(rel),
      lines,
    });
    if (typeof block !== "string") return refuse(io, block.slug, block.why, block.fix);
    files.set(rel, `---\n${block}\n---\n${split.body}`);
  }

  const result = judge({ ...record, files }, targeted, history.versions);
  const mine = result.refusals;
  if (mine.length > 0) {
    io.err(`error: ${mine[0]?.slug ?? "ksor-refused"}\n`);
    io.err(`ksor approve: ${mine.length} problem(s) — nothing written:\n\n`);
    for (const r of mine) io.err(`  ${formatRefusal(r)}\n\n`);
    return exitCodes.refused;
  }

  for (const rel of targeted) writeFileSync(path.join(root, rel), files.get(rel) ?? "");
  const unread =
    parsed.generatedBy === null && (history.versions === null || !history.born || history.shallow)
      ? `  git ${history.shallow ? "holds only the latest commits here" : "has no history to compare with"}, so ksor cannot see whether the text changed: if it did, add --generated-by and who wrote it\n`
      : "";
  io.out(
    `ksor approve: ${targeted.length} document(s) approved by ${parsed.by} at ${now}\n` +
      lines.join("") +
      saidOf(left) +
      unread +
      reviewNotice(result.concepts) +
      `  next: \`${command} build\`, then commit both\n`,
  );
  return 0;
}

/**
 * The checker's verdict on these documents, by the rules `ksor build` applies.
 * Only their own refusals count, and the policy's: a defect elsewhere in the
 * record is not a reason to lose an approval, and the build will name it.
 */
function judge(
  record: ReturnType<typeof loadRecord>,
  targets: readonly string[],
  versions: ReadonlyMap<string, readonly CommittedVersion[]> | null,
): { readonly concepts: readonly Concept[]; readonly refusals: readonly Refusal[] } {
  const checked = checkRecord(record, { mode: "build", ledgerBaselines: [] });
  const concepts = checked.concepts.filter((c) => targets.includes(c.path));
  return {
    concepts,
    refusals: [
      ...checked.refusals.filter(
        (r) => targets.includes(r.path) || r.slug.startsWith("ksor-policy-"),
      ),
      ...checkStillApproved(concepts, record.files, versions ?? new Map()),
    ],
  };
}

/**
 * What is said of the pages left alone. Git holds commits and not acts, so a
 * text edited after its approval and committed with it looks approved, and so
 * does a copy of an approved page. The person who read the text knows.
 */
function saidOf(left: ReadonlyMap<string, string>): string {
  if (left.size === 0) return "";
  return (
    [...left.values()].join("") +
    "  git cannot show an edit made between an approval and its commit, or that an approval came with a copied page.\n" +
    "  If you are approving a new text, write `status: draft` in it and approve it again\n"
  );
}

/**
 * The documents on which this approval would change nothing but its own date,
 * each with the line that says so: approved by the same actor, as committed,
 * and with nothing against them in ALL of the history. A date alone changes the record, and a changed
 * record ends the hold that `ksor rollback` keeps on a text it took back
 * (specs/ksor/rollback/spec.md), so it has to come with a change somebody made.
 */
function leftAsTheyAre(
  root: string,
  record: ReturnType<typeof loadRecord>,
  targets: readonly string[],
  by: string,
  generatedBy: string | null,
  history: ReturnType<typeof committedVersions>,
): ReadonlyMap<string, string> {
  const left = new Map<string, string>();
  const { versions, shallow } = history;
  if (versions === null || shallow) return left;
  const committed = committedNow(root, targets);
  for (const rel of targets) {
    const text = record.files.get(rel) ?? "";
    const head = committed.get(rel);
    if (head === undefined || normalizeText(head) !== normalizeText(text)) continue;
    const split = splitFrontmatter(text, rel);
    if (!split.ok || split.frontmatter?.["status"] !== "stable") continue;
    const approval = mapping(mapping(split.frontmatter["ksor"])["approval"]);
    const { by: author, at: stamp } = mapping(split.frontmatter["generated"]);
    if (approval["by"] !== by || (generatedBy ?? author) !== author) continue;
    const dated = typeof stamp === "string" ? parseInstant(stamp) : null;
    if (textMovedOn(split.body, dated, versions.get(rel) ?? [])) continue;
    const at = String(approval["at"]);
    if ((parseInstant(at) ?? Infinity) > Date.now()) continue;
    const on = at.slice(0, "2026-01-01".length);
    left.set(
      rel,
      `  ${rel}: already approved by ${by} on ${on}, and git shows no change since that needs an approval: left as it is\n`,
    );
  }
  if (left.size === 0) return left;
  for (const refusal of judge(record, [...left.keys()], versions).refusals) {
    left.delete(refusal.path);
    // The policy's own fault is against every page.
    if (!targets.includes(refusal.path)) return new Map();
  }
  return left;
}

interface Approval {
  readonly by: string;
  readonly generatedBy: string | null;
  readonly now: string;
  readonly versions: readonly CommittedVersion[];
  readonly lines: string[];
}

/**
 * The frontmatter block with the approval in it, or why there is none.
 *
 * The edit is made in the text and then READ BACK: what the block now says
 * must be exactly what was meant, or the file is refused rather than written.
 */
function approvedBlock(
  rel: string,
  data: Readonly<Record<string, unknown>>,
  block: string,
  body: string,
  approval: Approval,
): string | { readonly slug: string; readonly why: string; readonly fix: string } {
  const { by, generatedBy, now, versions, lines } = approval;
  const generated = mapping(data["generated"]);
  const stamp = generated["at"];
  const moved = textMovedOn(body, typeof stamp === "string" ? parseInstant(stamp) : null, versions);
  if (generatedBy === null && generated["by"] === undefined) {
    return {
      slug: "ksor-stable-ungenerated",
      why: `${rel} does not say what produced its text (\`generated\`), and an approval ratifies a text somebody wrote`,
      fix:
        "pass --generated-by with what wrote it: a tool and its version (`my-agent/1.0`), or the " +
        "person who did (`human:kim`)",
    };
  }

  const draft = data["status"] === "draft";
  const dated = generatedBy !== null || moved;
  let next = block;
  if (generatedBy !== null) next = setIn(next, ["generated"], stampText(generatedBy, now));
  else if (moved) next = setIn(next, ["generated", "at"], now);
  if (draft) next = setIn(next, ["status"], "stable");
  next = setIn(next, ["ksor", "approval"], stampText(by, now));

  const meant = {
    ...data,
    ...(draft ? { status: "stable" } : {}),
    ...(dated ? { generated: { ...generated, by: generatedBy ?? generated["by"], at: now } } : {}),
    ksor: { ...mapping(data["ksor"]), approval: { by, at: now } },
  };
  if (generatedBy !== null) meant.generated = { by: generatedBy, at: now };
  const again = splitFrontmatter(`---\n${next}\n---\n`, rel);
  if (!again.ok || !isDeepStrictEqual(again.frontmatter, meant)) {
    return {
      slug: "ksor-frontmatter-invalid",
      why: `${rel}'s frontmatter is written in a shape an approval cannot be added to without changing something else`,
      fix: "write `status`, `generated` and `ksor` as ordinary keys, one per line, and approve it again",
    };
  }
  lines.push(`  ${rel}${draft ? ": draft → stable" : ""}${dated ? `, text dated ${now}` : ""}\n`);
  // Against the approval this one replaces: what readers were told until now.
  for (const change of changedSinceApproval(rel, data, versions)) lines.push(`    ${change}\n`);
  if (moved && generatedBy === null) {
    lines.push(
      `    the text changed, and the record still says ${String(generated["by"])} wrote it — if someone else changed it, approve it again with --generated-by\n`,
    );
  }
  return next;
}

function mapping(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}
