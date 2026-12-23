/**
 * The site reads its settings from the record's root `.env` — the same file the
 * `ksor` CLI reads — so the two must agree on what a line means.
 *
 * Reported from a live project, 2026-12-22: the site parsed the file with its
 * own regular expression, which kept everything after `=`, so
 * `NEXT_PUBLIC_KSOR_SSO_URL=https://sso.example.com   # our issuer` built a
 * sign-in address ending in `# our issuer`. Sign-in could not work and the
 * build said nothing.
 */
import { describe, expect, it } from "vitest";

import {
  readSignIn,
  signInNotice,
  signInRefusal,
  siteEnvFrom,
} from "../templates/scaffold/system/site/lib/site-env.mjs";

describe("siteEnvFrom — the root .env, as the site's build reads it", () => {
  it("drops a comment after a value, as the CLI's parser does", () => {
    expect(
      siteEnvFrom(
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
    expect(siteEnvFrom('NEXT_PUBLIC_NOTE="a # b"   # trailing')).toEqual({
      NEXT_PUBLIC_NOTE: "a # b",
    });
  });

  it("takes the site's own settings by name, and nothing else in the file", () => {
    const site = {
      KSOR_SSO_URL: "https://sso.example.com",
      KSOR_SITE_CLIENT_ID: "a",
      KSOR_SITE_CLIENT_SECRET: "b",
      KSOR_SITE_SESSION_SECRET: "c",
      KSOR_SITE_SESSION_DAYS: "7",
      KSOR_SITE_KEEP_TOKENS: "1",
      KSOR_SITE_SIGN_OUT_URL: "https://sso.example.com/out",
      KSOR_SITE_ORIGIN: "http://localhost:3000",
      NEXT_PUBLIC_A: "1",
    };
    const others = {
      KSOR_DB_URL: "postgres://u:p@h/db",
      KSOR_SNAPSHOT_KEYS: "k=v",
      GEMINI_API_KEY: "secret",
      KSOR_SITE_SOMETHING_ELSE: "x",
    };
    const text = Object.entries({ ...site, ...others }).map(([name, value]) => `${name}=${value}`);
    expect(siteEnvFrom(text.join("\n"))).toEqual(site);
  });

  it("reads quotes, blank lines, comment lines and CRLF the ordinary way", () => {
    expect(
      siteEnvFrom(
        "# heading\r\n\r\nNEXT_PUBLIC_A='x y'\r\nNEXT_PUBLIC_B=\r\nNEXT_PUBLIC_C=plain\r\n",
      ),
    ).toEqual({ NEXT_PUBLIC_A: "x y", NEXT_PUBLIC_B: "", NEXT_PUBLIC_C: "plain" });
  });
});

const BUILT = { siteUrl: "https://handbook.example", basePath: "" };
const ON = {
  KSOR_SITE_CLIENT_ID: "record-site",
  KSOR_SSO_URL: "https://sso.example.com/",
  KSOR_SITE_SESSION_SECRET: "x".repeat(32),
};

describe("readSignIn", () => {
  const wrong = (env: Record<string, string>, built = BUILT): string[] =>
    (readSignIn({ ...ON, ...env }, built)?.problems ?? []).map(({ name }) => name);

  it("is off unless a client id is set, whatever else is", () => {
    expect(readSignIn({}, BUILT)).toBeNull();
    expect(readSignIn({ ...ON, KSOR_SITE_CLIENT_ID: "  " }, BUILT)).toBeNull();
  });

  it("needs a client id, a provider and a secret, and has thirty days and no tokens by default", () => {
    expect(readSignIn(ON, BUILT)).toEqual({
      problems: [],
      settings: {
        issuer: "https://sso.example.com",
        clientId: "record-site",
        clientSecret: null,
        sessionSecret: "x".repeat(32),
        sessionSeconds: 30 * 24 * 60 * 60,
        keepTokens: false,
        signOutUrl: null,
        origin: "https://handbook.example",
        basePath: "",
      },
    });
  });

  it("names every setting that is missing or cannot be used", () => {
    expect(wrong({ KSOR_SSO_URL: "", KSOR_SITE_SESSION_SECRET: "" })).toEqual([
      "KSOR_SSO_URL",
      "KSOR_SITE_SESSION_SECRET",
    ]);
    expect(wrong({}, { siteUrl: "", basePath: "" })).toEqual(["site.url"]);
    expect(wrong({}, { siteUrl: "http://handbook.example", basePath: "" })).toEqual(["site.url"]);
    for (const [name, values] of Object.entries({
      KSOR_SSO_URL: ["sso.example.com", "http://sso.example.com", "ftp://sso.example.com"],
      KSOR_SITE_ORIGIN: ["handbook", "http://handbook.example", "https://handbook.example/a"],
      KSOR_SITE_SESSION_SECRET: ["x".repeat(31)],
      KSOR_SITE_SESSION_DAYS: ["0", "-1", "1.5", "401", "forever", "1e2"],
      KSOR_SITE_KEEP_TOKENS: ["yes", "true", "2"],
      KSOR_SITE_SIGN_OUT_URL: ["/logout", "http://sso.example.com/out"],
    })) {
      for (const value of values)
        expect(wrong({ [name]: value }), `${name}=${value}`).toEqual([name]);
    }
  });

  it("allows http only for this computer", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "site.localhost"]) {
      expect(wrong({ KSOR_SITE_ORIGIN: `http://${host}` }), host).toEqual([]);
    }
    for (const host of ["localhost.example", "127.0.0.1.example", "10.0.0.1", "0.0.0.0"]) {
      expect(wrong({ KSOR_SITE_ORIGIN: `http://${host}` }), host).toEqual(["KSOR_SITE_ORIGIN"]);
    }
  });

  it("takes a laptop's address over the published one", () => {
    const env = { ...ON, KSOR_SITE_ORIGIN: "http://localhost:3000" };
    expect(readSignIn(env, { siteUrl: "", basePath: "" })?.settings.origin).toBe(
      "http://localhost:3000",
    );
  });
});

describe("signInRefusal — a build that may not go ahead", () => {
  it("is silent when sign-in is off, or complete", () => {
    expect(signInRefusal({}, BUILT)).toBeNull();
    expect(signInRefusal(ON, BUILT)).toBeNull();
  });

  it("does not ask a build for the session secret, which would leave it in an image", () => {
    expect(signInRefusal({ ...ON, KSOR_SITE_SESSION_SECRET: "" }, BUILT)).toBeNull();
  });

  it("names the provider or the site's address when it is missing", () => {
    const said = signInRefusal({ KSOR_SITE_CLIENT_ID: "a" }, { siteUrl: "", basePath: "" });
    expect(said?.split("\n")[0]).toBe("error: ksor-sign-in-incomplete");
    expect(said).toContain("KSOR_SSO_URL is not set");
    expect(said).toContain("site.url is not set in instance.md");
  });

  const OLD = {
    NEXT_PUBLIC_KSOR_SSO_URL: "https://sso.example.com",
    NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID: "old-client",
    NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI: "https://handbook.example/auth/callback",
  };

  it.each(Object.keys(OLD))("stops while %s is set, even beside the new ones", (name) => {
    const said = signInRefusal({ ...ON, [name]: "x" }, BUILT);
    expect(said?.split("\n")[0]).toBe("error: ksor-sign-in-moved");
    expect(said).toContain(name);
    expect(signInRefusal({ [name]: " " }, BUILT)).toBeNull();
  });

  it("gives the new lines with the old values, and says a static host cannot do it", () => {
    const said = signInRefusal(OLD, BUILT);
    expect(said).toContain("KSOR_SITE_CLIENT_ID=old-client\n");
    expect(said).toContain("KSOR_SSO_URL=https://sso.example.com\n");
    expect(said).toContain("KSOR_SITE_SESSION_SECRET=");
    expect(said).toMatch(/GitHub Pages, S3 or another static host cannot offer it/);
    expect(said, "the address is the same one").not.toContain("not the address you use today");
  });

  it("gives both callback addresses when the registered one has to change", () => {
    const old = {
      ...OLD,
      NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI: "https://old.example/auth/callback/",
    };
    const said = signInRefusal(old, { ...BUILT, basePath: "/a" });
    expect(said).toContain("https://handbook.example/a/auth/callback\n");
    expect(said).toContain("https://old.example/auth/callback/\n");
  });

  // Upgrading a real 0.0.60 project printed "send readers back to <site.url in
  // instance.md>/auth/callback, which is not the address you use today" and never
  // said to set site.url, so the build after it stopped again (2026-12-23).
  it("says to set site.url when nothing gives the site's address, with the one the old lines hold", () => {
    const said = signInRefusal(OLD, { siteUrl: "", basePath: "" });
    expect(said).toMatch(/set site\.url in instance\.md to the address your readers open/i);
    expect(said).toContain("https://handbook.example\n");
    expect(said).toContain("send readers back to https://handbook.example/auth/callback\n");
    expect(said).not.toContain("<site.url");
    expect(said, "nothing to compare it with").not.toContain("not the address you use today");

    const nothing = signInRefusal(
      { ...OLD, NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI: "" },
      { siteUrl: "", basePath: "/a" },
    );
    expect(nothing).toMatch(/set site\.url in instance\.md to the address your readers open/i);
    expect(nothing).toContain(
      "send readers back to https://your-site.example.com/a/auth/callback\n",
    );
  });

  it("does not ask for site.url when the address is known", () => {
    expect(signInRefusal(OLD, BUILT)).not.toContain("site.url");
  });
});

describe("signInNotice — what a build says about sign-in", () => {
  it("says that it makes no page private, and where the answer is", () => {
    const said = signInNotice(ON, BUILT);
    expect(said).toContain("does not make any page private");
    expect(said).toContain("Keeping people out of the site");
  });

  it("gives the two addresses to register, and never the secret", () => {
    const said = signInNotice(ON, { ...BUILT, basePath: "/a" });
    expect(said).toContain("https://handbook.example/a/auth/callback\n");
    expect(said).toMatch(/https:\/\/handbook\.example\/a\/$/);
    expect(said).not.toContain(ON.KSOR_SITE_SESSION_SECRET);
  });

  it("says nothing when sign-in is off, and the provider is for the agent server only", () => {
    expect(signInNotice({}, BUILT)).toBeNull();
    expect(signInNotice({ KSOR_SSO_URL: ON.KSOR_SSO_URL }, BUILT)).toBeNull();
    expect(signInNotice({ KSOR_SITE_CLIENT_SECRET: " " }, BUILT)).toBeNull();
  });

  it("says in one line that sign-in is off, when its other settings are there", () => {
    const { KSOR_SITE_CLIENT_ID: _, ...rest } = ON;
    const said = signInNotice({ ...rest, KSOR_SITE_CLIENT_SECRET: "s3cret" }, BUILT);
    expect(said).toBe(
      "[ksor] sign-in is off, because KSOR_SITE_CLIENT_ID is not set. Without it these do " +
        "nothing: KSOR_SITE_CLIENT_SECRET, KSOR_SITE_SESSION_SECRET",
    );
    expect(signInRefusal(rest, BUILT), "and the build goes on").toBeNull();
  });
});
