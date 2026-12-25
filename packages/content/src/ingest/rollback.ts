/**
 * `ksor rollback`: serve the previous generation again.
 *
 * It moves one pointer in one transaction, so it is as fast as publishing is
 * slow. Three things make it safe to reach for in a hurry:
 *
 * - it SHOWS what readers will gain and lose before it does anything;
 * - it refuses to hand a document to readers the newer version had taken it
 *   away from, which a pointer move would otherwise do without a word;
 * - it HOLDS: the record that was rolled back is not published again by the
 *   next refresh, or a nightly job would undo the rollback while nobody looks.
 *
 * Takedowns are not part of a generation, so every one stays in force.
 */

import type pg from "pg";

import { runIngest, runRead } from "../db.js";
import { assertGovernanceServable } from "../governance-gate.js";
import type { ContentInstance } from "../instance.js";
import { DENIED_CTE, liftedSince } from "../lib/takedown.js";
import { actorKind } from "../record/actor.js";
import { denies } from "../record/ledger.js";
import { bodyWithoutNotes, yamlWithoutNotes } from "../record/notes.js";
import { resolveApprovers, resolveReviewers, type Policy } from "../record/policy.js";
import { publishedBlock, withheldKeys } from "../record/private-keys.js";
import { conceptIdOf } from "../record/profile.js";
import { parseYamlFile } from "../record/yaml-file.js";
import { carryForward, rollback } from "./generation.js";
import { awaitingPublish } from "./kept-back.js";
import { contentHash, NO_WORDS } from "./markdown.js";

/** Refused by a rule of this act; `slug` is the first line the CLI prints. */
export class RollbackRefused extends Error {
  readonly slug: string;
  constructor(slug: string, message: string) {
    super(message);
    this.slug = slug;
    this.name = "RollbackRefused";
  }
}

/**
 * May this actor roll back? It changes every page at once, so it takes somebody
 * the policy lets act on any page: a takedown authority, or an approver of the
 * whole record. Null when they may.
 */
export function checkRollbackActor(
  actor: string,
  policy: Policy,
): { readonly slug: string; readonly why: string; readonly fix: string } | null {
  const approvers = resolveApprovers(policy, "", "");
  // A team cannot act, and neither can the tool that approved the samples.
  const may = [
    ...new Set([...policy.takedownActors, ...(approvers.ok ? approvers.actors : [])]),
  ].filter((a) => ["human", "process"].includes(actorKind(a) ?? ""));
  if (may.includes(actor)) return null;
  return {
    slug: "ksor-rollback-unauthorised",
    why: `.ksor/governance.yaml does not let \`${actor}\` do this. ${may.length === 0 ? "It names nobody who may: a team cannot act" : `It names who may: ${may.join(", ")}`}`,
    fix: `${may.length === 0 ? "" : "have one of them decide it, or "}add this one to \`takedown_authorities\` in a reviewed change`,
  };
}

export interface RollbackPlan {
  readonly from: number;
  readonly to: number;
  /** When the generation to go back to was built, for the operator to recognise. */
  readonly builtAt: string;
  readonly sourceCommit: string;
  /** Served by the older generation and not by the current one: removed, un-approved or deprecated since. */
  readonly returning: readonly string[];
  /** The reverse: readers lose these. */
  readonly leaving: readonly string[];
  /** Served by both, with other words: these go back to the older text. */
  readonly reverting: readonly string[];
  /** Would reach readers the current generation keeps them from. Always refuses. */
  readonly widened: readonly string[];
  /**
   * The same, for a page that was moved as well: its old id, where it is now —
   * by `ksor.moved_from`, or, where nothing declares it, by its text — and which
   * of the two to withdraw so that the older copy does not return. None when it
   * is withdrawn already, because that denial names nothing in the older
   * generation, which the governance gate refuses to serve; and none when another
   * page has the old address now, which withdrawing it would take away.
   */
  readonly moved: readonly {
    readonly id: string;
    readonly now: string;
    readonly withdraw: string | null;
  }[];
  /**
   * Withdrawn since, and the denial lifted since: for the text that took its
   * place. The text of the older generation is served nowhere now. Refuses. `now`
   * is the page to withdraw instead, or null when that is the old address.
   */
  readonly lifted: readonly { readonly id: string; readonly now: string | null }[];
  /** Hold the value of a key the current generation withholds. Always refuses. */
  readonly exposed: readonly string[];
  /** Hold notes their editors hid, from a ksor that published them. Reported, never refused. */
  readonly noted: readonly string[];
  /**
   * Served with a review by somebody the current version's policy does not name:
   * the page goes back to the trust tier that review gave it. Reported, never
   * refused, for the reason `noted` is.
   */
  readonly unnamedReviews: readonly { readonly id: string; readonly by: readonly string[] }[];
}

const DOCUMENTS_SQL = `
WITH RECURSIVE g AS (SELECT $3::bigint AS gen), ${DENIED_CTE}
SELECT n.stable_id, n.audience, n.doc_status, n.verified, s.frontmatter, s.content_hash,
       n.node_id IN (SELECT node_id FROM denied) AS withdrawn
  FROM content_nodes n JOIN g ON n.generation = g.gen
  LEFT JOIN sources s ON s.node_id = n.node_id AND s.tenant_id = n.tenant_id
 WHERE n.tenant_id = $1 AND n.corpus_id = $2 AND n.doc_status IS NOT NULL
 ORDER BY n.stable_id`;

/** The text of every document that may hold a note, for the parser to decide. */
const MAYBE_NOTED_SQL = `
SELECT n.stable_id, string_agg(c.content, '' ORDER BY c.ordinal) AS body
  FROM content_nodes n
  JOIN sources s ON s.node_id = n.node_id AND s.tenant_id = n.tenant_id
  JOIN chunks c ON c.tenant_id = s.tenant_id AND c.generation = s.generation
                AND c.source_id = s.source_id
 WHERE n.tenant_id = $1 AND n.corpus_id = $2 AND n.generation = $3
 GROUP BY n.stable_id
HAVING string_agg(c.content, '' ORDER BY c.ordinal) ~ '<!--|\\]:'`;

interface Doc {
  readonly audience: readonly string[];
  readonly status: string;
  readonly reviewers: readonly string[];
  readonly frontmatter: string;
  /** The hash of its text less any note; null when it has no words to know it by. */
  readonly text: string | null;
  readonly noted: boolean;
  readonly withdrawn: boolean;
}

/** Withdrawn is kept from everybody; `public` admits everybody, so it cannot be widened. */
function widens(old: Doc, current: Doc): boolean {
  if (current.withdrawn) return true;
  return (
    !current.audience.includes("public") && old.audience.some((a) => !current.audience.includes(a))
  );
}

/** The two rule families that say who may review, as `policyRow` stored them. */
interface PublishedRules {
  readonly approval_authorities?: Policy["approvalRules"];
  readonly verification_authorities?: Policy["verificationRules"];
}

/** A scoped rule may turn on the document's type, which only its frontmatter keeps. */
function typeIn(frontmatter: string): string {
  const read = parseYamlFile(frontmatter, "frontmatter", "ksor-frontmatter-invalid");
  return read.ok ? String(read.value["type"] ?? "") : "";
}

export async function planRollback(
  pool: pg.Pool,
  instance: ContentInstance,
): Promise<RollbackPlan> {
  return runRead(pool, instance.tenantId, async (client) => {
    const key = [instance.tenantId, instance.corpusId];
    const pointer = await client.query(
      "SELECT active_generation, rollback_generation FROM corpora WHERE tenant_id = $1 AND corpus_id = $2",
      key,
    );
    const from = Number(pointer.rows[0]?.active_generation ?? 0);
    const to = Number(pointer.rows[0]?.rollback_generation ?? 0);
    if (from === 0 || to === 0 || from === to) {
      throw new RollbackRefused(
        "ksor-rollback-nothing",
        from === 0
          ? "nothing is published, so there is nothing to roll back"
          : from === to
            ? `generation ${from} is already the one a rollback restored, and only one step back is kept`
            : `generation ${from} is the only one ever published, so there is no earlier one to serve`,
      );
    }
    const run = await client.query(
      "SELECT source_commit, started_at FROM ingestion_runs" +
        " WHERE tenant_id = $1 AND corpus_id = $2 AND generation = $3",
      [...key, to],
    );
    const documents = async (generation: number): Promise<Map<string, Doc>> => {
      const rows = (await client.query(DOCUMENTS_SQL, [...key, generation])).rows as {
        stable_id: string;
        audience: string[] | null;
        doc_status: string;
        verified: { by: string }[] | null;
        frontmatter: string | null;
        content_hash: string | null;
        withdrawn: boolean;
      }[];
      // A generation from a ksor that published notes holds them in its text, and
      // so in the hash of it: read as it would be published today.
      const bodies = new Map(
        (await client.query(MAYBE_NOTED_SQL, [...key, generation])).rows.map(
          (r) => [String(r.stable_id), String(r.body)] as const,
        ),
      );
      return new Map(
        rows.map((r) => {
          const body = bodies.get(r.stable_id) ?? "";
          const frontmatter = r.frontmatter ?? "";
          const text = bodyWithoutNotes(body);
          const hash = text === body ? r.content_hash : contentHash(text);
          return [
            r.stable_id,
            {
              audience: r.audience ?? [],
              status: r.doc_status,
              reviewers: [...new Set((r.verified ?? []).map((act) => act.by))],
              frontmatter,
              text: hash === null || NO_WORDS.has(hash) ? null : hash,
              noted: text !== body || yamlWithoutNotes(frontmatter) !== frontmatter,
              withdrawn: r.withdrawn,
            },
          ];
        }),
      );
    };
    // The door serves `stable` alone (record spec §2.5), so a document that
    // merely exists in a generation is not one a reader gets from it.
    const served = (docs: ReadonlyMap<string, Doc>, id: string): boolean =>
      docs.get(id)?.status === "stable" && docs.get(id)?.withdrawn === false;
    const now = await documents(from);
    // A denial holds whatever is served, so what one covers here does not return.
    const before = await documents(to);
    const then = new Map([...before].filter(([, d]) => !d.withdrawn));
    const both = [...then].flatMap(([id, old]) => {
      const current = now.get(id);
      return current === undefined ? [] : [{ id, old, current }];
    });
    // Each generation holds the frontmatter as it was published, and the policy
    // of its day decided what to leave out. A key made private since is still in
    // the older one. The newer one's policy names those keys, and for a
    // generation from before 0.0.73 its documents say which were left out.
    const policy = await client.query(
      "SELECT policy, policy -> 'private_keys' AS keys FROM ingestion_runs" +
        " WHERE tenant_id = $1 AND corpus_id = $2 AND generation = $3",
      [...key, from],
    );
    const named = (policy.rows[0]?.keys ?? []) as string[];
    const secret = [
      ...new Set([...named, ...[...now.values()].flatMap((d) => withheldKeys(d.frontmatter))]),
    ];
    // Written before 0.0.85, the row has no reviewers of its own: approvers were all there was.
    const rules = (policy.rows[0]?.policy ?? {}) as PublishedRules;
    const reviewerRules = {
      approvalRules: rules.approval_authorities ?? [],
      verificationRules: rules.verification_authorities ?? [],
    };
    const returning = [...then.keys()].filter((id) => served(then, id) && !served(now, id));
    const aliases = (
      await client.query<{ old: string; id: string; current: boolean }>(
        "SELECT alias_slug AS old, canonical_slug AS id, generation = $2 AS current" +
          " FROM slug_aliases WHERE tenant_id = $1 AND generation IN ($2, $3)",
        [instance.tenantId, from, to],
      )
    ).rows;
    const declared = new Map(aliases.filter((r) => r.current).map((r) => [r.old, r.id] as const));
    // Moved twice, and the line names only the first address: both generations
    // say who was at that one, so they are the same page.
    const forgotten = new Map(
      aliases.flatMap(({ old, id, current }) => {
        const target = current || now.has(id) || declared.has(id) ? undefined : declared.get(old);
        return target === undefined ? [] : [[id, target] as const];
      }),
    );
    const lifts = (
      await client.query<{ stable_id: string; scope: "node" | "subtree" }>(
        "SELECT d.stable_id, d.scope FROM takedown_denylist d" +
          ` WHERE d.tenant_id = $1 AND d.corpus_id = $2 AND ${liftedSince("d", "$3")}`,
        [...key, to],
      )
    ).rows.map((r) => ({ stableId: r.stable_id, scope: r.scope }));
    const widened = both.filter((d) => widens(d.old, d.current)).map((d) => d.id);
    const byText = Map.groupBy(now, ([, d]) => d.text);
    // A page is where its `moved_from` says; and where nothing says, the same
    // words under another id are the same page. While somebody the older version
    // served can still read them somewhere, nothing was taken away. Asked of
    // every page it serves and not only of the ones whose address returns:
    // another page may have the old address by now.
    const moved = [...then].flatMap(([id, old]) => {
      if (!served(then, id) || widened.includes(id)) return [];
      const same = old.text === null ? [] : (byText.get(old.text) ?? []);
      if (same.some(([other, d]) => served(now, other) && !widens(old, d))) return [];
      const target = declared.get(id);
      const current = target === undefined ? undefined : now.get(target);
      if (target !== undefined && current !== undefined && widens(old, current)) {
        return [{ id, now: target, withdraw: target }];
      }
      const last = forgotten.get(id);
      const there = last === undefined ? undefined : now.get(last);
      if (last !== undefined && there !== undefined && widens(old, there)) {
        return [{ id, now: last, withdraw: there.withdrawn ? null : id }];
      }
      // While its own address is in use, only a page that did not have these
      // words before can be where they went.
      const narrowed = same.find(
        ([other, d]) =>
          other !== id && widens(old, d) && !(now.has(id) && before.get(other)?.text === old.text),
      );
      if (narrowed === undefined) return [];
      const nowhere = narrowed[1].withdrawn || now.has(id) || target !== undefined;
      return [{ id, now: narrowed[0], withdraw: nowhere ? null : id }];
    });
    const refused = new Set([...widened, ...moved.map((m) => m.id)]);
    const lifted = [...then].flatMap(([id, old]) => {
      const target = declared.get(id);
      const places = [id, target, forgotten.get(id)].filter((place) => place !== undefined);
      if (
        !served(then, id) ||
        refused.has(id) ||
        old.text === null ||
        !places.some((place) => denies(lifts, conceptIdOf(place))) ||
        (byText.get(old.text) ?? []).some(([other, d]) => served(now, other) && !widens(old, d))
      ) {
        return [];
      }
      return [{ id, now: now.has(id) ? id : (target ?? null) }];
    });
    const started: unknown = run.rows[0]?.started_at;
    return {
      from,
      to,
      builtAt: started instanceof Date ? started.toISOString() : "an unrecorded time",
      sourceCommit: String(run.rows[0]?.source_commit ?? "unspecified"),
      returning,
      leaving: [...now.keys()].filter((id) => served(now, id) && !served(then, id)),
      reverting: both
        .filter((d) => served(then, d.id) && served(now, d.id) && d.old.text !== d.current.text)
        .map((d) => d.id),
      widened,
      moved,
      lifted,
      exposed: [...then]
        .filter(([, d]) => publishedBlock(d.frontmatter, secret) !== d.frontmatter)
        .map(([id]) => id),
      noted: [...then.keys()].filter((id) => served(then, id) && then.get(id)?.noted === true),
      unnamedReviews: [...then].flatMap(([id, d]) => {
        if (d.reviewers.length === 0 || !served(then, id)) return [];
        const allowed = resolveReviewers(reviewerRules, conceptIdOf(id), typeIn(d.frontmatter));
        const by = d.reviewers.filter((who) => !(allowed.ok && allowed.actors.includes(who)));
        return by.length === 0 ? [] : [{ id, by }];
      }),
    };
  });
}

/** Everything that must hold before the pointer moves. Throws, or returns. */
export async function assertRollbackAllowed(
  pool: pg.Pool,
  instance: ContentInstance,
  plan: RollbackPlan,
  /** The command that withdraws a published page from the caller's checkout, which may have lost it since. */
  withdrawing: (id: string) => string,
): Promise<void> {
  const widened = [
    ...plan.widened,
    ...plan.moved.map((d) => `${d.id} (now ${d.now})`),
    ...plan.lifted.map((d) => d.id),
  ];
  if (widened.length > 0) {
    // An old address with no page at it now is refused by name unless the
    // operator says the page is gone from there.
    const gone = (id: string): string =>
      `ksor takedown --actor <who> --reason <why> --already-removed ${id}`;
    const withdraw = [
      ...plan.widened.map(withdrawing),
      ...plan.moved.map((d) =>
        d.withdraw === null ? null : d.withdraw === d.id ? gone(d.id) : withdrawing(d.withdraw),
      ),
      ...plan.lifted.map((d) => (d.now === null ? gone(d.id) : withdrawing(d.now))),
    ];
    throw new RollbackRefused(
      "ksor-rollback-widens",
      `generation ${plan.to} would show ${widened.length} document(s) to readers the current one keeps them from: ${widened.join(", ")}\n` +
        "  why: they were withdrawn or given a narrower `ksor.audience` since, and the older generation holds them as they were\n" +
        (plan.lifted.length === 0
          ? ""
          : `       the withdrawal of ${plan.lifted.map((d) => d.id).join(", ")} was lifted, and the text it withdrew is no longer in the record: only the older generation has it\n`) +
        "  fix: put the text right in git and run your `refresh` script" +
        (withdraw.includes(null)
          ? ""
          : `; or withdraw them first:\n${withdraw.map((command) => `       ${command}`).join("\n")}`),
    );
  }
  if (plan.exposed.length > 0) {
    throw new RollbackRefused(
      "ksor-rollback-exposes",
      `generation ${plan.to} holds frontmatter this record now keeps private, in: ${plan.exposed.join(", ")}\n` +
        "  why: it was published before `private_keys` named that key, and would publish it again\n" +
        "  fix: put the text right in git and run your `refresh` script, which leaves the key out",
    );
  }
  await assertGovernanceServable(pool, instance, plan.to, {
    report: () => undefined,
    goingBack: true,
  });
}

export async function applyRollback(
  pool: pg.Pool,
  instance: ContentInstance,
  plan: RollbackPlan,
  actor: string,
): Promise<{ readonly restored: number; readonly unfound: readonly string[] }> {
  const { tenantId, corpusId, embeddingModel: modelId } = instance;
  return runIngest(pool, tenantId, async (client) => {
    const restored = await rollback(client, {
      tenantId,
      corpusId,
      actor,
      expect: { from: plan.from, to: plan.to },
    });
    // The older version may have kept a text back that was sent since, because its
    // withdrawal was lifted. Without its vector, search would lose a page that
    // readers have now, and no refresh could bring it back while the rollback holds.
    await carryForward(client, {
      tenantId,
      generation: restored,
      fromGeneration: plan.from,
      modelId,
    });
    return { restored, unfound: await awaitingPublish(client, instance) };
  });
}

/**
 * The generation this exact record was rolled back FROM, or null.
 *
 * No column records it: a RETIRED generation newer than the active one can only
 * have got there by a rollback, because a flip only ever moves forward. `gc`
 * keeps such a generation for the same reason — reaping it would forget this.
 */
export async function rolledBackBuild(
  client: pg.PoolClient,
  opts: { tenantId: string; corpusId: string; buildId: string; sourceCommit: string },
): Promise<number | null> {
  // The commit as well as the build: a `stale_after` passing overnight moves
  // `build_id` with nobody having touched the record.
  const commit = /^[0-9a-f]{40}$/.test(opts.sourceCommit) ? opts.sourceCommit : null;
  const r = await client.query(
    "SELECT r.generation FROM ingestion_runs r JOIN corpora c" +
      "   ON c.tenant_id = r.tenant_id AND c.corpus_id = r.corpus_id" +
      " WHERE r.tenant_id = $1 AND r.corpus_id = $2" +
      "   AND (r.build_id = $3 OR r.source_commit = $4)" +
      "   AND r.state = 'retired' AND r.generation > c.active_generation" +
      " ORDER BY r.generation DESC LIMIT 1",
    [opts.tenantId, opts.corpusId, opts.buildId, commit],
  );
  return r.rows.length === 0 ? null : Number(r.rows[0].generation);
}
