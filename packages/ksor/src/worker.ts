/**
 * The Worker host: `@panaversity/ksor/worker`.
 *
 * The one import a record's Worker entry needs to serve its MCP door on a
 * runtime with no filesystem and no listening socket (Cloudflare Workers):
 *
 * ```ts
 * import instance from "./instance.md";
 * import registration from "./system/gateways/content.ts";
 * import { defineWorker } from "@panaversity/ksor/worker";
 *
 * export default defineWorker({ instance, registration });
 * ```
 *
 * Kept apart from the package's main entry on purpose: that entry carries the
 * CLI and the Node host, and a Worker bundles whatever its imports reach.
 */

import {
  defineWorker as defineWorkerHost,
  type WorkerHost,
  type WorkerOptions,
} from "@panaversity/ksor-content-gateway/worker-host";

// Inlined by the build: a Worker has no `package.json` to read at run time.
import pkg from "../package.json" with { type: "json" };

/** Serve a record's MCP door from a Worker. The version defaults to this package's. */
export function defineWorker(options: WorkerOptions): WorkerHost {
  return defineWorkerHost({ version: pkg.version, ...options });
}

export {
  WorkerConfigError,
  type WorkerHost,
  type WorkerOptions,
} from "@panaversity/ksor-content-gateway/worker-host";
