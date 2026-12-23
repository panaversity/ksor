/**
 * `ksor.moved_from`, from a record on disk to what the server answers
 * (specs/ksor/moved-pages/spec.md).
 *
 * An old address leads to the page and is never a way round what the page may
 * not show. So the first block is the refusals, and what they are compared with
 * is an address that never existed: the two answers must be the same words.
 *
 * Every test has a record of its own (its own tenant), so none depends on what
 * another one published.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";

import { runContentCli } from "./commands.js";
import { contentPool } from "./db.js";
import { assertGovernanceServable } from "./governance-gate.js";
import { grantIngest } from "./grant.js";
import {
  instanceOf,
  profileDoc,
  writeIndexesAndLock,
  writeRecord,
} from "./ingest/fixtures/record-fixture.js";
import { keyRingFromEnv, mint } from "./lib/snapshot.js";
import { applySchema } from "./schema.js";
import { outlineDocuments, readDocument, type ServiceContext } from "./service.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const DB = `ksor_moved_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const DSN_ENV = "KSOR_MOVED_DSN";
const RING = keyRingFromEnv(undefined);
const DIGEST = createHash("sha256").update("moved").digest("hex");

const OLD = "knowledge/policies/refunds";
const NEW = "knowledge/money/refunds";
/** Beside `OLD`, so what differs is only that nothing was ever there. */
const NEVER = "knowledge/policies/never-was";
const TEXT = "Refunds take thirty days from the day the parcel comes back to us.";

const page = (spec: Partial<Parameters<typeof profileDoc>[0]> = {}): string =>
  profileDoc({ title: "Refunds", body: `# Refunds\n\n${TEXT}\n`, ...spec });
const moved = (spec: Partial<Parameters<typeof profileDoc>[0]> = {}, from = OLD): string =>
  page({
    ...spec,
    ksor: `  moved_from: [${from.slice("knowledge/".length)}]\n${spec.ksor ?? ""}`,
  });
const other = profileDoc({
  title: "Shipping",
  body: "# Shipping\n\nShipping takes a week, and longer at the end of the year.\n",
});

describe.runIf(adminDsn !== "")("a page that moved, served (db)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let work = "";
  let n = 0;

  beforeAll(async () => {
    const { Pool } = (await import("pg")).default;
    admin = new Pool({ connectionString: adminDsn });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(adminDsn);
    url.pathname = `/${DB}`;
    process.env[DSN_ENV] = url.toString();
    pool = contentPool(url.toString(), 4);
    await applySchema(pool, 1536);
    work = mkdtempSync(join(tmpdir(), "ksor-moved-"));
  }, 300_000);

  afterAll(async () => {
    delete process.env[DSN_ENV];
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (work !== "") rmSync(work, { recursive: true, force: true });
  });

  /** One record and its server. Each `write` is a new checkout of it. */
  async function world(): Promise<World> {
    const name = `moves-${(n += 1)}`;
    await grantIngest(pool, name);
    return new World(name);
  }

  class World {
    root = "";
    readonly name: string;
    constructor(name: string) {
      this.name = name;
    }

    write(docs: Record<string, string>, ledger?: string): void {
      this.root = join(work, `${this.name}-${randomBytes(3).toString("hex")}`);
      writeRecord(this.root, {
        name: this.name,
        audiences: ["staff"],
        docs: { "shipping.md": other, ...docs },
        buildId: `sha256:${randomBytes(4).toString("hex")}`,
        instance: `---\nformat: 2\nname: ${this.name}\ntitle: Moves\ndescription: The record whose pages move.\ndatabase:\n  dsn_env: ${DSN_ENV}\nembedding:\n  provider: fake\n---\n\nAnswer only from the record.\n`,
        ...(ledger === undefined ? {} : { ledger }),
      });
    }

    ledger(): string {
      return readFileSync(join(this.root, ".ksor", "takedowns.yaml"), "utf8");
    }

    async run(...args: string[]): Promise<{ code: number; text: string }> {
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
        const [verb, ...rest] = args;
        const code = await runContentCli([
          verb!,
          "--instance",
          join(this.root, "instance.md"),
          ...rest,
        ]);
        return { code, text: out.join("") };
      } finally {
        process.stdout.write = so;
        process.stderr.write = se;
      }
    }

    /** `ksor build`: a ledger that grew needs a new lock before it is published. */
    build(): void {
      writeIndexesAndLock(this.root, `sha256:${randomBytes(4).toString("hex")}`);
    }

    async publish(docs?: Record<string, string>, ledger?: string): Promise<void> {
      if (docs !== undefined) this.write(docs, ledger);
      const r = await this.run("ingest", "--flip");
      expect(r.code, r.text).toBe(0);
    }

    async takedown(...args: string[]): Promise<{ code: number; text: string }> {
      return this.run("takedown", "--actor", "human:ciso", "--reason", "withdrawn", ...args);
    }

    lift(entry: string): Promise<{ code: number; text: string }> {
      return this.run("takedown", "--actor", "human:ciso", "--revoke", entry);
    }

    /** Types the commands a message printed, with the placeholders filled in. */
    async type(text: string): Promise<string> {
      const printed = [...text.matchAll(/ksor takedown (--actor <who> [^\n`(]+)/g)];
      expect(printed.length, text).toBeGreaterThan(0);
      let said = "";
      for (const [, args] of printed) {
        const filled = args!.trim().replace("<who>", "human:ciso").replace("<why>", "legal");
        const r = await this.run("takedown", ...filled.split(/ +/));
        expect(r.code, `ksor takedown ${filled}\n${r.text}`).toBe(0);
        said += r.text;
      }
      return said;
    }

    commit(): void {
      const git = (...args: string[]): unknown =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
          cwd: this.root,
        });
      git("init", "-q");
      git("add", "-A");
      git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "as it is");
    }

    async active(): Promise<number> {
      const r = await pool.query("SELECT active_generation FROM corpora WHERE tenant_id = $1", [
        this.name,
      ]);
      return Number(r.rows[0]?.active_generation);
    }

    door(viewer: readonly string[] = ["public"]): ServiceContext {
      return {
        pool,
        instance: instanceOf(this.name, this.name),
        ring: RING,
        instanceDigest: DIGEST,
        embedQuery: () => Promise.reject(new Error("this suite never searches")),
        viewer,
      };
    }

    pin(generation: number, viewer: readonly string[] = ["public"]): string {
      return mint(
        RING,
        { corpusId: this.name, tenantId: this.name, instanceDigest: DIGEST, viewer },
        generation,
      ).token;
    }

    /** What a reader is told at `address`: the id it was served from, or the refusal's words. */
    async at(
      address: string,
      viewer: readonly string[] = ["public"],
      pin?: string,
    ): Promise<string> {
      try {
        const reply = await readDocument(
          this.door(viewer),
          address,
          pin === undefined ? {} : { snapshotToken: pin },
        );
        expect(reply.text.length).toBeGreaterThan(0);
        return reply.provenance.stable_id;
      } catch (error) {
        const said = `${(error as Error).name}: ${(error as Error).message}`;
        return said.replaceAll(address, "<address>");
      }
    }

    /** What `outline` answers for `address`: what is under it, or the refusal's words. */
    async under(address: string, door: ServiceContext = this.door()): Promise<string> {
      try {
        const { nodes } = await outlineDocuments(door, { node: address });
        return `${nodes.length} under it`;
      } catch (error) {
        const said = `${(error as Error).name}: ${(error as Error).message}`;
        return said.replaceAll(address, "<address>");
      }
    }

    /** The old address answers exactly as an address where nothing ever was. */
    async tellsNothing(viewer: readonly string[] = ["public"]): Promise<void> {
      const said = await this.at(OLD, viewer);
      expect(said).toContain("no document with slug");
      expect(said).toBe(await this.at(NEVER, viewer));
      const listed = await this.under(OLD, this.door(viewer));
      expect(listed).toContain("no node with slug");
      expect(listed).toBe(await this.under(NEVER, this.door(viewer)));
    }
  }

  const denial = (stableId: string, scope = "node"): string =>
    `- id: "2026-08-22T09:00:00Z-aaaaaa"\n  stable_id: "${stableId}"\n  scope: ${scope}\n` +
    `  expected: present\n  by: "human:ciso"\n  at: "2026-08-22T09:00:00Z"\n  reason: "withdrawn"\n`;

  /** The lift of {@link denial}. */
  const LIFT =
    `- id: "2026-08-22T10:00:00Z-aaaaaa"\n  revokes: "2026-08-22T09:00:00Z-aaaaaa"\n` +
    `  by: "human:ciso"\n  at: "2026-08-22T10:00:00Z"\n  reason: "rewritten"\n`;

  const entryOf = (text: string): string => /recorded as `([^`]+)`/.exec(text)?.[1] ?? "";
  const rewritten =
    "# Refunds\n\nEvery refund is now decided by a person, case by case, on the day.\n";

  describe("a page that may not be shown", () => {
    it.each([
      ["withdrawn", moved(), denial(NEW)],
      ["in a withdrawn folder", moved(), denial("knowledge/money#section", "subtree")],
      ["for staff only", moved({ audience: ["staff"] }), undefined],
      ["a draft", moved({ status: "draft" }), undefined],
      ["past its review date", moved({ extra: "stale_after: 2026-08-22T09:00:00Z" }), undefined],
      ["not in force yet", moved({ ksor: "  effective_from: 2099-01-01T00:00:00Z\n" }), undefined],
      [
        "deprecated",
        moved({
          status: "deprecated",
          ksor: "  deprecated: { by: human:ciso, at: 2026-08-22T09:00:00Z }\n",
        }),
        undefined,
      ],
    ])(
      "%s: its old address answers like one that never existed",
      async (_, text, ledger) => {
        const w = await world();
        await w.publish({ "policies/refunds.md": page() });
        expect(await w.at(OLD)).toBe(OLD);
        await w.publish({ "money/refunds.md": text }, ledger);
        await w.tellsNothing();
      },
      60_000,
    );

    it("below the server's trust floor: the same", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      expect(await w.at(OLD), "the control").toBe(NEW);
      const door = { ...w.door(), minTrustTier: 2 as const };
      await expect(readDocument(door, OLD)).rejects.toThrow(/no document with slug/);
      expect(await w.under(OLD, door)).toBe(await w.under(NEVER, door));
    });

    it("and staff, who may read it, are led to it", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved({ audience: ["staff"] }) });
      expect(await w.at(OLD, ["public", "staff"])).toBe(NEW);
      await w.tellsNothing();
    });

    // A withdrawal does not wait for the next publication, and the row names
    // the address the operator typed, which no document of this generation has.
    it.each([
      ["the old address", OLD, "node"],
      ["the folder it used to be in", "knowledge/policies#section", "subtree"],
    ])("a withdrawal of %s stops it at once", async (_, stableId, scope) => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      expect(await w.at(OLD)).toBe(NEW);
      await pool.query(
        "INSERT INTO takedown_denylist (tenant_id, corpus_id, stable_id, scope, reason) VALUES ($1, $1, $2, $3, 'test')",
        [w.name, stableId, scope],
      );
      await w.tellsNothing();
      expect(await w.at(NEW), "the page itself was not withdrawn").toBe(NEW);
      await pool.query("UPDATE takedown_denylist SET revoked_at = now() WHERE tenant_id = $1", [
        w.name,
      ]);
      expect(await w.at(OLD)).toBe(NEW);
    });

    it("a withdrawn folder whose name only STARTS the same is another folder", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      await pool.query(
        "INSERT INTO takedown_denylist (tenant_id, corpus_id, stable_id, scope, reason) VALUES ($1, $1, 'knowledge/pol#section', 'subtree', 'test')",
        [w.name],
      );
      expect(await w.at(OLD)).toBe(NEW);
    });
  });

  describe("a page that may be shown", () => {
    it("is read by its old address, and the reply names the new one", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": moved() });
      const reply = await readDocument(w.door(), OLD);
      expect(reply.text).toContain(TEXT);
      expect(reply.provenance).toMatchObject({ stable_id: NEW, generation: 2 });
      expect(reply.snapshot_status).toBe("unpinned");
      expect(await w.under(OLD), "outline takes what read takes").toBe(await w.under(NEW));
    });

    it("answers to its full old address only, so it never stands in for a live page", async () => {
      const w = await world();
      await w.publish({
        "money/repayments.md": moved(),
        "archive/policies/refunds.md": profileDoc({
          title: "Refunds in 2019",
          body: "# Refunds in 2019\n\nBack then a refund took ninety days, and it was paid by cheque.\n",
        }),
      });
      expect(await w.at("refunds")).toBe("knowledge/archive/policies/refunds");
      expect(await w.at("policies/refunds")).toBe("knowledge/archive/policies/refunds");
      expect(await w.at(OLD)).toBe("knowledge/money/repayments");
    });

    it("never takes the address of a document that is there", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": page() });
      // The checker refuses this record, so the row is written by hand.
      await pool.query(
        "INSERT INTO slug_aliases (tenant_id, generation, alias_slug, canonical_slug) VALUES ($1, 1, $2, 'knowledge/shipping')",
        [w.name, NEW],
      );
      expect(await w.at(NEW)).toBe(NEW);
    });

    // A search hit from just before the move carries a token for that version.
    it("serves the current page to a reader pinned to the version before the move", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": moved() });
      const reply = await readDocument(w.door(), OLD, { snapshotToken: w.pin(1) });
      expect(reply.provenance).toMatchObject({ stable_id: NEW, generation: 2 });
      expect(reply.snapshot_status, "it is not the version they asked for").toBe(
        "refreshed (moved)",
      );
    });

    it("stops as soon as a publication leaves the line out", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      expect(await w.at(OLD)).toBe(NEW);
      await w.publish({ "money/refunds.md": page() });
      expect(await w.active(), "the line alone earns a publication").toBe(2);
      await w.tellsNothing();
    });
  });

  // An older publication holds the page under its old address: the one still
  // being served when a move and a withdrawal arrive together, and the one a
  // rollback goes back to.
  describe("withdrawing the page covers the addresses it had", () => {
    it("before the move is published", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      w.write({ "money/refunds.md": moved() });
      const r = await w.takedown(NEW);
      expect(r.code, r.text).toBe(0);
      expect(await w.active()).toBe(1);
      await w.tellsNothing();
      await assertGovernanceServable(pool, w.door().instance);

      const entry = /recorded as `([^`]+)`/.exec(r.text)?.[1] ?? "";
      const lifted = await w.run("takedown", "--actor", "human:ciso", "--revoke", entry);
      expect(lifted.code, lifted.text).toBe(0);
      expect(lifted.text).toContain("the denial is lifted");
      expect(lifted.text).not.toContain("no agent is served it");
      expect(await w.at(OLD), "lifting the one entry lifts both").toBe(OLD);
    });

    it("in the version a rollback restores, whichever checkout withdrew it", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const before = w.root;
      await w.publish({ "money/refunds.md": moved() });
      const after = w.root;
      w.root = before;
      const stale = await w.takedown(NEW);
      expect(stale.code, "that checkout has no such page yet").toBe(1);
      expect(stale.text).toContain("run `git pull` first");
      const r = await w.takedown("--already-removed", NEW);
      expect(r.code, r.text).toBe(0);
      w.root = after;
      const back = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(back.code, back.text).toBe(0);
      expect(await w.active()).toBe(1);
      await w.tellsNothing();
    });

    it("until the withdrawal is lifted, even if the line is removed", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      w.write({ "money/refunds.md": moved() });
      expect((await w.takedown(NEW)).code).toBe(0);
      const ledger = w.ledger();
      w.write({ "money/refunds.md": page() }, ledger);
      expect((await w.run("takedown", "--apply")).code).toBe(0);
      await w.tellsNothing();
      const reused = other.replaceAll("Shipping", "Repairs");
      w.write({ "money/refunds.md": page(), "policies/refunds.md": reused }, ledger);
      const r = await w.run("ingest", "--flip");
      expect(r.code, r.text).toBe(0);
      expect(r.text, "and a new document given that address is told").toContain(
        "ksor-takedown-old-address: agents cannot read knowledge/policies/refunds; the website is not affected",
      );
    });

    it("with a folder, and not a page that left it for another", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved(), "money/fees.md": other });
      const r = await w.takedown("knowledge/money", "--scope", "subtree");
      expect(r.code, r.text).toBe(0);
      await w.tellsNothing();
      const rows = await pool.query(
        "SELECT stable_id, scope, expected, ledger_id = min(ledger_id) OVER () AS one FROM takedown_denylist WHERE tenant_id = $1 ORDER BY 1",
        [w.name],
      );
      expect(rows.rows).toEqual([
        { stable_id: "knowledge/money#section", scope: "subtree", expected: "present", one: true },
        { stable_id: OLD, scope: "node", expected: "removed", one: true },
      ]);
    });
  });

  // A lift is history the moment another entry withdraws the document, and a
  // ledger that ends in the lift may be all this checkout has.
  describe("a lift from before never puts back a document withdrawn since", () => {
    it("in a checkout without the new entry, whatever is run there", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      expect((await w.lift(entryOf((await w.takedown(OLD)).text))).code).toBe(0);
      expect(await w.at(OLD)).toBe(OLD);
      const main = w.ledger();
      const branch = entryOf((await w.takedown(OLD)).text);
      await w.tellsNothing();

      w.write({ "policies/refunds.md": page() }, main);
      const other = await w.takedown("knowledge/shipping");
      expect(other.text).toContain(`denied by ledger entry \`${branch}\``);
      await w.tellsNothing();
      w.build();
      await w.publish();
      expect(await w.active()).toBe(2);
      await w.tellsNothing();

      // The branch is lost: what the report prints has to work from here.
      const again = await w.takedown(OLD);
      expect(again.code, again.text).toBe(0);
      expect((await w.lift(entryOf(again.text))).code).toBe(0);
      expect(await w.at(OLD)).toBe(OLD);
    });

    it("at an old address of the document, once nothing in the record names it", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      expect((await w.lift(entryOf((await w.takedown(OLD)).text))).code).toBe(0);
      w.write({ "money/refunds.md": moved() }, w.ledger());
      const entry = entryOf((await w.takedown(NEW)).text);
      await w.tellsNothing();
      w.write({ "money/refunds.md": page() }, w.ledger());
      expect((await w.run("takedown", "--apply")).code).toBe(0);
      await w.tellsNothing();
      expect((await w.lift(entry)).code).toBe(0);
      expect(await w.at(OLD), "and its own lift still lifts it").toBe(OLD);
    });
  });

  describe("ksor takedown on an address a page has left", () => {
    it.each([
      ["the page", [OLD]],
      ["its folder", ["knowledge/policies", "--scope", "subtree"]],
    ])("refuses %s, writes nothing, and names where it is now", async (_, args) => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      const r = await w.takedown(...args);
      expect(r.code, r.text).toBe(1);
      expect(r.text).toMatch(/ksor-takedown-moved/);
      expect(r.text).toContain(`ksor takedown --actor <who> --reason <why> ${NEW}`);
      expect(existsSync(join(w.root, ".ksor", "takedowns.yaml"))).toBe(false);
      expect(await w.at(NEW)).toBe(NEW);
    });

    it("from a checkout older than the move: stops the old address and says what is still served", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const before = w.root;
      await w.publish({ "money/refunds.md": moved() });
      w.root = before;
      const r = await w.takedown(OLD);
      expect(r.code, r.text).toBe(0);
      await w.tellsNothing();
      expect(await w.at(NEW)).toBe(NEW);
      expect(r.text).toContain(`the document that was at ${OLD} is NOT withdrawn: it is at ${NEW}`);
      expect(r.text).not.toContain("no agent is served it");
    });

    it("says nothing about a move that was rolled back and reverted", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": moved() });
      expect((await w.run("rollback", "--apply", "--actor", "human:ciso")).code).toBe(0);
      w.write({ "policies/refunds.md": page() });
      const r = await w.takedown(OLD);
      expect(r.code, r.text).toBe(0);
      expect(r.text).toContain("no agent is served it from this request on");
      expect(r.text).not.toContain("NOT withdrawn");
      await w.tellsNothing();
    });

    // The folder is still there, so the withdrawal is right and is not refused.
    // It does not reach the page that left, and the next build stops on that.
    it.each([
      ["with a database", [], "a document that had left this address is not covered by it"],
      ["in the file only", ["--file-only"], "the entry is written and the row is not"],
    ])("withdrawing a folder one page has left says so, %s", async (_, flags, wrote) => {
      const w = await world();
      const fees = other.replaceAll("Shipping", "Fees");
      await w.publish({ "money/refunds.md": moved(), "policies/fees.md": fees });
      const r = await w.takedown("knowledge/policies", "--scope", "subtree", ...flags);
      expect(r.code, r.text).toBe(0);
      expect(r.text).toContain(wrote);
      expect(r.text).toContain(`the document that was at ${OLD} is NOT withdrawn: it is at ${NEW}`);
      expect(r.text).toContain("ksor-moved-from-denied");
      expect(r.text).not.toContain("no agent is served it");
      const next = await w.takedown("knowledge/shipping", ...flags);
      expect(next.text, "said once, by the act it is about").not.toContain(OLD);
      expect((await w.takedown(NEW, ...flags)).text).not.toContain("NOT withdrawn");
    });
  });

  // Nobody declared these moves, so what is published and what is in the checkout
  // are two pages to every rule. The person withdrawing the text has to be told.
  describe("ksor takedown says when agents are still served the text", () => {
    it("from a checkout newer than what is published, with a command that ends it", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      w.commit();
      renameSync(join(w.root, "knowledge", "policies"), join(w.root, "knowledge", "money"));
      const r = await w.takedown(NEW);
      expect(r.code, r.text).toBe(0);
      expect(await w.at(OLD)).toBe(OLD);
      expect(r.text).toContain(`agents are still served the same text, at ${OLD}`);
      expect(r.text).not.toContain("no agent is served it");
      const then = await w.type(r.text);
      expect(then).toContain("no agent is served it from this request on");
      expect(then, "it was withdrawn by the first command").not.toContain("does NOT withdraw");
      await w.tellsNothing();
    });

    it("from a checkout older than what is published, and what the build will ask for", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const before = w.root;
      await w.publish({ "money/refunds.md": page() });
      w.root = before;
      const r = await w.takedown(OLD);
      expect(r.code, r.text).toBe(0);
      expect(r.text).toContain(`agents are still served the same text, at ${NEW}`);
      expect(r.text, "the page is not in this checkout").toContain("run `git pull` first");
      expect(r.text).toContain(`--removed ${entryOf(r.text)}`);
      w.write({ "money/refunds.md": page() }, w.ledger());
      await w.type(r.text);
      expect(await w.at(NEW)).toContain("no document with slug");
      w.build();
      await w.publish();
    });

    it("claims nothing when the text was changed as well", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      w.write({ "money/refunds.md": page({ body: rewritten }) });
      const r = await w.takedown(NEW);
      expect(r.text).toContain("changes nothing agents are served today");
      expect(r.text).toContain("provenance.stable_id");
      expect(r.text).not.toContain("no agent is served it");
    });
  });

  // The line names the first address and nobody added the second one.
  // Two entries for one address: its own, lifted long ago, and the one of the
  // page that was there. A version from between the two lifts has the withdrawn
  // text, and another page has the address by now.
  it("a version from before the last lift never gives back the text at an old address", async () => {
    const w = await world();
    await w.publish({ "policies/refunds.md": page() }, denial(OLD) + LIFT);
    w.write({ "money/refunds.md": moved() }, denial(OLD) + LIFT);
    const entry = entryOf((await w.takedown(NEW)).text);
    w.write(
      { "money/refunds.md": page({ body: rewritten }), "policies/refunds.md": other },
      w.ledger(),
    );
    expect((await w.lift(entry)).code).toBe(0);
    w.build();
    await w.publish();
    const got = await readDocument(w.door(), OLD, { snapshotToken: w.pin(1) });
    expect(got.text).not.toContain(TEXT);
    expect(got.snapshot_status).toBe("refreshed (not in that version)");
  });

  describe("a page moved twice, its middle address forgotten", () => {
    const LAST = "knowledge/finance/refunds";

    it("is withdrawn at the middle address too, and a lift lifts that", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      w.write({ "finance/refunds.md": moved({ body: rewritten }) });
      const r = await w.takedown(LAST);
      expect(r.text).toContain("no agent is served it from this request on");
      expect(await w.at(NEW)).toContain("no document with slug");
      await w.tellsNothing();
      expect((await w.lift(entryOf(r.text))).code).toBe(0);
      expect(await w.at(NEW)).toBe(NEW);
    });

    it("but a page that stays is not taken for it", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      w.write({ "finance/refunds.md": moved({ body: rewritten }), "money/refunds.md": page() });
      expect((await w.takedown(LAST)).code).toBe(0);
      expect(await w.at(NEW)).toBe(NEW);
    });

    it.each([
      ["given to staff only", ["staff"], false, undefined],
      ["withdrawn", ["public"], true, undefined],
      ["withdrawn there, and lifted for another text", ["public"], false, denial(LAST) + LIFT],
    ])("does not come back in a rollback when it was %s", async (_, audience, withdraw, ledger) => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      await w.publish({ "finance/refunds.md": moved({ audience, body: rewritten }) }, ledger);
      if (withdraw) expect((await w.takedown(LAST)).code).toBe(0);
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain(ledger === undefined ? `${NEW} (now ${LAST})` : NEW);
      expect(await w.active()).toBe(2);
      if (withdraw) return;
      await w.type(r.text);
      const again = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(again.code, again.text).toBe(0);
      expect(await w.at(NEW, ["public", "staff"])).toContain("no document with slug");
    });

    // Another page has the middle address now, so the address says nothing.
    it.each([
      ["given to staff only", ["staff"], undefined],
      ["withdrawn there, and lifted for another text", ["public"], denial(LAST) + LIFT],
      [
        "withdrawn with its folder, and lifted for another text",
        ["public"],
        denial("knowledge/finance#section", "subtree") + LIFT,
      ],
    ])("is not read back with a version token when it was %s", async (_, audience, ledger) => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      await w.publish(
        { "finance/refunds.md": moved({ audience, body: rewritten }), "money/refunds.md": other },
        ledger,
      );
      const got = await readDocument(w.door(), NEW, { snapshotToken: w.pin(1) });
      expect(got.text).not.toContain(TEXT);
      expect(got.snapshot_status).toBe("refreshed (not in that version)");
    });

    it("is still read with a version token when nothing was taken from it", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      await w.publish({
        "finance/refunds.md": moved({ body: rewritten }),
        "money/refunds.md": other,
      });
      const got = await readDocument(w.door(), NEW, { snapshotToken: w.pin(1) });
      expect(got.text).toContain(TEXT);
      expect(got.snapshot_status).toBe("pinned");
    });
  });

  it("a lift says when another entry still stops the build", async () => {
    const w = await world();
    await w.publish({ "policies/refunds.md": page() });
    const first = entryOf((await w.takedown(OLD)).text);
    w.write({ "money/refunds.md": moved() }, w.ledger());
    const second = entryOf((await w.takedown(NEW)).text);
    const r = await w.lift(second);
    expect(r.code, r.text).toBe(0);
    expect(r.text).toContain("ksor-moved-from-denied");
    expect(r.text).toContain(`ksor takedown --actor <who> --revoke ${first}`);
    expect(await w.type(r.text)).not.toContain("ksor-moved-from-denied");
  });

  it("a lift of the entry for the old address says that the page stays withdrawn", async () => {
    const w = await world();
    await w.publish({ "policies/refunds.md": page() });
    const first = entryOf((await w.takedown(OLD)).text);
    w.write({ "money/refunds.md": moved() }, w.ledger());
    expect((await w.takedown(NEW)).code).toBe(0);
    const r = await w.lift(first);
    expect(r.text).toContain("another entry still withdraws it");
    await w.tellsNothing();
  });

  it("--removed says when the file is still there, because the build will stop on it", async () => {
    const w = await world();
    await w.publish({ "policies/refunds.md": page() });
    const entry = entryOf((await w.takedown(OLD)).text);
    const r = await w.run("takedown", "--actor", "human:ciso", "--removed", entry);
    expect(r.code, r.text).toBe(0);
    expect(r.text).toContain(`${OLD} is still in this checkout`);
    expect(r.text).toContain("ksor-takedown-readded");
  });

  describe("a rollback", () => {
    it("does not bring back a withdrawn text whose replacement was the reason for the lift", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const entry = entryOf((await w.takedown(OLD)).text);
      await w.publish({ "policies/refunds.md": page({ body: rewritten }) }, w.ledger());
      expect((await w.lift(entry)).code).toBe(0);
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("ksor-rollback-widens");
      expect(r.text).toContain(`the withdrawal of ${OLD} was lifted`);
      expect(await w.active()).toBe(2);
      await w.type(r.text);
      expect((await w.run("rollback", "--apply", "--actor", "human:ciso")).code).toBe(0);
      await w.tellsNothing();
    });

    // A lift is dated when it is written. A version may go out before the pull
    // request that holds it is merged, and that one still has the withdrawn text.
    it("nor when the lift was written before that version went out", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() }, denial(OLD));
      await w.publish({ "policies/refunds.md": page({ body: rewritten }) }, denial(OLD) + LIFT);
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("ksor-rollback-widens");
      expect(r.text).toContain(`the withdrawal of ${OLD} was lifted`);
      expect(await w.active()).toBe(2);
    });

    // The older version has the withdrawn text at the address the page had then.
    it.each([
      ["and is lifted before it goes out", undefined],
      ["though that address had a withdrawal of its own", denial(OLD) + LIFT],
    ])("nor when the page is withdrawn where it moved to, %s", async (_, earlier) => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() }, earlier);
      w.write({ "money/refunds.md": moved() }, earlier);
      const entry = entryOf((await w.takedown(NEW)).text);
      w.write({ "money/refunds.md": moved({ body: rewritten }) }, w.ledger());
      expect((await w.lift(entry)).code).toBe(0);
      w.build();
      await w.publish();
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("ksor-rollback-widens");
      expect(await w.active()).toBe(2);
      await w.type(r.text);
      const again = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(again.code, again.text).toBe(0);
      await w.tellsNothing();
    });

    it("allows one when the lift was for the text itself", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const entry = entryOf((await w.takedown(OLD)).text);
      expect((await w.lift(entry)).code).toBe(0);
      await w.publish({ "policies/refunds.md": page(), "fees.md": other }, w.ledger());
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(0);
      expect(await w.at(OLD)).toBe(OLD);
    });

    it("restores the older version's old addresses with it", async () => {
      const w = await world();
      await w.publish({ "money/refunds.md": moved() });
      await w.publish({ "cash/refunds.md": moved({}, NEW) });
      expect(await w.at(NEW)).toBe("knowledge/cash/refunds");
      await w.tellsNothing();
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(0);
      expect(await w.at(OLD)).toBe(NEW);
      expect(await w.at(NEW)).toBe(NEW);
    });

    it.each([
      ["was deleted", {}, `--already-removed ${OLD}`],
      ["has moved", { "money/refunds.md": moved({ audience: ["staff"] }) }, NEW],
    ])(
      "prints a command that works when the page %s in this checkout since",
      async (_what, files, args) => {
        const w = await world();
        await w.publish({ "policies/refunds.md": page() });
        await w.publish({ "policies/refunds.md": page({ audience: ["staff"] }) });
        w.commit();
        const { root } = w;
        w.write(files);
        for (const dir of ["knowledge", ".ksor"]) {
          rmSync(join(root, dir), { recursive: true });
          renameSync(join(w.root, dir), join(root, dir));
        }
        w.root = root;
        const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
        expect(r.code, r.text).toBe(1);
        expect(r.text).toContain(`ksor takedown --actor <who> --reason <why> ${args}\n`);
        await w.type(r.text);
        const again = await w.run("rollback", "--apply", "--actor", "human:ciso");
        expect(again.code, again.text).toBe(0);
        await w.tellsNothing(["public", "staff"]);
      },
    );

    it("follows moved_from: refuses a page moved, rewritten and given to staff only", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": moved({ audience: ["staff"], body: rewritten }) });
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("ksor-rollback-widens");
      expect(r.text).toContain(`${OLD} (now ${NEW})`);
      expect(r.text).toContain(`ksor takedown --actor <who> --reason <why> ${NEW}`);
      expect(await w.active()).toBe(2);
      expect((await w.takedown(NEW)).code, "the fix it prints").toBe(0);
      const again = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(again.code, again.text).toBe(0);
      await w.tellsNothing(["public", "staff"]);
    });

    it("allows one that every reader of the older version may still read", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": moved({ body: rewritten }) });
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(0);
      expect(await w.at(OLD)).toBe(OLD);
    });

    // A folder is withdrawn with every page in it, and one of them saying where
    // it was does not answer for the rest: the older version may hold another
    // of them at an address nobody wrote down.
    it("refuses when a withdrawn folder holds a page nobody can follow back", async () => {
      const w = await world();
      const FEES = "knowledge/policies/fees";
      await w.publish({ "policies/refunds.md": page(), "policies/fees.md": other });
      await w.publish({ "money/refunds.md": moved(), "money/fees.md": page({ body: rewritten }) });
      expect((await w.takedown("knowledge/money", "--scope", "subtree")).code).toBe(0);
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain("match no document in generation 1");
      expect(await w.active()).toBe(2);
      expect(await w.at(FEES)).toContain("no document with slug");
    });

    it("says what to do about a withdrawn page the older version never had", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      const record = { "policies/refunds.md": page(), "hr/bands.md": page({ body: rewritten }) };
      await w.publish(record);
      const entry = entryOf((await w.takedown("knowledge/hr/bands")).text);
      const back = ["rollback", "--apply", "--actor", "human:ciso"] as const;
      const refused = await w.run(...back);
      expect(refused.code, refused.text).toBe(1);
      expect(refused.text).toContain("published after that generation");
      expect(refused.text).not.toContain("renamed");

      const { "hr/bands.md": _, ...without } = record;
      w.write(without, w.ledger());
      const said = await w.run("takedown", "--actor", "human:ciso", "--removed", entry);
      expect(said.code, said.text).toBe(0);
      const r = await w.run(...back);
      expect(r.code, r.text).toBe(0);
      expect(await w.active()).toBe(1);
      expect(await w.at("knowledge/hr/bands")).toContain("no document with slug");
      w.build();
      await w.publish();
    });

    it("refuses a page given fewer readers, when another page has its old address now", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({
        "money/refunds.md": page({ audience: ["staff"] }),
        "policies/refunds.md": page({ body: rewritten }),
      });
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain(`${OLD} (now ${NEW})`);
      expect(r.text, "it would withdraw the page that is there now").not.toContain("ksor takedown");
      expect(await w.active()).toBe(2);
    });

    it("allows it when a page for fewer readers had the same few words all along", async () => {
      const w = await world();
      const soon = "This page is not written yet, and it will be here before long.";
      const pay = page({ title: "Pay", body: soon, audience: ["staff"] });
      await w.publish({ "policies/refunds.md": page({ body: soon }), "policies/pay.md": pay });
      await w.publish({ "policies/refunds.md": page(), "policies/pay.md": pay });
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(0);
      expect(await w.active()).toBe(1);
    });

    it("refuses a withdrawn page whose move nobody declared", async () => {
      const w = await world();
      await w.publish({ "policies/refunds.md": page() });
      await w.publish({ "money/refunds.md": page() });
      expect((await w.takedown(NEW)).code).toBe(0);
      const r = await w.run("rollback", "--apply", "--actor", "human:ciso");
      expect(r.code, r.text).toBe(1);
      expect(r.text).toContain(`${OLD} (now ${NEW})`);
      expect(r.text, "withdrawing it twice would not help").not.toContain("ksor takedown");
      expect(await w.active()).toBe(2);
      await w.tellsNothing();
    });
  });
});
