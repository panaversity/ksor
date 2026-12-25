import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthConfigError } from "@panaversity/ksor-gateway-kit";

import type { Composition } from "./compose.js";
import { createDoor } from "./http.js";
import { bootErrorLines } from "./main.js";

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

describe("a refusal never sends an owner to a setting that refuses next", () => {
  afterEach(() => vi.unstubAllEnvs());

  for (const auth of ["disabled-local", undefined]) {
    it(`KSOR_AUTH ${auth ?? "unset"} on a public address: both open settings, and who each is for`, async () => {
      vi.stubEnv("KSOR_AUTH", auth);
      const refused = createDoor(
        { requestedViewer: ["public", "staff"] } as unknown as Composition,
        {
          bind: { host: "0.0.0.0", port: 8080 },
        },
      );
      await expect(refused).rejects.toThrow(/public pages[^]*KSOR_AUTH=disabled-public/);
      await expect(refused).rejects.toThrow(
        /your own gateway[^]*KSOR_AUTH=disabled-behind-gateway/,
      );
    });
  }
});

describe("a server open to everyone that also serves a restricted group", () => {
  afterEach(() => vi.unstubAllEnvs());

  const asking = (...requestedViewer: string[]): Composition =>
    ({ requestedViewer }) as unknown as Composition;
  const start = (auth: string, host: string, viewer: Composition): Promise<unknown> => {
    vi.stubEnv("KSOR_AUTH", auth);
    return createDoor(viewer, { bind: { host, port: 8080 } });
  };

  // This machine's own address too: the setting says "everyone", and a tunnel or
  // a proxy on the same machine makes it true without this server knowing.
  for (const host of ["0.0.0.0", "127.0.0.1"]) {
    it(`is refused on ${host}, with a slug, the group, and every way out`, async () => {
      const refused = await start("disabled-public", host, asking("public", "staff", "board")).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(AuthConfigError);
      const [first, ...rest] = bootErrorLines(refused).split("\n");
      expect(first).toBe("error: ksor-open-restricted");
      const said = rest.join("\n");
      expect(said).toContain("staff, board");
      expect(said).toContain("KSOR_SSO_URL");
      expect(said).toContain("KSOR_AUDIENCE");
      expect(said).toContain("KSOR_AUTH=disabled-behind-gateway");
      expect(said.includes("KSOR_AUTH=disabled-local")).toBe(host === "127.0.0.1");
      expect(said.includes("no proxy or tunnel")).toBe(host === "127.0.0.1");
    });
  }

  for (const hosts of [
    "records.example.com",
    "localhost:8080,records.example.com:8443",
    "10.0.0.5",
  ]) {
    it(`is refused on disabled-local when KSOR_ALLOWED_HOSTS is ${hosts}`, async () => {
      vi.stubEnv("KSOR_ALLOWED_HOSTS", hosts);
      const refused = start("disabled-local", "127.0.0.1", asking("public", "staff"));
      await expect(refused).rejects.toMatchObject({ slug: "ksor-open-restricted" });
      await expect(refused).rejects.toThrow(/staff[^]*KSOR_AUTH=disabled-behind-gateway/);
      await expect(refused).rejects.toThrow(
        new RegExp(`remove ${hosts.split(",").at(-1)!} from KSOR_ALLOWED_HOSTS`),
      );
      // Public pages alone are nobody's secret, so that server starts as before.
      await expect(start("disabled-local", "127.0.0.1", asking("public"))).resolves.toBeDefined();
      // …and disabled-public must not offer the setting that refuses next.
      await expect(
        start("disabled-public", "127.0.0.1", asking("public", "staff")),
      ).rejects.not.toThrow(/KSOR_AUTH=disabled-local/);
    });
  }

  it("starts on disabled-local when every allowed host is this machine", async () => {
    vi.stubEnv("KSOR_ALLOWED_HOSTS", "localhost:8080, LOCALHOST,127.0.0.1:8080,[::1]:8080,[::1]");
    await expect(
      start("disabled-local", "127.0.0.1", asking("public", "staff")),
    ).resolves.toBeDefined();
  });

  it("is refused although sign-in settings are there, because KSOR_AUTH wins over them", async () => {
    vi.stubEnv("KSOR_SSO_URL", "https://sso.example.com");
    vi.stubEnv("KSOR_MCP_RESOURCE_URL", "https://records.example.com/mcp");
    vi.stubEnv("KSOR_JWT_ALLOWED_AUDIENCES", "https://records.example.com/mcp");
    await expect(start("disabled-public", "0.0.0.0", asking("public", "staff"))).rejects.toThrow(
      /remove KSOR_AUTH/,
    );
  });
});
