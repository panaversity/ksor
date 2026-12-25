/**
 * The WORKER host: the door bound to a runtime that hands it Requests and a
 * bindings object — Cloudflare Workers — instead of a socket and a
 * filesystem (specs/ksor/workers §2).
 *
 * It is the sibling of `node-host.ts` and as thin: everything the record
 * guarantees lives in `composeFrom` and `createDoor`, which both hosts call.
 * What is here is only what differs on a Worker:
 *
 * - **Configuration arrives as bindings**, per request, not as a process
 *   environment at start. String bindings are copied into `process.env`, which
 *   is where the door reads every setting, so one variable means one thing on
 *   both hosts.
 * - **The database is a binding**, not a DSN in a variable: a Hyperdrive
 *   binding carries the connection string, and it never appears in a setting
 *   someone can read back.
 * - **There is no boot.** The first request composes the door; a failure there
 *   is a refusal for that request and is tried again on the next, so fixing a
 *   setting needs no redeploy.
 * - **No connection outlives its request.** The runtime ties a socket to the
 *   request that opened it, so a pooled connection handed to a later request
 *   fails. `KSOR_DB_CONNECT_PER_REQUEST` is therefore on unless set otherwise —
 *   decision 17's opt-in, for exactly the runtime it names — and the pooler in
 *   front (Hyperdrive) is what keeps that cheap.
 *
 * Nothing here imports a Node listener; `door-portable.integration.test.ts`
 * holds that for the whole graph this file reaches.
 */

import { composeFrom, type Composition } from "./compose.js";
import { createDoor, type Door } from "./http.js";
import type { Registration } from "./server.js";

export interface WorkerOptions {
  /** The whole of `instance.md`, imported as text by the Worker's bundler. */
  readonly instance: string;
  /** The record's tool registration — `system/gateways/content.ts`'s default export. */
  readonly registration: Registration;
  /** Reported as the server version. Default: the package's own. */
  readonly version?: string;
  /** The name of the database binding. Default `HYPERDRIVE`. */
  readonly database?: string;
}

export interface WorkerHost {
  /** The Worker's `fetch` handler: `export default defineWorker({ … })`. */
  fetch(request: Request, env: Readonly<Record<string, unknown>>): Promise<Response>;
  /** Release what a composed door holds. For tests; a Worker never calls it. */
  close(): Promise<void>;
}

/** A setting the Worker cannot serve without. The message names it and the fix. */
export class WorkerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerConfigError";
  }
}

// A Worker is reached by its public name, on 443. Declared, not detected: it
// makes the bind NON-loopback, which is what puts the door's own fail-closed
// rule in force — no auth configured, or the local-only posture, refuses.
const PUBLIC_BIND = { host: "0.0.0.0", port: 443 } as const;

const REFUSAL = JSON.stringify({
  error:
    "this record cannot be served right now — its Worker is not configured to serve it. " +
    "The cause is in the Worker's log, not in this reply.",
});

interface Booted {
  readonly composition: Composition;
  readonly door: Door;
}

export function defineWorker(options: WorkerOptions): WorkerHost {
  const binding = options.database ?? "HYPERDRIVE";
  let booted: Promise<Booted> | null = null;

  const boot = async (env: Readonly<Record<string, unknown>>): Promise<Booted> => {
    for (const [name, value] of Object.entries(env)) {
      if (typeof value === "string") process.env[name] = value;
    }
    const database = env[binding] as { connectionString?: unknown } | undefined;
    if (typeof database?.connectionString !== "string" || database.connectionString === "") {
      throw new WorkerConfigError(
        `no database binding named ${binding} — add a Hyperdrive binding with that name to the ` +
          "Worker's configuration (or pass `database:` to defineWorker with the name you used). " +
          "The door reads its database from the binding, never from a variable.",
      );
    }
    // On the Node host an unset key is a per-process key and a boot-report
    // line. Here "process" is an instance that lives for seconds, so a search
    // token minted by one would be refused by the next: every citation an
    // agent holds would stop resolving between two of its own calls.
    if ((process.env["KSOR_SNAPSHOT_KEYS"] ?? "").trim() === "") {
      throw new WorkerConfigError(
        "KSOR_SNAPSHOT_KEYS is not set — on a Worker every instance would mint its own signing " +
          "key, so a search token from one request would be refused by the next. Set it as a " +
          "secret (`kid=<base64url secret>`), shared by every instance.",
      );
    }
    process.env["KSOR_DB_CONNECT_PER_REQUEST"] ??= "1";
    const composition = await composeFrom({
      instanceText: options.instance,
      registration: options.registration,
      version: options.version ?? "0.0.0",
      dsn: database.connectionString,
      // The platform files `console.error` as an error, and a healthy start is not one.
      report: console.log,
    });
    try {
      return { composition, door: await createDoor(composition, { bind: PUBLIC_BIND }) };
    } catch (error) {
      await composition.pool.end().catch(() => undefined);
      throw error;
    }
  };

  return {
    async fetch(request, env) {
      booted ??= boot(env);
      let ready: Booted;
      try {
        ready = await booted;
      } catch (error) {
        // Tried again on the next request: a refusal here is a setting someone
        // is about to fix, or a database that is still waking.
        booted = null;
        const slug = (error as { slug?: unknown } | null)?.slug;
        const cause =
          (typeof slug === "string" ? `${slug} — ` : "") +
          (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
        console.error(`ksor worker: cannot serve — ${cause}`);
        return new Response(REFUSAL, {
          status: 503,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      }
      return ready.door.fetch(request);
    },
    async close() {
      const pending = booted;
      booted = null;
      if (pending === null) return;
      const ready = await pending.catch(() => null);
      if (ready === null) return;
      await ready.door.close();
      await ready.composition.pool.end();
    },
  };
}
