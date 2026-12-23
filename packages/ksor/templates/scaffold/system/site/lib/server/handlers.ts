/**
 * The site's four sign-in addresses, each a function from a request to an
 * answer. `app/auth/` and `app/api/me/` hand their requests here.
 *
 * Two rules hold in all of them. Nothing a request says decides where the site
 * is: that is KSOR_SITE_ORIGIN or `site.url`. And no text from a request is put
 * on a page: the callback's address is one anyone can make and send.
 */
import { createHash } from "node:crypto";

import { listed, readSignIn, registered, type SignInSettings } from "../site-env.mjs";
import { authorizationUrl, ProviderError, redeem, renew, revoke, signOutUrl } from "./oidc";
import {
  clearPending,
  clearSession,
  type Cookies,
  type CookieWrite,
  randomToken,
  readCookies,
  readPending,
  readSession,
  safeReturn,
  type Session,
  SessionTooLarge,
  setCookie,
  writePending,
  writeSession,
} from "./session";

/** Renewed this long before it ends, so a token handed out has time to be used. */
const EARLY_SECONDS = 60;
/** Longer than any request takes to answer. */
const SETTLED_SECONDS = 10 * 60;

/** Answers here are about one reader. Nothing between the server and them may keep one. */
const NO_STORE = "no-store";

/** What the site is set to, or null, once the server's log has said why not. */
export function currentSettings(): SignInSettings | null {
  const signIn = readSignIn(process.env, {
    siteUrl: process.env["SITE_URL_AT_BUILD"] ?? "",
    basePath: process.env["SITE_BASE_PATH_AT_BUILD"] ?? "",
  });
  if (signIn !== null && signIn.problems.length === 0) return signIn.settings;
  const why =
    signIn === null
      ? "  KSOR_SITE_CLIENT_ID is not set here, and it was when the site was built"
      : listed(signIn.problems);
  console.error(`error: ksor-sign-in-unavailable\nsign-in cannot work on this server:\n${why}`);
  return null;
}

function answer(
  settings: SignInSettings,
  status: number,
  cookies: readonly CookieWrite[],
  headers: Record<string, string>,
  body: string | null = null,
): Response {
  const response = new Response(body, {
    status,
    headers: { "cache-control": NO_STORE, "referrer-policy": "no-referrer", ...headers },
  });
  for (const cookie of cookies) response.headers.append("set-cookie", setCookie(settings, cookie));
  return response;
}

/**
 * A page for when something did not work. Plain HTML from here rather than a
 * page of the site, so that it is the same when half the settings are missing.
 */
function page(
  settings: SignInSettings | null,
  status: number,
  title: string,
  text: string,
  links: readonly { readonly href: string; readonly label: string }[],
  cookies: readonly CookieWrite[] = [],
): Response {
  const escaped = (value: string): string =>
    value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const style =
    ":root{color-scheme:light dark}body{font:1rem/1.6 system-ui,sans-serif;max-width:34rem;" +
    "margin:18vh auto;padding:0 1.5rem}h1{font-size:1.25rem;line-height:1.3}a{color:inherit;margin-right:1.5rem}";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${escaped(title)}</title><style>${style}</style></head><body><h1>${escaped(title)}</h1><p>${escaped(text)}</p><p>${links
    .map(({ href, label }) => `<a href="${escaped(href)}">${escaped(label)}</a>`)
    .join("")}</p></body></html>`;
  const headers = {
    "cache-control": NO_STORE,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    "referrer-policy": "no-referrer",
  };
  if (settings === null) return new Response(html, { status, headers });
  return answer(settings, status, cookies, headers, html);
}

const homePath = (): string => `${process.env["SITE_BASE_PATH_AT_BUILD"] ?? ""}/`;

function unavailable(): Response {
  return page(
    null,
    503,
    "Sign-in is not available",
    "The site's sign-in is not set up on this server. Its log says what is missing (ksor-sign-in-unavailable). The pages work without it.",
    [{ href: homePath(), label: "Go to the site" }],
  );
}

const redirect = (
  settings: SignInSettings,
  status: 302 | 303,
  to: string,
  cookies: readonly CookieWrite[] = [],
): Response => answer(settings, status, cookies, { location: to });

/** The host the reader typed, for one question only: is it the one cookies are set for? */
function onItsOwnHost(settings: SignInSettings, request: Request): boolean {
  const said =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? request.headers.get("host");
  return said === null || said === "" || said === new URL(settings.origin).host;
}

/** `GET /auth/login?returnTo=/docs/leave/` */
export async function login(request: Request): Promise<Response> {
  const settings = currentSettings();
  if (settings === null) return unavailable();
  const query = new URL(request.url).searchParams;
  const returnTo = safeReturn(settings, query.get("returnTo"));
  if (!onItsOwnHost(settings, request) && query.get("moved") !== "1") {
    // A preview deployment, or `www`. The provider sends readers back to one
    // address, and a cookie set here would not be there. Once only: a proxy
    // that hides the host would send them round for ever.
    const own = new URL(`${registered(settings).home}auth/login/`);
    own.searchParams.set("returnTo", returnTo);
    own.searchParams.set("moved", "1");
    return redirect(settings, 302, own.toString());
  }
  const cookies = readCookies(request.headers.get("cookie"));
  const pending = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(),
    returnTo,
  };
  try {
    const to = await authorizationUrl(settings, pending);
    return redirect(settings, 302, to, await writePending(settings, cookies, pending));
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return failed(settings, error, returnTo, []);
  }
}

function failed(
  settings: SignInSettings,
  error: ProviderError,
  returnTo: string,
  cookies: readonly CookieWrite[],
): Response {
  console.error(`[ksor] a sign-in did not finish: ${error.message}`);
  const again = `${settings.basePath}/auth/login/?returnTo=${encodeURIComponent(returnTo)}`;
  const links = [
    { href: again, label: "Try again" },
    { href: `${settings.basePath}/`, label: "Go to the site" },
  ];
  return error.kind === "down"
    ? page(
        settings,
        502,
        "The sign-in service did not answer",
        "Nothing is wrong with your account. Please try again in a minute.",
        links,
        cookies,
      )
    : page(
        settings,
        400,
        "You were not signed in",
        "The sign-in service's answer could not be accepted. The site's log says why.",
        links,
        cookies,
      );
}

/** `GET /auth/callback`, where the provider sends the reader back. */
export async function callback(request: Request): Promise<Response> {
  const settings = currentSettings();
  if (settings === null) return unavailable();
  const query = new URL(request.url).searchParams;
  const state = query.get("state");
  const cookies = readCookies(request.headers.get("cookie"));
  // First, and before anything else in the address is believed: did THIS
  // browser begin this sign-in, and is it the first time it comes back?
  const pending = await readPending(settings, cookies, state);
  if (pending === null) {
    return page(
      settings,
      400,
      "This sign-in has expired",
      "It was already used, took longer than ten minutes, or began in another browser. If you are signed in, there is nothing more to do.",
      [
        { href: `${settings.basePath}/auth/login/`, label: "Sign in again" },
        { href: `${settings.basePath}/`, label: "Go to the site" },
      ],
    );
  }
  const done = clearPending(settings, state);
  const returnTo = safeReturn(settings, pending.returnTo);
  const code = query.get("code");
  if (code === null || code === "") {
    // The provider's own words are left out of the page and kept short in the log.
    const word = query.get("error") ?? "";
    const known = /^[a-z_]{1,64}$/.test(word) ? word : "an answer with no code";
    if (known === "access_denied") return redirect(settings, 302, returnTo, done);
    return failed(
      settings,
      new ProviderError(`the provider said ${known}`, "refused"),
      returnTo,
      done,
    );
  }
  try {
    const { tokens, ...who } = await redeem(settings, code, pending);
    if (settings.keepTokens && tokens.refresh === null) {
      console.error(
        "[ksor] KSOR_SITE_KEEP_TOKENS is on and the provider sent no refresh token, so this sign-in ends when its access token does. Many providers send one only to a client registered for the offline_access scope.",
      );
    }
    const session: Session = { ...who, tokens: settings.keepTokens ? tokens : null };
    const writes = await writeSession(settings, cookies, session);
    return redirect(settings, 302, returnTo, [...done, ...writes]);
  } catch (error) {
    if (error instanceof ProviderError) return failed(settings, error, returnTo, done);
    if (!(error instanceof SessionTooLarge)) throw error;
    console.error(`error: ksor-sign-in-too-large\n${error.message}`);
    return page(
      settings,
      400,
      "You were not signed in",
      "Your sign-in service sends more about you than a cookie can hold. The site's log says how much (ksor-sign-in-too-large).",
      [{ href: `${settings.basePath}/`, label: "Go to the site" }],
      done,
    );
  }
}

/**
 * Was this sent by one of the site's own pages? `SameSite=Lax` does not say so:
 * another site under the same domain counts as the same site, and an embedded
 * page's requests carry the cookie too, with `Origin: null`.
 */
export function fromOwnPage(settings: SignInSettings, headers: Headers): boolean {
  const origin = headers.get("origin");
  if (origin !== null) return origin === settings.origin;
  const site = headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

/**
 * `POST /auth/logout`. A form post and never a link: a link would let any page
 * sign a reader out by drawing a picture from this address.
 */
export async function logout(request: Request): Promise<Response> {
  const settings = currentSettings();
  if (settings === null) return unavailable();
  // Stricter than a reading request: with neither header there is no telling.
  const known = request.headers.has("origin") || request.headers.has("sec-fetch-site");
  if (!known || !fromOwnPage(settings, request.headers)) {
    return page(
      settings,
      403,
      "You were not signed out",
      "Signing out has to be asked for from a page of this site.",
      [{ href: `${settings.basePath}/`, label: "Go to the site" }],
    );
  }
  const cookies = readCookies(request.headers.get("cookie"));
  const read = await readSession(settings, cookies);
  const refresh = read?.session.tokens?.refresh ?? null;
  const [to] = await Promise.all([
    signOutUrl(settings, read?.session.idToken ?? null),
    refresh === null ? null : revoke(settings, refresh),
  ]);
  const cleared = clearSession(settings, cookies);
  if (to !== null) return redirect(settings, 303, to, cleared);
  return page(
    settings,
    200,
    "You are signed out of this site",
    "You may still be signed in at your sign-in service. On a shared computer, sign out there too.",
    [{ href: `${settings.basePath}/`, label: "Go to the site" }],
    cleared,
  );
}

export interface Read {
  /** Null when nobody is signed in. */
  readonly session: Session | null;
  /** Null when tokens are not kept, or the provider cannot be asked just now. */
  readonly accessToken: string | null;
  /** What the browser must be told to keep or drop. */
  readonly writes: CookieWrite[];
}

/** Who this browser belongs to, with tokens renewed and the days counted again. */
export async function resolve(settings: SignInSettings, cookies: Cookies): Promise<Read> {
  const read = await readSession(settings, cookies);
  if (read === null) {
    return { session: null, accessToken: null, writes: clearSession(settings, cookies) };
  }
  const { session, stale } = read;
  const { tokens } = session;
  if (tokens === null) {
    return {
      session,
      accessToken: null,
      writes: stale ? await writeSession(settings, cookies, session) : [],
    };
  }
  const left = tokens.expiresAt - Math.floor(Date.now() / 1000);
  if (left > EARLY_SECONDS || (tokens.refresh === null && left > 0)) {
    // Not near the end: another request may be storing newer tokens right now,
    // and writing these again would put a used one back.
    const again = stale && left > SETTLED_SECONDS;
    return {
      session,
      accessToken: tokens.access,
      writes: again ? await writeSession(settings, cookies, session) : [],
    };
  }
  const renewal =
    tokens.refresh === null
      ? ({ status: "ended" } as const)
      : await renew(settings, tokens.refresh);
  switch (renewal.status) {
    case "ended":
      return { session: null, accessToken: null, writes: clearSession(settings, cookies) };
    case "unavailable":
      // An outage at the provider is not a sign-out.
      return { session, accessToken: left > 0 ? tokens.access : null, writes: [] };
    case "renewed": {
      const next: Session = { ...session, tokens: renewal.tokens };
      try {
        const writes = await writeSession(settings, cookies, next);
        return { session: next, accessToken: renewal.tokens.access, writes };
      } catch (error) {
        if (!(error instanceof SessionTooLarge)) throw error;
        // The old token is spent and the new one cannot be kept.
        console.error(`error: ksor-sign-in-too-large\n${error.message}`);
        return { session: null, accessToken: null, writes: clearSession(settings, cookies) };
      }
    }
  }
}

/** `GET /api/me`: who the reader is, for the page to show. Never a token. */
export async function me(request: Request): Promise<Response> {
  const settings = currentSettings();
  if (settings === null) {
    return Response.json(
      { error: "ksor-sign-in-unavailable" },
      { status: 503, headers: { "cache-control": NO_STORE } },
    );
  }
  const type = { "content-type": "application/json; charset=utf-8" };
  if (!fromOwnPage(settings, request.headers)) {
    return answer(settings, 403, [], type, JSON.stringify({ error: "ksor-not-from-this-site" }));
  }
  const cookies = readCookies(request.headers.get("cookie"));
  const { session, writes } = await resolve(settings, cookies);
  const body =
    session === null
      ? { signedIn: false }
      : {
          signedIn: true,
          reader: { id: session.id, name: session.name, email: session.email },
        };
  return answer(settings, 200, writes, type, JSON.stringify(body));
}
