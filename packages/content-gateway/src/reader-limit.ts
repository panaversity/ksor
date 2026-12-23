/**
 * How many requests one signed-in reader may make in a minute.
 *
 * A search costs an embedding call, so on a public record one person or bot
 * could run up the owner's bill. The in-flight cap bounds how much is served at
 * once, for everyone together; it does not say whose turn it is.
 *
 * The key is the VERIFIED identity, never an address: assistants call from
 * shared addresses, so a limit by address would stop many readers for one.
 *
 * Held in memory, so it counts for ONE process. Several instances each allow
 * the full number, which the docs state; a shared counter would add a database
 * write to every call.
 */

import { AuthConfigError } from "@panaversity/ksor-gateway-kit";

export const READER_LIMIT_ENV = "KSOR_READER_LIMIT_PER_MINUTE";

const MINUTE_MS = 60_000;
/** Forget readers who are back at a full allowance once this many are remembered. */
const SWEEP_AT = 1_000;

/**
 * The configured limit, or null when none is set. A value that is not a whole
 * number REFUSES to start: falling back to "no limit" would remove the one
 * thing the owner set it for, and nothing would look wrong.
 */
export function readerLimitFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): number | null {
  const raw = (env[READER_LIMIT_ENV] ?? "").trim();
  if (raw === "") return null;
  if (!/^[1-9]\d{0,8}$/.test(raw)) {
    throw new AuthConfigError(
      `${READER_LIMIT_ENV}=${JSON.stringify(raw)} is not a whole number of 1 or more\n` +
        "  why: starting without the limit you asked for would leave each reader unlimited\n" +
        `  fix: set ${READER_LIMIT_ENV}=60, or remove it for no limit`,
    );
  }
  return Number(raw);
}

export interface ReaderLimit {
  /** Spend `cost` for this reader: 0 when allowed, else the seconds to wait. */
  take(reader: string, cost: number): number;
}

/** An allowance that refills steadily: a full minute's worth at once, then one every 60/limit seconds. */
export function readerLimit(perMinute: number, now: () => number = Date.now): ReaderLimit {
  const readers = new Map<string, { left: number; at: number }>();
  const refilled = (entry: { left: number; at: number }, at: number): number =>
    Math.min(perMinute, entry.left + ((at - entry.at) * perMinute) / MINUTE_MS);
  return {
    take(reader, cost) {
      const at = now();
      if (readers.size >= SWEEP_AT) {
        for (const [key, entry] of readers)
          if (refilled(entry, at) >= perMinute) readers.delete(key);
      }
      const seen = readers.get(reader);
      const left = seen === undefined ? perMinute : refilled(seen, at);
      if (cost > left) {
        // Not spent: a refused request must not push the wait further away.
        readers.set(reader, { left, at });
        return Math.max(1, Math.ceil(((Math.min(cost, perMinute) - left) * 60) / perMinute));
      }
      readers.set(reader, { left: left - cost, at });
      return 0;
    },
  };
}

/** What a POST body costs: one per JSON-RPC message, so a batch is not a way round. */
export function messageCount(body: unknown): number {
  return Array.isArray(body) ? Math.max(1, body.length) : 1;
}
