/**
 * The reader's session: one sealed cookie, and nothing kept on the server.
 *
 * Page scripts cannot read it (HttpOnly) and nobody can read or make one
 * without KSOR_SITE_SESSION_SECRET (A256GCM). What it holds is who the
 * provider said the reader is, and the ID token that says it, which many
 * providers ask for at sign-out. The access and refresh tokens are in it only
 * when the owner turned KSOR_SITE_KEEP_TOKENS on.
 *
 * Keeping nothing on the server has a limit an owner should know: a copy of
 * the cookie works for as long as somebody uses it, sign-out or not. Changing
 * the secret ends every session at once.
 */
import { hkdfSync, randomBytes } from "node:crypto";

import { EncryptJWT, jwtDecrypt } from "jose";

import { HINT_VALUE, hintCookie, siteSuffix } from "../session-hint";
import type { SignInSettings } from "../site-env.mjs";

export interface Tokens {
  readonly access: string;
  /** Seconds since the epoch. */
  readonly expiresAt: number;
  /** Null when the provider gave none: the sign-in then ends with the access token. */
  readonly refresh: string | null;
}

export interface Session {
  /** The provider's own identifier for this reader (`sub`). */
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly idToken: string | null;
  /** Null unless KSOR_SITE_KEEP_TOKENS is on. */
  readonly tokens: Tokens | null;
}

/** One sign-in between leaving for the provider and coming back. */
export interface Pending {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly returnTo: string;
}

/** A cookie an answer must carry. A `maxAge` of 0 deletes it. */
export interface CookieWrite {
  readonly name: string;
  readonly value: string;
  readonly maxAge: number;
  readonly httpOnly: boolean;
}

export type Cookies = ReadonlyMap<string, string>;

/** Under the 4,096 bytes a browser keeps of one cookie, name and flags included. */
const PART = 3_800;
/**
 * Tokens can need more than one cookie. Three and no more: Node answers 431
 * once a request's headers pass 16 KB, sign-out included, so a session that
 * large has to be refused at sign-in, where the reader can be told.
 */
const MOST_PARTS = 3;
const PENDING_SECONDS = 10 * 60;
/**
 * Every sign-in given up part-way leaves a cookie behind. Together they take
 * no more than this, which is what is left of those 16 KB beside the largest
 * session. A return address past `LONGEST_RETURN` is dropped, so one always fits.
 */
const PENDING_ROOM = 3_000;
const LONGEST_RETURN = 1_500;
/** A visit starts the days again, but not more than once an hour. */
const RESEAL_AFTER_SECONDS = 60 * 60;

export class SessionTooLarge extends Error {}

const now = (): number => Math.floor(Date.now() / 1000);

/** A random URL-safe string: the state, the nonce and the PKCE verifier. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function secure(settings: SignInSettings): boolean {
  return settings.origin.startsWith("https://");
}

/** `__Host-` pins a cookie to this host over https. A browser refuses the prefix on http. */
function cookieName(settings: SignInSettings, base: string): string {
  return `${secure(settings) ? "__Host-" : ""}${base}${siteSuffix(settings.basePath)}`;
}

const partName = (settings: SignInSettings, index: number): string =>
  `${cookieName(settings, "ksor_session")}.${index}`;

const pendingPrefix = (settings: SignInSettings): string =>
  `${cookieName(settings, "ksor_signin")}.`;

/** The flags no caller gets to choose. */
export function setCookieOptions(
  settings: SignInSettings,
  cookie: CookieWrite,
): {
  readonly path: "/";
  readonly maxAge: number;
  readonly sameSite: "lax";
  readonly httpOnly: boolean;
  readonly secure: boolean;
} {
  return {
    path: "/",
    maxAge: cookie.maxAge,
    sameSite: "lax",
    httpOnly: cookie.httpOnly,
    secure: secure(settings),
  };
}

export function setCookie(settings: SignInSettings, cookie: CookieWrite): string {
  const flags = setCookieOptions(settings, cookie);
  return [
    `${cookie.name}=${cookie.value}`,
    `Path=${flags.path}`,
    `Max-Age=${flags.maxAge}`,
    "SameSite=Lax",
    ...(flags.httpOnly ? ["HttpOnly"] : []),
    ...(flags.secure ? ["Secure"] : []),
  ].join("; ");
}

export function readCookies(header: string | null): Cookies {
  const out = new Map<string, string>();
  for (const pair of (header ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at > 0) out.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return out;
}

/**
 * The key for one kind of cookie. The provider, the client and whether tokens
 * are kept go into it, so a session made under other settings does not open:
 * another provider's reader is a different person with, possibly, the same id.
 */
function keyFor(settings: SignInSettings, kind: "session" | "sign-in"): Uint8Array {
  const about = [kind, settings.issuer, settings.clientId, settings.keepTokens ? "tokens" : ""];
  return new Uint8Array(
    hkdfSync("sha256", settings.sessionSecret, "ksor-site", JSON.stringify(about), 32),
  );
}

function seal(
  settings: SignInSettings,
  kind: "session" | "sign-in",
  payload: object,
  seconds: number,
): Promise<string> {
  return new EncryptJWT({ ...payload })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(now() + seconds)
    .encrypt(keyFor(settings, kind));
}

/** Null for anything that is not ours, not whole, or past its time. */
async function open(
  settings: SignInSettings,
  kind: "session" | "sign-in",
  sealed: string,
): Promise<Record<string, unknown> | null> {
  if (sealed === "") return null;
  try {
    const { payload } = await jwtDecrypt(sealed, keyFor(settings, kind), {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      requiredClaims: ["exp", "iat"],
    });
    return payload;
  } catch {
    return null;
  }
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export async function readSession(
  settings: SignInSettings,
  cookies: Cookies,
): Promise<{ readonly session: Session; readonly stale: boolean } | null> {
  let sealed = "";
  for (let i = 0; i < MOST_PARTS; i += 1) sealed += cookies.get(partName(settings, i)) ?? "";
  const payload = await open(settings, "session", sealed);
  const id = text(payload?.["id"]);
  if (payload === null || id === null) return null;
  const age = now() - Number(payload["iat"]);
  // Again, beside the expiry sealed in it: the owner may have made it shorter since.
  if (age > settings.sessionSeconds) return null;
  const access = text(payload["access"]);
  const expiresAt = payload["expiresAt"];
  return {
    session: {
      id,
      name: text(payload["name"]),
      email: text(payload["email"]),
      idToken: text(payload["idToken"]),
      tokens:
        access !== null && typeof expiresAt === "number"
          ? { access, expiresAt, refresh: text(payload["refresh"]) }
          : null,
    },
    stale: age > RESEAL_AFTER_SECONDS,
  };
}

/** The cookies that hold a session. Throws `SessionTooLarge` when a browser could not keep it. */
export async function writeSession(
  settings: SignInSettings,
  cookies: Cookies,
  session: Session,
): Promise<CookieWrite[]> {
  const { tokens, ...who } = session;
  // Without a way to renew, a session that outlived its token would name a
  // reader whose every request to the owner's own routes is refused.
  const seconds =
    tokens !== null && tokens.refresh === null
      ? Math.max(1, Math.min(settings.sessionSeconds, tokens.expiresAt - now()))
      : settings.sessionSeconds;
  const room = PART * (settings.keepTokens ? MOST_PARTS : 1);
  let sealed = await seal(settings, "session", { ...who, ...tokens }, seconds);
  if (sealed.length > room && session.idToken !== null) {
    // Only sign-out uses it, and sign-out can name the client instead.
    sealed = await seal(settings, "session", { ...who, ...tokens, idToken: null }, seconds);
  }
  if (sealed.length > room) {
    throw new SessionTooLarge(
      `the sealed session is ${sealed.length} bytes and ${room} is the most a cookie can hold here`,
    );
  }
  const writes: CookieWrite[] = [];
  for (let i = 0; i < MOST_PARTS; i += 1) {
    const value = sealed.slice(i * PART, (i + 1) * PART);
    const name = partName(settings, i);
    if (value !== "") writes.push({ name, value, maxAge: seconds, httpOnly: true });
    // One left over from a longer session would be read as the end of this one.
    else if (cookies.has(name)) writes.push({ name, value, maxAge: 0, httpOnly: true });
  }
  const hint = hintCookie(settings.basePath);
  return [...writes, { name: hint, value: HINT_VALUE, maxAge: seconds, httpOnly: false }];
}

/** Deletes whatever of a session the browser sent. Empty when it sent nothing. */
export function clearSession(settings: SignInSettings, cookies: Cookies): CookieWrite[] {
  const names = [0, 1, 2].map((i) => partName(settings, i));
  return [
    ...names.map((name) => ({ name, value: "", maxAge: 0, httpOnly: true })),
    { name: hintCookie(settings.basePath), value: "", maxAge: 0, httpOnly: false },
  ].filter(({ name }) => cookies.has(name));
}

const STATE = /^[A-Za-z0-9_-]{43}$/;

/** One cookie for each sign-in, named by its state, so a second tab does not undo the first. */
const pendingName = (settings: SignInSettings, state: string): string =>
  `${pendingPrefix(settings)}${state.slice(0, 16)}`;

export async function writePending(
  settings: SignInSettings,
  cookies: Cookies,
  pending: Pending,
): Promise<CookieWrite[]> {
  const next: CookieWrite = {
    name: pendingName(settings, pending.state),
    value: await seal(settings, "sign-in", pending, PENDING_SECONDS),
    maxAge: PENDING_SECONDS,
    httpOnly: true,
  };
  const waiting = [...cookies].filter(([name]) => name.startsWith(pendingPrefix(settings)));
  const size = waiting.reduce(
    (sum, [name, value]) => sum + name.length + value.length,
    next.name.length + next.value.length,
  );
  const dropped = size > PENDING_ROOM ? waiting : [];
  return [...dropped.map(([name]) => ({ name, value: "", maxAge: 0, httpOnly: true })), next];
}

/** The sign-in this `state` names, or null for one this browser never began or already finished. */
export async function readPending(
  settings: SignInSettings,
  cookies: Cookies,
  state: string | null,
): Promise<Pending | null> {
  if (state === null || !STATE.test(state)) return null;
  const payload = await open(settings, "sign-in", cookies.get(pendingName(settings, state)) ?? "");
  if (payload === null || payload["state"] !== state) return null;
  const nonce = text(payload["nonce"]);
  const verifier = text(payload["verifier"]);
  const returnTo = text(payload["returnTo"]);
  return nonce === null || verifier === null || returnTo === null
    ? null
    : { state, nonce, verifier, returnTo };
}

export function clearPending(settings: SignInSettings, state: string | null): CookieWrite[] {
  if (state === null || !STATE.test(state)) return [];
  return [{ name: pendingName(settings, state), value: "", maxAge: 0, httpOnly: true }];
}

/**
 * Where a reader goes after signing in: a page of THIS site, or its front page.
 *
 * Resolved the way a browser will resolve it, never compared as text. A test on
 * the characters passed `/%09/elsewhere.example` once decoded, because a URL
 * parser drops a tab. The RESULT is checked as well: a path beginning `//` is
 * this site while it is a path and another host as soon as it is used as an
 * address, and `/.//elsewhere.example` resolves to exactly that.
 */
export function safeReturn(settings: SignInSettings, value: string | null): string {
  const home = `${settings.basePath}/`;
  if (value === null || value.length > LONGEST_RETURN) return home;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(value) || !URL.canParse(value, settings.origin)) return home;
  const url = new URL(value, settings.origin);
  if (url.origin !== settings.origin || url.username !== "" || url.password !== "") return home;
  if (url.pathname.startsWith("//") || !url.pathname.startsWith(home)) return home;
  // Back to /auth/ would be a circle.
  if (url.pathname.startsWith(`${home}auth/`)) return home;
  return `${url.pathname}${url.search}${url.hash}`;
}
