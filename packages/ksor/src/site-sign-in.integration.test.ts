/**
 * Sign-in on the site's server, against a provider that signs real tokens.
 *
 * The shipped files under `system/site/lib/server/` are run as they are: each
 * address is a function from a `Request` to a `Response`, so no build is needed
 * to try every refusal. That Next.js serves them as written is
 * `site-server.integration.test.ts`'s job.
 */
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CLIENT_ID, CLIENT_SECRET, type Provider, startProvider } from "./test-provider.js";

type Answer = (request: Request) => Promise<Response>;
interface Session {
  safeReturn(at: { readonly origin: string; readonly basePath: string }, value: string): string;
}
interface Handlers {
  readonly login: Answer;
  readonly callback: Answer;
  readonly logout: Answer;
  readonly me: Answer;
}

const SITE = "https://handbook.example";
const SECRET = "a-secret-of-thirty-two-characters-or-more";
const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

let handlers: Handlers;
let provider: Provider;
let basePath = "";
let logged: string[] = [];

/**
 * A new server: nothing remembered from the one before.
 *
 * The `?site` keeps `tsc` out: these files are checked by the site's own
 * tsconfig, which resolves imports as Next.js does and not as Node.js does.
 */
async function restart(): Promise<Handlers> {
  vi.resetModules();
  // @ts-expect-error -- see above
  return (await import("../templates/scaffold/system/site/lib/server/handlers.ts?site")) as Handlers;
}

function settings(more: Record<string, string> = {}): void {
  for (const [name, value] of Object.entries({
    KSOR_SITE_CLIENT_ID: CLIENT_ID,
    KSOR_SITE_CLIENT_SECRET: CLIENT_SECRET,
    KSOR_SSO_URL: provider.issuer,
    KSOR_SITE_SESSION_SECRET: SECRET,
    KSOR_SITE_SESSION_DAYS: "",
    KSOR_SITE_KEEP_TOKENS: "",
    KSOR_SITE_SIGN_OUT_URL: "",
    KSOR_SITE_ORIGIN: "",
    SITE_URL_AT_BUILD: SITE,
    SITE_BASE_PATH_AT_BUILD: basePath,
    ...more,
  })) {
    vi.stubEnv(name, value);
  }
}

/** What a browser does with cookies, and nothing else. */
class Browser {
  readonly cookies = new Map<string, { value: string; expires: number; httpOnly: boolean }>();

  header(): string {
    for (const [name, { expires }] of this.cookies) {
      if (expires <= Date.now()) this.cookies.delete(name);
    }
    return [...this.cookies].map(([name, { value }]) => `${name}=${value}`).join("; ");
  }

  keep(response: Response): Response {
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...flags] = line.split("; ");
      const at = pair.indexOf("=");
      const maxAge = Number(flags.find((flag) => flag.startsWith("Max-Age="))?.slice(8));
      this.cookies.set(pair.slice(0, at), {
        value: pair.slice(at + 1),
        expires: Date.now() + maxAge * 1000,
        httpOnly: flags.includes("HttpOnly"),
      });
    }
    return response;
  }

  async send(answer: Answer, address: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers({ host: new URL(SITE).host, "sec-fetch-site": "same-origin" });
    for (const [name, value] of new Headers(init.headers)) {
      if (value === "(absent)") headers.delete(name);
      else headers.set(name, value);
    }
    const cookie = this.header();
    if (cookie !== "") headers.set("cookie", cookie);
    return this.keep(await answer(new Request(new URL(address, SITE), { ...init, headers })));
  }

  /** Click "Sign in" on a page, and come back from the provider. */
  async signIn(from = `${basePath}/`): Promise<Response> {
    const back = await this.leave(from);
    return this.send(handlers.callback, back.toString());
  }

  async leave(from = `${basePath}/`): Promise<URL> {
    const left = await this.send(
      handlers.login,
      `${basePath}/auth/login/?returnTo=${encodeURIComponent(from)}`,
    );
    expect(left.status, await left.clone().text()).toBe(302);
    return provider.authorize(left.headers.get("location") ?? "");
  }

  async who(): Promise<unknown> {
    return (await this.send(handlers.me, `${basePath}/api/me/`)).json();
  }

  signOut(headers: Record<string, string> = { origin: SITE }): Promise<Response> {
    return this.send(handlers.logout, `${basePath}/auth/logout/`, { method: "POST", headers });
  }
}

/** An address on this computer where nothing listens. */
async function nobodyThere(): Promise<string> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

const ZOE = {
  signedIn: true,
  reader: { id: "reader-1", name: "Zoë علی", email: "zoe@example.com" },
};
const NOBODY = { signedIn: false };

beforeAll(async () => {
  provider = await startProvider({
    callback: () => `${SITE}${basePath}/auth/callback`,
    home: () => `${SITE}${basePath}/`,
  });
});
afterAll(() => provider.close());
beforeEach(async () => {
  basePath = "";
  provider.reset();
  settings();
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...words: unknown[]) => {
    logged.push(words.join(" "));
  });
  handlers = await restart();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a reader signs in", () => {
  it("comes back to the page they left, and the site knows their name", async () => {
    const reader = new Browser();
    const back = await reader.signIn("/docs/leave/?q=1#days");
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/docs/leave/?q=1#days");
    expect(await reader.who()).toEqual(ZOE);
  });

  it("is a different browser's business: another one is nobody", async () => {
    await new Browser().signIn();
    expect(await new Browser().who()).toEqual(NOBODY);
  });

  it("asks with a code, PKCE S256, a state and a nonce, and never offers a second way", async () => {
    const left = await new Browser().send(handlers.login, "/auth/login/");
    const query = new URL(left.headers.get("location") ?? "").searchParams;
    expect(query.get("response_type")).toBe("code");
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("redirect_uri")).toBe(`${SITE}/auth/callback`);
    expect(query.get("scope")).toBe("openid profile email");
    for (const name of ["state", "nonce", "code_challenge"]) {
      expect(query.get(name)?.length, name).toBe(43);
    }
  });

  it.each(["client_secret_basic", "client_secret_post"] as const)(
    "proves the client by %s, with a secret that has marks in it",
    async (authMethod) => {
      provider.behaviour.authMethod = authMethod;
      const reader = new Browser();
      await reader.signIn();
      expect(await reader.who()).toEqual(ZOE);
    },
  );

  it("uses client_secret_basic when the provider does not say, as the standard has it", async () => {
    provider.behaviour.document = { token_endpoint_auth_methods_supported: undefined };
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
  });

  it("works for a public client, which has no secret", async () => {
    settings({ KSOR_SITE_CLIENT_SECRET: "" });
    provider.behaviour.authMethod = "none";
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
  });

  it("says which ways a provider takes, when this site can use none of them", async () => {
    provider.behaviour.document = { token_endpoint_auth_methods_supported: ["private_key_jwt"] };
    const back = await new Browser().signIn();
    expect(back.status).toBe(400);
    expect(logged.join("\n")).toContain("private_key_jwt");
  });

  it("takes the name and email from userinfo when the ID token leaves them out", async () => {
    provider.behaviour.profileAtUserinfo = true;
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual({
      signedIn: true,
      reader: { id: "reader-1", name: "Zoë from userinfo", email: "zoe@userinfo.example" },
    });
  });

  it("is signed in without a name when userinfo does not say whose it is", async () => {
    provider.behaviour.profileAtUserinfo = true;
    provider.behaviour.userinfo = { sub: undefined };
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual({
      signedIn: true,
      reader: { id: "reader-1", name: null, email: null },
    });
  });

  it.each(["fail", "hang", "redirect"] as const)(
    "is signed in without a name when userinfo does not work (%s)",
    async (how) => {
      provider.behaviour.profileAtUserinfo = true;
      provider.behaviour[how] = ["/userinfo"];
      const reader = new Browser();
      await reader.signIn();
      expect(await reader.who()).toEqual({
        signedIn: true,
        reader: { id: "reader-1", name: null, email: null },
      });
    },
  );

  it("in two tabs at once: each goes back to its own page", async () => {
    const reader = new Browser();
    const first = await reader.leave("/docs/first/");
    const second = await reader.leave("/docs/second/");
    const one = await reader.send(handlers.callback, first.toString());
    const two = await reader.send(handlers.callback, second.toString());
    expect(one.headers.get("location")).toBe("/docs/first/");
    expect(two.headers.get("location")).toBe("/docs/second/");
    expect(await reader.who()).toEqual(ZOE);
  });

  it("may give up many times without filling the browser with cookies", async () => {
    settings({ KSOR_SITE_KEEP_TOKENS: "1" });
    provider.behaviour.claims = { ["groups"]: "g".repeat(4_000) };
    const reader = new Browser();
    await reader.signIn();
    let most = 0;
    for (let i = 0; i < 12; i += 1) {
      await reader.leave(`/docs/?q=${"a".repeat(i % 2 === 0 ? 5 : 1_400)}`);
      most = Math.max(most, reader.header().length);
    }
    // Node refuses every request, a plain page included, whose headers pass
    // 16,384 bytes. A browser's others need about 1,500 of them.
    expect(most).toBeLessThan(14_800);
    expect(await reader.who()).toEqual(ZOE);
  });

  it("who says no at the provider goes back to their page, not to an error", async () => {
    const reader = new Browser();
    const back = await reader.leave("/docs/leave/");
    back.searchParams.delete("code");
    back.searchParams.set("error", "access_denied");
    const answer = await reader.send(handlers.callback, back.toString());
    expect(answer.status).toBe(302);
    expect(answer.headers.get("location")).toBe("/docs/leave/");
    expect(await reader.who()).toEqual(NOBODY);
  });
});

describe("a sign-in is refused", () => {
  const now = (): number => Math.floor(Date.now() / 1000);
  const unsigned = (header: object, claims: object, signature = ""): string =>
    [header, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .concat(signature)
      .join(".");

  it.each<[string, (behaviour: Provider["behaviour"]) => void]>([
    ["signed with another key", (b) => (b.strangeKey = true)],
    ["not signed", (b) => (b.rawIdToken = (claims) => unsigned({ alg: "none" }, claims))],
    [
      "signed with the client secret instead of a private key",
      (b) =>
        (b.rawIdToken = async (claims) => {
          const { SignJWT } = await import("jose");
          return new SignJWT(claims)
            .setProtectedHeader({ alg: "HS256", kid: "one" })
            .sign(new TextEncoder().encode(CLIENT_SECRET.padEnd(32, "x")));
        }),
    ],
    ["from another issuer", (b) => (b.claims = { iss: "https://elsewhere.example" })],
    ["made for another client", (b) => (b.claims = { aud: "another-site" })],
    [
      "made for several clients, asked for by another",
      (b) => (b.claims = { aud: [CLIENT_ID, "another-site"], ["azp"]: "another-site" }),
    ],
    [
      "made for several clients, with nobody named as asking",
      (b) => (b.claims = { aud: [CLIENT_ID, "another-site"] }),
    ],
    ["of another sign-in (nonce)", (b) => (b.claims = { nonce: "another" })],
    ["with no nonce", (b) => (b.claims = { nonce: undefined })],
    ["that has expired", (b) => (b.claims = { iat: now() - 7200, exp: now() - 3600 })],
    ["with no expiry", (b) => (b.claims = { exp: undefined })],
    ["that names nobody", (b) => (b.claims = { sub: undefined })],
    ["that names an empty reader", (b) => (b.claims = { sub: "" })],
  ])("when the ID token is %s", async (_, change) => {
    change(provider.behaviour);
    const reader = new Browser();
    const answer = await reader.signIn();
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain("You were not signed in");
    expect(await reader.who()).toEqual(NOBODY);
    expect(logged.join("\n")).toContain("ID token");
  });

  it("when userinfo describes somebody else", async () => {
    provider.behaviour.profileAtUserinfo = true;
    provider.behaviour.userinfo = { sub: "reader-2" };
    const reader = new Browser();
    expect((await reader.signIn()).status).toBe(400);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("when the state is not one this browser was given", async () => {
    const reader = new Browser();
    const back = await reader.leave();
    back.searchParams.set("state", "x".repeat(43));
    expect((await reader.send(handlers.callback, back.toString())).status).toBe(400);
    // The same first characters name the same cookie; the rest must match too.
    const next = await reader.leave();
    const sent = next.searchParams.get("state") ?? "";
    next.searchParams.set("state", sent.slice(0, 16) + "x".repeat(27));
    expect((await reader.send(handlers.callback, next.toString())).status).toBe(400);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("when somebody else's callback address is opened", async () => {
    const theirs = await new Browser().leave();
    const reader = new Browser();
    await reader.leave();
    expect((await reader.send(handlers.callback, theirs.toString())).status).toBe(400);
    expect(await reader.who()).toEqual(NOBODY);
    expect(provider.calls.filter(({ path }) => path === "/token")).toHaveLength(0);
  });

  it("when a callback comes a second time, and the first one still holds", async () => {
    const reader = new Browser();
    const back = (await reader.leave()).toString();
    expect((await reader.send(handlers.callback, back)).status).toBe(302);
    const again = await reader.send(handlers.callback, back);
    expect(again.status).toBe(400);
    expect(await again.text()).toContain("already used");
    expect(provider.calls.filter(({ path }) => path === "/token")).toHaveLength(1);
    expect(await reader.who()).toEqual(ZOE);
  });

  it("when it took longer than ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const reader = new Browser();
    const back = await reader.leave();
    const cookie = reader.header();
    vi.setSystemTime(Date.now() + 11 * MINUTE * 1000);
    const late = await handlers.callback(new Request(back, { headers: { cookie } }));
    expect(late.status).toBe(400);
  });

  it("when the provider's document belongs to another provider", async () => {
    provider.behaviour.document = { issuer: "https://elsewhere.example" };
    const left = await new Browser().send(handlers.login, "/auth/login/");
    expect(left.status).toBe(400);
    expect(left.headers.get("location")).toBeNull();
    expect(logged.join("\n")).toContain("not of KSOR_SSO_URL");
  });

  it.each(["authorization_endpoint", "token_endpoint", "jwks_uri"])(
    "when the document gives no %s, or gives one without https",
    async (name) => {
      for (const value of [undefined, "http://elsewhere.example/x", "javascript:alert(1)"]) {
        provider.behaviour.document = { [name]: value };
        handlers = await restart();
        const left = await new Browser().send(handlers.login, "/auth/login/");
        expect(left.status, String(value)).toBe(400);
      }
    },
  );

  it("never sends the code after a redirect from the token address", async () => {
    provider.behaviour.redirect = ["/token"];
    expect((await new Browser().signIn()).status).toBe(502);
    expect(provider.calls.some(({ path }) => path === "/elsewhere")).toBe(false);
  });

  it("puts nothing from the address on the page, or in the log", async () => {
    const reader = new Browser();
    const back = await reader.leave();
    back.searchParams.delete("code");
    back.searchParams.set("error", "<b>Call 555-0100</b>");
    back.searchParams.set("error_description", "Call 555-0100 to unlock your account");
    const answer = await reader.send(handlers.callback, back.toString());
    expect(answer.status).toBe(400);
    expect((await answer.text()) + logged.join()).not.toContain("555-0100");
  });

  it("and says so when the provider is down, without losing the page", async () => {
    provider.behaviour.fail = ["/token"];
    const answer = await new Browser().signIn("/docs/leave/");
    expect(answer.status).toBe(502);
    const text = await answer.text();
    expect(text).toContain("did not answer");
    expect(text).toContain("/auth/login/?returnTo=%2Fdocs%2Fleave%2F");
  });

  // `fetch` says "fetch failed" for a wrong name, a proxy in the way and a
  // certificate alike, and an owner can act only on which one it was.
  it("and the log says what stood in the way", async () => {
    settings({ KSOR_SSO_URL: await nobodyThere() });
    const answer = await new Browser().send(handlers.login, "/auth/login/");
    expect(answer.status).toBe(502);
    expect(logged.join("\n")).toContain("ECONNREFUSED");
  });

  it.each<[string, () => Promise<void> | void]>([
    ["answer with an error", () => void (provider.behaviour.fail = ["/jwks"])],
    [
      "cannot be reached",
      async () => {
        provider.behaviour.document = { jwks_uri: `${await nobodyThere()}/jwks` };
      },
    ],
  ])("and calls it down, not the reader's fault, when only its keys %s", async (_, change) => {
    await change();
    const answer = await new Browser().signIn("/docs/leave/");
    expect(answer.status, logged.join("\n")).toBe(502);
    expect(await answer.text()).toContain("did not answer");
    expect(logged.join("\n")).toMatch(/jwks answered 500|ECONNREFUSED/);
  });
});

describe("the return address never leaves the site", () => {
  it.each([
    "https://elsewhere.example/",
    "//elsewhere.example/",
    "///elsewhere.example/",
    "/\\elsewhere.example/",
    "\\\\elsewhere.example/",
    "/%09/elsewhere.example",
    "/\t/elsewhere.example",
    "/\n/elsewhere.example",
    "/.//elsewhere.example",
    "/docs/..//elsewhere.example",
    "/%2e%2e//elsewhere.example",
    "https:elsewhere.example",
    "https:/\\elsewhere.example",
    "javascript:alert(1)",
    "data:text/html,x",
    "https://handbook.example@elsewhere.example/",
    "https://someone@handbook.example/",
    "https://handbook.example.elsewhere.example/",
    "http://handbook.example/",
    "https://handbook.example:8443/",
    " //elsewhere.example",
    "/auth/login/",
    "/auth/../auth/callback",
    `/${"x".repeat(5_000)}`,
    "http://[",
  ])("%j", async (address) => {
    // @ts-expect-error -- as in `restart`
    const module = import("../templates/scaffold/system/site/lib/server/session.ts?site");
    const { safeReturn }: Session = await module;
    const reader = new Browser();
    for (const to of [
      // Every time it is read, not only after being read twice.
      safeReturn({ origin: SITE, basePath: "" }, address),
      (await reader.signIn(address)).headers.get("location") ?? "",
    ]) {
      const lands = new URL(to, SITE);
      expect(lands.origin, to).toBe(SITE);
      expect(to.startsWith("//"), to).toBe(false);
      expect(lands.pathname.startsWith("/auth/"), to).toBe(false);
    }
  });

  it.each([
    ["/docs/leave/", "/docs/leave/"],
    [`${SITE}/docs/leave/?a=b`, "/docs/leave/?a=b"],
    ["/docs/a%20b/", "/docs/a%20b/"],
    // Another site's page of the same name is not where they were.
    ["https://elsewhere.example/docs/leave/", "/"],
    ["/docs/رخصت/", "/docs/%D8%B1%D8%AE%D8%B5%D8%AA/"],
  ])("a page of the site is kept, and only that: %j", async (address, expected) => {
    expect((await new Browser().signIn(address)).headers.get("location")).toBe(expected);
  });

  it("stays under the site's own sub-path", async () => {
    basePath = "/handbook";
    settings();
    expect((await new Browser().signIn("/another-site/")).headers.get("location")).toBe(
      "/handbook/",
    );
    expect((await new Browser().signIn("/handbook/docs/")).headers.get("location")).toBe(
      "/handbook/docs/",
    );
  });
});

describe("cookies", () => {
  const lines = async (reader = new Browser()): Promise<string[]> =>
    (await reader.signIn()).headers.getSetCookie();

  it("are sealed, pinned to the host, and out of reach of page scripts", async () => {
    const [cleared, session, hint, ...rest] = await lines();
    expect(rest).toEqual([]);
    expect(cleared).toMatch(
      /^__Host-ksor_signin\.[\w-]{16}=; Path=\/; Max-Age=0; SameSite=Lax; HttpOnly; Secure$/,
    );
    expect(session).toMatch(
      /^__Host-ksor_session\.0=[\w.-]+; Path=\/; Max-Age=2592000; SameSite=Lax; HttpOnly; Secure$/,
    );
    expect(hint).toBe("ksor_signed_in=1; Path=/; Max-Age=2592000; SameSite=Lax; Secure");
  });

  it("work on a laptop over http, where a browser refuses Secure and __Host-", async () => {
    settings({ KSOR_SITE_ORIGIN: "http://localhost:3000" });
    const left = await handlers.login(
      new Request("http://localhost:3000/auth/login/", { headers: { host: "localhost:3000" } }),
    );
    const [line] = left.headers.getSetCookie();
    expect(line).toMatch(/^ksor_signin\./);
    expect(line).not.toContain("Secure");
    expect(new URL(left.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/auth/callback",
    );
  });

  it("differ between two records on one host, so neither signs the other out", async () => {
    const reader = new Browser();
    for (const path of ["/a-b", "/a_b", "/a/b", ""]) {
      basePath = path;
      settings();
      await reader.signIn();
    }
    const sessions = [...reader.cookies.keys()].filter((name) => name.includes("ksor_session"));
    expect(new Set(sessions).size).toBe(4);
    for (const path of ["/a-b", "/a_b", "/a/b", ""]) {
      basePath = path;
      settings();
      expect(await reader.who(), path).toEqual(ZOE);
    }
    await reader.signOut();
    expect(await reader.who()).toEqual(NOBODY);
    basePath = "/a-b";
    settings();
    expect(await reader.who()).toEqual(ZOE);
  });

  it.each<[string, Record<string, string>]>([
    ["the secret is changed", { KSOR_SITE_SESSION_SECRET: `${SECRET}-new` }],
    ["the provider is changed", { KSOR_SSO_URL: "https://another.example" }],
    ["the client is changed", { KSOR_SITE_CLIENT_ID: "another-client" }],
    ["tokens start to be kept", { KSOR_SITE_KEEP_TOKENS: "1" }],
  ])("open nothing after %s, and are removed", async (_, change) => {
    const reader = new Browser();
    await reader.signIn();
    settings(change);
    expect(await reader.who()).toEqual(NOBODY);
    expect(reader.header()).toBe("");
  });

  it("cannot be made by hand, or swapped for one another", async () => {
    const reader = new Browser();
    const back = await reader.leave();
    const [name = "", { value = "" } = {}] = [...reader.cookies][0] ?? [];
    expect(name).toContain("ksor_signin");
    const asSession = `__Host-ksor_session.0=${value}`;
    const answer = await handlers.me(
      new Request(`${SITE}/api/me/`, { headers: { cookie: asSession } }),
    );
    expect(await answer.json()).toEqual(NOBODY);

    await reader.send(handlers.callback, back.toString());
    const held = reader.cookies.get("__Host-ksor_session.0");
    if (held === undefined) throw new Error("no session cookie");
    const at = held.value.length - 5;
    held.value = `${held.value.slice(0, at)}${held.value[at] === "A" ? "B" : "A"}${held.value.slice(at + 1)}`;
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("stay under what a browser and a server can carry: an ID token too large is left out", async () => {
    provider.behaviour.claims = { ["groups"]: "g".repeat(6_000) };
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
    expect(reader.header().length).toBeLessThan(4_096);
    const out = new URL((await reader.signOut()).headers.get("location") ?? "");
    expect(out.searchParams.has("id_token_hint")).toBe(false);
    expect(out.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it("and a reader whose name alone does not fit is told, not half signed in", async () => {
    provider.behaviour.claims = { name: "N".repeat(5_000) };
    const reader = new Browser();
    const answer = await reader.signIn();
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain("ksor-sign-in-too-large");
    expect(logged.join("\n")).toMatch(/\d{4} bytes/);
    expect(await reader.who()).toEqual(NOBODY);
  });
});

describe("how long a sign-in lasts", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  const later = (seconds: number): unknown => vi.setSystemTime(Date.now() + seconds * 1000);

  it("is thirty days from the last visit, and the provider is not asked again", async () => {
    const reader = new Browser();
    await reader.signIn();
    const calls = provider.calls.length;
    for (let visit = 0; visit < 3; visit += 1) {
      later(29 * DAY);
      expect(await reader.who()).toEqual(ZOE);
    }
    expect(provider.calls).toHaveLength(calls);
    later(31 * DAY);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("holds even when a browser keeps the cookie too long", async () => {
    const reader = new Browser();
    await reader.signIn();
    const cookie = reader.header();
    later(31 * DAY);
    const answer = await handlers.me(new Request(`${SITE}/api/me/`, { headers: { cookie } }));
    expect(await answer.json()).toEqual(NOBODY);
  });

  it("is what KSOR_SITE_SESSION_DAYS says", async () => {
    settings({ KSOR_SITE_SESSION_DAYS: "2" });
    const reader = new Browser();
    await reader.signIn();
    later(1.9 * DAY);
    expect(await reader.who()).toEqual(ZOE);
    later(2.1 * DAY);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("and an owner who makes it shorter does so for readers already signed in", async () => {
    const reader = new Browser();
    await reader.signIn();
    later(3 * DAY);
    settings({ KSOR_SITE_SESSION_DAYS: "2" });
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("does not write a cookie on every page", async () => {
    const reader = new Browser();
    await reader.signIn();
    later(5 * MINUTE);
    const answer = await reader.send(handlers.me, "/api/me/");
    expect(answer.headers.getSetCookie()).toEqual([]);
  });
});

describe("KSOR_SITE_KEEP_TOKENS", () => {
  beforeEach(() => {
    settings({ KSOR_SITE_KEEP_TOKENS: "1" });
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  const later = (seconds: number): unknown => vi.setSystemTime(Date.now() + seconds * 1000);
  const renewals = (): number =>
    provider.calls.filter(({ form }) => form["grant_type"] === "refresh_token").length;

  it("asks for a refresh token, and renews when the access token ends", async () => {
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
    expect(renewals()).toBe(0);
    for (let hour = 1; hour <= 3; hour += 1) {
      later(2 * 60 * MINUTE);
      expect(await reader.who()).toEqual(ZOE);
      expect(renewals()).toBe(hour);
    }
  });

  it("shares one renewal between a page's calls, against a provider that allows no reuse", async () => {
    const reader = new Browser();
    await reader.signIn();
    later(2 * 60 * MINUTE);
    const sent = reader.header();
    const ask = async (): Promise<Response> =>
      handlers.me(new Request(`${SITE}/api/me/`, { headers: { cookie: sent } }));
    const answers = await Promise.all([ask(), ask(), ask()]);
    // One more that arrives late, still carrying the cookie from before.
    answers.push(await ask());
    for (const answer of answers) {
      expect(await answer.clone().json()).toEqual(ZOE);
      reader.keep(answer);
    }
    expect(renewals()).toBe(1);
    later(2 * 60 * MINUTE);
    expect(await reader.who()).toEqual(ZOE);
  });

  it("two servers renewing at once keep the reader, when the provider allows reuse", async () => {
    provider.behaviour.reuseWindowMs = 10_000;
    const reader = new Browser();
    await reader.signIn();
    later(2 * 60 * MINUTE);
    const cookie = reader.header();
    const other = await restart();
    const answers = await Promise.all(
      [handlers, other].map((server) =>
        server.me(new Request(`${SITE}/api/me/`, { headers: { cookie } })),
      ),
    );
    for (const answer of answers) expect(await answer.clone().json()).toEqual(ZOE);
    for (const answer of answers) reader.keep(answer);
    later(2 * 60 * MINUTE);
    expect(await reader.who()).toEqual(ZOE);
  });

  it.each(["fail", "hang"] as const)(
    "does not sign a reader out when the provider is down (%s)",
    async (how) => {
      const reader = new Browser();
      await reader.signIn();
      later(2 * 60 * MINUTE);
      provider.behaviour[how] = ["/token"];
      expect(await reader.who()).toEqual(ZOE);
      provider.behaviour[how] = [];
      expect(await reader.who()).toEqual(ZOE);
      expect(reader.header()).toContain("ksor_session");
    },
  );

  it("signs a reader out when the provider says the sign-in is over", async () => {
    const reader = new Browser();
    await reader.signIn();
    const refresh = provider.issued.find((value) => value.startsWith("rt-")) ?? "";
    await fetch(`${provider.issuer}/revoke`, {
      method: "POST",
      body: new URLSearchParams({ token: refresh }),
    });
    later(2 * 60 * MINUTE);
    expect(await reader.who()).toEqual(NOBODY);
    expect(reader.header()).toBe("");
  });

  it("ends with the access token when the provider sends no refresh token, and the log says why", async () => {
    provider.behaviour.refresh = false;
    const reader = new Browser();
    await reader.signIn();
    expect(logged.join("\n")).toContain("offline_access");
    later(59 * MINUTE);
    expect(await reader.who()).toEqual(ZOE);
    later(2 * MINUTE);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("does not ask for offline_access where the provider says it has no such scope", async () => {
    provider.behaviour.document = { scopes_supported: ["openid", "email", "profile"] };
    provider.behaviour.refresh = false;
    const reader = new Browser();
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
  });

  it("lasts the days since the last visit, also when a token outlives them", async () => {
    settings({ KSOR_SITE_KEEP_TOKENS: "1", KSOR_SITE_SESSION_DAYS: "2" });
    provider.behaviour.expiresIn = 10 * DAY;
    const reader = new Browser();
    await reader.signIn();
    for (let visit = 0; visit < 4; visit += 1) {
      later(1.5 * DAY);
      expect(await reader.who(), `visit ${visit}`).toEqual(ZOE);
    }
    later(2.1 * DAY);
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("does not write a token again near its end, when a newer one may be on its way", async () => {
    provider.behaviour.expiresIn = 2 * 60 * MINUTE;
    const reader = new Browser();
    await reader.signIn();
    later(115 * MINUTE);
    const answer = await reader.send(handlers.me, "/api/me/");
    expect(answer.headers.getSetCookie()).toEqual([]);
  });

  it("splits large tokens over at most three cookies", async () => {
    provider.behaviour.claims = { ["groups"]: "g".repeat(4_000) };
    const reader = new Browser();
    await reader.signIn();
    expect([...reader.cookies.keys()].filter((name) => name.includes("session")).length).toBe(3);
    expect(await reader.who()).toEqual(ZOE);
    // A shorter session after it leaves nothing of the longer one behind.
    provider.behaviour.claims = {};
    await reader.signIn();
    expect(await reader.who()).toEqual(ZOE);
    await reader.signOut();
    expect(reader.header()).toBe("");
  });

  it("revokes the refresh token at sign-out", async () => {
    const reader = new Browser();
    await reader.signIn();
    const refresh = provider.issued.find((value) => value.startsWith("rt-"));
    await reader.signOut();
    expect(provider.calls.find(({ path }) => path === "/revoke")?.form["token"]).toBe(refresh);
  });
});

describe("a reader signs out", () => {
  it("here and at the provider, and comes back to the front page", async () => {
    const reader = new Browser();
    await reader.signIn();
    const out = await reader.signOut();
    expect(out.status).toBe(303);
    const to = new URL(out.headers.get("location") ?? "");
    expect(`${to.origin}${to.pathname}`).toBe(`${provider.issuer}/logout`);
    expect(to.searchParams.get("post_logout_redirect_uri")).toBe(`${SITE}/`);
    expect(to.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(provider.issued).toContain(to.searchParams.get("id_token_hint"));
    expect(reader.header()).toBe("");
    expect(await reader.who()).toEqual(NOBODY);
  });

  it.each<[string, Record<string, string>]>([
    ["another site", { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" }],
    [
      "another site under one domain",
      { origin: "https://b.example", "sec-fetch-site": "same-site" },
    ],
    ["an isolated page, which says null", { origin: "null" }],
    ["the same name without https", { origin: "http://handbook.example" }],
    ["another port", { origin: "https://handbook.example:8443" }],
    ["a page that says only that it is not ours", { "sec-fetch-site": "cross-site" }],
    ["nobody who will say", { "sec-fetch-site": "(absent)" }],
  ])("is not something %s can ask for", async (_, headers) => {
    const reader = new Browser();
    await reader.signIn();
    const answer = await reader.signOut(headers);
    expect(answer.status).toBe(403);
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(await reader.who()).toEqual(ZOE);
  });

  it("is told they are still signed in there when the provider offers no way out", async () => {
    provider.behaviour.document = { end_session_endpoint: undefined };
    const reader = new Browser();
    await reader.signIn();
    const answer = await reader.signOut();
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain("still be signed in at your sign-in service");
    expect(await reader.who()).toEqual(NOBODY);
  });

  it("even when the provider is down", async () => {
    const reader = new Browser();
    await reader.signIn();
    handlers = await restart();
    provider.behaviour.fail = ["/.well-known/openid-configuration"];
    expect((await reader.signOut()).status).toBe(200);
    expect(reader.header()).toBe("");
  });

  it("by the owner's own address, which says where the way back goes", async () => {
    settings({ KSOR_SITE_SIGN_OUT_URL: "https://sso.example/out?client=x&next={return}" });
    const reader = new Browser();
    await reader.signIn();
    expect((await reader.signOut()).headers.get("location")).toBe(
      `https://sso.example/out?client=x&next=${encodeURIComponent(`${SITE}/`)}`,
    );
  });
});

describe("the site's address is its own", () => {
  it("a preview address sends the reader to the configured one, once", async () => {
    const preview = { host: "preview-7.example" };
    const left = await new Browser().send(handlers.login, "/auth/login/?returnTo=%2Fdocs%2F", {
      headers: preview,
    });
    expect(left.headers.get("location")).toBe(`${SITE}/auth/login/?returnTo=%2Fdocs%2F&moved=1`);
    expect(left.headers.getSetCookie()).toEqual([]);
    const second = await new Browser().send(
      handlers.login,
      left.headers.get("location")?.slice(SITE.length) ?? "",
      { headers: preview },
    );
    expect(second.headers.get("location")).toContain(provider.issuer);
  });

  it("a request cannot choose where the provider sends readers", async () => {
    const left = await new Browser().send(handlers.login, "/auth/login/?moved=1", {
      headers: { "x-forwarded-host": "elsewhere.example", "x-forwarded-proto": "http" },
    });
    expect(new URL(left.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(
      `${SITE}/auth/callback`,
    );
  });
});

describe("/api/me", () => {
  it.each<[string, Record<string, string>]>([
    ["another site", { origin: "https://elsewhere.example" }],
    ["an isolated page", { origin: "null" }],
    ["a page of another site under one domain", { "sec-fetch-site": "same-site" }],
  ])("tells %s nothing", async (_, headers) => {
    const reader = new Browser();
    await reader.signIn();
    const answer = await reader.send(handlers.me, "/api/me/", { headers });
    expect(answer.status).toBe(403);
    expect(await answer.text()).not.toContain("Zo");
  });
});

describe("no token reaches a page", () => {
  it.each(["", "1"])("in any answer, with KSOR_SITE_KEEP_TOKENS=%j", async (keep) => {
    settings({ KSOR_SITE_KEEP_TOKENS: keep });
    const reader = new Browser();
    const said: string[] = [];
    const record = async (response: Response): Promise<void> => {
      const readable = response.headers
        .getSetCookie()
        .filter((line) => !line.includes("HttpOnly"))
        .join("\n");
      said.push(readable, await response.clone().text());
    };
    await record(await reader.signIn());
    await record(await reader.send(handlers.me, "/api/me/"));
    await record(await reader.send(handlers.callback, "/auth/callback/?code=x&state=y"));
    const sealed = [...reader.cookies.values()].map(({ value }) => value).join("\n");
    await record(await reader.signOut());
    expect(provider.issued.length).toBeGreaterThan(1);
    for (const token of provider.issued) {
      expect(said.join("\n")).not.toContain(token);
      expect(sealed).not.toContain(token);
      expect(logged.join("\n")).not.toContain(token);
    }
  });

  it("and every answer says that nothing may store it", async () => {
    const reader = new Browser();
    const answers = [
      await reader.signIn(),
      await reader.send(handlers.login, "/auth/login/"),
      await reader.send(handlers.callback, "/auth/callback/"),
      await reader.send(handlers.me, "/api/me/"),
      await reader.send(handlers.me, "/api/me/", { headers: { origin: "null" } }),
      await reader.signOut({ origin: "null" }),
      await reader.signOut(),
    ];
    settings({ KSOR_SITE_SESSION_SECRET: "" });
    answers.push(
      await reader.send(handlers.login, "/auth/login/"),
      await reader.send(handlers.me, "/api/me/"),
    );
    for (const answer of answers) {
      expect(answer.headers.get("cache-control"), String(answer.status)).toBe("no-store");
    }
  });
});

describe("a server that is missing a setting", () => {
  it.each<[string, string]>([
    ["KSOR_SITE_SESSION_SECRET", ""],
    ["KSOR_SITE_SESSION_SECRET", "too-short"],
    ["KSOR_SITE_CLIENT_ID", ""],
    ["KSOR_SSO_URL", "http://sso.example"],
    ["KSOR_SITE_SESSION_DAYS", "forever"],
  ])("answers with a name for it: %s=%j", async (name, value) => {
    settings({ [name]: value });
    const reader = new Browser();
    for (const [answer, address] of [
      [handlers.login, "/auth/login/"],
      [handlers.callback, "/auth/callback/"],
      [handlers.logout, "/auth/logout/"],
      [handlers.me, "/api/me/"],
    ] as const) {
      const response = await reader.send(answer, address);
      expect(response.status, address).toBe(503);
      const text = await response.text();
      expect(text, address).toContain("ksor-sign-in-unavailable");
      // The reader is told the name of the problem, never the value or the setting.
      expect(text, address).not.toContain(name);
    }
    expect(logged.join("\n")).toContain(name);
    expect(logged.join("\n")).not.toContain("too-short");
  });
});
