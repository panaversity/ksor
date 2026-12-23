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
import { DENIED_CTE } from "../lib/takedown.js";
import { publishedBlock, withheldKeys } from "../record/private-keys.js";
import { rollback } from "./generation.js";

/** Refused by a rule of this act; `slug` is the first line the CLI prints. */
export class RollbackRefused extends Error {
  readonly slug: string;
  constructor(slug: string, message: string) {
    super(message);
    this.slug = slug;
    this.name = "RollbackRefused";
  }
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
  /** Would reach readers the current generation keeps them from. Always refuses. */
  readonly widened: readonly string[];
  /** Hold the value of a key the current generation withholds. Always refuses. */
  readonly exposed: readonly string[];
}

const DOCUMENTS_SQL = `
WITH RECURSIVE g AS (SELECT $3::bigint AS gen), ${DENIED_CTE}
SELECT n.stable_id, n.audience, n.doc_status, s.frontmatter
  FROM content_nodes n JOIN g ON n.generation = g.gen
  LEFT JOIN sources s ON s.node_id = n.node_id AND s.tenant_id = n.tenant_id
 WHERE n.tenant_id = $1 AND n.corpus_id = $2 AND n.doc_status IS NOT NULL
   AND n.node_id NOT IN (SELECT node_id FROM denied)
 ORDER BY n.stable_id`;

interface Doc {
  readonly audience: readonly string[];
  readonly status: string;
  readonly frontmatter: string;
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
        frontmatter: string | null;
      }[];
      return new Map(
        rows.map((r) => [
          r.stable_id,
          {
            audience: r.audience ?? [],
            status: r.doc_status,
            frontmatter: r.frontmatter ?? "",
          },
        ]),
      );
    };
    // The door serves `stable` alone (record spec §2.5), so a document that
    // merely exists in a generation is not one a reader gets from it.
    const served = (docs: ReadonlyMap<string, Doc>, id: string): boolean =>
      docs.get(id)?.status === "stable";
    const now = await documents(from);
    const then = await documents(to);
    const both = [...then].flatMap(([id, old]) => {
      const current = now.get(id);
      return current === undefined ? [] : [{ id, old, current }];
    });
    // Each generation holds the frontmatter as it was published, and the policy
    // of its day decided what to leave out. A key made private since is still in
    // the older one. The newer one's policy names those keys, and for a
    // generation from before 0.0.73 its documents say which were left out.
    const policy = await client.query(
      "SELECT policy -> 'private_keys' AS keys FROM ingestion_runs" +
        " WHERE tenant_id = $1 AND corpus_id = $2 AND generation = $3",
      [...key, from],
    );
    const named = (policy.rows[0]?.keys ?? []) as string[];
    const secret = [
      ...new Set([...named, ...[...now.values()].flatMap((d) => withheldKeys(d.frontmatter))]),
    ];
    const started: unknown = run.rows[0]?.started_at;
    return {
      from,
      to,
      builtAt: started instanceof Date ? started.toISOString() : "an unrecorded time",
      sourceCommit: String(run.rows[0]?.source_commit ?? "unspecified"),
      returning: [...then.keys()].filter((id) => served(then, id) && !served(now, id)),
      leaving: [...now.keys()].filter((id) => served(now, id) && !served(then, id)),
      // `public` admits everybody, so a document already public cannot widen.
      widened: both
        .filter(
          (d) =>
            !d.current.audience.includes("public") &&
            d.old.audience.some((a) => !d.current.audience.includes(a)),
        )
        .map((d) => d.id),
      exposed: [...then]
        .filter(([, d]) => publishedBlock(d.frontmatter, secret) !== d.frontmatter)
        .map(([id]) => id),
    };
  });
}

/** Everything that must hold before the pointer moves. Throws, or returns. */
export async function assertRollbackAllowed(
  pool: pg.Pool,
  instance: ContentInstance,
  plan: RollbackPlan,
): Promise<void> {
  if (plan.widened.length > 0) {
    throw new RollbackRefused(
      "ksor-rollback-widens",
      `generation ${plan.to} would show ${plan.widened.length} document(s) to readers the current one keeps them from: ${plan.widened.join(", ")}\n` +
        "  why: their `ksor.audience` was narrowed since, and the older generation carries the older list\n" +
        "  fix: withdraw them first (`ksor takedown`), or put the text right in git and run your `refresh` script",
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
  await assertGovernanceServable(pool, instance, plan.to, { report: () => undefined });
}

export async function applyRollback(
  pool: pg.Pool,
  instance: ContentInstance,
  plan: RollbackPlan,
  actor: string,
): Promise<number> {
  return runIngest(pool, instance.tenantId, (client) =>
    rollback(client, {
      tenantId: instance.tenantId,
      corpusId: instance.corpusId,
      actor,
      expect: { from: plan.from, to: plan.to },
    }),
  );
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
