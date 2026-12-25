import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildDefaultGateway,
  buildServer,
  listServedTools,
  type ServiceContext,
} from "@panaversity/ksor-content-gateway";

/**
 * The tool-definition sizes are printed in five documents and called "exact".
 * They were measured two ways at once: the "all three" figure is
 * `JSON.stringify(tools)` over the whole ARRAY, the per-tool figures are each
 * tool's own object, and the array carries 4 characters — `[`, `]` and two
 * separators — that no tool's row contains. So the published table did not add
 * up, in a number every document called exact.
 *
 * This pins both measurements against the real served surface and requires
 * every document that prints them to also print the reconciliation, so a
 * reader can check the arithmetic and a code change that moves a description
 * fails here instead of quietly making five documents wrong.
 *
 * A RELEASED CHANGELOG NOTE IS NOT ONE OF THEM. The list used to include a
 * consumed changeset, read back out of CHANGELOG.md — which made every future
 * growth of the surface demand that a shipped release note be rewritten to
 * match the present. A release note records what was measured THEN; forcing it
 * to agree with now is how a changelog starts lying. The living documents are
 * checked; history is left alone.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Registration only closes over ctx; nothing here reaches Postgres. */
const STUB = {
  instance: { instructions: "This record is authoritative for the acceptance suite." },
  pool: null,
  ring: null,
} as unknown as ServiceContext;

/** `1234` -> `1,234`, the form every one of these documents prints. */
function grouped(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * The rule the published tables already use for their token column: four
 * characters to the token, halves up. Written down here because it was only
 * ever implicit in the numbers, which is how one copy of them drifted.
 */
function tokens(chars: number): number {
  return Math.round(chars / 4);
}

describe("the documented tool-definition sizes", () => {
  it("are two measurements, and the array carries exactly 4 characters no tool's row does", async () => {
    const tools = await listServedTools(buildServer(STUB, "0.0.0", buildDefaultGateway));
    // The WIRE shape: in-process, optional keys are present with `undefined`.
    const wire = JSON.parse(JSON.stringify(tools)) as ReadonlyArray<{ name: string }>;

    const per = new Map(wire.map((t) => [t.name, JSON.stringify(t).length]));
    const sum = [...per.values()].reduce((a, b) => a + b, 0);
    const transmitted = JSON.stringify(wire).length;

    expect([...per.keys()].sort()).toEqual(["outline", "read", "search"]);
    expect(sum).toBe(18104);
    expect(transmitted).toBe(18108);
    // Named so a failure says WHY the two differ rather than only that they do.
    expect(transmitted - sum).toBe(2 /* brackets */ + (wire.length - 1) /* separators */);
  });

  it("are printed with their reconciliation everywhere they are called exact", async () => {
    const tools = await listServedTools(buildServer(STUB, "0.0.0", buildDefaultGateway));
    const wire = JSON.parse(JSON.stringify(tools)) as ReadonlyArray<{ name: string }>;
    const per = new Map(wire.map((t) => [t.name, JSON.stringify(t).length]));
    const sum = [...per.values()].reduce((a, b) => a + b, 0);
    const transmitted = JSON.stringify(wire).length;

    // Every document that prints the transmitted figure must also print the
    // per-tool sum, or its rows cannot be checked against each other.
    const documents = [
      "packages/ksor/docs/tool-surface.md",
      "specs/ksor/gateway/spec.md",
      "docs/status.md",
      "docs/decisions.md",
      // Two more that quote the figure in prose rather than in a table. They
      // were the last places the array measure was still attributed to "the
      // three definitions", which is the misreading the whole exercise is about.
      "research/okf-native.md",
    ];
    for (const rel of documents) {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      expect(text, `${rel} prints the transmitted figure`).toContain(grouped(transmitted));
      expect(text, `${rel} reconciles it with the per-tool sum`).toContain(grouped(sum));
    }

    // The emitted AGENTS.md speaks in TOKENS, not characters — it is the
    // adopter's file and an agent's budget is tokens — so it is checked against
    // the same measurement through the published tables' own rule rather than
    // being made to print a character count it has no use for. Nothing guarded
    // it before: it still read 4,054 two surface changes after that stopped
    // being true, in the file a coding agent operating the record reads first.
    const scaffold = readFileSync(
      path.join(ROOT, "packages/ksor/templates/scaffold/AGENTS.md"),
      "utf8",
    );
    expect(
      scaffold,
      `the emitted AGENTS.md prints the resident cost in tokens (${grouped(tokens(transmitted))})`,
    ).toContain(`~${grouped(tokens(transmitted))} tokens`);

    // The two tables print every tool's own size, so the rows add up on the page.
    for (const rel of ["packages/ksor/docs/tool-surface.md", "specs/ksor/gateway/spec.md"]) {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      for (const [name, chars] of per) {
        expect(text, `${rel} prints ${name} = ${grouped(chars)}`).toContain(grouped(chars));
      }
    }
  });
});
