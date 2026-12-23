/**
 * What `outline` calls a section (specs/ksor/build/spec.md §1): its overview's
 * title, for a caller admitted to that document, and its stored name for
 * everybody else. `FOLDER_TITLE_CASES` is the rule the index generator is held
 * to as well.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";

import { scopedTxn } from "@panaversity/ksor-postgres";
import { contentPool } from "../db.js";
import { FOLDER_TITLE_CASES } from "../record/index-file.js";
import { audienceGucs } from "./audience.js";
import { outline } from "./read.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_outline_title_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const TENANT = "t-title";
const SCOPE = { tenantId: TENANT, corpusId: "c", pinnedGeneration: null } as const;

describe.runIf(adminDsn !== "")("a section's name in outline (db)", () => {
  let pool: pg.Pool;
  let admin: pg.Pool;

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    const { renderSchema } = await import("../schema.js");
    const boot = new Pool({ connectionString: url.toString() });
    await boot.query(renderSchema(8));
    await boot.end();
    pool = contentPool(url.toString(), 4);
    await pool.query(
      "INSERT INTO corpora (tenant_id, corpus_id, active_generation) VALUES ($1, 'c', 1)",
      [TENANT],
    );
    const node = async (
      stableId: string,
      parent: string | null,
      title: string,
      audience: readonly string[] | null,
    ): Promise<string> => {
      const r = await pool.query<{ node_id: string }>(
        `INSERT INTO content_nodes (tenant_id, corpus_id, generation, stable_id, parent_id, kind,
             slug, title, audience, doc_status)
         VALUES ($1, 'c', 1, $2, $3, $4, $5, $6, $7::text[], $8) RETURNING node_id`,
        [
          TENANT,
          stableId,
          parent,
          audience === null ? "section" : "document",
          stableId.replace(/#section$/, "").replaceAll("/", "-"),
          title,
          audience,
          audience === null ? null : "stable",
        ],
      );
      return String(r.rows[0]?.node_id);
    };
    for (const [i, c] of FOLDER_TITLE_CASES.entries()) {
      const section = await node(`knowledge/f${i}#section`, null, "Ai worker", null);
      await node(`knowledge/f${i}/page`, section, "Page", ["public"]);
      if (c.overview !== null) {
        await node(`knowledge/f${i}/overview`, section, c.overview, ["public"]);
      }
    }
    const inner = await node("knowledge/inner#section", null, "Inner", null);
    await node("knowledge/inner/page", inner, "Page", ["public"]);
    await node("knowledge/inner/overview", inner, "The Zebra acquisition", ["internal"]);
  }, 180_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  const names = async (audiences: readonly string[]): Promise<Record<string, string>> =>
    scopedTxn(
      pool,
      { "app.tenant_id": TENANT, ...audienceGucs([...audiences]) },
      async (client) => {
        const { rows } = await outline(client, SCOPE, { depth: 0 });
        return Object.fromEntries(rows.map((r) => [r.stableId, r.title]));
      },
    );

  it("follows FOLDER_TITLE_CASES", async () => {
    const seen = await names(["public"]);
    for (const [i, c] of FOLDER_TITLE_CASES.entries()) {
      expect(seen[`knowledge/f${i}#section`], `overview titled ${c.overview}`).toBe(c.folder);
    }
  });

  it("never names a section by an overview the caller may not read", async () => {
    expect((await names(["public"]))["knowledge/inner#section"]).toBe("Inner");
    expect((await names(["public", "internal"]))["knowledge/inner#section"]).toBe(
      "The Zebra acquisition",
    );
  });

  it("nor by one that was taken down", async () => {
    await pool.query(
      "INSERT INTO takedown_denylist (tenant_id, corpus_id, stable_id, scope, reason) VALUES ($1, 'c', 'knowledge/f1/overview', 'node', 'test')",
      [TENANT],
    );
    expect((await names(["public"]))["knowledge/f1#section"]).toBe("Ai worker");
  });
});
