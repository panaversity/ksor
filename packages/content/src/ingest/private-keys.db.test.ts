/**
 * What a record keeps to itself, at the door: its notes and the policy's
 * `private_keys` are withheld at INGEST, so no row holds them — and naming a
 * key later publishes a new generation, because a privacy decision that waits
 * for some document to be edited is not one.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contentPool } from "../db.js";
import { applySchema } from "../schema.js";
import { buildShippedProvider } from "../lib/providers/registry.js";
import { FAKE_EMBED_MODEL } from "../lib/providers/fake.js";
import { buildGeneration } from "./build.js";
import {
  instanceOf as fixtureInstance,
  profileDoc,
  writeIndexesAndLock,
  writeRecord,
} from "./fixtures/record-fixture.js";
import type { ContentInstance } from "../instance.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_private_keys_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const DIM = 8;
const TENANT = "private-keys";
const EXTRA = "editors: [kim@secret.example]\ncampus: north";
const BODY =
  "# Alpha\n\nThe alpha note is ordinary prose, comfortably past the navigation floor so it is searchable.\n";

describe.runIf(adminDsn !== "")(
  "what a record keeps to itself never reaches the database (db)",
  () => {
    let admin: pg.Pool;
    let pool: pg.Pool;
    let instance: ContentInstance;
    const roots: string[] = [];

    const fresh = async (body: string = BODY, extra: string = EXTRA): Promise<string> => {
      const root = await mkdtemp(join(tmpdir(), "ksor-private-keys-"));
      roots.push(root);
      writeRecord(root, {
        name: TENANT,
        docs: {
          "notes/alpha.md": profileDoc({
            title: "Alpha",
            body,
            extra,
          }),
        },
      });
      return root;
    };

    const ingest = async (root: string, reports: string[]): Promise<number> => {
      const r = await buildGeneration(pool, instance, {
        recordRoot: root,
        sourceCommit: "commit-frozen",
        flip: true,
        provider: buildShippedProvider("fake", {
          apiKey: null,
          modelId: FAKE_EMBED_MODEL,
          dim: DIM,
        }),
        onReport: (line) => reports.push(line),
      });
      return r.generation;
    };

    beforeAll(async () => {
      admin = new pg.Pool({ connectionString: adminDsn });
      await admin.query(`CREATE DATABASE ${DB}`);
      const dsn = new URL(adminDsn);
      dsn.pathname = `/${DB}`;
      pool = contentPool(dsn.toString());
      await applySchema(pool, DIM);
      await pool.query(
        "INSERT INTO ingest_tenant_grants (role_name, tenant_id) VALUES ('sor_content_ingest', $1)",
        [TENANT],
      );
      instance = fixtureInstance(TENANT, TENANT, {
        embeddingModel: FAKE_EMBED_MODEL,
        embeddingDim: DIM,
      });
    });

    afterAll(async () => {
      await pool.end();
      await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
      await admin.end();
      for (const root of roots) await rm(root, { recursive: true, force: true });
    });

    it("serves the value until the policy names the key, then a new generation without it", async () => {
      const root = await fresh();
      const frontmatterOf = async (generation: number): Promise<string> =>
        (
          await pool.query(
            "SELECT frontmatter FROM sources WHERE tenant_id = $1 AND generation = $2",
            [TENANT, generation],
          )
        ).rows[0].frontmatter as string;

      const before = await ingest(root, []);
      expect(await frontmatterOf(before)).toContain("kim@secret.example");

      const policy = join(root, ".ksor/governance.yaml");
      writeFileSync(policy, `${readFileSync(policy, "utf8")}private_keys: [editors]\n`);
      writeIndexesAndLock(root);
      const after = await ingest(root, []);
      expect(after, "a policy change is a new generation").toBeGreaterThan(before);
      const served = await frontmatterOf(after);
      expect(served).not.toContain("kim@secret.example");
      expect(served).toContain("# withheld by .ksor/governance.yaml: editors");
      expect(served).toContain("campus: north");
    });

    it("stores no note, in a passage or in the frontmatter", async () => {
      const root = await fresh(
        `${BODY}\n## Rates <!-- SECRET -->\n\nThe rate is ten. <!-- SECRET\nSECRET --> It is set in May.\n\n[//]: # (SECRET)\n`,
        "# SECRET\ncampus: north # SECRET",
      );
      const generation = await ingest(root, []);
      const rows = await pool.query(
        "SELECT s.frontmatter, c.content FROM sources s JOIN chunks c" +
          " ON c.tenant_id = s.tenant_id AND c.generation = s.generation AND c.source_id = s.source_id" +
          " WHERE s.tenant_id = $1 AND s.generation = $2 ORDER BY c.ordinal",
        [TENANT, generation],
      );
      expect(JSON.stringify(rows.rows)).not.toContain("SECRET");
      expect(rows.rows[0].frontmatter).toContain("campus: north\n");
      const stored = rows.rows.map((r) => r.content as string).join("");
      expect(stored).toContain("## Rates\n\nThe rate is ten. <!-- --> It is set in May.");
    });

    it("publishes an edit to a key the profile does not know, though the commit is the same", async () => {
      const north = await ingest(await fresh(), []);
      expect(await ingest(await fresh(), []), "the same record earns nothing").toBe(north);
      const south = await ingest(await fresh(BODY, "campus: south"), []);
      expect(south).toBeGreaterThan(north);
    });
  },
);
