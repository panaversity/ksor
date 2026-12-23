/**
 * `ksor takedown`, decided (record spec §5). The verb is ledger-first: it
 * appends an entry to `.ksor/takedowns.yaml` and only then — when the record
 * declares a database and the DSN is present — writes the row, so a level-0
 * project with no database gets takedown for the first time and every other
 * project gets a denial the site can read from the repository.
 *
 * Everything here is a PURE decision over the arguments, the policy and the
 * shape of the tree, so each branch of §5's decision table is a unit test
 * rather than a live walk. The IO lives in `commands.ts`; `ledger-apply.ts`
 * writes the row, and is the same code ingest runs.
 */

import { howToSet } from "./lib/next-command.js";
import { isIndividualActor } from "./record/actor.js";
import {
  denies,
  inForce,
  RECORD_ROOT_DENIAL,
  targetPresent,
  type Denial,
  type Expected,
  type Ledger,
  type Scope,
  type TreeShape,
} from "./record/ledger.js";
import { distance } from "./record/near-miss.js";
import type { Policy } from "./record/policy.js";

/** A refusal from the verb: the slug is the first thing on stderr (product principle 4). */
export interface VerbRefusal {
  readonly slug: string;
  readonly why: string;
  readonly fix: string;
}

export interface DenyMode {
  readonly kind: "deny";
  readonly stableId: string;
  readonly scope: Scope;
  /** The operator SAID the file is gone (`--already-removed`); its absence is never read as that. */
  readonly alreadyRemoved: boolean;
}

export type TakedownMode =
  | DenyMode
  | { readonly kind: "revoke"; readonly target: string }
  | { readonly kind: "removed"; readonly target: string }
  | { readonly kind: "apply" }
  | { readonly kind: "list" }
  | { readonly kind: "ledger" };

export interface TakedownArgs {
  readonly stableId: string | undefined;
  /** What was typed after it. */
  readonly others: readonly string[];
  readonly scope: string | undefined;
  readonly reason: string | undefined;
  readonly revoke: string | undefined;
  readonly removed: string | undefined;
  readonly alreadyRemoved: boolean;
  readonly apply: boolean;
  readonly list: boolean;
  readonly ledger: boolean;
}

export type Planned =
  | { readonly ok: true; readonly mode: TakedownMode; readonly reason: string | null }
  | { readonly ok: false; readonly refusal: VerbRefusal };

const BUNDLE = "knowledge/";
const ANCHOR = "#section";
/** The bundle root — a directory, and the one directory no denial may name. */
const ROOT = BUNDLE.slice(0, -1);

/** Which act was asked for, and is it fully specified? Arguments only — no filesystem, no database. */
export function planTakedown(args: TakedownArgs): Planned {
  const refuse = (slug: string, why: string, fix: string): Planned => ({
    ok: false,
    refusal: { slug, why, fix },
  });
  const chosen = [
    args.stableId !== undefined && args.stableId !== "",
    args.revoke !== undefined,
    args.removed !== undefined,
    args.apply,
    args.list,
    args.ledger,
  ].filter(Boolean).length;
  if (chosen === 0) {
    return refuse(
      "ksor-takedown-unspecified",
      "no act was named",
      "name the document's stable_id (what search and read report as provenance.stable_id), or pass --revoke <entry id>, --removed <entry id>, --apply, --list or --ledger",
    );
  }
  if (chosen > 1) {
    return refuse(
      "ksor-takedown-ambiguous",
      "more than one act was named in one invocation",
      "run one act at a time: a denial, --revoke, --removed, --apply, --list or --ledger",
    );
  }
  if (args.others.length > 0) {
    return refuse(
      "ksor-takedown-ambiguous",
      `one page is withdrawn at a time, and more was named: ${args.others.slice(0, 5).join(", ")}${args.others.length > 5 ? ", …" : ""}. Nothing is withdrawn`,
      "run it once for each page, or withdraw their folder: ksor takedown --actor <who> --reason <why> --scope subtree knowledge/<folder>. A reason of several words goes in quotes",
    );
  }
  if (args.alreadyRemoved && (args.stableId ?? "") === "") {
    return refuse(
      "ksor-takedown-ambiguous",
      "--already-removed says that the document being withdrawn was deleted earlier, and no document is being withdrawn here",
      "name the document's stable_id beside it; for a denial already in the ledger, use --removed <entry id>",
    );
  }

  const reason = args.reason === undefined || args.reason.trim() === "" ? null : args.reason.trim();
  if (args.list) return { ok: true, mode: { kind: "list" }, reason: null };
  if (args.ledger) return { ok: true, mode: { kind: "ledger" }, reason: null };
  if (args.apply) return { ok: true, mode: { kind: "apply" }, reason: null };
  if (args.revoke !== undefined) {
    return { ok: true, mode: { kind: "revoke", target: args.revoke }, reason };
  }
  if (args.removed !== undefined) {
    return { ok: true, mode: { kind: "removed", target: args.removed }, reason };
  }

  if (args.scope !== undefined && args.scope !== "node" && args.scope !== "subtree") {
    return refuse(
      "ksor-takedown-scope",
      `\`--scope ${args.scope}\` is not a scope`,
      "--scope node denies exactly the document named; --scope subtree denies a directory and every descendant",
    );
  }
  const scope: Scope = args.scope === "subtree" ? "subtree" : "node";
  if (reason === null) {
    // The denylist row's `reason` is NOT NULL, and the entry is the only place
    // the withdrawal is ever explained: a hole in the record with no reason
    // beside it cannot be reviewed later by anyone, including its author.
    return refuse(
      "ksor-takedown-unreasoned",
      "a denial records why the document was withdrawn, and this entry is the only place it is written down",
      '--reason "the figure was superseded"',
    );
  }
  const typed = args.stableId!;
  // The id the operator typed, reduced to its two parts ONCE: the path, and
  // whether a `#section` anchor was on it. Everything below reads `path`.
  //
  // A trailing slash is never part of a concept id, and a shell puts one on
  // every completed directory — so it arrives constantly and used to be
  // recorded verbatim. `knowledge/policies/x/` matched no concept, so both
  // surfaces denied nothing while the verb reported a denial, and `expected:
  // removed` AGREED with "no such concept", leaving the checker green: a
  // governance act reported as done with nothing red, ever.
  // `knowledge/policies/#section` became the directory `policies//`, which
  // every later `ksor build` refuses in an append-only ledger. Both walked live
  // (2026-08-25).
  // Slashes are trimmed on BOTH sides of the anchor, and the outer trim comes
  // first: a completion can leave one after the anchor too, and testing for the
  // anchor before trimming misses it and leaves it buried inside the path.
  // `.md` comes off once, for the same reason: a person names the file they see.
  // So does a leading `./` or `/`: it is the same file, typed from a prompt.
  const cleaned = typed.replace(/^\.?\/+/, "").replace(/\/+$/, "");
  const anchored = cleaned.endsWith(ANCHOR);
  const path = (anchored ? cleaned.slice(0, -ANCHOR.length) : cleaned)
    .replace(/\/+$/, "")
    .replace(/\.md$/, "");
  // The record ROOT, in every shape a shell can hand it over, refused at the
  // ACT rather than at the entry it would write — the ledger is append-only, so
  // the anchored spelling used to exit 0 and leave an entry every subsequent
  // `ksor build` refuses (`ksor-takedown-dangling`), with no exit but a
  // revocation recording a lift that never happened; the bare one reached
  // `join(root, null)` and exited 3, the ENVIRONMENT code, for an argument.
  //
  // Both scopes, one refusal, because it is one cause in two costumes: at
  // subtree scope the two surfaces INVERT (`RECORD_ROOT_DENIAL`), and at node
  // scope the id matches no concept at all, so `denies()` and the denylist row
  // deny NOTHING while the verb prints `knowledge/ denied`.
  if (path === ROOT) {
    return refuse(
      "ksor-takedown-record-root",
      `\`${typed}\` names the whole record, and ${RECORD_ROOT_DENIAL.why}`,
      RECORD_ROOT_DENIAL.fix,
    );
  }
  if (!path.startsWith(BUNDLE)) {
    return refuse(
      "ksor-takedown-stable-id",
      `\`${typed}\` is not a stable_id — every concept's id begins \`${BUNDLE}\``,
      `name it as the record does: \`${BUNDLE}${path}\` (search and read report it as provenance.stable_id)`,
    );
  }
  if (scope === "node" && anchored) {
    return refuse(
      "ksor-takedown-stable-id",
      `\`${typed}\` names a directory's section anchor, and the default scope denies one node`,
      "pass --scope subtree to deny the directory and every descendant, or name a concept",
    );
  }
  // A subtree denial names the directory's `#section` anchor, because that is
  // the node the walk starts from. Appending it is not a guess: with
  // `--scope subtree` the operator has already said the id names a directory.
  const stableId = scope === "subtree" ? `${path}${ANCHOR}` : path;
  return {
    ok: true,
    mode: { kind: "deny", stableId, scope, alreadyRemoved: args.alreadyRemoved },
    reason,
  };
}

/** Does the mode WRITE the ledger? Read-only modes need no actor (decision 21's last clause). */
export function writesLedger(mode: TakedownMode): boolean {
  return mode.kind === "deny" || mode.kind === "revoke" || mode.kind === "removed";
}

/**
 * Is an actor NAMED, and named in a shape that can perform an act? Checked
 * from the ARGUMENTS alone, before any file is opened and any DSN resolved: a
 * missing `--actor` is an argument error (exit 1), and it must not be reported
 * as a missing policy or a broken environment (exit 3) just because the record
 * also has something else wrong with it.
 */
export function checkActorNamed(actor: string | undefined): VerbRefusal | null {
  const named = (actor ?? "").trim();
  if (named === "") {
    return {
      slug: "ksor-takedown-unattributed",
      why: "a takedown is a governance act and its ledger entry must name who performed it. A name guessed from $USER attributes nothing — it reads like a person and is whatever the shell happened to be (`runner` in CI, `root` in a container)",
      fix: "pass --actor, e.g. --actor human:ciso",
    };
  }
  if (!isIndividualActor(named)) {
    return {
      slug: "ksor-actor-form",
      why: `\`${named}\` is not an actor — the ledger names a person or a process, never a team, because a team cannot perform an act`,
      fix: "use `human:<handle>` or `process:<id>`, e.g. --actor human:ciso",
    };
  }
  return null;
}

/**
 * …and does the POLICY name them? The authority half needs the policy, so it
 * runs once the record is read — still before any DSN, because an unauthorised
 * actor is a refusal and not an environment failure.
 */
export function authorizeActor(actor: string | undefined, policy: Policy): VerbRefusal | null {
  const unnamed = checkActorNamed(actor);
  if (unnamed !== null) return unnamed;
  const named = (actor ?? "").trim();
  if (!policy.takedownActors.includes(named)) {
    return {
      slug: "ksor-takedown-unauthorised",
      why: `\`${named}\` is not named by \`takedown_authorities\` in .ksor/governance.yaml (${policy.takedownActors.join(", ")})`,
      fix: "run the act as an authorised actor, or add this one to the policy in a reviewed change — the same refusal the checker applies to a hand-appended entry",
    };
  }
  return null;
}

export type RowStep = "entry-only" | "entry-and-row";
export type RowDecision =
  | { readonly ok: true; readonly step: RowStep; readonly why: string }
  | { readonly ok: false; readonly refusal: VerbRefusal };

/**
 * Record spec §5's decision table, by what the INSTANCE declares — never by
 * what happens to be reachable. A record that declares no database has no row
 * to write and the entry is the whole act; a record that declares one and
 * cannot reach it is refused, because writing only the entry would leave the
 * door serving a document the repository says is withdrawn until someone
 * remembers `--apply`.
 */
/** What an unwritten row would leave readers with, by the act that has none. */
const WITHOUT_THE_ROW = {
  deny: "the door would keep serving this document until someone remembered to apply the entry",
  revoke:
    "the door would keep it withdrawn from agents, and the website would show it again, until someone remembered to apply the entry",
  removed:
    "nothing changes for readers, and the database would not say that it is gone until someone remembered to apply the entry",
} as const;

export function decideRowStep(opts: {
  readonly kind: keyof typeof WITHOUT_THE_ROW;
  readonly declaresDatabase: boolean;
  readonly dsnPresent: boolean;
  readonly dsnEnv: string;
  readonly fileOnly: boolean;
}): RowDecision {
  if (!opts.declaresDatabase) {
    return {
      ok: true,
      step: "entry-only",
      why: "instance.md declares no database:, so the ledger entry is the whole act — the site reads it at its next build",
    };
  }
  if (opts.fileOnly) {
    return {
      ok: true,
      step: "entry-only",
      why: "--file-only: the entry is written and the row is not — apply it with `ksor takedown --apply` where the database is reachable",
    };
  }
  if (!opts.dsnPresent) {
    return {
      ok: false,
      refusal: {
        slug: "ksor-takedown-dsn-missing",
        why: `instance.md declares a database (named by database.dsn_env) and ${opts.dsnEnv} is unset — ${WITHOUT_THE_ROW[opts.kind]}`,
        fix: `${howToSet(opts.dsnEnv, "postgresql://...")}, or pass --file-only to record the entry now and \`ksor takedown --apply\` where the database is reachable`,
      },
    };
  }
  return {
    ok: true,
    step: "entry-and-row",
    why: "the entry and the row, in that order: file → database, always",
  };
}

/** How many near misses a refusal names before it stops helping. */
const NEAREST_SHOWN = 3;

/** Fewer letters than this begin too many names to be a hint. */
const NAME_START = 3;

/**
 * How far one id is from another. The same last name in another folder counts
 * as no distance, because a page looked for in the wrong folder is as common a
 * slip as a mistyped one and is far away by letters. So does a name somebody
 * cut short: `price-list` for `price-list-2025`.
 */
function apart(id: string, other: string): number {
  const [a, b] = [id, other].map((p) => p.slice(p.lastIndexOf("/") + 1)) as [string, string];
  if (a === b) return 0;
  const cut = a.length < b.length ? b.startsWith(a) : a.startsWith(b);
  if (cut && Math.min(a.length, b.length) >= NAME_START) return 1;
  return distance(id, other);
}

/** The ids closest to one that names nothing. */
export function closest(id: string, ids: Iterable<string>): string[] {
  return [...ids]
    .map((other) => ({ other, far: apart(id, other) }))
    .filter(({ far }) => far <= Math.max(2, Math.floor(id.length / 4)))
    .sort((a, b) => a.far - b.far || (a.other < b.other ? -1 : 1))
    .slice(0, NEAREST_SHOWN)
    .map(({ other }) => other);
}

/**
 * A withdrawal lifted already. A second lift changes nothing and reads as a
 * decision somebody took, in a file nothing may be deleted from.
 */
export function checkNotLifted(target: Denial, ledger: Ledger): VerbRefusal | null {
  const lift = ledger.entries.find((e) => e.kind === "revocation" && e.revokes === target.id);
  if (lift === undefined) return null;
  const id = target.stableId.slice(BUNDLE.length).replace(/#section$/, "");
  // The page may be withdrawn all the same, and then this is the wrong entry to lift.
  const others = inForce(ledger).filter((d) => denies([d], id));
  return {
    slug: "ksor-takedown-already-lifted",
    why: `${lift.by} lifted it on ${lift.at} (entry \`${lift.id}\`), so there is nothing left to lift — nothing was written`,
    fix:
      others.length > 0
        ? `${target.stableId} is still withdrawn, by another entry. To lift that one: ${others.map((d) => `ksor takedown --actor <who> --revoke ${d.id}`).join("\n       ")}`
        : "`ksor takedown --list` shows what is still withdrawn" +
          `\n       if the server still withholds ${target.stableId}, it has not heard of the lift: ksor takedown --apply`,
  };
}

/**
 * A denial of an address the record says a document has left. Nothing is there,
 * so the entry would withdraw nothing while the text is served at its new
 * address — and the operator would have been told it was done. Asked only when
 * nothing is at the address: a file that IS there is withdrawn, whatever else
 * the record says about it.
 */
export function checkMovedTarget(
  target: { readonly stableId: string; readonly scope: Scope },
  moves: ReadonlyMap<string, readonly string[]>,
): VerbRefusal | null {
  const now = [...moves]
    .filter(([, old]) => old.some((address) => denies([target], address)))
    .map(([id]) => `${BUNDLE}${id}`);
  if (now.length === 0) return null;
  const node = target.scope === "node";
  return {
    slug: "ksor-takedown-moved",
    why: `nothing is at \`${target.stableId}\` any more: ${node ? "the document" : `${now.length} document(s)`} moved to ${now.map((id) => `\`${id}\``).join(", ")}, so this would withdraw nothing`,
    fix: `withdraw ${node || now.length === 1 ? "it" : "each"} where it is now, which covers the old address too: ${now.map((id) => `ksor takedown --actor <who> --reason <why> ${id}`).join("\n       ")}`,
  };
}

export interface BuildAhead {
  readonly kind: "deny" | "revoke" | "removed";
  /** The denial written, lifted or amended. */
  readonly target: Denial;
  /** Every denial in force once this act is recorded. */
  readonly standing: readonly Denial[];
  readonly tree: TreeShape;
  readonly moves: ReadonlyMap<string, readonly string[]>;
  /** The published page is one this checkout has never had. */
  readonly older: boolean;
}

/**
 * The refusals of the next `ksor build` that THIS act causes, each with the
 * command that settles it. The build names them too, but later, and often to
 * somebody else.
 */
export function buildAhead(act: BuildAhead): string[] {
  const { kind, target, standing, tree, moves, older } = act;
  const at = target.stableId;
  if (kind === "removed") {
    if (!targetPresent(target, tree)) return [];
    return [
      `${at} is still in this checkout: delete it in the same change, or \`ksor build\` refuses the record (\`ksor-takedown-readded\`)`,
    ];
  }
  if (kind === "revoke") {
    const holding = [...moves].flatMap(([id, addresses]) =>
      denies([target], id) && !denies(standing, id)
        ? addresses.flatMap((old) => {
            const d = standing.find((s) => denies([s], old));
            return d === undefined ? [] : [{ id, old, entry: d.id }];
          })
        : [],
    );
    return holding.map(
      ({ id, old, entry }) =>
        `\`ksor build\` refuses the record (\`ksor-moved-from-denied\`) while \`${entry}\` withdraws ${BUNDLE}${old}, an address ${BUNDLE}${id} had before. Lift it too: ksor takedown --actor <who> --revoke ${entry}`,
    );
  }
  if (!older) return [];
  if (target.expected === "removed") {
    return [
      `if ${at} is only newer than this checkout, \`ksor build\` refuses this entry after \`git pull\` (\`ksor-takedown-readded\`), and says how to put it right`,
    ];
  }
  if (target.scope === "subtree") return [];
  return [
    `if nothing is at ${at} after \`git pull\`, \`ksor build\` asks for that to be recorded: ksor takedown --actor <who> --removed ${target.id}`,
  ];
}

export type ExpectedDecision =
  | {
      readonly ok: true;
      readonly expected: Expected;
      /** Names like the withdrawn one that this act leaves published. */
      readonly untouched: readonly string[];
    }
  | { readonly ok: false; readonly refusal: VerbRefusal };

/**
 * What the entry's `expected` says, or why there is no entry.
 *
 * A denial that names nothing withdraws nothing, on either surface, for good:
 * so it is refused here, where the person is still reading. `removed` was once
 * inferred from the absence, which made a typing slip look like a deliberate
 * deletion to every later check. It is recorded only when the operator says it.
 */
export function decideExpected(
  mode: DenyMode,
  tree: TreeShape,
  moves: ReadonlyMap<string, readonly string[]> = new Map(),
): ExpectedDecision {
  const refuse = (slug: string, why: string, fix: string): ExpectedDecision => ({
    ok: false,
    refusal: { slug, why, fix },
  });
  if (targetPresent(mode, tree)) {
    if (!mode.alreadyRemoved) return { ok: true, expected: "present", untouched: [] };
    return refuse(
      "ksor-takedown-not-removed",
      `\`${mode.stableId}\` is still in this record, and --already-removed says it was deleted — nothing was written`,
      "leave --already-removed out to withdraw it as it stands, or delete the file first",
    );
  }
  // Before `--already-removed` is believed: a page that left is not a page that
  // was deleted, and the build refuses an entry at an address one still names.
  const moved = checkMovedTarget(mode, moves);
  if (moved !== null) return { ok: false, refusal: moved };

  const subtree = mode.scope === "subtree";
  const path = subtree ? mode.stableId.slice(0, -ANCHOR.length) : mode.stableId;
  const id = path.slice(BUNDLE.length);
  const near = closest(id, subtree ? tree.dirs : tree.documentIds).map((n) => `${BUNDLE}${n}`);
  const otherKind = subtree ? tree.documentIds.has(id) : tree.dirs.has(id);
  if (mode.alreadyRemoved) {
    const untouched = otherKind ? [`${path}${subtree ? "" : "/"}`, ...near] : near;
    return { ok: true, expected: "removed", untouched };
  }
  if (otherKind) {
    return refuse(
      "ksor-takedown-unmatched",
      `\`${path}\` is a ${subtree ? "document, and --scope subtree withdraws a folder" : "folder, and a denial withdraws one document unless told otherwise"} — nothing was written`,
      subtree
        ? "use --scope node, the default, to withdraw this document"
        : "add --scope subtree to withdraw the folder and everything in it",
    );
  }
  return refuse(
    "ksor-takedown-unmatched",
    `\`${path}\` names no ${subtree ? "folder" : "document"} in this record, so nothing would be withdrawn — nothing was written`,
    (near.length > 0
      ? `name one that is there — the closest: ${near.join(", ")}`
      : "name one that is there (search and read report a document's id as provenance.stable_id)") +
      `\n       if it is newer than this checkout, run \`git pull\` first` +
      `\n       if it was deleted earlier and must stay withdrawn, add --already-removed`,
  );
}
