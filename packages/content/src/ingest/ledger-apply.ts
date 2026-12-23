/**
 * How a ledger entry lifts a row (record spec §5 "How a row lifts").
 *
 * `.ksor/takedowns.yaml` is the HISTORY; `takedown_denylist` is the STATE, one
 * row per stable_id. Applying the ledger folds the entries in file order into
 * the state each stable_id ends in — the latest IN-FORCE denial that names it,
 * or, when none is in force, the one lifted last and the revocation that lifted
 * it — and upserts exactly that. So applying is idempotent by construction (the
 * same ledger folds to the same state), a re-denial after a revocation updates
 * the row's `ledger_id` and clears the revocation, a revocation sets
 * `revoked_ledger_id` / `revoked_at` on the row its `revokes` names, an
 * amendment changes no row (it records the FILE's expected state), rows are
 * never deleted, and a pre-existing unledgered row — written before the ledger
 * existed — gets its `ledger_id` attached by the stable_id match.
 *
 * WHICH DENIALS ARE LIVE IS `inForce`'S ANSWER, not a second one. The fold used
 * to key its own state by stable_id, last denial wins — so a stable_id carrying
 * TWO denials with only the newer revoked came out revoked here while `inForce`
 * (which keys by ENTRY id) still held the older one. The site kept the document
 * withdrawn and this fold cleared `revoked_at`, so the door served it: decision
 * 19's forbidden state, reached by two functions answering one question.
 *
 * Direction is file → database, always: the verb writes the entry first and
 * the row second, and ingest re-derives the rows from the merged file.
 */
import type pg from "pg";

import type { ContentInstance } from "../instance.js";
import { denies, inForce } from "../record/ledger.js";
import type { Denial, Ledger } from "../record/ledger.js";
import { conceptIdOf } from "../record/profile.js";
import type { IngestRefusal } from "./lock-gate.js";
import { remedyText, type Remedy } from "./still-served.js";

export interface DenialState {
  readonly stableId: string;
  readonly denial: Denial;
  /**
   * What the ledger expects of the FILE, as the latest AMENDMENT left it —
   * which is not `denial.expected`, the value the author first wrote.
   *
   * `inForce` is the only thing that applies amendments, and it keys by entry
   * id, so this is read from there rather than re-derived. Carrying the
   * authored value instead is what left `expected` stranded in the file: every
   * piece was locally correct and the amended value simply never reached the
   * row, so a deliberately deleted document looked like an orphaned denial to
   * the boot gate forever (review 2026-08-25).
   */
  readonly expected: Denial["expected"];
  /**
   * The revocation entry that lifted it, or null while it is in force.
   *
   * `by` is here because the §7 row for a lifted denial must name the person
   * who LIFTED it. Collecting only `{ id, at }` left the insert with nothing
   * but the denial's actor to use, so the trail credited the denier with the
   * revocation and the revoker appeared nowhere — decision 21 inverted rather
   * than merely unmet (found in review, 2026-08-25).
   */
  readonly revokedBy: { readonly id: string; readonly by: string; readonly at: string } | null;
}

type RevokedBy = NonNullable<DenialState["revokedBy"]>;

/** The revocation that lifted each lifted denial, by the denial's entry id. */
function revocationsIn(ledger: Ledger): Map<string, RevokedBy> {
  const revocations = new Map<string, RevokedBy>();
  for (const entry of ledger.entries) {
    if (entry.kind === "revocation") {
      revocations.set(entry.revokes, { id: entry.id, by: entry.by, at: entry.at });
    }
  }
  return revocations;
}

/** Is `lift` later in the ledger than the one that lifted `other`, which may still stand? */
function liftedLast(ledger: Ledger, lift: RevokedBy, other: DenialState): boolean {
  return (
    other.revokedBy !== null &&
    ledger.ids.lastIndexOf(lift.id) > ledger.ids.lastIndexOf(other.revokedBy.id)
  );
}

/** The state each denied stable_id ends in after the whole ledger, in first-seen order. */
export function foldLedger(ledger: Ledger): DenialState[] {
  const standing = inForce(ledger);
  const live = new Set(standing.map((d) => d.id));
  // `expected` as amendments left it, by entry id. A revoked denial is absent
  // here and falls back to what it declared; the orphan check never reads a
  // revoked row, so that fallback decides nothing.
  const amended = new Map(standing.map((d) => [d.id, d.expected]));
  const revocations = revocationsIn(ledger);

  const byStableId = new Map<string, DenialState>();
  for (const entry of ledger.entries) {
    if (entry.kind !== "denial") continue;
    // `inForce` drops a denial only on revocation, so a denial that is not
    // live has a revocation naming it.
    const revokedBy = live.has(entry.id) ? null : (revocations.get(entry.id) ?? null);
    const current = byStableId.get(entry.stableId);
    // A stable_id is denied while ANY denial naming it is in force, and was until
    // the last of them was lifted. So a lifted entry overwrites neither one that
    // still stands nor one that was lifted after it.
    if (current !== undefined && revokedBy !== null && !liftedLast(ledger, revokedBy, current)) {
      continue;
    }
    byStableId.set(entry.stableId, {
      stableId: entry.stableId,
      denial: entry,
      expected: amended.get(entry.id) ?? entry.expected,
      revokedBy,
    });
  }
  return [...byStableId.values()];
}

/** The bundle-relative addresses each document had before, by its id (`ksor.moved_from`). */
export type Moves = ReadonlyMap<string, readonly string[]>;

/**
 * The same denials, for every address a withdrawn document had before.
 *
 * A row names a stable_id and no generation, and a generation from before the
 * move serves the document under its OLD one: the one still active when a move
 * and a withdrawal arrive together, and the one a rollback goes back to. So the
 * old address is withdrawn with the document, under the same ledger entry, and
 * a revocation of that entry lifts both. The ledger keeps one entry: it records
 * the act, and these rows are what the act has to mean here.
 */
export function deniedOldAddresses(states: readonly DenialState[], moves: Moves): DenialState[] {
  const standing = states.filter((s) => s.revokedBy === null);
  const named = new Set(standing.map((s) => s.stableId));
  const out: DenialState[] = [];
  for (const [id, addresses] of moves) {
    const state = standing.find((s) => denies([s.denial], id));
    if (state === undefined) continue;
    for (const old of addresses) {
      const stableId = `knowledge/${old}`;
      if (named.has(stableId)) continue;
      named.add(stableId);
      out.push(atOldAddress(stableId, state.denial, null));
    }
  }
  return out;
}

function atOldAddress(stableId: string, denial: Denial, revokedBy: RevokedBy | null): DenialState {
  // `removed`: nothing is at the address by definition, so its absence is never
  // an orphaned denial.
  return {
    stableId,
    denial: { ...denial, stableId, scope: "node" },
    expected: "removed",
    revokedBy,
  };
}

export interface LedgerApplyReport {
  /** Rows inserted or changed by this application. */
  readonly changed: number;
  /** Rows whose `ledger_id` the ledger does not contain — the verb wrote them, the pull request never merged. */
  readonly unmerged: readonly { readonly stableId: string; readonly ledgerId: string }[];
  /**
   * Rows that STILL carry no ledger entry after the fold — written before
   * `.ksor/takedowns.yaml` existed (the 2.4 -> 2.5 migration cannot invent one)
   * or by hand.
   *
   * Measured AFTER the upsert, not before: the fold attaches an entry to a
   * pre-existing row by stable_id, so a row the ledger does name is no longer
   * unledgered by the time this is read. The caller refuses on it, and refusing
   * HERE is the point — `assertGovernanceServable` was already going to refuse
   * this state at the end of the same command, after a whole generation had
   * been built and embedded, and the operator had been told nothing at the one
   * moment the ledger was in front of the tool.
   */
  readonly unledgered: readonly string[];
  /** Rows in force for an address a withdrawn document had before ({@link deniedOldAddresses}). */
  readonly oldAddresses: readonly { readonly stableId: string; readonly ledgerId: string }[];
  /** {@link leftElsewhere}, of the record and of the generation being served. */
  readonly elsewhere: readonly Elsewhere[];
}

/** A document that had a withdrawn address before, and is not withdrawn where it is now. */
export interface Elsewhere {
  readonly old: string;
  readonly id: string;
}

/**
 * What a denial does not reach: the documents that had left the address, or the
 * folder, before it was withdrawn. The verb refuses an address where nothing is
 * left. This is for the two it must accept: a folder that still holds other
 * pages, and a checkout that is older than the move.
 */
export function leftElsewhere(standing: readonly Denial[], moves: Moves): Elsewhere[] {
  return [...moves].flatMap(([id, addresses]) =>
    denies(standing, id)
      ? []
      : addresses
          .filter((old) => denies(standing, old))
          .map((old) => ({ old: `knowledge/${old}`, id: `knowledge/${id}` })),
  );
}

/** The `ksor-takedown-unledgered` refusal: the rows, the reason, and the remedy that resolves it. */
export function unledgeredRefusal(stableIds: readonly string[]): IngestRefusal {
  const named = stableIds.slice(0, 5).join(", ");
  const more = stableIds.length - Math.min(5, stableIds.length);
  return {
    slug: "ksor-takedown-unledgered",
    path: ".ksor/takedowns.yaml",
    why:
      `${stableIds.length} denial row(s) carry no ledger entry: ${named}${more > 0 ? `, and ${more} more` : ""} — ` +
      ".ksor/takedowns.yaml is the record of who withdrew what, and a row nothing in the repository " +
      "accounts for cannot be reviewed, revoked or reproduced. `ksor serve` refuses to boot on it, so " +
      "publishing this generation would leave a record no surface can serve",
    fix:
      "run `ksor migrate --write` to record every existing row in the ledger, commit it, and ingest " +
      "again — the fold attaches each entry to its row by stable_id",
  };
}

export type UnmergedRow = { readonly stableId: string; readonly ledgerId: string };

/**
 * The `ksor-takedown-unmerged` report as the INGEST path sees it: the row names
 * an entry the ledger FILE does not contain.
 *
 * There are two of these, deliberately, and they used to be one. The two checks
 * compare against different things — this one against the file just parsed, the
 * boot gate against a snapshot of the file taken when the serving generation
 * was ingested — so a single sentence could only ever be true for one of them.
 * It was true here and false there (see {@link unmergedForGeneration}).
 */
export function unmergedLines(unmerged: readonly UnmergedRow[]): string[] {
  return unmerged.map(
    (u) =>
      `ksor-takedown-unmerged: ${u.stableId} is denied by ledger entry \`${u.ledgerId}\`, which .ksor/takedowns.yaml does not contain\n` +
      "  why: `ksor takedown` wrote the row and the entry together; the entry lives on a branch that was never merged, so the door refuses what the site does not\n" +
      `  fix: merge the change that added \`${u.ledgerId}\` (run \`git pull\` first: it may be merged already)\n` +
      "       to lift it, merge it and then revoke it. If that change is lost, withdraw the document again and revoke\n" +
      "       the new entry: ksor takedown --actor <who> --revoke <the id it prints>",
  );
}

/**
 * The same slug as the SERVING door sees it: the entry is not in the set this
 * generation was ingested with. It may be sitting in the committed ledger —
 * usually IS, because the ordinary way to reach this state is to take a
 * document down after ingesting.
 *
 * The door used to print the file-check sentence here, telling an operator that
 * their own `.ksor/takedowns.yaml` did not contain an entry that was in it, and
 * sending them to merge a branch that was already merged (found on a live walk,
 * 2026-08-25). The denial applied correctly throughout and this is a report
 * rather than a refusal — but a governance surface may not say something untrue
 * about the record it is serving, and a `fix:` that does nothing is worse than
 * none. It says what it compared, and names the act that reconciles it.
 */
export function unmergedForGeneration(
  unmerged: readonly UnmergedRow[],
  generation: number,
): string[] {
  return unmerged.map(
    (u) =>
      `ksor-takedown-unmerged: ${u.stableId} is denied by ledger entry \`${u.ledgerId}\`, which is not in the set generation ${generation} was ingested with\n` +
      `  why: the served generation was built before this entry existed, so the door is enforcing a denial the published generation has no record of. Ordinary after a takedown taken AFTER the last ingest — the denial IS in force, and the ledger file most likely does contain the entry\n` +
      "  fix: publish a generation that knows about it: ksor build && ksor ingest --instance instance.md --flip\n" +
      "       (if the entry is NOT in .ksor/takedowns.yaml, it was written on an unmerged branch — merge that change first)\n" +
      `       to lift it, where the file has the entry: ksor takedown --actor <actor> --revoke ${u.ledgerId}`,
  );
}

/** What to say, as loudly as the act itself, about {@link leftElsewhere}. */
export function elsewhereLines(
  elsewhere: readonly Elsewhere[],
  remedy: (id: string) => Remedy,
): string[] {
  return elsewhere.map(
    ({ old, id }) =>
      `ksor-takedown-moved: the document that was at ${old} is NOT withdrawn: it is at ${id} now\n` +
      "  why: it left that address before this, and an entry withdraws only what is there\n" +
      `  fix: withdraw it too: ${remedyText(remedy(id))}\n` +
      `       or, if it is to stay, remove that address from its \`ksor.moved_from\`. Until you do one of the\n` +
      "       two, `ksor build` refuses the record (`ksor-moved-from-denied`), and the website does not change",
  );
}

interface DenylistRow {
  readonly stable_id: string;
  readonly ledger_id: string | null;
  readonly in_force: boolean;
}

/**
 * Is the document withdrawn by an entry this state does not speak for? Then the
 * row stays. Two of them, and both used to put withdrawn text back in front of
 * agents without a word: an entry on a branch that is not merged, written over
 * by any other run whose ledger ends in an older lift; and the entry of a page
 * that once had this address, written over by a lift from when it was here.
 */
function heldByAnother(
  row: DenylistRow | undefined,
  state: DenialState,
  known: ReadonlySet<string>,
  revocations: ReadonlyMap<string, RevokedBy>,
): boolean {
  if (row === undefined || !row.in_force || row.ledger_id === null) return false;
  if (row.ledger_id === state.denial.id || revocations.has(row.ledger_id)) return false;
  // An id begins with its instant, so a later denial here still takes the row
  // over: that is how one whose branch is lost is put right.
  return state.revokedBy !== null || (!known.has(row.ledger_id) && state.denial.id < row.ledger_id);
}

/**
 * Apply the folded ledger to the denylist and write the §7 rows for what
 * changed — inside the caller's transaction. Returns what changed and what
 * the file does not know about.
 */
export async function applyLedger(
  client: pg.PoolClient,
  instance: ContentInstance,
  ledger: Ledger,
  /** From the record's files (`movesIn`); what is already published is added here. */
  recordMoves: Moves,
  /** The documents of the record, to tell a page moved twice from two pages. */
  documents: ReadonlySet<string> | null = null,
): Promise<LedgerApplyReport> {
  const ids = new Set(ledger.ids);
  const before = await client.query<DenylistRow>(
    "SELECT stable_id, ledger_id, revoked_at IS NULL AS in_force FROM takedown_denylist" +
      " WHERE tenant_id = $1 AND corpus_id = $2",
    [instance.tenantId, instance.corpusId],
  );
  const unmerged = before.rows
    .filter((r) => r.in_force && r.ledger_id !== null && !ids.has(r.ledger_id))
    .map((r) => ({ stableId: r.stable_id, ledgerId: r.ledger_id! }))
    .sort((a, b) => (a.stableId < b.stableId ? -1 : 1));

  // From the active generation on: an older one may still name an address that
  // another document has taken since.
  const published = (
    await client.query<{ id: string; old: string; active: boolean }>(
      "SELECT a.canonical_slug AS id, a.alias_slug AS old, a.generation = c.active_generation AS active" +
        " FROM slug_aliases a JOIN corpora c ON c.tenant_id = a.tenant_id AND c.corpus_id = $2" +
        " WHERE a.tenant_id = $1 AND a.generation >= c.active_generation" +
        " ORDER BY a.alias_slug, a.generation",
      [instance.tenantId, instance.corpusId],
    )
  ).rows;
  const recordAnd = (rows: typeof published): Moves => {
    const moves = new Map(recordMoves);
    const claimedBy = new Map([...recordMoves].flatMap(([id, all]) => all.map((old) => [old, id])));
    const add = (id: string, old: string): unknown =>
      moves.set(id, [...new Set([...(moves.get(id) ?? []), old])]);
    for (const row of rows) {
      const [id, old] = [conceptIdOf(row.id), conceptIdOf(row.old)];
      add(id, old);
      // Moved again, and the line still names only the first address: the page
      // published at `id` is the one the record has somewhere else now.
      const now = claimedBy.get(old);
      if (now !== undefined && now !== id && documents?.has(id) === false) add(now, id);
    }
    return moves;
  };

  const folded = foldLedger(ledger);
  const states = new Map(folded.map((s) => [s.stableId, s]));
  for (const s of deniedOldAddresses(folded, recordAnd(published))) states.set(s.stableId, s);
  // A row for an old address whose document no longer names it stays while the
  // entry is in force — the older publication still holds the text — and is
  // lifted with it. An entry of the address's own speaks for it, unless that one
  // was lifted before this.
  const revocations = revocationsIn(ledger);
  for (const { stable_id, ledger_id } of before.rows) {
    const entry = ledger.entries.find((e) => e.id === ledger_id);
    const lifted = entry === undefined ? undefined : revocations.get(entry.id);
    if (entry?.kind !== "denial" || lifted === undefined) continue;
    const own = states.get(stable_id);
    if (own !== undefined && !liftedLast(ledger, lifted, own)) continue;
    states.set(stable_id, atOldAddress(stable_id, entry, lifted));
  }

  const rows = new Map(before.rows.map((r) => [r.stable_id, r]));
  let changed = 0;
  for (const state of states.values()) {
    const d = state.denial;
    if (heldByAnother(rows.get(d.stableId), state, ids, revocations)) continue;
    const r = await client.query(
      `INSERT INTO takedown_denylist
         (tenant_id, corpus_id, stable_id, scope, reason, ledger_id, actor, applied_at, revoked_ledger_id, revoked_at, expected)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9::timestamptz, $10)
       ON CONFLICT (tenant_id, corpus_id, stable_id) DO UPDATE
         SET scope = EXCLUDED.scope,
             reason = EXCLUDED.reason,
             ledger_id = EXCLUDED.ledger_id,
             actor = EXCLUDED.actor,
             expected = EXCLUDED.expected,
             applied_at = CASE WHEN takedown_denylist.ledger_id IS DISTINCT FROM EXCLUDED.ledger_id
                               THEN now() ELSE takedown_denylist.applied_at END,
             revoked_ledger_id = EXCLUDED.revoked_ledger_id,
             revoked_at = EXCLUDED.revoked_at
       WHERE takedown_denylist.scope IS DISTINCT FROM EXCLUDED.scope
          OR takedown_denylist.reason IS DISTINCT FROM EXCLUDED.reason
          OR takedown_denylist.ledger_id IS DISTINCT FROM EXCLUDED.ledger_id
          OR takedown_denylist.actor IS DISTINCT FROM EXCLUDED.actor
          OR takedown_denylist.revoked_ledger_id IS DISTINCT FROM EXCLUDED.revoked_ledger_id
          OR takedown_denylist.expected IS DISTINCT FROM EXCLUDED.expected
       RETURNING (xmax = 0) AS inserted`,
      [
        instance.tenantId,
        instance.corpusId,
        d.stableId,
        d.scope,
        d.reason ?? "",
        d.id,
        d.by,
        state.revokedBy?.id ?? null,
        state.revokedBy?.at ?? null,
        state.expected,
      ],
    );
    if (r.rowCount === 0) continue;
    changed += 1;
    // The §7 row, in the SAME transaction as the act it proves — attributed to
    // the ledger entry's actor, never to the process that applied it.
    const revoked = state.revokedBy !== null;
    await client.query(
      "INSERT INTO retrieval_log (tenant_id, corpus_id, actor, action, detail)" +
        " VALUES ($1, $2, $3, $4, $5::jsonb)",
      [
        instance.tenantId,
        instance.corpusId,
        // The actor of THIS act: the revoker when a denial was lifted, the
        // denier when it was applied. Never the process that ran ingest.
        revoked ? state.revokedBy!.by : d.by,
        revoked ? "takedown_revoked" : "takedown_applied",
        JSON.stringify({
          stable_id: d.stableId,
          scope: d.scope,
          reason: d.reason,
          ledger_id: d.id,
          ...(revoked ? { revoked_ledger_id: state.revokedBy!.id } : {}),
          change: revoked ? "revoked" : "applied",
          via: "ledger",
        }),
      ],
    );
  }
  // AFTER the fold: what the ledger still does not account for, and what it
  // accounts for under another address.
  const named = new Set(folded.filter((d) => d.revokedBy === null).map((d) => d.stableId));
  const after = (
    await client.query<{ stable_id: string; ledger_id: string | null; in_force: boolean }>(
      "SELECT stable_id, ledger_id, revoked_at IS NULL AS in_force FROM takedown_denylist" +
        " WHERE tenant_id = $1 AND corpus_id = $2 ORDER BY stable_id",
      [instance.tenantId, instance.corpusId],
    )
  ).rows;
  const unledgered = after.filter((r) => r.ledger_id === null).map((r) => r.stable_id);
  const oldAddresses = after
    .filter((r) => r.in_force && r.ledger_id !== null && ids.has(r.ledger_id))
    .filter((r) => !named.has(r.stable_id))
    .map((r) => ({ stableId: r.stable_id, ledgerId: r.ledger_id! }));

  return {
    changed,
    unmerged,
    unledgered,
    oldAddresses,
    elsewhere: leftElsewhere(inForce(ledger), recordAnd(published.filter((r) => r.active))),
  };
}
