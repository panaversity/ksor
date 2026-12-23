/**
 * The NODE host: the door, bound to a socket, with a boot report and a drain.
 *
 * Apart from `http.ts` on purpose. The door there is a fetch handler any
 * runtime can bind; this file is the one binding that needs a Node listener,
 * and a static import of it anywhere in the door's module graph would put
 * `@hono/node-server` into the bundle of a host that has no use for it
 * (`door-portable.integration.test.ts` holds that line).
 */

import { type ServerType } from "@hono/node-server";
import { carriesStarterText } from "@panaversity/ksor-content";
import { envInt } from "@panaversity/ksor-gateway-kit";

import { listenOrExplain } from "./bind.js";
import {
  abstainPosture,
  authPosture,
  bootLine,
  snapshotPosture,
  STARTER_RECORD,
  UNDESCRIBED_RECORD,
} from "./boot-report.js";
import type { Composition } from "./compose.js";
import { createDoor } from "./http.js";
import { recordIsUndescribed } from "./server.js";

/**
 * How long a drain may take before the process exits anyway. Long enough for a
 * real in-flight exchange and a remote pool teardown; short enough that a
 * wedged shutdown is a delay, never an orphaned server holding the port.
 */
// 8s, not 10: a container runtime that scales to zero typically allows ~10s
// between SIGTERM and SIGKILL (Cloud Run's default), so a 10s deadline lands
// exactly on the kill and never gets to run. Leave headroom for the exit.
//
// Read inside runHttp, NOT at module scope. `cli.ts` imports this module
// statically, so a module-level env read evaluates before `main()` calls
// `loadDotEnv()` — the knob would be frozen at its default and an adopter
// setting KSOR_DRAIN_TIMEOUT_MS in `.env` would silently change nothing. This
// is the same ESM-ordering trap that shipped a different setting inert in
// 0.0.4, and the two sibling knobs below (`maxBodyBytes`, `maxInflight`) are
// read inside the function for exactly this reason (round-4 review of #43,
// confirmed independently by two reviewers against the shipped bundle:
// dist/cli.mjs initialises the const ~5000 lines before loadDotEnv runs).
const drainTimeoutMs = (): number =>
  envInt(process.env, "KSOR_DRAIN_TIMEOUT_MS", 8_000, { minimum: 100 });

export async function runHttp(composition: Composition): Promise<ServerType> {
  const door = await createDoor(composition);
  const { auth, bind, loopback, keyLines } = door;
  const { ctx, instance, pool, requestedViewer } = composition;
  // AWAIT the bind: EADDRINUSE / EACCES / an unroutable host must reach the
  // CLI exit contract in main(), not escape as an uncaught 'error' event and
  // a stack trace (review, 2026-08-19) — and must arrive there with a REMEDY,
  // which is what `bind.ts` adds. The boot line prints AFTER binding.
  const server = await listenOrExplain(door.fetch, bind);
  // The two lines that decide whether an operator should trust what happens
  // next, said plainly: who may ask, and what the record will refuse.
  if (recordIsUndescribed(instance.instructions)) {
    console.error(bootLine("identity", UNDESCRIBED_RECORD));
  } else if (carriesStarterText(instance.instructions)) {
    console.error(bootLine("identity", STARTER_RECORD));
  }
  console.error(
    bootLine(
      "auth",
      authPosture(
        auth,
        { host: bind.host, loopback },
        // The ASK, not `ctx.viewer`: a cold start holds the fail-closed
        // `[public]` until the boot checks pass, and a warning that quietly
        // downgraded itself because the database happened to be asleep is the
        // opposite of what this line is for. The ask is never an understatement
        // — an unvalidated door serves nothing at all.
        requestedViewer,
      ),
    ),
  );
  for (const line of keyLines) console.error(line);
  // Only when the assumption behind the default has stopped holding.
  const snapshot = snapshotPosture(ctx.ring.active, loopback);
  if (snapshot !== null) console.error(bootLine("snapshot", snapshot));
  console.error(
    bootLine("abstain", abstainPosture(instance.abstain.vectorFloor, instance.abstain.floorDigest)),
  );
  console.error(bootLine("serving", `http://${bind.host}:${bind.port}/mcp`));

  // Drain: close the listener FIRST, then the pool in its callback — the pool
  // must not be torn down under in-flight work (review, 2026-08-19).
  let draining = false;
  const drainDeadlineMs = drainTimeoutMs();
  const shutdown = (): void => {
    // A second signal must not re-enter: `process.once` covers one signal each,
    // but SIGTERM followed by SIGINT called this twice and ended the pool twice.
    if (draining) return;
    draining = true;
    // SAY SO. Attaching a SIGTERM/SIGINT listener suppresses Node's default
    // terminate, so from here on this process exits only because we let it —
    // and it used to do that silently, which is how a stopped-looking server
    // could still be holding its port with the operator's prompt already back
    // (review 2026-08-20, an orphan found running long after).
    console.error("ksor gateway: draining…");
    // A hard deadline. Both closes below are unawaited network teardowns with
    // no bound of their own; against a remote pooler either can hang, and an
    // idle pooled socket keeps the event loop alive, so a hang here is an
    // unkillable server rather than a slow one. Unref'd so it never DELAYS a
    // clean exit — it only catches one that never arrives.
    const deadline = setTimeout(() => {
      // Non-zero: the drain did NOT finish, and a supervisor reading exit 0
      // would record a clean stop for one that dropped work.
      console.error(`ksor gateway: drain exceeded ${drainDeadlineMs}ms — exiting anyway`);
      process.exit(75);
    }, drainDeadlineMs);
    deadline.unref();

    server.close(() => {
      // Close the MCP handler INSIDE the listener's callback, beside the pool:
      // once closed it throws "This MCP handler has been closed" for any new
      // fetch, which would escape as a bare 500 for requests still in the drain
      // window. The listener stops accepting first, in-flight exchanges finish,
      // then both are torn down (security re-verification, 2026-08-20).
      void Promise.allSettled([door.close(), pool.end()]).then(() => {
        clearTimeout(deadline);
        console.error("ksor gateway: stopped");
      });
    });
    // close() waits for EXISTING connections to end; an idle keep-alive MCP
    // client (between requests) would keep its callback from ever firing — and
    // thus pool.end() from running — until SIGKILL. Close idle sockets so the
    // drain actually completes (review 2026-08-19).
    (server as { closeIdleConnections?: () => void }).closeIdleConnections?.();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  return server;
}
