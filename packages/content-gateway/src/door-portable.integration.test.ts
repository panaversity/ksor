/**
 * The door must be importable by a host that has no Node listener
 * (specs/ksor/workers §8.4, step 3).
 *
 * `createDoor` returns a fetch handler, and a runtime that hands it Requests
 * has no use for `@hono/node-server` — but a static import anywhere in the
 * door's module graph drags it into that runtime's bundle all the same. The
 * Node listener therefore lives in `node-host.ts`, and this holds the line:
 * nothing reachable from `http.ts` may import it.
 *
 * A SOURCE assertion, because that is where the defect would live: the Node
 * host works either way, so no behavioural test here could go red.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = path.dirname(fileURLToPath(import.meta.url));
const NODE_ONLY = ["@hono/node-server", "node:http", "node:https", "node:net"];

/** Every module reachable from `entry` through relative imports, with what each imports. */
function closure(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const queue = [path.join(SRC, entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const text = readFileSync(file, "utf8");
    // Type-only imports are erased, so they bundle nothing.
    const specifiers = [
      ...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gms),
    ]
      .filter((match) => !/^import\s*\{\s*type\s[^,}]*\}\s*from/.test(match[0]))
      .map((match) => match[1]!);
    seen.set(file, specifiers);
    for (const specifier of specifiers) {
      if (!specifier.startsWith(".")) continue;
      const target = path.join(path.dirname(file), specifier.replace(/\.js$/, ".ts"));
      if (existsSync(target)) queue.push(target);
    }
  }
  return seen;
}

describe("the door carries no Node listener", () => {
  it("nothing reachable from http.ts imports a Node-only server module", () => {
    const offenders = [...closure("http.ts")]
      .flatMap(([file, specifiers]) =>
        specifiers
          .filter((specifier) => NODE_ONLY.includes(specifier))
          .map((specifier) => `${path.relative(SRC, file)} imports ${specifier}`),
      )
      .sort();
    expect(
      offenders,
      "a host with no Node listener bundles everything http.ts reaches — move the import to node-host.ts",
    ).toEqual([]);
  });

  it("nothing reachable from the Worker host imports one either", () => {
    const offenders = [...closure("worker-host.ts")]
      .flatMap(([file, specifiers]) =>
        specifiers
          .filter((specifier) => NODE_ONLY.includes(specifier))
          .map((specifier) => `${path.relative(SRC, file)} imports ${specifier}`),
      )
      .sort();
    expect(offenders, "a Worker bundles everything worker-host.ts reaches").toEqual([]);
  });

  it("the Node host is where the listener lives, and it is built on createDoor", () => {
    const host = readFileSync(path.join(SRC, "node-host.ts"), "utf8");
    expect(host).toContain('from "./bind.js"');
    expect(host).toMatch(/await createDoor\(composition\)/);
  });
});
