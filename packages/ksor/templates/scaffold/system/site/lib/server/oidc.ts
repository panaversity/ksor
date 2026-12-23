/**
 * OpenID Connect, spoken from the server to whatever provider the owner named.
 *
 * Authorization code with PKCE (S256). Every address comes from the provider's
 * own discovery document and nothing here knows a vendor's paths. A document
 * that calls itself by another name than KSOR_SSO_URL is refused, because every
 * later check is made against the name in it.
 */
import { createHash } from "node:crypto";

import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from "jose";

import { registered, safeAddress, type SignInSettings } from "../site-env.mjs";
import type { Tokens } from "./session";

/** Why a sign-in could not go on. `down` says nothing about the reader: try again later. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: "down" | "refused",
    /** The provider's own error word, such as `invalid_grant`. */
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

interface Provider {
  readonly issuer: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly jwks_uri: string;
  readonly userinfo_endpoint: string | null;
  readonly revocation_endpoint: string | null;
  readonly end_session_endpoint: string | null;
  readonly authMethods: readonly string[];
  /** False when it lists its scopes and `offline_access` is not one: some then refuse the whole sign-in. */
  readonly takesOffline: boolean;
}

const DOCUMENT_LASTS_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;
/** Signing out must not wait long for a provider that does not answer. */
const SIGN_OUT_TIMEOUT_MS = 3_000;
/** Between the site's clock and the provider's. */
const CLOCK_SECONDS = 30;
/** Used when a provider does not say how long its access token lasts. */
const ASSUMED_SECONDS = 3_600;
/**
 * Public-key signatures only. With a shared-key one, anyone who holds the
 * client secret could write an identity.
 */
const ALGORITHMS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
  "Ed25519",
];

const documents = new Map<string, { readonly at: number; readonly provider: Provider }>();
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/**
 * What went wrong, for the log. `fetch` says only "fetch failed": whether it was
 * the name, a proxy in the way or a certificate is in the error's cause.
 */
function reason(error: unknown): string {
  const at = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  if (!(at instanceof Error)) return String(at);
  const { code } = at as { readonly code?: unknown };
  return [typeof code === "string" ? code : at.name, at.message].filter(Boolean).join(": ");
}

async function ask(url: string, init: RequestInit, timeout = TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { cache: "no-store", ...init, signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    throw new ProviderError(`${new URL(url).origin} did not answer (${reason(error)})`, "down");
  }
}

/** The provider's keys. Not getting them says nothing about the reader's token. */
async function askForKeys(url: string, init: RequestInit): Promise<Response> {
  const response = await ask(url, init);
  if (response.status !== 200) {
    throw new ProviderError(`${url} answered ${response.status}`, "down");
  }
  return response;
}

async function jsonOf(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json().catch(() => null);
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function discover(settings: SignInSettings, timeout = TIMEOUT_MS): Promise<Provider> {
  const known = documents.get(settings.issuer);
  if (known !== undefined && Date.now() - known.at < DOCUMENT_LASTS_MS) return known.provider;

  const url = `${settings.issuer}/.well-known/openid-configuration`;
  const response = await ask(url, { headers: { accept: "application/json" } }, timeout);
  if (!response.ok) throw new ProviderError(`${url} answered ${response.status}`, "down");
  const doc = await jsonOf(response);
  if (typeof doc["issuer"] !== "string" || doc["issuer"].replace(/\/+$/, "") !== settings.issuer) {
    throw new ProviderError(
      `${url} is the document of ${JSON.stringify(doc["issuer"])}, not of KSOR_SSO_URL (${settings.issuer})`,
      "refused",
    );
  }
  const address = (key: string): string | null => {
    const value = doc[key];
    if (value === undefined) return null;
    if (typeof value === "string" && safeAddress(value) !== null) return value;
    throw new ProviderError(`${url} gives ${key} as something other than https`, "refused");
  };
  const needed = (key: string): string => {
    const value = address(key);
    if (value === null) throw new ProviderError(`${url} names no ${key}`, "refused");
    return value;
  };
  const methods = doc["token_endpoint_auth_methods_supported"];
  const scopes = doc["scopes_supported"];
  const provider: Provider = {
    issuer: doc["issuer"],
    authorization_endpoint: needed("authorization_endpoint"),
    token_endpoint: needed("token_endpoint"),
    jwks_uri: needed("jwks_uri"),
    userinfo_endpoint: address("userinfo_endpoint"),
    revocation_endpoint: address("revocation_endpoint"),
    end_session_endpoint: address("end_session_endpoint"),
    // What the standard says a provider means when it does not say.
    authMethods: Array.isArray(methods) ? methods.map(String) : ["client_secret_basic"],
    takesOffline: !Array.isArray(scopes) || scopes.includes("offline_access"),
  };
  documents.set(settings.issuer, { at: Date.now(), provider });
  return provider;
}

export async function authorizationUrl(
  settings: SignInSettings,
  pending: { readonly state: string; readonly nonce: string; readonly verifier: string },
): Promise<string> {
  const { authorization_endpoint, takesOffline } = await discover(settings);
  const url = new URL(authorization_endpoint);
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: settings.clientId,
    redirect_uri: registered(settings).callback,
    scope: `openid profile email${settings.keepTokens && takesOffline ? " offline_access" : ""}`,
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
    code_challenge_method: "S256",
  })) {
    url.searchParams.set(name, value);
  }
  return url.toString();
}

/** The two ways a client proves itself: in a header, or in the body. A provider may accept only one. */
function asClient(
  settings: SignInSettings,
  provider: Provider,
  fields: Record<string, string>,
): RequestInit {
  const body = new URLSearchParams(fields);
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/x-www-form-urlencoded",
  };
  if (settings.clientSecret === null) body.set("client_id", settings.clientId);
  else if (provider.authMethods.includes("client_secret_basic")) {
    // Each half is form-encoded BEFORE base64 (RFC 6749 §2.3.1), or a secret
    // with a colon or a plus in it is a different secret when it arrives.
    const half = (value: string): string => new URLSearchParams({ v: value }).toString().slice(2);
    const pair = `${half(settings.clientId)}:${half(settings.clientSecret)}`;
    headers["authorization"] = `Basic ${Buffer.from(pair).toString("base64")}`;
  } else if (provider.authMethods.includes("client_secret_post")) {
    body.set("client_id", settings.clientId);
    body.set("client_secret", settings.clientSecret);
  } else {
    throw new ProviderError(
      `the provider takes a client secret only by ${provider.authMethods.join(", ")}, and this site can send it by client_secret_basic or client_secret_post`,
      "refused",
    );
  }
  // Never followed: a redirect would carry the code, or the secret, elsewhere.
  return { method: "POST", redirect: "error", headers, body: body.toString() };
}

async function askForTokens(
  settings: SignInSettings,
  fields: Record<string, string>,
): Promise<{ readonly tokens: Tokens; readonly idToken: string | null }> {
  const provider = await discover(settings);
  const response = await ask(provider.token_endpoint, asClient(settings, provider, fields));
  const body = await jsonOf(response);
  if (!response.ok || typeof body["access_token"] !== "string") {
    const code = typeof body["error"] === "string" ? body["error"] : null;
    throw new ProviderError(
      `the token request was answered ${response.status}${code === null ? "" : ` ${code}`}`,
      response.status >= 500 ? "down" : "refused",
      code,
    );
  }
  const lasts = Number(body["expires_in"]);
  return {
    tokens: {
      access: body["access_token"],
      expiresAt:
        Math.floor(Date.now() / 1000) +
        (Number.isFinite(lasts) && lasts > 0 ? Math.floor(lasts) : ASSUMED_SECONDS),
      refresh: typeof body["refresh_token"] === "string" ? body["refresh_token"] || null : null,
    },
    idToken: typeof body["id_token"] === "string" ? body["id_token"] : null,
  };
}

export interface Identity {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly idToken: string;
  readonly tokens: Tokens;
}

/** Trade the one-time code for an identity the provider signed. */
export async function redeem(
  settings: SignInSettings,
  code: string,
  pending: { readonly nonce: string; readonly verifier: string },
): Promise<Identity> {
  const { tokens, idToken } = await askForTokens(settings, {
    grant_type: "authorization_code",
    code,
    redirect_uri: registered(settings).callback,
    code_verifier: pending.verifier,
  });
  if (idToken === null) throw new ProviderError("the provider sent no ID token", "refused");
  const claims = await verify(settings, idToken, pending.nonce);
  const id = claims.sub as string;
  let name = shown(claims["name"]);
  let email = shown(claims["email"]);
  if (name === null || email === null) {
    const more = await userinfo(settings, tokens.access, id);
    name ??= shown(more["name"]);
    email ??= shown(more["email"]);
  }
  return { id, name, email, idToken, tokens };
}

const shown = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

/** Signature, issuer, this client, expiry and this sign-in's nonce. All five, or no session. */
async function verify(
  settings: SignInSettings,
  idToken: string,
  nonce: string,
): Promise<JWTPayload> {
  const { issuer, jwks_uri } = await discover(settings);
  let keys = keySets.get(jwks_uri);
  if (keys === undefined) {
    keys = createRemoteJWKSet(new URL(jwks_uri), { [customFetch]: askForKeys });
    keySets.set(jwks_uri, keys);
  }
  let claims: JWTPayload;
  try {
    ({ payload: claims } = await jwtVerify(idToken, keys, {
      issuer,
      audience: settings.clientId,
      algorithms: ALGORITHMS,
      clockTolerance: CLOCK_SECONDS,
      requiredClaims: ["sub", "iat", "exp"],
    }));
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const why = error instanceof Error ? error.message : String(error);
    throw new ProviderError(`the ID token was refused: ${why}`, "refused");
  }
  if (typeof claims.sub !== "string" || claims.sub === "") {
    throw new ProviderError("the ID token was refused: it names nobody", "refused");
  }
  if (claims["nonce"] !== nonce) {
    throw new ProviderError("the ID token was refused: it belongs to another sign-in", "refused");
  }
  // OpenID Connect Core §3.1.3.7: a token made for several clients says which
  // one asked for it.
  const party = claims["azp"];
  if (
    party === undefined
      ? Array.isArray(claims.aud) && claims.aud.length > 1
      : party !== settings.clientId
  ) {
    throw new ProviderError("the ID token was refused: another client asked for it", "refused");
  }
  return claims;
}

/**
 * Some providers put the name and email here and not in the ID token. One that
 * does not answer costs the reader their name on the page, not their sign-in.
 */
async function userinfo(
  settings: SignInSettings,
  accessToken: string,
  id: string,
): Promise<Record<string, unknown>> {
  const { userinfo_endpoint } = await discover(settings);
  if (userinfo_endpoint === null) return {};
  let claims: Record<string, unknown>;
  try {
    const response = await ask(userinfo_endpoint, {
      redirect: "error",
      headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
    });
    claims = response.ok ? await jsonOf(response) : {};
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return {};
  }
  if (claims["sub"] !== undefined && claims["sub"] !== id) {
    throw new ProviderError("the userinfo address described somebody else", "refused");
  }
  return claims["sub"] === id ? claims : {};
}

export type Renewal =
  | { readonly status: "renewed"; readonly tokens: Tokens }
  /** The provider says the token is dead. The only answer that signs a reader out. */
  | { readonly status: "ended" }
  | { readonly status: "unavailable" };

async function renewOnce(settings: SignInSettings, refresh: string): Promise<Renewal> {
  try {
    const { tokens } = await askForTokens(settings, {
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    // A provider that does not replace the token sends none, and the old one stays good.
    return { status: "renewed", tokens: { ...tokens, refresh: tokens.refresh ?? refresh } };
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.code === "invalid_grant") return { status: "ended" };
    console.error(`[ksor] a sign-in could not be renewed just now: ${error.message}`);
    return { status: "unavailable" };
  }
}

/** Longer than a page's own calls take to arrive, all carrying the cookie from before. */
const REMEMBERED_MS = 30_000;
const SECOND_ASK_MS = 500;
const renewals = new Map<string, Promise<Renewal>>();

/**
 * Trade a refresh token for new tokens.
 *
 * Many providers let each refresh token be used once and treat a second use as
 * theft, ending the sign-in everywhere. A page makes several calls at once with
 * one cookie, so on one server they share one renewal, remembered a little
 * longer than they take. Between SEVERAL servers only the provider can help, by
 * allowing a short window of reuse, and the second ask is for a server that
 * came in while the first one's answer was still being stored.
 */
export function renew(settings: SignInSettings, refresh: string): Promise<Renewal> {
  const running = renewals.get(refresh);
  if (running !== undefined) return running;
  const attempt = (async (): Promise<Renewal> => {
    const first = await renewOnce(settings, refresh);
    if (first.status !== "ended") return first;
    await new Promise((resolve) => setTimeout(resolve, SECOND_ASK_MS));
    return renewOnce(settings, refresh);
  })();
  renewals.set(refresh, attempt);
  const forget = (): void => void renewals.delete(refresh);
  attempt.then(
    ({ status }) =>
      // An outage is not an answer worth remembering.
      status === "unavailable" ? forget() : setTimeout(forget, REMEMBERED_MS).unref(),
    forget,
  );
  return attempt;
}

/** Best effort: a reader is signed out here whether or not the provider hears of it. */
export async function revoke(settings: SignInSettings, refresh: string): Promise<void> {
  try {
    const provider = await discover(settings, SIGN_OUT_TIMEOUT_MS);
    if (provider.revocation_endpoint === null) return;
    const request = asClient(settings, provider, {
      token: refresh,
      token_type_hint: "refresh_token",
    });
    const response = await ask(provider.revocation_endpoint, request, SIGN_OUT_TIMEOUT_MS);
    if (!response.ok) console.error(`[ksor] revoking a sign-in was answered ${response.status}`);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`[ksor] a sign-in could not be revoked: ${error.message}`);
  }
}

/** Where the provider ends its own session, or null when it offers no such address. */
export async function signOutUrl(
  settings: SignInSettings,
  idToken: string | null,
): Promise<string | null> {
  const { home } = registered(settings);
  if (settings.signOutUrl !== null) {
    return settings.signOutUrl.replaceAll("{return}", encodeURIComponent(home));
  }
  let provider: Provider;
  try {
    provider = await discover(settings, SIGN_OUT_TIMEOUT_MS);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`[ksor] could not sign out at the provider: ${error.message}`);
    return null;
  }
  if (provider.end_session_endpoint === null) return null;
  const url = new URL(provider.end_session_endpoint);
  // Providers differ in which of the two they need, and accept both.
  if (idToken !== null) url.searchParams.set("id_token_hint", idToken);
  url.searchParams.set("client_id", settings.clientId);
  url.searchParams.set("post_logout_redirect_uri", home);
  return url.toString();
}
