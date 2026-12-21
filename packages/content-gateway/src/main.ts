/**
 * The composition root (oracle gateways/sor-content/main.py, adapted).
 *
 * ONE transport: stateless Streamable HTTP — the shape the production
 * content gateway ships, and the shape modern MCP clients (local coding
 * agents included) speak against a URL. There is no stdio door: a second
 * transport forks every skill, test, and recipe for no capability a URL
 * lacks (AGENTS.md "one obvious way"; owner direction 2026-08-19).
 *
 * The bind decides the posture: unset PORT/host → loopback (127.0.0.1),
 * the dev door, DNS-rebind-protected and safe with auth off; a public bind
 * is a deliberate act that fails closed unless auth is configured or
 * KSOR_AUTH=disabled-local is set explicitly.
 *
 * Env contract (each `KSOR_*` name descends from an oracle `SOR_*` var):
 *   KSOR_INSTANCE                path to instance.md (default ./instance.md)
 *   <instance database.dsn_env>  the DSN — the NAME comes from instance.md
 *   GEMINI_API_KEY               owed iff embedding.provider needs a key
 *   KSOR_SNAPSHOT_KEYS           kid=secret[,...]; unset = ephemeral key
 *   KSOR_MCP_HOST / KSOR_MCP_PORT  bind (loopback unless PORT — deliberate)
 *   KSOR_SSO_URL + KSOR_MCP_RESOURCE_URL + KSOR_JWT_ALLOWED_AUDIENCES  public door
 *   KSOR_AUTH=disabled-local         the deliberate unauthenticated opt-out
 *
 * Exit codes follow the ksor CLI contract: refusal 1, environment 3 —
 * always a remedied message, never a stack trace.
 */

import path from "node:path";

import { ContentStoreError } from "@panaversity/ksor-content";
import { AuthConfigError, RequiredEnvError } from "@panaversity/ksor-gateway-kit";

import { BindError } from "./bind.js";
import { compose } from "./compose.js";
import { runHttp } from "./node-host.js";

/**
 * The version the MCP server reports to clients. Overridden by the bundling
 * CLI, which knows the published version — a hardcoded constant made every
 * released `ksor serve` announce 0.0.0 to every client (verified live by
 * probe; review 2026-08-20).
 */
/**
 * Fallback only. The bundling CLI knows the PUBLISHED version and passes it to
 * `main(version)`; a module-level env read cannot work here, because this
 * module is evaluated by the CLI's static import BEFORE the CLI's own main()
 * body could set an env var (ESM evaluation order — the reason the previous
 * attempt at this shipped inert in 0.0.4).
 */
export const GATEWAY_VERSION = "0.0.0";

/**
 * The first stderr line a refused boot prints: the machine-readable slug,
 * ALONE — the contract `packages/ksor/docs/index.md` states and `ksor build`
 * already kept.
 *
 * Two conventions exist in this codebase for carrying a slug on an exception —
 * at the head of the message (the gateway loader) and beside it as a field (the
 * instance reader) — and this prints it ONCE either way. Printing it twice is
 * the same defect this change removed from serve's instance refusals: a second
 * line that costs a reader a comparison and never says anything new.
 */
export function bootErrorLines(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const slug = (error as { slug?: unknown } | null)?.slug;
  if (typeof slug !== "string" || slug === "") return `error: ${message}`;
  const detail = message.startsWith(`${slug}: `) ? message.slice(slug.length + 2) : message;
  return `error: ${slug}\n${detail}`;
}

export async function main(version: string = GATEWAY_VERSION): Promise<void> {
  try {
    const composition = await compose(
      path.resolve(process.env["KSOR_INSTANCE"] ?? "instance.md"),
      version,
    );
    await runHttp(composition);
  } catch (error) {
    console.error(bootErrorLines(error));
    // ksor's exit contract: 1 refused (auth misconfiguration included —
    // the oracle used 2 there, but 2 means "not implemented" here), 3
    // environment (store unreachable, missing env). A hard exit: the pool
    // compose() may have opened would otherwise hold the event loop open
    // and a refused boot would hang instead of exiting (found live,
    // 2026-08-19).
    // A listen/bind failure (EADDRINUSE, EACCES, EADDRNOTAVAIL) is an
    // ENVIRONMENT failure (exit 3), not a refusal — the port/permission is
    // the operator's environment, not a bad config (review, 2026-08-19).
    // `BindError` preserves the errno it wrapped, so adding the remedy did not
    // move the exit code: a held port is still the environment (3). Any bind
    // failure is, whatever the errno — the port and the permission are the
    // operator's machine, never a bad configuration.
    const bindFailure =
      error instanceof BindError ||
      (error !== null &&
        typeof error === "object" &&
        typeof (error as { code?: unknown }).code === "string" &&
        /^E(ADDRINUSE|ACCES|ADDRNOTAVAIL)$/.test((error as { code: string }).code));
    const environment =
      error instanceof ContentStoreError || error instanceof RequiredEnvError || bindFailure;
    process.exit(error instanceof AuthConfigError ? 1 : environment ? 3 : 1);
  }
}
