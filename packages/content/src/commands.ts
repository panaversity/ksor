/**
 * `ksor-content` — the content kernel's write-plane CLI: a THIN caller of
 * library functions (renderSchema/applySchema, buildGeneration, runGc); no
 * behavior lives here. Adapted from the oracle's sor-content-ingest /
 * sor-content-gc / sor-content-schema argparse shells (sor-agentfactory @
 * b554f91, sor_content/ingest/cli.py + gc.py) with ksor's exit-code contract:
 * 1 refused · 3 environment (the oracle used 2 for "cannot run"; ksor re-maps,
 * never copies). process.exitCode, never process.exit — stdout always flushes.
 *
 * Env: the DSN env var NAMED BY instance.md (database.dsn_env), GEMINI_API_KEY
 * (only when the instance's provider needs a key), KSOR_MAX_SHRINK /
 * KSOR_ALLOW_SHRINK (oracle names: SOR_MAX_SHRINK / SOR_ALLOW_SHRINK; flip
 * guard only).
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import pg from "pg";

import { connectionProblem, databaseIn, dsnProblem } from "@panaversity/ksor-postgres";

import { contentPool, ContentStoreError, INGEST_ROLE, runAuditRead, runIngest } from "./db.js";
import { assertGovernanceServable } from "./governance-gate.js";
import {
  parseInstance,
  InstanceParseError,
  NoDatabaseDeclared,
  type ContentInstance,
} from "./instance.js";
import {
  applySchema,
  assertVectorSettings,
  renderSchema,
  schemaCompatibleFrom,
  schemaVersion,
  SchemaStateError,
} from "./schema.js";
import { compareSchemaVersion, runMigrations } from "./migrate.js";
import { grantIngest, revokeIngest } from "./grant.js";
import {
  ledgerActs,
  ledgerDenials,
  listTakedowns,
  type LedgerRow,
  type TakedownRow,
} from "./takedown-ops.js";
import {
  applyLedger,
  elsewhereLines,
  leftElsewhere,
  unmergedLines,
  type Elsewhere,
  type LedgerApplyReport,
  type Moves,
} from "./ingest/ledger-apply.js";
import {
  stillServed,
  remedyText,
  stillServedLines,
  withdrawFrom,
  type Remedy,
  type StillServed,
} from "./ingest/still-served.js";
import { withdrawnElsewhere, withdrawnLines } from "./withdrawn-text.js";
import {
  denies,
  inForce,
  mintLedgerId,
  parseLedger,
  type Denial,
  type Expected,
  type Ledger,
  type LedgerEntry,
  type LedgerResult,
} from "./record/ledger.js";
import { LedgerLocked, withLedgerLock, writeLedgerEntry } from "./ledger-file.js";
import { treeShapeOf } from "./record/check.js";
import { loadRecord, resolveInstanceDir, type LoadedRecord } from "./record/load.js";
import { movesIn } from "./record/moved.js";
import { conceptIdOf } from "./record/profile.js";
import type { Refusal } from "./record/refusal.js";
import { parsePolicy, type Policy } from "./record/policy.js";
import {
  authorizeActor,
  buildAhead,
  checkActorNamed,
  checkNotLifted,
  decideExpected,
  decideRowStep,
  planTakedown,
  writesLedger,
  type VerbRefusal,
} from "./takedown-verb.js";
import {
  buildShippedProvider,
  MissingProviderKeyError,
  providerKeyEnv,
} from "./lib/providers/registry.js";
import { ProviderKeyRejectedError, type EmbeddingProvider } from "./lib/embedding.js";
import { howToSet, projectScript, provisionStep, some } from "./lib/next-command.js";
import { ManifestError } from "./ingest/manifest.js";
import { buildGeneration, publish, RecordRefused, type BuildReport } from "./ingest/build.js";
import { checkEmbeddingSpace } from "./lib/space.js";
import { parseQueriesFile, runCalibration } from "./calibrate/run.js";
import { quotaRemedy } from "./calibrate/quota.js";
import {
  DRIFT_LIMIT,
  DRIFT_SQL,
  driftReport,
  renderDrift,
  type DriftSample,
} from "./calibrate/drift.js";
import { GATE_PREDICATE_DIGEST } from "./lib/search.js";
import { widestViewer } from "./lib/policy-row.js";
import { calibrationText } from "./calibrate/overlap.js";
import { detectSourceCommit, provenanceGap, provenanceNotice } from "./lib/provenance.js";
import { GeminiTextGenerator } from "./lib/providers/gemini.js";
import { expireReaderLog } from "./ingest/expire-log.js";
import { runGc } from "./ingest/gc.js";
import { awaitingPublish } from "./ingest/kept-back.js";
import {
  applyRollback,
  assertRollbackAllowed,
  checkRollbackActor,
  planRollback,
} from "./ingest/rollback.js";
import { isIndividualActor } from "./record/actor.js";

const REFUSED = 1;
const ENVIRONMENT = 3;

const USAGE = `ksor — the KSoR content kernel's write plane

Usage:
  ksor schema (--dim N | --instance PATH) [--apply]
      Print the rendered DDL for the embedding dimension to stdout.
      --instance reads the dimension from instance.md; --apply (with
      --instance) provisions the instance's database, or migrates an
      existing one forward through schema/migrations/.
  ksor ingest --instance PATH [--flip] [--republish] [--source-commit SHA]
      Build one generation from the record beside instance.md: run the record
      checker, require a fresh build.lock.json, apply the takedown ledger, then
      structure atomically, embed resumably, finalize behind the ready gate.
      --flip activates it (never implicit). The source commit is read from git
      when the tree is in a repository; --source-commit overrides it.
  ksor calibrate --instance PATH [--queries-file PATH] [--ooc-file PATH]
                 [--generation N] [--per-node N] [--min-chars N]
  ksor calibrate --instance PATH --check [--days N]
      Measure the abstention floor for this corpus and report it. A
      measurement that does not separate in-corpus from out-of-corpus prints
      the diagnosis and NO floor: there is no safe number to paste.
      --check reads the record's OWN logged searches instead and reports how
      the declared floor is holding against them — no provider key, no
      embedding call, no LLM. A monitor, never a gate: it says what to
      re-measure, and a verdict always exits 0 — the environment exits 3, as
      for every verb.
  ksor grant --instance PATH [--revoke]
      Authorize ingest for the instance's tenant (the row row-level security
      requires), or withdraw it. Idempotent; reports the state it established.
  ksor takedown --actor ACTOR [--instance PATH] [--scope node|subtree]
                --reason TEXT [--file-only] [--already-removed] <stable-id>
                --actor ACTOR (--revoke ENTRY-ID | --removed ENTRY-ID) [--reason TEXT]
                --apply | --list | --ledger        (read or replay; no --actor)
      Withdraw a document from EVERY surface, ledger first: the act is appended
      to .ksor/takedowns.yaml — committed, append-only, read by the site — and
      then, when the record declares a database and its DSN is present, written
      as the denylist row the door reads. A record with no database gets
      takedown through the ledger alone. <stable-id> is the document's path
      without .md: knowledge/policies/refunds. An id that names nothing in the
      record is refused and nothing is written; --already-removed says that the
      file was deleted earlier and must stay withdrawn. --scope subtree denies
      a directory and every descendant; --file-only records the entry without
      the row;
      --revoke lifts a denial by naming its entry id (never by deleting a line)
      and --removed records that a denied document was deleted; --apply writes
      every unapplied entry's row under its own recorded actor. --list shows
      what is denied, --ledger the recorded governance acts.
      --actor names WHO is performing the act and is REQUIRED to write the
      ledger: the entry is the evidence that a person withdrew this document, a
      name guessed from the shell attributes nothing, and the policy's
      takedown_authorities must name it.
  ksor gc --instance PATH [--dry-run]
      Reap generations the §5 algebra allows (never active/rollback, 40-min
      token grace, ≥2 complete generations remain). When instance.md declares
      budgets.log_retention_days, also delete reader history older than that:
      searches and reads only, never what was published or who withdrew what.
  ksor rollback --instance PATH [--apply --actor ACTOR]
      Serve the previous generation again. Without --apply it prints what
      readers would gain and lose, and changes nothing. ACTOR is somebody
      .ksor/governance.yaml lets withdraw, or approve, any page. Takedowns stay
      in force. The record that was rolled back is held: ingest refuses to publish
      it again unchanged, until it is edited or --republish says to.

--instance PATH is an instance.md, or a directory at or below the record
root: --instance . works from anywhere inside it.

Exit codes: 0 ok · 1 refused · 3 environment
`;

/**
 * The USAGE block for ONE verb — the lines from its `ksor <verb>` heading up to
 * the next one. Sliced from the same string the full usage prints, so a flag
 * cannot be documented in one place and missing from the other.
 */
export function usageFor(command: string): string {
  const lines = USAGE.split("\n");
  // A verb's block starts at its own `  ksor <verb>` heading and runs to the
  // NEXT such heading — including any continuation of the usage line itself,
  // which the previous slice cut off, so `ingest --help` printed no
  // description and `calibrate --help` printed ingest's (round-3 review).
  const isHeading = (l: string): boolean => /^ {2}ksor \S/.test(l);
  // The verb a heading names, WHOLE, and a heading of the SAME verb is a second
  // invocation form rather than the end of the block. Whole because `--help` is
  // answered before the verb is known, so `ksor g --help` reaches this with a
  // verb that does not exist: matching by prefix printed `grant`'s block for it
  // under exit 0 — the binary documenting a verb it refuses to run — where the
  // whole usage is the honest answer. (The comment here previously said `gc`
  // must not match `grant` by prefix, which no prefix rule could produce, and
  // the test that guarded it was green against the code it replaced — review
  // finding 3.) `calibrate` has two — the measuring form and
  // `--check` — with its description under the second, and stopping at any
  // heading printed the first form's flags and not one sentence about what the
  // verb does; the paragraph was reachable only by getting the arguments wrong
  // (found on a live walk, 2026-09-02).
  const verbOf = (l: string): string | undefined => l.trimStart().split(/\s+/)[1];
  const start = lines.findIndex((l) => isHeading(l) && verbOf(l) === command);
  if (start === -1) return USAGE;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => isHeading(l) && verbOf(l) !== command);
  // Trim trailing blank lines, then add exactly ONE newline. The previous form
  // only fired when trailing whitespace already existed, so every verb except
  // `gc` printed with no final newline and the shell prompt landed mid-line —
  // and `gc` alone also carried the "Exit codes" footer, because it is the last
  // block (round-9 review of PR 43).
  return `${[lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join("\n").replace(/\s+$/, "")}\n`;
}

function fail(code: number, message: string): number {
  process.stderr.write(message.endsWith("\n") ? message : message + "\n");
  return code;
}

/**
 * A REFUSAL (exit 1), with the machine-readable slug alone on the first stderr
 * line — the contract `packages/ksor/docs/index.md` states and `ksor build`
 * already kept. The write-plane verbs kept it nowhere: `ksor schema` printed a
 * sentence and `ksor ingest` printed `<slug>: <path>` on the same line, so an
 * agent reading `stderr.split("\n")[0]` got a different shape per verb, or
 * nothing at all (first-hour walkthrough, 2026-08-26).
 *
 * The vocabulary is deliberately small, because a slug is only worth having if
 * a caller can branch on it: `bad-args` when the invocation is wrong (the same
 * slug `ksor build` uses), `unknown-verb` for a word that is not a verb, the
 * RECORD's own slug when a record file refused, and one name per act that
 * refuses on its own terms.
 */
function refuse(slug: string, message: string): number {
  return fail(REFUSED, `error: ${slug}\n${message}`);
}

/**
 * `--instance` accepts what `ksor build` accepts: an instance.md, or a
 * DIRECTORY at or below the record root.
 *
 * The write-plane verbs used to hand the argument straight to a file read, so
 * `--instance .` — the obvious thing to type, and what `build --help` documents
 * for the same flag name — died with a raw `EISDIR: illegal operation on a
 * directory, read`: no rule, no reason, no fix (found on a live walk,
 * 2026-08-25). One flag now means one thing across the CLI.
 *
 * A path that is not a directory, or a directory with no instance.md above it,
 * is returned UNCHANGED on purpose: inventing a refusal here would compete with
 * the reader's own message about the same problem, and one clear error beats
 * two.
 */
export function instancePathOf(path: string): string {
  try {
    if (!statSync(path).isDirectory()) return path;
  } catch {
    return path; // does not exist — let the reader say so
  }
  const root = resolveInstanceDir(path);
  return root === null ? path : join(root, "instance.md");
}

/** Resolve the instance, or explain exactly which file refused and why. */
function loadInstance(rawPath: string | undefined): ContentInstance | number {
  if (rawPath === undefined) {
    return refuse(
      "bad-args",
      "--instance PATH is required (the instance.md that names this corpus)",
    );
  }
  const path = instancePathOf(rawPath);
  try {
    return parseInstance(path);
  } catch (exc) {
    // The RECORD's own slug, carried on the error rather than spelled inside
    // its message, so this line is the same one `ksor build` prints.
    if (exc instanceof InstanceParseError) return refuse(exc.slug, `${path}: ${exc.message}`);
    if (isFsError(exc)) {
      return fail(ENVIRONMENT, `cannot read ${path}: ${(exc as Error).message}`);
    }
    throw exc;
  }
}

/** The DSN comes only from the env var the instance NAMES — never a flag, never a file. */
function resolveDsn(instance: ContentInstance): string | number {
  const dsn = process.env[instance.dsnEnv] ?? "";
  if (dsn === "") {
    return fail(
      ENVIRONMENT,
      `error: ksor-dsn-missing\n` +
        `${instance.dsnEnv} is unset (named by instance.md)\n` +
        `  fix: ${howToSet(instance.dsnEnv, "postgresql://...")}`,
    );
  }
  const problem = dsnProblem(dsn);
  if (problem !== null) {
    return fail(ENVIRONMENT, `error: ksor-dsn-invalid\n${instance.dsnEnv}: ${problem}`);
  }
  const file = inDotEnv(instance.dsnEnv);
  if (file !== "" && file !== dsn) {
    process.stderr.write(
      `note: ${instance.dsnEnv} is set in this shell, and that is used instead of the other value in .env\n`,
    );
  }
  return dsn;
}

/** A path as one word of a command line: in quotes when a shell would read more into it. */
function asTyped(path: string): string {
  return /^[\w./:@+-]+$/.test(path) ? path : `"${path}"`;
}

/** What the project's `.env` gives a variable, or "". */
function inDotEnv(name: string): string {
  try {
    return parseEnv(readFileSync(join(process.cwd(), ".env"), "utf8"))[name] ?? "";
  } catch {
    return "";
  }
}

/**
 * The database a command has just used, in words. In CI only the variable: the
 * log of a public repository is public, and an address is part of the secret.
 */
function databaseUsed(dsn: string, instance: ContentInstance): string {
  const database = (process.env["CI"] ?? "") === "" ? databaseIn(dsn) : null;
  return database === null
    ? `database named by ${instance.dsnEnv}`
    : `database ${database}, named by ${instance.dsnEnv}`;
}

/** The ingest composition root's provider step (oracle cli.py:58-74). */
function composeProvider(instance: ContentInstance): EmbeddingProvider | number {
  try {
    return buildShippedProvider(instance.embeddingProvider, {
      // ASKED of the registry, not spelled here. `GEMINI_API_KEY` was written
      // into this root and two others, so a second provider could not obtain a
      // key even though the registry would build it — a seam that is
      // vendor-neutral in shape, re-bound to one vendor by its wiring (#25).
      // A set-but-empty variable is no key.
      apiKey: process.env[providerKeyEnv(instance.embeddingProvider) ?? ""] || null,
      modelId: instance.embeddingModel,
      dim: instance.embeddingDim,
    });
  } catch (exc) {
    // The registry's refusal, verbatim, so the door and the write plane say the
    // same sentence — and its SLUG first, because exit 3 is an exit code and
    // not a name: this printed the sentence alone while every exit-1 refusal
    // opened with `error: <slug>` (product principle 4; found live, 2026-09-02).
    if (exc instanceof MissingProviderKeyError) {
      return fail(ENVIRONMENT, `error: ${exc.slug}\n${exc.message}`);
    }
    return refuse(
      "ksor-instance-format",
      `instance embedding.provider: ${exc instanceof Error ? exc.message : String(exc)}`,
    );
  }
}

/**
 * Provenance moved to `lib/provenance.ts` when `ksor build` started reading the
 * same sentences; re-exported so nothing that already asks this module has to
 * learn a second import path.
 */
export {
  detectSourceCommit,
  dirtyNotice,
  PROVENANCE_GAPS,
  provenanceGap,
  provenanceNotice,
  type ProvenanceGap,
} from "./lib/provenance.js";

function isFsError(exc: unknown): boolean {
  return exc instanceof Error && typeof (exc as { code?: unknown }).code === "string";
}

/** Failures past the explicit branches: refusals are data problems; codes mean the world broke. */
function classifyFailure(exc: unknown): number {
  if (exc instanceof InstanceParseError || exc instanceof ManifestError) return REFUSED;
  // A pg SQL error (a 23514 CHECK, a 23505 unique violation during ingest) is a
  // DATA problem the operator fixes in the corpus — REFUSED (exit 1), not
  // ENVIRONMENT. Its SQLSTATE `code` is a string, which isFsError below would
  // otherwise mis-read as an OS/fs failure (review 2026-08-19). Checked before
  // isFsError; a genuine connection failure is not a DatabaseError.
  if (exc instanceof pg.DatabaseError) return REFUSED;
  // An argument the parser does not know is a REFUSAL — the operator mistyped
  // a flag. Node's parseArgs raises ERR_PARSE_ARGS_* with a string `code`,
  // which isFsError below duck-types as an OS failure, so `--knowledg` exited
  // 3 ("the environment cannot run ksor") for a typo (review 2026-08-20).
  // Checked BEFORE isFsError for exactly that reason.
  if (isArgParseError(exc)) return REFUSED;
  // A REACHABLE database whose recorded state is wrong is a data problem the
  // operator fixes — REFUSED, like every other data problem above. Only a
  // genuine store outage is ENVIRONMENT.
  if (exc instanceof SchemaStateError) return REFUSED;
  if (exc instanceof ContentStoreError || isFsError(exc)) return ENVIRONMENT;
  return REFUSED;
}

/** Node's parseArgs failures: ERR_PARSE_ARGS_UNKNOWN_OPTION and its siblings. */
function isArgParseError(exc: unknown): boolean {
  const code = (exc as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("ERR_PARSE_ARGS_");
}

async function withPool<T>(dsn: string, op: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = contentPool(dsn, 4);
  try {
    return await op(pool);
  } catch (exc) {
    // A read keeps the driver's words to itself, because a server's log is read
    // by people the record is not for. This is the operator's own terminal, so
    // ask once more, and let the driver say what is missing. Only for the
    // general error: one with a class of its own already says what is wrong.
    if (exc instanceof ContentStoreError && exc.constructor === ContentStoreError) {
      await pool.query("SELECT 'schema_meta'::regclass");
    }
    throw exc;
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------------------

async function schemaCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      dim: { type: "string" },
      instance: { type: "string" },
      apply: { type: "boolean", default: false },
    },
  });
  if (values.dim !== undefined && values.instance !== undefined) {
    return refuse(
      "bad-args",
      "schema: pass --dim OR --instance, not both (one source of truth for the dimension)",
    );
  }
  if (values.dim === undefined && values.instance === undefined) {
    return refuse("bad-args", "schema: pass --dim N or --instance PATH\n" + USAGE);
  }

  let dim: number;
  let instance: ContentInstance | null = null;
  if (values.dim !== undefined) {
    dim = intFlag("--dim", values.dim);
    if (!Number.isInteger(dim) || dim < 1) {
      return refuse(
        "bad-args",
        `schema: --dim must be a positive integer, got ${JSON.stringify(values.dim)}`,
      );
    }
  } else {
    const loaded = loadInstance(values.instance);
    if (typeof loaded === "number") return loaded;
    instance = loaded;
    dim = instance.embeddingDim;
  }

  // The record's stemming is rendered into the DDL, the way its dimension is.
  // `--dim` alone names no record, so it falls back to the shipped default.
  const tsConfig = instance?.textSearchConfig;
  if (!values.apply) {
    process.stdout.write(renderSchema(dim, undefined, tsConfig));
    return 0;
  }
  if (instance === null) {
    return refuse(
      "bad-args",
      "schema: --apply needs --instance (the instance names the DSN env var; --dim alone names no database)",
    );
  }
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;
  // Re-runnable. The DDL is plain CREATE TABLE, so applying it twice fails on
  // "relation already exists" — which made `schema --apply` a step an operator
  // had to REMEMBER whether they had taken, and made any setup sequence
  // non-repeatable. An already-provisioned database is success, reported as
  // such: the desired state is what the caller asked for (2026-08-20).
  //
  // The state read is a VERSION, never a presence check. A bare
  // `.catch(() => null)` here treated "unreachable", "wrong database" and
  // "permission denied" as "schema not applied" and then tried to re-apply the
  // DDL over live data; and any recorded version, however old, reported
  // "nothing to do" while `serve` refused the same database (review 2026-08-20).
  const required = schemaVersion();
  const used = databaseUsed(dsn, instance);
  const state = await withPool(dsn, async (pool) => {
    const found = await readSchemaState(pool);
    // `applySchema` asks for itself, once the extension exists.
    if (found.kind === "applied") await assertVectorSettings(pool);
    return found;
  });
  if (state.kind === "uninitialized") {
    await withPool(dsn, (pool) => applySchema(pool, dim, tsConfig));
    process.stdout.write(
      `schema: applied ${required} at dim ${dim}, text search ${tsConfig ?? "english"} ` +
        `(${used})\n`,
    );
    return 0;
  }

  const cmp = compareSchemaVersion(state.version, required);
  if (cmp === 0) {
    process.stdout.write(
      `schema: already applied (schema_meta ${state.version}) — nothing to do (${used})\n`,
    );
    return 0;
  }
  if (cmp > 0) {
    // A NEWER writer provisioned this database. Migrating backwards is not a
    // thing; say so and let the operator upgrade the tool rather than silently
    // proceeding against a shape this build does not know.
    process.stdout.write(
      `schema: database is ${state.version}, ahead of the ${required} this build writes — ` +
        "nothing to do (upgrade ksor to match, or point at another database)\n",
    );
    return 0;
  }

  const report = await withPool(dsn, (pool) => runMigrations(pool, state.version, required));
  if (report.applied.length === 0) {
    process.stdout.write(
      `schema: already applied (schema_meta ${state.version}) — nothing to do\n`,
    );
    return 0;
  }
  process.stdout.write(
    `schema: migrated ${report.from} -> ${report.to} ` +
      `(${report.applied.length} step${report.applied.length === 1 ? "" : "s"}: ` +
      `${report.applied.join(", ")}; ${used})\n`,
  );
  return 0;
}

type SchemaState = { kind: "uninitialized" } | { kind: "applied"; version: string };

/**
 * What version this database carries — distinguishing "never initialized" from
 * "cannot be read". Only 42P01 (no such table) means *reachable but
 * uninitialized*; everything else propagates, so a connection failure or a
 * permission problem can never be mistaken for an empty database and answered
 * by re-applying DDL over live rows.
 */
async function readSchemaState(pool: pg.Pool): Promise<SchemaState> {
  try {
    const r = await pool.query(
      "SELECT schema_version FROM schema_meta ORDER BY applied_at DESC LIMIT 1",
    );
    const version = (r.rows[0] as { schema_version?: string } | undefined)?.schema_version;
    if (version === undefined || version === "") {
      // The TABLE exists, so the DDL has run — the row is just missing. Calling
      // that "uninitialized" re-runs the full CREATE TABLE over live tables and
      // dies on an opaque 42P07 (review of PR #43).
      throw new SchemaStateError(
        "schema_meta exists but records no version — this database was initialized and then " +
          "lost its version row. Re-applying the DDL over live tables would fail on existing " +
          "relations; restore the row with the version the data actually has, e.g.\n" +
          `  INSERT INTO schema_meta (schema_version, compatible_from) VALUES ('${schemaVersion()}', '${schemaCompatibleFrom()}');`,
      );
    }
    return { kind: "applied", version };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "42P01") return { kind: "uninitialized" };
    throw error;
  }
}

async function ingestCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string" },
      flip: { type: "boolean", default: false },
      republish: { type: "boolean", default: false },
      "source-commit": { type: "string" },
    },
  });
  const instance = loadInstance(values.instance);
  if (typeof instance === "number") return instance;
  // The record root is where instance.md lives: `knowledge/`, `.ksor/` and
  // build.lock.json resolve from it (build spec §1). `--knowledge` is GONE —
  // it could only ever name that one directory, and a flag that works while
  // being absent from `--help` is a trap. Passing it now refuses as any
  // unknown flag does, and `ksor migrate` strips it from the scripts the old
  // scaffold shipped.
  // Through the SAME resolver `loadInstance` used, or `--instance .` would
  // resolve the instance correctly and then take the record root from
  // `dirname(".")` — the record's PARENT, which reads as an empty record.
  const recordRoot = dirname(resolve(instancePathOf(values.instance!)));
  // Resolved once and REPORTED: this is the last link in the provenance chain
  // (answer -> passage -> document -> generation -> commit -> reviewed source).
  // Leaving it silent is how every adopter shipped "unspecified" without
  // noticing the chain terminated one link early.
  const sourceCommit = values["source-commit"] ?? detectSourceCommit(recordRoot);
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;
  const provider = composeProvider(instance);
  if (typeof provider === "number") return provider;

  let report: BuildReport;
  try {
    report = await withPool(dsn, async (pool) => {
      // The pre-spend refusal: embedding into a database whose vector columns
      // or persisted model disagree with the declared space wastes real money
      // and poisons cosine — a PROVEN mismatch refuses before any embed call.
      const space = await checkEmbeddingSpace(
        pool,
        instance.tenantId,
        instance.embeddingModel,
        instance.embeddingDim,
      );
      if (space.missingTables.length > 0) {
        // The oracle's pre-spend refusal, restored (review round 2,
        // 2026-08-19): without it a half-applied schema allocated, embedded
        // the WHOLE corpus, and only then failed in finalize on the missing
        // table — after the spend, unrecoverable by carry-forward.
        throw new Error(
          `the schema is half-applied (missing: ${space.missingTables.join(", ")}) — ` +
            "ingesting now would embed the whole corpus and then fail in finalize, after the spend.\n" +
            `  fix: finish applying the DDL (ksor schema --instance ... --apply), then ingest`,
        );
      }
      if (space.reason !== null) {
        process.stderr.write(`embedding-space check skipped: ${space.reason}\n`);
      }
      try {
        return await buildGeneration(pool, instance, {
          recordRoot,
          // Provenance is recorded honestly: without --source-commit the sources
          // rows say so rather than carrying a guessed SHA.
          sourceCommit,
          // NEVER flip inside the build when the caller asked for one: the
          // governance gate below has to run against the new generation BEFORE
          // it becomes the active one. Checking after the flip reported the
          // problem and published anyway — a command that exits 1 with the
          // record's active pointer already moved, which is exactly what the
          // shrink guard does NOT do (it refuses inside the build and leaves the
          // old generation serving). Found live against Neon, 2026-08-21.
          flip: false,
          republish: values.republish === true,
          provider,
          onLog: (line) => process.stdout.write(line + "\n"),
          onReport: (line) => process.stderr.write(line + "\n"),
        });
      } catch (exc) {
        // The most common first-run failure deserves its remedy: the grant
        // table IS ingest authorization (a CLI flag is not authorization).
        if (exc instanceof Error && /row-level security/i.test(exc.message)) {
          throw new Error(
            `ingest was refused by the database's row-level security — the grant table has no row ` +
              `authorizing this tenant.\n  why: who may WRITE a tenant's corpus is decided in the ` +
              `database, not by a flag\n  fix: ksor grant --instance <instance.md>`,
          );
        }
        throw exc;
      }
    });
  } catch (exc) {
    // The record refused — the checker, the lock gate or the ledger baseline.
    // Nothing was written; the slug is the first stderr line (principle 4).
    // `formatRefusals` already writes each refusal's slug first; the FIRST
    // one's is what this run failed on, and is what the line above must name.
    if (exc instanceof RecordRefused) {
      return refuse(exc.refusals[0]?.slug ?? "ksor-record-refused", exc.message);
    }
    throw exc;
  }
  process.stdout.write(`${databaseUsed(dsn, instance)}\n`);
  if (report.unchanged) {
    // The record already serves these exact bytes at this commit: no
    // generation consumed, nothing embedded. Re-running ingest is the ordinary
    // refresh loop, so an unedited record must cost nothing to re-ingest.
    process.stdout.write(
      `ingest: unchanged — nothing to publish: assistants already get exactly this (generation ${report.generation})\n`,
    );
    return 0;
  }
  process.stdout.write(
    sourceCommit === "unspecified"
      ? provenanceNotice(provenanceGap(recordRoot)) + "\n"
      : `source: ${sourceCommit.replace("-dirty", "")} (the newest commit here)` +
          `${sourceCommit.endsWith("-dirty") ? ", plus changes that are not committed yet" : ""}\n`,
  );
  if (report.keptBack.length > 0) {
    process.stdout.write(
      `  not sent to the embedding provider: ${report.keptBack.length} document(s) that assistants are not given: ` +
        `${some(report.keptBack.map(({ id, why }) => `${id} (${why})`))}\n`,
    );
  }
  // SAY what will not be found. A chunk classified as navigation is stored,
  // embedded and readable — and excluded from every retrieval arm. Since
  // decision 22 that classification is a SHAPE (link-dominated, or too little
  // text left to answer anything) rather than a length, so what lands here is
  // usually an index page and no longer, as it once was, most of a handbook.
  //
  // Not a refusal — a record made largely of link pages can be perfectly
  // healthy. But "honest absence, never silent weakness" applies to publishing
  // as much as to answering, and an adopter should not need SQL to learn which
  // of their pages can only be reached by name.
  if (report.unsearchable > 0) {
    const pct = Math.round((report.unsearchable / Math.max(report.chunks, 1)) * 100);
    process.stdout.write(
      `  not searchable: ${report.unsearchable} of ${report.chunks} chunk(s) (${pct}%) read as ` +
        `navigation rather than content — stored and readable, but no search returns them\n`,
    );
    if (report.unsearchableSources.length > 0) {
      const named = report.unsearchableSources.slice(0, 10).join(", ");
      const more =
        report.unsearchableSources.length - Math.min(10, report.unsearchableSources.length);
      process.stdout.write(
        `  FOUND ONLY BY NAME: ${named}${more > 0 ? `, and ${more} more` : ""} — ` +
          "no searchable chunk at all — a page of links reads as navigation; give it " +
          "prose of its own, or reach it by slug\n",
      );
    }
  }
  // The build was asked not to flip, so all it can refuse here is a generation
  // that is not whole. The shrink check runs further down, on one that is.
  if (report.refusal !== null) {
    return refuse(
      report.failed > 0 ? "ksor-embedding-failed" : "ksor-nothing-to-publish",
      report.refusal,
    );
  }

  // The act that CREATES the record must refuse where serving it would.
  // `ingest --flip` exited 0 on a generation `ksor serve` then refused to boot
  // on, so the deploy step was green and the container crash-looped — with the
  // site and `pnpm check` both reporting the problem and the publishing act
  // silent (round-6 review of #43).
  const governance = await withPool(dsn, (pool) =>
    assertGovernanceServable(pool, instance, report.generation, {
      report: (line) => process.stderr.write(line + "\n"),
    }).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    ),
  );
  if (governance !== null) {
    return refuse(
      "ksor-generation-unservable",
      `generation ${report.generation} was built and NOT activated — no surface could serve it\n` +
        `  ${governance.split("\n").join("\n  ")}\n` +
        `  note: generation ${report.generation} is left behind, un-activated; \`ksor gc\` reaps it ` +
        "once the grace window passes. The previously active generation still serves.",
    );
  }

  // Everything that could refuse it has run, so give it to readers.
  if (values.flip !== true) {
    process.stdout.write(
      `generation ${report.generation} is ready and not published: readers keep what they had. ` +
        "Add --flip to publish it\n",
    );
    return 0;
  }
  const done = await withPool(dsn, (pool) =>
    runIngest(pool, instance.tenantId, (client) =>
      publish(client, {
        tenantId: instance.tenantId,
        corpusId: instance.corpusId,
        newGeneration: report.generation,
        force: false,
        log: (line) => process.stdout.write(line + "\n"),
      }),
    ),
  );
  if ("refusal" in done) return refuse("ksor-shrink-guard", done.refusal);
  process.stdout.write(done.published + "\n");
  return 0;
}

function parseGeneration(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  return intFlag("--generation", raw);
}

/**
 * A flag that must be a non-negative integer — a typo is a REFUSAL (exit 1),
 * not a raw NaN threaded downstream into an opaque "database down" (review
 * finding, 2026-08-19).
 *
 * It used to be an `InstanceParseError`, which is the wrong thing for it to be:
 * nothing is wrong with the instance, the ARGUMENT is wrong. Wearing Node's own
 * parseArgs code puts it on the same path as every other bad flag, so it
 * refuses under `error: bad-args` like `--knowledg` does rather than under a
 * slug about a file it never read (first-hour walkthrough, 2026-08-26).
 */
function intFlag(name: string, raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw)) {
    const error = new Error(
      `${name} must be a non-negative integer, got ${JSON.stringify(raw ?? null)}\n` +
        `  fix: pass ${name} <n>`,
    ) as Error & { code: string };
    error.code = "ERR_PARSE_ARGS_INVALID_OPTION_VALUE";
    throw error;
  }
  return Number(raw);
}

async function calibrateCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string" },
      "queries-file": { type: "string" },
      "ooc-file": { type: "string" },
      generation: { type: "string" },
      "per-node": { type: "string" },
      "min-chars": { type: "string" },
      check: { type: "boolean", default: false },
      days: { type: "string" },
    },
  });
  const instance = loadInstance(values.instance);
  if (typeof instance === "number") return instance;
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;
  if (values.check === true) return await checkFloorDrift(instance, dsn, values.days);
  const provider = composeProvider(instance);
  if (typeof provider === "number") return provider;

  let queries: string[] | null = null;
  if (values["queries-file"] !== undefined) {
    queries = parseQueriesFile(readFileSync(values["queries-file"], "utf8"));
  }
  let textGenerator: GeminiTextGenerator | null = null;
  if (queries === null) {
    const apiKey = process.env["GEMINI_API_KEY"];
    if (apiKey === undefined || apiKey === "") {
      return refuse(
        "bad-args",
        "the synthesized door needs GEMINI_API_KEY (it writes one probe question per sampled " +
          "passage) — or calibrate with zero LLM: --queries-file PATH (one in-corpus question per line).\n" +
          "  note: this is the TEXT generator, not the embedding provider. A record on " +
          "`embedding.provider: openai` still embeds with OPENAI_API_KEY; only question " +
          "synthesis is Gemini-only today, and --queries-file avoids it entirely",
      );
    }
    textGenerator = new GeminiTextGenerator({ apiKey });
  }
  const ooc =
    values["ooc-file"] === undefined
      ? null
      : parseQueriesFile(readFileSync(values["ooc-file"], "utf8"));

  const { report, viewer } = await withQuotaRemedy(async () =>
    withPool(dsn, async (pool) => {
      // The floor is a property of the RECORD, not of one caller's tier, so
      // calibration measures the widest viewer there is: `public` plus every
      // audience the ingested policy registers. Named rather than left to the
      // `*` sentinel, because the sentinel is a scope no door ever binds and a
      // floor must be measured on a set the door can actually serve.
      const viewer = await widestViewer(pool, instance);
      // Before a single embedding is paid for.
      await assertVectorSettings(pool);
      const measured = await runCalibration(pool, {
        tenantId: instance.tenantId,
        corpusId: instance.corpusId,
        viewer,
        provider,
        generation: parseGeneration(values.generation),
        queries,
        textGenerator,
        oocProbes: ooc,
        perNode:
          values["per-node"] === undefined ? undefined : intFlag("--per-node", values["per-node"]),
        minChars:
          values["min-chars"] === undefined
            ? undefined
            : intFlag("--min-chars", values["min-chars"]),
      });
      return { report: measured, viewer };
    }),
  );
  process.stdout.write(calibrationText(report, viewer, GATE_PREDICATE_DIGEST));
  return 0;
}

/**
 * Run a calibration, turning a quota refusal into the remedy for THAT quota.
 *
 * Both failures reach here as the vendor's own sentence, which states what is
 * wrong and neither why nor how to fix it — and the two need opposite answers
 * (change door vs wait a minute). Anything `quotaRemedy` does not recognise is
 * re-thrown untouched: inventing advice for an error nobody has read is worse
 * than passing the vendor's through.
 */
async function withQuotaRemedy<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (exc) {
    const message = exc instanceof Error ? exc.message : String(exc);
    const remedy = quotaRemedy(message);
    if (remedy === null) throw exc;
    throw Object.assign(new Error(`${message}\n  why: ${remedy}`), {
      slug: "ksor-calibrate-quota",
    });
  }
}

/** How many days of traffic one --check reads. Bounded so a busy record cannot make it expensive. */
const DRIFT_DEFAULT_DAYS = 30;

interface DriftRow {
  readonly top_cosine: number;
  readonly abstained: boolean;
}

/**
 * `ksor calibrate --check` — is the declared floor still holding?
 *
 * Reads the record's OWN logged searches (`retrieval_log.detail.top_cosine`,
 * which is written on both sides of the gate) instead of measuring the corpus
 * again, so it needs no provider key, no embedding call and no LLM. That is
 * why it runs BEFORE the provider is composed: a check that demanded a vendor
 * key would be one an adopter never puts in CI.
 *
 * ALWAYS EXITS 0. A stale floor wants re-measuring; failing a run for one would
 * make the shortest way out deleting `vector_floor`, which turns the abstention
 * gate off entirely to clear the error — the same escape `lifecycle-notice.ts`
 * refuses to create for a passed review date.
 */
async function checkFloorDrift(
  instance: ContentInstance,
  dsn: string,
  daysArg: string | undefined,
): Promise<number> {
  const floor = instance.abstain.vectorFloor;
  if (floor === null) {
    // Honest absence, never silent weakness: nothing has drifted because
    // nothing is gating, and the surface already says so at boot.
    process.stdout.write(
      "floor drift: no floor declared — this record's gate is OFF, so out-of-corpus questions are answered rather than refused.\n" +
        "  fix: run `ksor calibrate` and paste the retrieval block it prints\n",
    );
    return 0;
  }
  if (floor === "uncalibrated") {
    process.stdout.write(
      "floor drift: vector_floor is `uncalibrated` — the door refuses every search until a measured number replaces it.\n" +
        "  fix: run `ksor calibrate` and paste the retrieval block it prints\n",
    );
    return 0;
  }
  const days = daysArg === undefined ? DRIFT_DEFAULT_DAYS : intFlag("--days", daysArg);
  const rows = await withPool(dsn, (pool) =>
    runAuditRead<readonly DriftRow[]>(pool, instance.tenantId, async (client) => {
      const result = await client.query<DriftRow>(DRIFT_SQL, [
        instance.tenantId,
        instance.corpusId,
        String(days),
        DRIFT_LIMIT,
      ]);
      return result.rows;
    }),
  );
  const samples: DriftSample[] = rows.map((row) => ({
    topCosine: row.top_cosine,
    abstained: row.abstained,
  }));
  process.stdout.write(renderDrift(driftReport(floor, samples), `last ${days} day(s)`));
  return 0;
}

async function grantCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string" },
      revoke: { type: "boolean", default: false },
    },
  });
  const instance = loadInstance(values.instance);
  if (typeof instance === "number") return instance;
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;
  const revoke = values.revoke ?? false;
  const outcome = await withPool(dsn, (pool) =>
    revoke ? revokeIngest(pool, instance.tenantId) : grantIngest(pool, instance.tenantId),
  );
  // Report the STATE established, never merely "ok" — a repeat run must be
  // distinguishable from the first (specs/ksor/grant/spec.md).
  const said = {
    granted: `granted: ${INGEST_ROLE} may now ingest ${instance.tenantId}`,
    "already-granted": `already granted: ${INGEST_ROLE} could already ingest ${instance.tenantId}`,
    revoked: `revoked: ${INGEST_ROLE} may no longer ingest ${instance.tenantId}`,
    "not-granted": `not granted: ${INGEST_ROLE} could not ingest ${instance.tenantId} anyway`,
  }[outcome];
  process.stdout.write(said + "\n");
  return 0;
}

/** One governance act per line, newest first: when, what, who, detail. */
function printLedger(rows: readonly LedgerRow[]): void {
  if (rows.length === 0) {
    process.stdout.write("ledger: no governance acts recorded for this corpus yet\n");
    return;
  }
  for (const r of rows) {
    const when = r.createdAt.toISOString().replace("T", " ").slice(0, 19);
    process.stdout.write(`${when}\t${r.action}\t${r.actor}\t${JSON.stringify(r.detail)}\n`);
  }
}

/**
 * One denial in force per line: what, at which scope, why — and, when the
 * lines come from the FILE rather than the door's rows, a fourth column saying
 * so, because a ledger entry is the act and a row is its projection, and only
 * the row is what the door refuses on.
 */
/** The record's policy, or the exit code of the refusal it earned. */
function policyAt(root: string): Policy | number {
  const file = join(root, ".ksor", "governance.yaml");
  const parsed = parsePolicy(
    existsSync(file) ? readFileSync(file, "utf8") : null,
    ".ksor/governance.yaml",
  );
  if (parsed.ok) return parsed.policy;
  return refuse(
    parsed.refusals[0]!.slug,
    parsed.refusals.map((r) => `${r.slug}: ${r.path}\n  why: ${r.why}\n  fix: ${r.fix}`).join("\n"),
  );
}

function printDenials(rows: readonly TakedownRow[], label: string | null = null): void {
  if (rows.length === 0) {
    process.stdout.write("takedown: nothing is denied in this corpus\n");
    return;
  }
  for (const r of rows) {
    process.stdout.write(
      `${r.stableId}\t${r.scope}\t${r.reason}${label === null ? "" : `\t${label}`}\n`,
    );
  }
}

async function takedownCommand(args: string[], ksor: string): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      instance: { type: "string" },
      reason: { type: "string" },
      scope: { type: "string" },
      revoke: { type: "string" },
      removed: { type: "string" },
      "already-removed": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      "file-only": { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      ledger: { type: "boolean", default: false },
      actor: { type: "string" },
    },
  });

  const refuseVerb = (r: VerbRefusal): number => refuse(r.slug, `${r.why}\n  fix: ${r.fix}`);

  const planned = planTakedown({
    stableId: positionals[0],
    others: positionals.slice(1),
    scope: values.scope,
    reason: values.reason,
    revoke: values.revoke,
    removed: values.removed,
    alreadyRemoved: values["already-removed"],
    apply: values.apply,
    list: values.list,
    ledger: values.ledger,
  });
  if (!planned.ok) return refuseVerb(planned.refusal);
  const { mode, reason } = planned;

  // The record root is where instance.md lives, resolved through the ONE
  // helper `build`, `migrate` and `ingest` share (build spec §1): the ledger,
  // the policy and the bundle all hang off it.
  //
  // The comment said that before the code did. `--instance .` — a directory,
  // which every other verb accepts and which `build --help` documents for this
  // same flag name — was taken VERBATIM, so `dirname(resolve("."))` read the
  // record root as the record's PARENT: the verb reported `ksor-policy-missing`
  // about a record whose `.ksor/governance.yaml` was right there, and its
  // printed fix would have had the adopter overwrite their real
  // `approval_authorities` and `takedown_authorities`. A false report whose
  // remedy destroys governance (found on a live walk, 2026-08-25).
  const instancePath = ((): string | undefined => {
    if (values.instance !== undefined) return instancePathOf(values.instance);
    const found = resolveInstanceDir(process.cwd());
    return found === null ? undefined : join(found, "instance.md");
  })();
  if (instancePath === undefined) {
    return refuse(
      "bad-args",
      "--instance PATH is required (no instance.md was found at or above the working directory)",
    );
  }
  const root = dirname(resolve(instancePath));

  // The POLICY decides who may do this, and it is read — and enforced — before
  // any DSN is resolved: an unauthorised actor is an argument error (exit 1),
  // never "the environment cannot run ksor" (exit 3). The half that needs no
  // file runs FIRST, so a missing --actor is never reported as a missing
  // policy just because the record also has something else wrong with it.
  if (writesLedger(mode)) {
    const unnamed = checkActorNamed(values.actor);
    if (unnamed !== null) return refuseVerb(unnamed);
    const policy = policyAt(root);
    if (typeof policy === "number") return policy;
    const denied = authorizeActor(values.actor, policy);
    if (denied !== null) return refuseVerb(denied);
  }

  // A record that declares no `database:` is a legitimate level-0 shape, not a
  // typo: it gets takedown through the ledger alone (record spec §5).
  let instance: ContentInstance | null = null;
  let declaresDatabase = true;
  try {
    instance = parseInstance(instancePath);
  } catch (exc) {
    if (exc instanceof NoDatabaseDeclared) declaresDatabase = false;
    else {
      const loaded = loadInstance(instancePath);
      return typeof loaded === "number" ? loaded : REFUSED;
    }
  }

  const ledgerPath = join(root, ".ksor", "takedowns.yaml");
  const ledgerText = existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8") : null;
  const parsedLedger = parseLedger(ledgerText, ".ksor/takedowns.yaml");
  if (!parsedLedger.ok) {
    return refuse(
      parsedLedger.refusals[0]!.slug,
      parsedLedger.refusals
        .map((r) => `${r.slug}: ${r.path}\n  why: ${r.why}\n  fix: ${r.fix}`)
        .join("\n"),
    );
  }

  // ── the read-only modes: no actor, no ledger write ──────────────────────
  if (mode.kind === "list" || mode.kind === "ledger" || mode.kind === "apply") {
    // `--ledger` is the FILE's history, always, and never resolves a DSN. The
    // ledger is the record of every act (record spec §5) and the row is its
    // projection; the flag read the database's §7 trail whenever the record
    // declared one, so on the record `ksor init` emits — `database:` named,
    // DSN not yet set — a read of a committed file exited 3 demanding a
    // connection string, while three documents said it needed none (found on
    // a live walk, 2026-09-02). It is also the one route to the entry id
    // `--revoke` takes that never needs a database.
    if (mode.kind === "ledger") {
      process.stdout.write(
        "ledger: from .ksor/takedowns.yaml — the committed record of every governance act\n",
      );
      printLedger(ledgerActs(parsedLedger.ledger));
      return 0;
    }
    if (instance === null) {
      if (mode.kind === "apply") {
        process.stdout.write(
          "takedown: instance.md declares no database, so there is nothing to apply — " +
            "the ledger IS the record and the site reads it at its next build\n",
        );
        return 0;
      }
      // Answerable from the committed file at this rung, and refusing it broke
      // the documented workflow: a level-0 adopter had to open the YAML by
      // hand to see what was denied.
      process.stdout.write(
        "takedown: from .ksor/takedowns.yaml — instance.md declares no database, so the " +
          "committed ledger is the whole state\n",
      );
      printDenials(ledgerDenials(parsedLedger.ledger));
      return 0;
    }
    // `--list` is a question about the DOOR — which rows it refuses on — so
    // with a DSN it reads the rows. Without one there is no door to ask, and
    // the honest answer is the ledger's denials LABELLED as not applied, not a
    // demand for a connection string: the emitted record names its DSN
    // variable from birth and the level-0 adopter never sets it.
    if (mode.kind === "list" && (process.env[instance.dsnEnv] ?? "") === "") {
      process.stdout.write(
        `takedown: from .ksor/takedowns.yaml — ${instance.dsnEnv} is unset, so no denylist row ` +
          "was read; each denial below is the ledger's word, not a row the door refuses on\n",
      );
      printDenials(ledgerDenials(parsedLedger.ledger), "not applied (no database)");
      return 0;
    }
    const dsn = resolveDsn(instance);
    if (typeof dsn === "number") return dsn;
    if (mode.kind === "apply") {
      const record = loadRecord(root);
      const moves = movesIn(record.files);
      const { applied, still, awaiting } = await withPool(dsn, (pool) =>
        runIngest(pool, instance!.tenantId, (c) =>
          applyAndLook(
            c,
            instance!,
            parsedLedger.ledger,
            inForce(parsedLedger.ledger),
            moves,
            record,
          ),
        ),
      );
      process.stdout.write(
        applied.changed === 0
          ? "takedown: every ledger entry was already applied — nothing changed\n"
          : `takedown: applied ${applied.changed} denial row(s) from .ksor/takedowns.yaml\n`,
      );
      sayAwaiting(awaiting);
      for (const line of unmergedLines(applied.unmerged)) process.stderr.write(line + "\n");
      sayLeft(applied.elsewhere, still.elsewhere, (id) =>
        withdrawFrom(root, record.files, moves, id),
      );
      return 0;
    }
    printDenials(await withPool(dsn, (pool) => listTakedowns(pool, instance!)));
    return 0;
  }

  // ── the writing modes ───────────────────────────────────────────────────
  const record = loadRecord(root);
  const moves = movesIn(record.files);
  const tree = treeShapeOf(record);
  let expected: Expected = "present";
  let untouched: readonly string[] = [];
  if (mode.kind === "deny") {
    const decided = decideExpected(mode, tree, moves);
    if (!decided.ok) return refuseVerb(decided.refusal);
    ({ expected, untouched } = decided);
  }

  const dsnEnv = instance?.dsnEnv ?? "the DSN variable";
  const step = decideRowStep({
    kind: mode.kind,
    declaresDatabase,
    dsnPresent: instance !== null && (process.env[instance.dsnEnv] ?? "") !== "",
    dsnEnv,
    fileOnly: values["file-only"],
  });
  if (!step.ok) {
    const { slug, why, fix } = step.refusal;
    return fail(ENVIRONMENT, `error: ${slug}\n${why}\n  fix: ${fix}`);
  }
  // Before the entry is written: a value that cannot be a DSN is put right and
  // run again, not left as an act the server was never told about.
  const dsn = step.step === "entry-only" ? null : resolveDsn(instance!);
  if (typeof dsn === "number") return dsn;

  const actor = values.actor!.trim();

  // FILE FIRST, always. The entry is the record of the act; the row is a
  // projection of it, and `--apply` can always rebuild the row from the file
  // while nothing can rebuild the file from the row.
  //
  // Under the lock, and decided from the text read INSIDE it. Deciding from a
  // copy read before the wait — which is what this did — is how two operators
  // running the verb at once deleted each other's acts and both reported
  // success; `ledger-file.ts` records the measurement and why the append
  // underneath the lock is the half that makes the loss impossible.
  type Written =
    | { kind: "written"; entry: LedgerEntry; after: LedgerResult }
    | { kind: "refused"; refusal: VerbRefusal }
    | { kind: "unreadable"; refusals: readonly Refusal[] };
  let outcome: Written;
  try {
    outcome = withLedgerLock(ledgerPath, (current): Written => {
      const held = parseLedger(current, ".ksor/takedowns.yaml");
      if (!held.ok) return { kind: "unreadable", refusals: held.refusals };
      // Stamped HERE and not before the wait: `at` is when the act was
      // recorded, and a run that queued behind another one would otherwise
      // date its entry before the entry it lands after.
      const at = new Date().toISOString();
      let entry: LedgerEntry;
      if (mode.kind === "deny") {
        entry = {
          kind: "denial",
          id: mintLedgerId(at),
          by: actor,
          at,
          reason,
          stableId: mode.stableId,
          scope: mode.scope,
          // How the checker later tells a deliberate removal from a rename
          // that would republish.
          expected,
        };
      } else {
        const target = held.ledger.entries.find((e) => e.id === mode.target);
        if (target === undefined || target.kind !== "denial") {
          return {
            kind: "refused",
            refusal: {
              slug: "ksor-takedown-unknown-entry",
              why:
                target === undefined
                  ? `\`${mode.target}\` is no entry in .ksor/takedowns.yaml`
                  : `\`${mode.target}\` is a ${target.kind} — only a denial can be revoked or recorded as removed`,
              fix: "name the denial's entry id (the `id:` line in .ksor/takedowns.yaml)",
            },
          };
        }
        const lifted = mode.kind === "revoke" ? checkNotLifted(target, held.ledger) : null;
        if (lifted !== null) return { kind: "refused", refusal: lifted };
        entry =
          mode.kind === "revoke"
            ? {
                kind: "revocation",
                id: mintLedgerId(at),
                by: actor,
                at,
                reason,
                revokes: target.id,
              }
            : { kind: "amendment", id: mintLedgerId(at), by: actor, at, reason, amends: target.id };
      }
      const text = writeLedgerEntry(ledgerPath, current, entry);
      return { kind: "written", entry, after: parseLedger(text, ".ksor/takedowns.yaml") };
    });
  } catch (exc) {
    // Nothing was written, so nothing is claimed: exit 3, because another
    // process holding the file is the environment and not this request.
    if (exc instanceof LedgerLocked) return fail(ENVIRONMENT, exc.message);
    throw exc;
  }
  if (outcome.kind === "refused") return refuseVerb(outcome.refusal);
  if (outcome.kind === "unreadable") {
    return refuse(
      outcome.refusals[0]!.slug,
      outcome.refusals
        .map((r) => `${r.slug}: ${r.path}\n  why: ${r.why}\n  fix: ${r.fix}`)
        .join("\n"),
    );
  }
  const { entry, after: reparsed } = outcome;
  // What THIS denial did not reach; `--apply` reports the whole ledger's.
  const missedBy = (all: readonly Elsewhere[]): readonly Elsewhere[] =>
    mode.kind === "deny" ? all.filter((e) => denies([mode], conceptIdOf(e.old))) : [];
  const remedy = (id: string): Remedy => withdrawFrom(root, record.files, moves, id);
  process.stdout.write(
    `takedown: ${describe(entry)}\n  recorded as \`${entry.id}\` in .ksor/takedowns.yaml — commit it: the site publishes from the ledger\n`,
  );
  if (entry.kind === "denial") {
    const how = [
      ...(values["file-only"] ? ["--file-only"] : []),
      ...(values.instance === undefined ? [] : [`--instance ${asTyped(values.instance)}`]),
    ];
    process.stdout.write(
      `  to undo it: ${[`${ksor} takedown`, `--revoke ${entry.id}`, "--actor <who>", ...how].join(" ")}\n`,
    );
  }
  const standing = reparsed.ok ? inForce(reparsed.ledger) : [];
  const about = entry.kind === "denial" ? entry.id : mode.kind === "deny" ? "" : mode.target;
  const target = (reparsed.ok ? reparsed.ledger.entries : []).find(
    (e): e is Denial => e.kind === "denial" && e.id === about,
  );
  /** What is left to do, or to know, before the next build; said last, where it is read. */
  const sayAhead = (named: readonly string[], older: boolean): void => {
    if (target === undefined) return;
    const back = withdrawnElsewhere(root, record.files, standing).filter(
      (w) => denies([target], conceptIdOf(w.was)) && !named.includes(w.now),
    );
    const ahead = buildAhead({ kind: mode.kind, target, standing, tree, moves, older });
    process.stderr.write(withdrawnLines(back) + ahead.map((line) => `  ${line}\n`).join(""));
  };
  const sayUntouched = (covered: readonly string[]): void => {
    const left = untouched.filter(
      (id) => !covered.includes(id) && !denies(standing, conceptIdOf(id)),
    );
    if (left.length === 0) return;
    process.stdout.write(
      `  this does NOT withdraw what the record still holds: ${left.join(", ")}\n`,
    );
  };

  if (step.step === "entry-only") {
    process.stdout.write(`  ${step.why}\n`);
    sayUntouched([]);
    const missed = missedBy(leftElsewhere(standing, moves));
    sayLeft(missed, [], remedy);
    sayAhead(
      missed.map((m) => m.id),
      false,
    );
    return 0;
  }

  if (!reparsed.ok) {
    return fail(
      ENVIRONMENT,
      `the ledger entry \`${entry.id}\` was written, and re-reading .ksor/takedowns.yaml refused it\n` +
        reparsed.refusals.map((r) => `  ${r.slug}: ${r.why}`).join("\n"),
    );
  }
  let report: Awaited<ReturnType<typeof applyAndLook>>;
  try {
    report = await withPool(dsn!, (pool) =>
      runIngest(pool, instance!.tenantId, (c) =>
        applyAndLook(
          c,
          instance!,
          reparsed.ledger,
          entry.kind === "denial" ? [entry] : [],
          moves,
          record,
        ),
      ),
    );
  } catch (exc) {
    // The entry is on disk and the row is not: say so, and name the one command
    // that closes the gap. Exit 3 — the act was recorded, the environment failed.
    return fail(
      ENVIRONMENT,
      `the ledger entry \`${entry.id}\` is written, and the denylist row is NOT: ` +
        `${exc instanceof Error ? exc.message : String(exc)}\n` +
        "  why: the ledger is the record of the act and is written first, so nothing is lost — " +
        "but until the row exists the door keeps serving what the repository says is withdrawn\n" +
        `  fix: commit the entry, then run \`ksor takedown --instance ${instancePath} --apply\` ` +
        "where the database is reachable (it applies every unapplied entry under its recorded actor)",
    );
  }
  // Outside the `try`: the row is written, and nothing said about it may read as
  // though it were not.
  const { applied, still, awaiting } = report;
  const missed = missedBy(applied.elsewhere);
  const denied = entry.kind === "denial";
  process.stdout.write(
    applied.changed === 0
      ? "  the denylist row already said exactly this — no surface changed\n"
      : missed.length > 0
        ? "  the row is written, and a document that had left this address is not covered by it\n"
        : still.elsewhere.length > 0
          ? "  the row is written, and agents are STILL served this text at another address\n"
          : denied && still.published && !still.reached
            ? "  the row is written, and changes nothing agents are served today: what is published has no document\n" +
              "  at this address. If they can still read the text, withdraw the address `search` and `read` give for\n" +
              "  it (`provenance.stable_id`)\n"
            : `  ${outcomeOf(entry, reparsed.ledger, moves)}\n`,
  );
  if (entry.kind === "revocation") sayAwaiting(awaiting);
  sayUntouched(applied.oldAddresses.map((r) => r.stableId));
  sayLeft(missed, still.elsewhere, remedy);
  const left = [...missed.map((m) => m.id), ...still.elsewhere];
  const older = [...left, ...(expected === "removed" && still.reached ? [target!.stableId] : [])];
  sayAhead(
    left,
    older.some((id) => remedy(id).pull),
  );
  for (const line of unmergedLines(applied.unmerged)) process.stderr.write(line + "\n");
  return 0;
}

/** Apply the ledger, and see in the same transaction what these denials leave agents with. */
async function applyAndLook(
  client: pg.PoolClient,
  instance: ContentInstance,
  ledger: Ledger,
  denials: readonly Denial[],
  moves: Moves,
  record: LoadedRecord,
): Promise<{ applied: LedgerApplyReport; still: StillServed; awaiting: readonly string[] }> {
  const documents = treeShapeOf(record).documentIds;
  const applied = await applyLedger(client, instance, ledger, moves, documents);
  const entries = new Set(denials.map((d) => d.id));
  const old = applied.oldAddresses.filter((r) => entries.has(r.ledgerId)).map((r) => r.stableId);
  return {
    applied,
    still: await stillServed(client, instance, denials, record.files, old),
    awaiting: await awaitingPublish(client, instance),
  };
}

/** After a lift: the pages that can be read, and that search cannot find yet. */
function sayAwaiting(ids: readonly string[]): void {
  if (ids.length === 0) return;
  process.stdout.write(
    `  search finds ${some(ids)} only after the next publish (${projectScript("refresh", "ksor ingest --instance instance.md --flip")}):\n` +
      "  the text was not sent to the embedding provider while it was withdrawn\n",
  );
}

/** A page is named once: as one that moved, or as the same text somewhere else. */
function sayLeft(
  moved: readonly Elsewhere[],
  served: readonly string[],
  remedy: (id: string) => Remedy,
): void {
  const named = new Set(moved.map((m) => m.id));
  const rest = served.filter((id) => !named.has(id));
  for (const line of [...elsewhereLines(moved, remedy), ...stillServedLines(rest, remedy)]) {
    process.stderr.write(line + "\n");
  }
}

/** What the act changed for readers — a lift must not be reported in a denial's words. */
function outcomeOf(entry: LedgerEntry, ledger: Ledger, moves: Moves): string {
  if (entry.kind === "denial") {
    return "the row is written — no agent is served it from this request on, and the website drops it at its next build";
  }
  if (entry.kind === "amendment") {
    return "the row says so too — nothing changes for readers, it stays withdrawn";
  }
  const lifted = ledger.entries.find((e) => e.id === entry.revokes);
  const id =
    lifted?.kind === "denial"
      ? lifted.stableId.replace(/^knowledge\//, "").replace(/#section$/, "")
      : "";
  // Also where the page is now: lifting the entry for an address it has left
  // shows nobody anything while another one withdraws the page.
  const now = [...moves].find(([, old]) => old.includes(id))?.[0];
  return denies(inForce(ledger), id) || (now !== undefined && denies(inForce(ledger), now))
    ? "another entry still withdraws it, so nothing changes for readers — see `ksor takedown --list`"
    : "the denial is lifted — what it withdrew can be served again: to agents from this request on, on the website from its next build";
}

/** One line naming the act, for the operator watching. */
function describe(entry: LedgerEntry): string {
  if (entry.kind === "denial") {
    return `${entry.stableId} denied (scope: ${entry.scope}, expected: ${entry.expected})`;
  }
  if (entry.kind === "revocation") return `revoked \`${entry.revokes}\``;
  // Not "the document": `--removed` reaches a SUBTREE denial too, where what
  // was deleted is a directory. The entry does not carry the scope, and the
  // line does not need it — what the denial names is what is recorded gone.
  return `\`${entry.amends}\` amended: what it denies is recorded as removed`;
}

async function gcCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const instance = loadInstance(values.instance);
  if (typeof instance === "number") return instance;
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;
  const dryRun = values["dry-run"] ?? false;
  const report = await withPool(dsn, (pool) => runGc(pool, instance, { dryRun }));
  if (report.collectable.length === 0) {
    process.stdout.write("gc: nothing to remove\n");
  } else if (report.dryRun) {
    process.stdout.write(
      `gc (dry-run): would remove old generation(s) ${report.collectable.join(", ")}\n`,
    );
  }
  for (const generation of report.reaped) {
    process.stdout.write(`gc: removed old generation ${generation}\n`);
  }

  const days = instance.logRetentionDays;
  if (days === null || dryRun) return 0;
  const expired = await withPool(dsn, (pool) => expireReaderLog(pool, instance, days));
  if (expired === null) {
    // The owner said how long to keep it. Carrying on would keep it for ever
    // while the record claims otherwise.
    return refuse(
      "ksor-log-retention-unavailable",
      `instance.md keeps reader history for ${days} day(s), and this database cannot delete any of it\n` +
        "  why: the permission arrived in schema 2.6 and this database is older\n" +
        "  fix: ksor schema --instance instance.md --apply",
    );
  }
  process.stdout.write(`gc: deleted ${expired} reader history row(s) older than ${days} day(s)\n`);
  return 0;
}

async function rollbackCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string" },
      apply: { type: "boolean", default: false },
      actor: { type: "string" },
    },
  });
  if (values.apply === true && !isIndividualActor(values.actor)) {
    return refuse(
      "bad-args",
      "--apply needs --actor: `human:<id>` or `process:<id>`, whoever decided this\n" +
        "  why: it changes what every reader is served, and the log keeps the name",
    );
  }
  const instance = loadInstance(values.instance);
  if (typeof instance === "number") return instance;
  const root = dirname(resolve(instancePathOf(values.instance!)));
  if (values.apply === true) {
    const policy = policyAt(root);
    if (typeof policy === "number") return policy;
    const denied = checkRollbackActor(values.actor!, policy);
    if (denied !== null) return refuse(denied.slug, `${denied.why}\n  fix: ${denied.fix}`);
  }
  const dsn = resolveDsn(instance);
  if (typeof dsn === "number") return dsn;

  return withPool(dsn, async (pool) => {
    const plan = await planRollback(pool, instance);
    const lines = [
      `rollback: generation ${plan.from} -> ${plan.to} (built ${plan.builtAt}, source ${plan.sourceCommit})`,
    ];
    if (plan.returning.length > 0) lines.push(`  readers get back:  ${some(plan.returning)}`);
    if (plan.leaving.length > 0) lines.push(`  readers lose:      ${some(plan.leaving)}`);
    if (plan.reverting.length > 0) lines.push(`  older text:        ${some(plan.reverting)}`);
    if (plan.unnamedReviews.length > 0)
      lines.push(
        `  old reviews:       ${some(plan.unnamedReviews.map((d) => `${d.id} (${d.by.join(", ")})`))}\n` +
          "    these pages would count as reviewed by somebody the policy no longer names",
      );
    if (plan.noted.length > 0)
      lines.push(
        `  hidden notes:      ${plan.noted.length} document(s) there hold notes their editors hid, which agents would be served`,
      );
    process.stdout.write(lines.join("\n") + "\n");
    const { files } = loadRecord(root);
    const moves = movesIn(files);
    await assertRollbackAllowed(pool, instance, plan, (id) =>
      remedyText(withdrawFrom(root, files, moves, id)),
    );
    if (values.apply !== true) {
      process.stdout.write(
        "nothing has been applied yet — add --apply --actor human:<you> to do it\n",
      );
      return 0;
    }
    const { restored, unfound } = await applyRollback(pool, instance, plan, values.actor!);
    process.stdout.write(
      `ROLLED BACK — generation ${restored} is served from the next request on\n` +
        "  The website is unchanged: it is built from git. Put the record right there\n" +
        '  and approve it, then refresh: the git commands are under "Undoing a publish"\n' +
        "  in node_modules/@panaversity/ksor/docs/ingesting.md. Until the record changes,\n" +
        `  ingest refuses to publish what generation ${plan.from} held.\n` +
        (unfound.length === 0
          ? ""
          : `  search does not find ${some(unfound)} until the record is published again:\n` +
            "  the text was not sent to the embedding provider while it was withdrawn\n"),
    );
    return 0;
  });
}

// ---------------------------------------------------------------------------

/**
 * Run the `ksor-content` CLI and return its exit code. Exported (not a
 * side-effecting bin) so the bundled kernel package can expose it as a second
 * bin without a double-run; the thin `cli-bin.ts` is the executable entry.
 */
export async function runContentCli(
  argv: readonly string[],
  /** How this person types `ksor` (the CLI's local-command.ts). */
  ksor = "ksor",
): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(USAGE);
    return command === undefined ? REFUSED : 0;
  }
  // `ksor <verb> --help` answers for THAT verb. It used to reach parseArgs,
  // which refused `--help` as an unknown option — so the corpus verbs' flags
  // were documented nowhere the binary could reach (review 2026-08-20).
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(usageFor(command));
    return 0;
  }
  try {
    switch (command) {
      case "schema":
        return await schemaCommand(rest);
      case "ingest":
        return await ingestCommand(rest);
      case "calibrate":
        return await calibrateCommand(rest);
      case "grant":
        return await grantCommand(rest);
      case "takedown":
        return await takedownCommand(rest, ksor);
      case "gc":
        return await gcCommand(rest);
      case "rollback":
        return await rollbackCommand(rest);
      default:
        return refuse("unknown-verb", `unknown command ${JSON.stringify(command)}\n` + USAGE);
    }
  } catch (exc) {
    if (isArgParseError(exc)) {
      return refuse(
        "bad-args",
        `${exc instanceof Error ? exc.message : String(exc)}\n  see: ksor ${command} --help`,
      );
    }
    if (exc instanceof ProviderKeyRejectedError) {
      const key = providerKeyEnv(exc.providerId) ?? "the provider's key";
      return fail(
        ENVIRONMENT,
        `error: ${exc.slug}\n` +
          `the embedding provider ${JSON.stringify(exc.providerId)} did not accept the key in ${key}\n` +
          `  it said: ${exc.message}\n` +
          `  fix: put a working key in ${key} and run this again. Nothing changed for readers.`,
      );
    }
    // A database nobody provisioned. The driver's own words name a table and
    // not the step that was missed, and the publishing job an adopter turns on
    // with two secrets is where most people would meet them (decision 36).
    if ((exc as { code?: unknown } | null)?.code === "42P01") {
      return refuse(
        "ksor-schema-missing",
        `${exc instanceof Error ? exc.message : String(exc)}\n` +
          "  why: this database does not have ksor's tables, so there is nowhere to publish to\n" +
          `  fix: run \`${provisionStep()}\` against it once`,
      );
    }
    if ((exc as { code?: unknown } | null)?.code === "3D000") {
      return refuse(
        "ksor-database-missing",
        `${exc instanceof Error ? exc.message : String(exc)}\n` +
          "  fix: create it on that server, or correct the name at the end of the connection string;\n" +
          `       then run \`${provisionStep()}\` once`,
      );
    }
    const unreached = connectionProblem(exc);
    if (unreached !== null) {
      return fail(
        ENVIRONMENT,
        `error: ksor-database-unreachable\n${unreached.said}` +
          (unreached.fix === null ? "" : `\n  fix: ${unreached.fix}`),
      );
    }
    const code = classifyFailure(exc);
    const message = exc instanceof Error ? exc.message : String(exc);
    // A refusal that escaped as an exception still owes the first stderr line
    // its slug — the same contract the explicit branches keep. An error that
    // carries one (the instance reader's) names the rule; everything else is
    // `ksor-refused`, the fallback `ksor build` already uses.
    if (code !== REFUSED) return fail(code, message);
    const slug = (exc as { slug?: unknown } | null)?.slug;
    return refuse(typeof slug === "string" ? slug : "ksor-refused", message);
  }
}
