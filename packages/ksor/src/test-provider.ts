/**
 * An OpenID provider for tests: a real HTTP server on this computer that signs
 * real tokens, checks what a careful provider checks, and can be told to do
 * each thing a careless or an unreachable one does.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { type CryptoKey, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";

export const CLIENT_ID = "record-site";
/** Characters that arrive changed when a client forgets to encode them. */
export const CLIENT_SECRET = "s3cret:with+marks%";

export interface Behaviour {
  /** Changes to the ID token's claims before it is signed. */
  claims: JWTPayload;
  /** Sign with a key that is not in the published set. */
  strangeKey: boolean;
  /** Replaces the ID token whole, for one that was never signed properly. */
  rawIdToken: ((claims: JWTPayload) => Promise<string> | string) | null;
  /** Changes to the discovery document; `undefined` removes a line. */
  document: Record<string, unknown>;
  /** These paths hang without an answer, answer 500, or answer with a redirect. */
  hang: readonly string[];
  fail: readonly string[];
  redirect: readonly string[];
  expiresIn: number | null;
  refresh: boolean;
  /** How long a used refresh token is still accepted. A real provider's "leeway". */
  reuseWindowMs: number;
  /** Name and email only at the userinfo address. */
  profileAtUserinfo: boolean;
  userinfo: Record<string, unknown>;
  authMethod: "client_secret_basic" | "client_secret_post" | "none";
}

interface Grant {
  readonly nonce: string;
  readonly challenge: string;
  readonly redirectUri: string;
  readonly offline: boolean;
}

interface Family {
  current: string;
  readonly usedAt: Map<string, number>;
  dead: boolean;
}

export interface Provider {
  readonly issuer: string;
  behaviour: Behaviour;
  /** Every access, refresh and ID token ever handed out, for searching answers for. */
  readonly issued: string[];
  /** Each request, as `METHOD /path`, with its form fields. */
  readonly calls: { readonly path: string; readonly form: Record<string, string> }[];
  /** What a signed-in browser at the provider would be redirected to by this address. */
  authorize(address: string): Promise<URL>;
  reset(): void;
  close(): Promise<void>;
}

const sane = (): Behaviour => ({
  claims: {},
  strangeKey: false,
  rawIdToken: null,
  document: {},
  hang: [],
  fail: [],
  redirect: [],
  expiresIn: 3_600,
  refresh: true,
  reuseWindowMs: 0,
  profileAtUserinfo: false,
  userinfo: {},
  authMethod: "client_secret_basic",
});

const token = (): string => randomBytes(24).toString("base64url");

/** `registered` is what an owner typed into the provider's form: nothing else is accepted. */
export async function startProvider(registered: {
  readonly callback: () => string;
  readonly home: () => string;
}): Promise<Provider> {
  const good = await generateKeyPair("RS256");
  const strange = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(good.publicKey)), kid: "one", alg: "RS256", use: "sig" };

  const grants = new Map<string, Grant>();
  const families = new Map<string, Family>();
  const sessions = new Set<string>();
  const provider = {
    behaviour: sane(),
    issued: [] as string[],
    calls: [] as Provider["calls"][number][],
  };
  let issuer = "";

  const issue = (value: string): string => {
    provider.issued.push(value);
    return value;
  };

  async function idToken(nonce: string | null): Promise<string> {
    const { behaviour } = provider;
    const now = Math.floor(Date.now() / 1000);
    const claims: JWTPayload = {
      iss: issuer,
      aud: CLIENT_ID,
      sub: "reader-1",
      iat: now,
      exp: now + 600,
      ...(nonce === null ? {} : { nonce }),
      ...(behaviour.profileAtUserinfo ? {} : { name: "Zoë علی", email: "zoe@example.com" }),
      ...behaviour.claims,
    };
    for (const [name, value] of Object.entries(claims)) {
      if (value === undefined) delete claims[name];
    }
    if (behaviour.rawIdToken !== null) return behaviour.rawIdToken(claims);
    const key: CryptoKey = behaviour.strangeKey ? strange.privateKey : good.privateKey;
    return new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "one" }).sign(key);
  }

  async function tokens(nonce: string | null, refresh: string | null): Promise<object> {
    const { behaviour } = provider;
    return {
      token_type: "Bearer",
      access_token: issue(`at-${token()}`),
      ...(behaviour.expiresIn === null ? {} : { expires_in: behaviour.expiresIn }),
      ...(refresh === null ? {} : { refresh_token: refresh }),
      id_token: issue(await idToken(nonce)),
    };
  }

  function clientIsWho(request: IncomingMessage, form: Record<string, string>): boolean {
    const header = request.headers.authorization;
    switch (provider.behaviour.authMethod) {
      case "client_secret_basic": {
        if (header === undefined || form["client_secret"] !== undefined) return false;
        const [id, secret] = Buffer.from(header.replace(/^Basic /, ""), "base64")
          .toString("utf8")
          .split(":")
          .map((half) => decodeURIComponent(half.replaceAll("+", " ")));
        return id === CLIENT_ID && secret === CLIENT_SECRET;
      }
      case "client_secret_post":
        return (
          header === undefined &&
          form["client_id"] === CLIENT_ID &&
          form["client_secret"] === CLIENT_SECRET
        );
      case "none":
        return header === undefined && form["client_id"] === CLIENT_ID;
    }
  }

  function send(response: ServerResponse, status: number, body: object): void {
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  }

  function grantFor(query: URLSearchParams): URL {
    const back = query.get("redirect_uri");
    if (back !== registered.callback()) throw new Error(`unregistered redirect_uri: ${back}`);
    if (query.get("client_id") !== CLIENT_ID) throw new Error("unknown client");
    if (query.get("code_challenge_method") !== "S256") throw new Error("PKCE S256 is required");
    const scopes = (query.get("scope") ?? "").split(" ");
    const known = provider.behaviour.document["scopes_supported"] as string[] | undefined;
    if (known !== undefined && !scopes.every((scope) => known.includes(scope))) {
      throw new Error(`invalid_scope: ${scopes.join(" ")}`);
    }
    const code = token();
    grants.set(code, {
      nonce: query.get("nonce") ?? "",
      challenge: query.get("code_challenge") ?? "",
      redirectUri: back,
      offline: scopes.includes("offline_access"),
    });
    const to = new URL(back);
    to.searchParams.set("code", code);
    to.searchParams.set("state", query.get("state") ?? "");
    return to;
  }

  async function tokenRequest(
    request: IncomingMessage,
    response: ServerResponse,
    form: Record<string, string>,
  ): Promise<void> {
    if (!clientIsWho(request, form)) return send(response, 401, { error: "invalid_client" });
    if (form["grant_type"] === "authorization_code") {
      const grant = grants.get(form["code"] ?? "");
      grants.delete(form["code"] ?? "");
      const challenge = createHash("sha256")
        .update(form["code_verifier"] ?? "")
        .digest("base64url");
      if (
        grant === undefined ||
        grant.challenge !== challenge ||
        grant.redirectUri !== form["redirect_uri"]
      ) {
        return send(response, 400, { error: "invalid_grant" });
      }
      let refresh: string | null = null;
      if (provider.behaviour.refresh && grant.offline) {
        refresh = issue(`rt-${token()}`);
        families.set(refresh, { current: refresh, usedAt: new Map(), dead: false });
      }
      return send(response, 200, await tokens(grant.nonce, refresh));
    }
    const sent = form["refresh_token"] ?? "";
    const family = families.get(sent);
    if (family === undefined || family.dead) {
      return send(response, 400, { error: "invalid_grant" });
    }
    const used = family.usedAt.get(sent);
    if (used !== undefined && Date.now() - used > provider.behaviour.reuseWindowMs) {
      // What a provider does with a token it believes was stolen.
      family.dead = true;
      return send(response, 400, { error: "invalid_grant" });
    }
    if (used === undefined) {
      family.usedAt.set(sent, Date.now());
      family.current = issue(`rt-${token()}`);
      families.set(family.current, family);
    }
    return send(response, 200, await tokens(null, family.current));
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", issuer);
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const form = Object.fromEntries(new URLSearchParams(body));
    provider.calls.push({ path: url.pathname, form });
    const { behaviour } = provider;
    if (behaviour.hang.includes(url.pathname)) return;
    if (behaviour.fail.includes(url.pathname))
      return send(response, 500, { error: "server_error" });
    if (behaviour.redirect.includes(url.pathname)) {
      response.writeHead(307, { location: `${issuer}/elsewhere` }).end();
      return;
    }
    const cookie = /provider_session=([\w-]+)/.exec(request.headers.cookie ?? "")?.[1];
    switch (url.pathname) {
      case "/.well-known/openid-configuration":
        return send(response, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
          revocation_endpoint: `${issuer}/revoke`,
          end_session_endpoint: `${issuer}/logout`,
          token_endpoint_auth_methods_supported: [behaviour.authMethod],
          ...behaviour.document,
        });
      case "/jwks":
        return send(response, 200, { keys: [jwk] });
      case "/authorize": {
        if (cookie !== undefined && sessions.has(cookie)) {
          response.writeHead(302, { location: grantFor(url.searchParams).toString() }).end();
          return;
        }
        if (request.method === "POST") {
          const session = token();
          sessions.add(session);
          response
            .writeHead(302, {
              location: grantFor(url.searchParams).toString(),
              "set-cookie": `provider_session=${session}; HttpOnly; Path=/`,
            })
            .end();
          return;
        }
        response
          .writeHead(200, { "content-type": "text/html; charset=utf-8" })
          .end('<title>Provider</title><form method="post"><button>Continue</button></form>');
        return;
      }
      case "/token":
        return tokenRequest(request, response, form);
      case "/userinfo":
        return send(response, 200, {
          sub: "reader-1",
          name: "Zoë from userinfo",
          email: "zoe@userinfo.example",
          ...behaviour.userinfo,
        });
      case "/revoke": {
        const family = families.get(form["token"] ?? "");
        if (family !== undefined) family.dead = true;
        return send(response, clientIsWho(request, form) ? 200 : 401, {});
      }
      case "/logout": {
        if (cookie !== undefined) sessions.delete(cookie);
        const back = url.searchParams.get("post_logout_redirect_uri");
        if (back !== registered.home()) return send(response, 400, { error: "unregistered", back });
        response.writeHead(302, { location: back }).end();
        return;
      }
      default:
        return send(response, 404, {});
    }
  }

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      send(response, 400, { error: error instanceof Error ? error.message : String(error) });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return Object.assign(provider, {
    issuer,
    authorize: (address: string) => Promise.resolve(grantFor(new URL(address).searchParams)),
    reset: (): void => {
      provider.behaviour = sane();
      provider.issued.length = 0;
      provider.calls.length = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}
