/**
 * `ksor rollback` and `budgets.log_retention_days`, through the commands an
 * operator runs, against real Postgres.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";

import { runContentCli } from "./commands.js";
import { contentPool, runIngest } from "./db.js";
import { grantIngest } from "./grant.js";
import { applySchema, assertSchemaCompatible } from "./schema.js";
import { contentHash } from "./ingest/markdown.js";
import {
  policyText,
  profileDoc,
  TAKEDOWN_ACTOR,
  writeRecord,
} from "./ingest/fixtures/record-fixture.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_rollback_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const T = "rolls";
const REVIEWED_AT = "2026-08-22T09:00:00Z";

const instance = (budgets = ""): string =>
  `---\nformat: 2\nname: ${T}\ntitle: Rolls\ndescription: The rollback record.\ndatabase:\n  dsn_env: KSOR_ROLLBACK_DSN\nembedding:\n  provider: fake\n${budgets}---\n\nDrives rollback.\n`;

const doc = (title: string, text: string, audience: readonly string[] = ["public"]): string =>
  profileDoc({
    title,
    audience,
    body: `# ${title}\n\n${text} This sentence takes the note past the navigation floor so that it is prose.\n`,
  });

let work = "";
let pool: pg.Pool;
let admin: pg.Pool;
let n = 0;

async function run(...args: string[]): Promise<{ code: number; text: string }> {
  const out: string[] = [];
  const so = process.stdout.write.bind(process.stdout);
  const se = process.stderr.write.bind(process.stderr);
  const take = ((c: string): boolean => {
    out.push(String(c));
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = take;
  process.stderr.write = take;
  try {
    return { code: await runContentCli(args), text: out.join("") };
  } finally {
    process.stdout.write = so;
    process.stderr.write = se;
  }
}

function record(docs: Record<string, string>, budgets = "", audiences?: readonly string[]): string {
  const root = join(work, `r${(n += 1)}`);
  writeRecord(root, {
    name: T,
    instance: instance(budgets),
    docs,
    buildId: `sha256:build-${n}`,
    policy: policyText(audiences ?? [], [TAKEDOWN_ACTOR, "human:ops"]),
    ...(audiences === undefined ? {} : { audiences }),
  });
  return join(root, "instance.md");
}

const active = async (): Promise<number> =>
  Number(
    (await pool.query("SELECT active_generation FROM corpora WHERE tenant_id = $1", [T])).rows[0]
      ?.active_generation ?? 0,
  );

describe.runIf(adminDsn !== "")("rolling back, and forgetting readers (db)", () => {
  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    process.env["KSOR_ROLLBACK_DSN"] = url.toString();
    pool = contentPool(url.toString(), 4);
    await applySchema(pool, 1536);
    await grantIngest(pool, T);
    work = await mkdtemp(join(tmpdir(), "ksor-rollback-"));
  }, 300_000);

  afterAll(async () => {
    delete process.env["KSOR_ROLLBACK_DSN"];
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (work !== "") await rm(work, { recursive: true, force: true });
  });

  const good = {
    "refunds.md": doc("Refunds", "Refunds take thirty days."),
    "shipping.md": doc("Shipping", "Shipping takes a week."),
  };
  const bad = {
    "refunds.md": doc("Refunds", "Refunds take three hundred days."),
    "returns.md": doc("Returns", "Returns are accepted."),
  };
  let badInstance = "";

  it("has nothing to go back to after the first publish", async () => {
    const first = record(good);
    const ingested = await run("ingest", "--instance", first, "--flip");
    expect(ingested.code, ingested.text).toBe(0);
    const r = await run("rollback", "--instance", first);
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-nothing");
  });

  it("shows what readers gain and lose, and changes nothing until --apply", async () => {
    badInstance = record(bad);
    const ingested = await run("ingest", "--instance", badInstance, "--flip");
    expect(ingested.code, ingested.text).toBe(0);
    expect(await active()).toBe(2);
    const r = await run("rollback", "--instance", badInstance);
    expect(r.code, r.text).toBe(0);
    expect(r.text).toContain("generation 2 -> 1");
    expect(r.text).toMatch(/get back: +knowledge\/shipping/);
    expect(r.text).toMatch(/lose: +knowledge\/returns/);
    // The usual reason to roll back is one page with the wrong text, and the
    // preview used to say nothing about it.
    expect(r.text).toMatch(/older text: +knowledge\/refunds\n/);
    expect(r.text).toContain("nothing has been applied yet");
    expect(await active()).toBe(2);
  });

  it("will not act without being told who decided", async () => {
    for (const actor of [[], ["--actor", "someone"]]) {
      const r = await run("rollback", "--instance", badInstance, "--apply", ...actor);
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("--actor");
    }
    expect(await active()).toBe(2);
  });

  it("will not act for somebody the policy does not name, and asks before the database", async () => {
    const dsn = process.env["KSOR_ROLLBACK_DSN"];
    delete process.env["KSOR_ROLLBACK_DSN"];
    try {
      const act = ["rollback", "--instance", badInstance, "--apply", "--actor", "human:stranger"];
      const r = await run(...act);
      expect(r.code, r.text).toBe(1);
      expect(r.text.split("\n")[0]).toBe("error: ksor-rollback-unauthorised");
    } finally {
      process.env["KSOR_ROLLBACK_DSN"] = dsn;
    }
    expect(await active()).toBe(2);
  });

  it("serves the older generation, and the log keeps who did it and from where", async () => {
    const r = await run("rollback", "--instance", badInstance, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(0);
    expect(await active()).toBe(1);
    const log = await pool.query(
      "SELECT actor, generation, detail FROM retrieval_log WHERE tenant_id = $1 AND detail ? 'rolled_back'",
      [T],
    );
    expect(log.rows).toEqual([
      { actor: "human:ops", generation: "1", detail: { rolled_back: true, from: 2 } },
    ]);
  });

  it("cannot go back twice", async () => {
    const r = await run("rollback", "--instance", badInstance, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-nothing");
    expect(await active()).toBe(1);
  });

  it("HOLDS: the nightly refresh does not publish the same record again, even after gc", async () => {
    await pool.query("UPDATE ingestion_runs SET finished_at = now() - interval '2 days'");
    const gc = await run("gc", "--instance", badInstance);
    expect(gc.code, gc.text).toBe(0);
    const r = await run("ingest", "--instance", badInstance, "--flip");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rolled-back");
    expect(await active()).toBe(1);
  });

  it("holds the same COMMIT too, when only the date moved its build_id", async () => {
    const commit = "a".repeat(40);
    await pool.query("UPDATE ingestion_runs SET source_commit = $1 WHERE generation = 2", [commit]);
    const later = record(bad);
    const r = await run("ingest", "--instance", later, "--flip", "--source-commit", commit);
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rolled-back");
    expect(await active()).toBe(1);
  });

  it("publishes a corrected record without being asked twice", async () => {
    const fixed = record({ ...bad, "refunds.md": doc("Refunds", "Refunds take thirty days.") });
    const r = await run("ingest", "--instance", fixed, "--flip");
    expect(r.code, r.text).toBe(0);
    expect(await active()).toBe(3);
  });

  it("--republish publishes a rolled-back record as it is", async () => {
    const same = record(good);
    expect((await run("ingest", "--instance", same, "--flip")).code).toBe(0);
    const at = await active();
    expect(
      (await run("rollback", "--instance", same, "--apply", "--actor", "human:ops")).code,
    ).toBe(0);
    expect((await run("ingest", "--instance", same, "--flip")).code).toBe(1);
    const r = await run("ingest", "--instance", same, "--flip", "--republish");
    expect(r.code, r.text).toBe(0);
    expect(await active()).toBeGreaterThan(at);
  });

  it("refuses to show a document to readers it was taken away from", async () => {
    const staff = ["staff"];
    const open = record(good, "", staff);
    expect((await run("ingest", "--instance", open, "--flip")).code).toBe(0);
    const narrowed = record(
      { ...good, "shipping.md": doc("Shipping", "Shipping takes a week.", staff) },
      "",
      staff,
    );
    const published = await run("ingest", "--instance", narrowed, "--flip");
    expect(published.code, published.text).toBe(0);
    const at = await active();
    const r = await run("rollback", "--instance", narrowed, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-widens");
    expect(r.text).toContain("knowledge/shipping");
    expect(await active()).toBe(at);
  });

  // Ids are compared, and a moved page has a new one: the text is what says that
  // the page readers may no longer open is the page they would get back.
  it("refuses it for a page that was MOVED as it was taken away, until the old one is withdrawn", async () => {
    const staff = ["staff"];
    expect((await run("ingest", "--instance", record(good, "", staff), "--flip")).code).toBe(0);
    const moved = record(
      {
        "refunds.md": good["refunds.md"],
        "staff-shipping.md": doc("Shipping", "Shipping takes a week.", staff),
      },
      "",
      staff,
    );
    const published = await run("ingest", "--instance", moved, "--flip");
    expect(published.code, published.text).toBe(0);
    const act = ["rollback", "--instance", moved, "--apply", "--actor", "human:ops"] as const;
    const refused = await run(...act);
    expect(refused.code, refused.text).toBe(1);
    expect(refused.text).toContain("ksor-rollback-widens");
    expect(refused.text).toContain("knowledge/shipping (now knowledge/staff-shipping)");
    expect(refused.text, "the remedy, as the verb accepts it").toContain(
      "--already-removed knowledge/shipping",
    );

    const denied = await run(
      "takedown",
      "--instance",
      moved,
      "--actor",
      "human:ciso",
      "--reason",
      "now for staff",
      "--already-removed",
      "knowledge/shipping",
    );
    expect(denied.code, denied.text).toBe(0);
    const r = await run(...act);
    expect(r.code, r.text).toBe(0);
    await pool.query("DELETE FROM takedown_denylist WHERE tenant_id = $1", [T]);
  });

  it("refuses it when another page has taken the moved one's address", async () => {
    const staff = ["staff"];
    expect((await run("ingest", "--instance", record(good, "", staff), "--flip")).code).toBe(0);
    const split = record(
      {
        "shipping.md": doc("Shipping", "Ask us about shipping."),
        "staff-shipping.md": doc("Shipping", "Shipping takes a week.", staff),
      },
      "",
      staff,
    );
    const published = await run("ingest", "--instance", split, "--flip");
    expect(published.code, published.text).toBe(0);
    const r = await run("rollback", "--instance", split, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-widens");
    expect(r.text).toContain("knowledge/shipping (now knowledge/staff-shipping)");
  });

  // Another page had the new address in the older version, so the check that every
  // takedown matches a document there has nothing to say. The same is true of a
  // page moved into a folder that is withdrawn as a whole.
  it("refuses it for a page that was moved, then withdrawn at its new address", async () => {
    const before = record({
      "shipping.md": good["shipping.md"],
      "delivery.md": doc("Delivery", "We deliver."),
    });
    expect((await run("ingest", "--instance", before, "--flip")).code).toBe(0);
    const moved = record({ "refunds.md": good["refunds.md"], "delivery.md": good["shipping.md"] });
    expect((await run("ingest", "--instance", moved, "--flip")).code).toBe(0);
    const by = ["--actor", "human:ciso", "--reason", "withdrawn"];
    const denied = await run("takedown", "--instance", moved, ...by, "knowledge/delivery");
    expect(denied.code, denied.text).toBe(0);
    const r = await run("rollback", "--instance", moved, "--apply", "--actor", "human:ops");
    await pool.query("DELETE FROM takedown_denylist WHERE tenant_id = $1", [T]);
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-widens");
    expect(r.text).toContain("knowledge/shipping (now knowledge/delivery)");
  });

  it("allows it for a page that moved and is still for everybody", async () => {
    expect((await run("ingest", "--instance", record(good), "--flip")).code).toBe(0);
    const moved = record({
      "refunds.md": good["refunds.md"],
      "staff-shipping.md": good["shipping.md"],
    });
    expect((await run("ingest", "--instance", moved, "--flip")).code).toBe(0);
    const r = await run("rollback", "--instance", moved, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(0);
  });

  it("does not take two pages with no words for one page that moved", async () => {
    const staff = ["staff"];
    const empty = (audience: readonly string[]): string =>
      profileDoc({ title: "Later", audience, body: "" });
    const before = record(
      { "refunds.md": good["refunds.md"], "later.md": empty(["public"]) },
      "",
      staff,
    );
    expect((await run("ingest", "--instance", before, "--flip")).code).toBe(0);
    const after = record({ "refunds.md": good["refunds.md"], "plans.md": empty(staff) }, "", staff);
    expect((await run("ingest", "--instance", after, "--flip")).code).toBe(0);
    const r = await run("rollback", "--instance", after, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(0);
  });

  // What a version of ksor that published notes left behind: they were in the
  // text, so they were in its hash too.
  const publishedWithNote = async (id: string, note = "<!-- ask zara -->\n"): Promise<void> => {
    const at = [T, await active(), id];
    const row = await pool.query(
      "UPDATE chunks c SET content = replace(content, '<!-- -->' || chr(10), '') || $4" +
        " FROM sources s, content_nodes n" +
        " WHERE c.source_id = s.source_id AND c.generation = s.generation AND s.node_id = n.node_id" +
        " AND c.tenant_id = $1 AND c.generation = $2 AND n.stable_id = $3 RETURNING s.source_id, c.content",
      [...at, note],
    );
    expect(row.rowCount, "one passage, so its text is the document's").toBe(1);
    await pool.query(
      "UPDATE sources SET content_hash = $4, frontmatter = '# ask zara' || chr(10) || frontmatter" +
        " WHERE tenant_id = $1 AND generation = $2 AND source_id = $3",
      [T, at[1], row.rows[0].source_id, contentHash(row.rows[0].content)],
    );
  };

  it("goes back to a version that still holds notes, and says how many documents do", async () => {
    expect((await run("ingest", "--instance", record(good), "--flip")).code).toBe(0);
    await publishedWithNote("knowledge/shipping");
    const at = record({ ...good, "refunds.md": doc("Refunds", "Refunds take ten days.") });
    expect((await run("ingest", "--instance", at, "--flip")).code).toBe(0);
    const r = await run("rollback", "--instance", at, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(0);
    expect(r.text).toMatch(/hidden notes: +1 document/);
    expect(r.text, "the note itself is not printed").not.toContain("zara");
  });

  it("says when it brings back a review from somebody the policy no longer names", async () => {
    const reviewed = (by: string): string =>
      good["refunds.md"].replace(
        "ksor:\n",
        `verified: [{ by: "${by}", at: ${REVIEWED_AT} }]\nksor:\n`,
      );
    const publish = async (docs: Record<string, string>, reviewers = ""): Promise<string> => {
      const root = join(work, `r${(n += 1)}`);
      writeRecord(root, {
        name: T,
        instance: instance(),
        docs,
        buildId: `sha256:build-${n}`,
        policy: `${policyText([], [TAKEDOWN_ACTOR, "human:ops"])}${reviewers}`,
      });
      const at = join(root, "instance.md");
      const r = await run("ingest", "--instance", at, "--flip");
      expect(r.code, r.text).toBe(0);
      return at;
    };
    const ada = "verification_authorities:\n  - actors: [human:ada]\n";
    const both = {
      ...good,
      "refunds.md": reviewed("human:ada"),
      "shipping.md": good["shipping.md"],
    };
    await publish(both, ada);

    // Still named: nothing to say, whatever else changed.
    const still = await publish({ "refunds.md": reviewed("human:ada") }, ada);
    const quiet = await run("rollback", "--instance", still);
    expect(quiet.code, quiet.text).toBe(0);
    expect(quiet.text).not.toContain("old reviews");

    const gone = await publish(good);
    const r = await run("rollback", "--instance", gone);
    expect(r.code, r.text).toBe(0);
    expect(r.text).toMatch(/old reviews: +knowledge\/refunds \(human:ada\)/);
    expect(r.text, "a page nobody unnamed reviewed is not listed").not.toMatch(
      /old reviews:.*shipping/,
    );
    const applied = await run("rollback", "--instance", gone, "--apply", "--actor", "human:ops");
    expect(applied.code, applied.text).toBe(0);
    expect(applied.text).toContain("old reviews");
  });

  it.each([
    ["the older version held a note in it", false],
    ["both versions did, and the note was reworded", true],
  ])("knows a moved page by its text though %s", async (_, both) => {
    const staff = ["staff"];
    expect((await run("ingest", "--instance", record(good, "", staff), "--flip")).code).toBe(0);
    await publishedWithNote("knowledge/shipping");
    const body = "Shipping takes a week.";
    const moved = record(
      {
        "refunds.md": good["refunds.md"],
        "staff-shipping.md": `${doc("Shipping", body, staff)}<!-- ask zara -->\n`,
      },
      "",
      staff,
    );
    expect((await run("ingest", "--instance", moved, "--flip")).code).toBe(0);
    if (both) await publishedWithNote("knowledge/staff-shipping", "<!-- ask omar -->\n");
    const r = await run("rollback", "--instance", moved, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-widens");
  });

  it.each([
    ["withheld from a document that still has it", true],
    ["and taken out of every document in the same change", false],
  ])("refuses to publish a key made private since: %s", async (_, kept) => {
    const withKey = {
      ...good,
      "refunds.md": good["refunds.md"].replace("ksor:\n", "editors: [zara]\nksor:\n"),
    };
    expect((await run("ingest", "--instance", record(withKey), "--flip")).code).toBe(0);
    const root = join(work, `r${(n += 1)}`);
    writeRecord(root, {
      name: T,
      instance: instance(),
      docs: {
        ...(kept ? withKey : good),
        "shipping.md": doc("Shipping", "Shipping takes two weeks."),
      },
      buildId: `sha256:build-${n}`,
      policy: `${policyText([], [TAKEDOWN_ACTOR, "human:ops"])}private_keys: [editors]\n`,
    });
    const at = join(root, "instance.md");
    const published = await run("ingest", "--instance", at, "--flip");
    expect(published.code, published.text).toBe(0);
    const before = await active();
    const r = await run("rollback", "--instance", at, "--apply", "--actor", "human:ops");
    expect(r.code, r.text).toBe(1);
    expect(r.text).toContain("ksor-rollback-exposes");
    expect(r.text).toContain("knowledge/refunds");
    expect(r.text, "the value itself is not printed").not.toContain("zara");
    expect(await active()).toBe(before);
  });

  describe("reader history", () => {
    const seed = async (): Promise<void> => {
      await pool.query("DELETE FROM retrieval_log WHERE tenant_id = $1", [T]);
      for (const [action, days] of [
        ["content_served", 100],
        ["similarity_searched", 100],
        ["content_served", 5],
        ["generation_activated", 100],
        ["takedown_applied", 100],
      ] as const) {
        await pool.query(
          "INSERT INTO retrieval_log (tenant_id, corpus_id, generation, actor, action, detail, created_at)" +
            " VALUES ($1, $1, 1, 'reader', $2, '{}', now() - make_interval(days => $3))",
          [T, action, days],
        );
      }
    };
    const left = async (): Promise<string[]> =>
      (
        await pool.query("SELECT action FROM retrieval_log WHERE tenant_id = $1 ORDER BY 1", [T])
      ).rows.map((r) => String(r.action));

    it("is kept for ever unless the record says otherwise", async () => {
      await seed();
      expect((await run("gc", "--instance", record(good))).code).toBe(0);
      expect(await left()).toHaveLength(5);
    });

    it("expires after the days declared, and what was published or withdrawn never does", async () => {
      const kept = record(good, "budgets:\n  log_retention_days: 30\n");
      const dry = await run("gc", "--instance", kept, "--dry-run");
      expect(dry.code, dry.text).toBe(0);
      expect(await left(), "a dry run deletes nothing").toHaveLength(5);
      const r = await run("gc", "--instance", kept);
      expect(r.code, r.text).toBe(0);
      expect(r.text).toContain("deleted 2 reader history row(s)");
      expect(await left()).toEqual(["content_served", "generation_activated", "takedown_applied"]);
    });

    it("the DATABASE keeps those acts, whatever the statement asks for", async () => {
      await seed();
      await runIngest(pool, T, (c) =>
        c.query("DELETE FROM retrieval_log WHERE tenant_id = $1", [T]),
      );
      expect(await left()).toEqual(["generation_activated", "takedown_applied"]);
      await expect(
        runIngest(pool, T, (c) => c.query("SELECT actor FROM retrieval_log LIMIT 1")),
        "publishing still cannot read who asked",
      ).rejects.toThrow(/permission denied/);
    });

    it("on a 2.5 database the door still boots, and gc says what to run", async () => {
      await pool.query("REVOKE DELETE ON retrieval_log FROM sor_content_ingest");
      await pool.query("UPDATE schema_meta SET schema_version = '2.5'");
      try {
        await expect(assertSchemaCompatible(pool)).resolves.toBeUndefined();
        const r = await run(
          "gc",
          "--instance",
          record(good, "budgets:\n  log_retention_days: 30\n"),
        );
        expect(r.code, r.text).toBe(1);
        expect(r.text).toContain("ksor-log-retention-unavailable");
        expect(r.text).toContain("ksor schema");
      } finally {
        await pool.query("GRANT DELETE ON retrieval_log TO sor_content_ingest");
        await pool.query("UPDATE schema_meta SET schema_version = '2.6'");
      }
    });
  });
});
