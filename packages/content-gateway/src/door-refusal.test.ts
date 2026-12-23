import { afterEach, describe, expect, it, vi } from "vitest";

import type { Composition } from "./compose.js";
import { createDoor } from "./http.js";

describe("a public address with sign-in off", () => {
  afterEach(() => vi.unstubAllEnvs());

  // `.env` of a new project says disabled-local, so this is what a person who
  // wanted another port on their own computer meets.
  it("is refused, and says which setting changes only the port", async () => {
    vi.stubEnv("KSOR_AUTH", "disabled-local");
    vi.stubEnv("KSOR_MCP_HOST", undefined);
    vi.stubEnv("KSOR_MCP_PORT", undefined);
    vi.stubEnv("PORT", "8081");
    // Refused before the composition is looked at.
    const refused = createDoor({} as Composition);
    await expect(refused).rejects.toThrow(/refusing an UNAUTHENTICATED PUBLIC bind/);
    await expect(refused).rejects.toThrow(/KSOR_MCP_PORT=8081 instead of PORT=8081/);
  });
});
