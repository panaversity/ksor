/**
 * The site reads `NEXT_PUBLIC_*` from the record's root `.env` — the same file
 * the `ksor` CLI reads — so the two must agree on what a line means.
 *
 * Reported from a live project, 2026-12-22: the site parsed the file with its
 * own regular expression, which kept everything after `=`, so
 * `NEXT_PUBLIC_KSOR_SSO_URL=https://sso.example.com   # our issuer` built a
 * sign-in address ending in `# our issuer`. Sign-in could not work and the
 * build said nothing.
 */
import { describe, expect, it } from "vitest";

import { publicEnvFrom, signInNotice } from "../templates/scaffold/system/site/lib/public-env.mjs";

describe("publicEnvFrom — the root .env, as the site's build reads it", () => {
  it("drops a comment after a value, as the CLI's parser does", () => {
    expect(
      publicEnvFrom(
        [
          "NEXT_PUBLIC_KSOR_SSO_URL=https://sso.example.com   # our issuer",
          "NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI=https://x.example.com/auth/callback # comment",
        ].join("\n"),
      ),
    ).toEqual({
      NEXT_PUBLIC_KSOR_SSO_URL: "https://sso.example.com",
      NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI: "https://x.example.com/auth/callback",
    });
  });

  it("keeps a # that is part of a quoted value", () => {
    expect(publicEnvFrom('NEXT_PUBLIC_NOTE="a # b"   # trailing')).toEqual({
      NEXT_PUBLIC_NOTE: "a # b",
    });
  });

  it("takes only NEXT_PUBLIC_ names: nothing else may reach a browser bundle", () => {
    expect(
      publicEnvFrom(
        ["KSOR_DB_URL=postgres://u:p@h/db", "GEMINI_API_KEY=secret", "NEXT_PUBLIC_A=1"].join("\n"),
      ),
    ).toEqual({ NEXT_PUBLIC_A: "1" });
  });

  it("reads quotes, blank lines, comment lines and CRLF the ordinary way", () => {
    expect(
      publicEnvFrom(
        "# heading\r\n\r\nNEXT_PUBLIC_A='x y'\r\nNEXT_PUBLIC_B=\r\nNEXT_PUBLIC_C=plain\r\n",
      ),
    ).toEqual({ NEXT_PUBLIC_A: "x y", NEXT_PUBLIC_B: "", NEXT_PUBLIC_C: "plain" });
  });
});

describe("signInNotice — said by the build of a site with sign-in on", () => {
  const on = {
    NEXT_PUBLIC_KSOR_SSO_URL: "https://sso.example.com",
    NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID: "site",
    NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI: "https://site.example.com/auth/callback",
  };

  it("says that it makes no page private, and where the answer is", () => {
    const said = signInNotice(on);
    expect(said).toContain("does not make any page private");
    expect(said).toContain("Keeping people out of the site");
  });

  it("says nothing when no control will render", () => {
    expect(signInNotice({})).toBeNull();
    for (const name of Object.keys(on)) {
      expect(signInNotice({ ...on, [name]: " " }), name).toBeNull();
    }
  });
});
