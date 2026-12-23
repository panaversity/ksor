import { describe, expect, it } from "vitest";

import { howToSet, projectScript } from "./next-command.js";

describe("projectScript — a step in the words of the manager running this process", () => {
  // `npm_config_user_agent` is set by whichever manager spawned this process,
  // the same signal `ksor init` reads to emit the scaffold (#28). An adopter
  // who typed `npm run serve` is told `npm run refresh`, not a pnpm spelling
  // their scaffold does not carry.
  it.each([
    ["pnpm/11.22.0 npm/? node/v24.5.0 darwin arm64", "pnpm refresh"],
    ["npm/11.4.2 node/v24.5.0 darwin arm64 workspaces/false", "npm run refresh"],
    ["bun/1.3.6 npm/? node/v24.3.0 darwin arm64", "bun run refresh"],
  ])("%s → %s", (agent, expected) => {
    expect(projectScript("refresh", "ksor ingest --flip", agent)).toBe(expected);
  });

  it("names the command itself when no manager is in the loop", () => {
    // `ksor serve` typed directly, or a container's entrypoint: the scaffold's
    // script name would be a guess.
    for (const agent of ["yarn/4.0.0 npm/? node/v24", ""]) {
      expect(projectScript("refresh", "ksor ingest --flip", agent)).toBe("ksor ingest --flip");
    }
  });
});

describe("howToSet", () => {
  it("names the file ksor reads, and what to do where there is none", () => {
    const said = howToSet("KSOR_DB_URL", "postgresql://...");
    expect(said).toContain("KSOR_DB_URL=postgresql://... in .env");
    expect(said).toContain("on a server");
    expect(said).not.toMatch(/export/);
  });
});
