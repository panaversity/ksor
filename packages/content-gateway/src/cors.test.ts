/**
 * CORS on the door: which browser origins may READ an answer.
 *
 * The Origin gate (rebind.test.ts) decides who may ASK. This decides who is
 * told they may read the reply, and the half that matters is who is NOT: a
 * header granted to an origin the operator never listed turns every signed-in
 * user's browser into a way to read this record from someone else's page.
 */
import { describe, expect, it } from "vitest";

import { corsHeaders, preflightHeaders, type Security } from "./http.js";

const listed: Security = { hosts: null, origins: new Set(["https://app.example.com"]) };
const ungated: Security = { hosts: null, origins: null };

describe("corsHeaders — who may read a reply", () => {
  it("grants a listed origin, echoing it exactly as sent and never a wildcard", () => {
    const headers = corsHeaders(listed, "/mcp", "https://app.example.com");
    expect(headers).toEqual({
      "access-control-allow-origin": "https://app.example.com",
      "access-control-expose-headers": "WWW-Authenticate, MCP-Protocol-Version",
      vary: "Origin",
    });
  });

  it("matches case-insensitively, as the Origin gate does", () => {
    expect(
      corsHeaders(listed, "/mcp", "HTTPS://App.Example.com")?.["access-control-allow-origin"],
    ).toBe("HTTPS://App.Example.com");
  });

  it("grants the sign-in metadata document too — a browser client must read it to find the SSO", () => {
    expect(
      corsHeaders(listed, "/.well-known/oauth-protected-resource/mcp", "https://app.example.com"),
    ).not.toBeNull();
  });

  it.each([
    ["an origin that is not listed", listed, "/mcp", "https://evil.example.com"],
    ["a request with no Origin (every non-browser client)", listed, "/mcp", undefined],
    [
      "a door with no Origin allow-list — CORS is opt-in",
      ungated,
      "/mcp",
      "https://app.example.com",
    ],
    [
      "the health probe, which no browser client needs",
      listed,
      "/health",
      "https://app.example.com",
    ],
    ["the readiness probe", listed, "/ready", "https://app.example.com"],
  ] as const)("grants nothing to %s", (_name, security, path, origin) => {
    expect(corsHeaders(security, path, origin)).toBeNull();
  });

  it("never allows credentials: the door reads a bearer header, not a cookie", () => {
    const headers = corsHeaders(listed, "/mcp", "https://app.example.com") ?? {};
    expect(Object.keys(headers)).not.toContain("access-control-allow-credentials");
  });
});

describe("preflightHeaders — the browser's question before it asks", () => {
  const ask = (over: Partial<Parameters<typeof preflightHeaders>[1]> = {}) =>
    preflightHeaders(listed, {
      method: "OPTIONS",
      path: "/mcp",
      origin: "https://app.example.com",
      requestMethod: "POST",
      requestHeaders: "authorization, content-type, mcp-protocol-version",
      ...over,
    });

  it("answers a listed origin with the method the route takes and the headers it asked for", () => {
    expect(ask()).toEqual({
      "access-control-allow-origin": "https://app.example.com",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
      "access-control-max-age": "600",
      vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    });
  });

  it("offers GET, not POST, on the metadata document", () => {
    expect(
      ask({ path: "/.well-known/oauth-protected-resource/mcp", requestMethod: "GET" })?.[
        "access-control-allow-methods"
      ],
    ).toBe("GET");
  });

  it("drops anything in the requested headers that is not a header name", () => {
    expect(
      ask({ requestHeaders: "authorization, x-ok\r\nSet-Cookie: a=b, bad name, mcp-method" })?.[
        "access-control-allow-headers"
      ],
    ).toBe("authorization, mcp-method");
  });

  it("omits allow-headers when the browser asked for none", () => {
    expect(ask({ requestHeaders: undefined })).not.toHaveProperty("access-control-allow-headers");
  });

  it.each([
    ["a method the route does not take", { requestMethod: "DELETE" }],
    [
      "an OPTIONS with no Access-Control-Request-Method (not a preflight)",
      { requestMethod: undefined },
    ],
    ["a request that is not OPTIONS", { method: "POST" }],
    ["an unlisted origin", { origin: "https://evil.example.com" }],
    ["no origin", { origin: undefined }],
    ["a path CORS does not cover", { path: "/health", requestMethod: "GET" }],
  ] as const)("is not a preflight it answers: %s", (_name, over) => {
    expect(ask(over)).toBeNull();
  });

  it("answers nothing on a door with no Origin allow-list", () => {
    expect(
      preflightHeaders(ungated, {
        method: "OPTIONS",
        path: "/mcp",
        origin: "https://app.example.com",
        requestMethod: "POST",
        requestHeaders: undefined,
      }),
    ).toBeNull();
  });
});
