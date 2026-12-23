// What the site takes from the environment: the names it may read out of the
// record's root `.env`, and what its sign-in is set to.
//
// One file for both readers. `next.config.mjs` runs it when the site is built
// or started, and `lib/server/` runs it for each request, so a setting the
// build accepted is the setting the server uses.
import { parseEnv } from "node:util";

/**
 * The settings only the site's server reads. An exact list, because the same
 * `.env` holds the database address and the embedding key, and neither has any
 * business in this process.
 */
const SERVER_NAMES = new Set([
  "KSOR_SSO_URL",
  "KSOR_SITE_CLIENT_ID",
  "KSOR_SITE_CLIENT_SECRET",
  "KSOR_SITE_SESSION_SECRET",
  "KSOR_SITE_SESSION_DAYS",
  "KSOR_SITE_KEEP_TOKENS",
  "KSOR_SITE_SIGN_OUT_URL",
  "KSOR_SITE_ORIGIN",
]);

/**
 * Parsed with Node's own `.env` parser, which is what the `ksor` CLI reads the
 * same file with, so a line means one thing to both. A hand-written pattern
 * here once kept a comment after a value as part of it (2026-12-22).
 *
 * @param {string} contents The text of the root `.env`.
 * @returns {Record<string, string>}
 */
export function siteEnvFrom(contents) {
  return Object.fromEntries(
    Object.entries(parseEnv(contents)).filter(
      ([name]) => name.startsWith("NEXT_PUBLIC_") || SERVER_NAMES.has(name),
    ),
  );
}

const DEFAULT_DAYS = 30;
/** Browsers keep no cookie longer than this (RFC 6265bis, 400 days). */
const MOST_DAYS = 400;
const SHORTEST_SECRET = 32;

/** @param {string | undefined} value */
const said = (value) => (value ?? "").trim();

/**
 * An address a password or a token may travel to: https, or this computer.
 *
 * @param {string} value
 * @returns {URL | null}
 */
export function safeAddress(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  const here = /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(url.hostname);
  return url.protocol === "https:" || (url.protocol === "http:" && here) ? url : null;
}

const NOT_SAFE = "is not an https:// address (http:// is allowed only for this computer)";

/**
 * What sign-in is set to, or null when it is off: it is on when
 * `KSOR_SITE_CLIENT_ID` is set, and nothing else turns it on.
 *
 * Every setting that is missing or unusable is in `problems`, by name. There is
 * no default for any of them that could be somebody else's service.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ siteUrl: string, basePath: string }} built What the build knows about the site.
 * @returns {import("./site-env.mjs").SignIn | null}
 */
export function readSignIn(env, built) {
  const clientId = said(env.KSOR_SITE_CLIENT_ID);
  if (clientId === "") return null;
  /** @type {{ name: string, why: string }[]} */
  const problems = [];
  const wrong = (/** @type {string} */ name, /** @type {string} */ why) => {
    problems.push({ name, why });
  };

  const issuer = said(env.KSOR_SSO_URL).replace(/\/+$/, "");
  if (issuer === "") wrong("KSOR_SSO_URL", "is not set: it names your sign-in provider");
  else if (safeAddress(issuer) === null) wrong("KSOR_SSO_URL", NOT_SAFE);

  const ownOrigin = said(env.KSOR_SITE_ORIGIN);
  const site = safeAddress(ownOrigin === "" ? built.siteUrl : ownOrigin);
  if (ownOrigin !== "" && site === null) wrong("KSOR_SITE_ORIGIN", NOT_SAFE);
  else if (ownOrigin !== "" && site.pathname !== "/") {
    wrong("KSOR_SITE_ORIGIN", "has a path in it: a sub-path is named by KSOR_BASE_PATH");
  } else if (built.siteUrl === "" && site === null) {
    wrong(
      "site.url",
      "is not set in instance.md: the provider must be told one address to send readers back to",
    );
  } else if (site === null) wrong("site.url", `in instance.md ${NOT_SAFE}`);

  const secret = said(env.KSOR_SITE_SESSION_SECRET);
  if (secret === "") wrong("KSOR_SITE_SESSION_SECRET", "is not set: it seals the reader's cookie");
  else if (secret.length < SHORTEST_SECRET) {
    wrong("KSOR_SITE_SESSION_SECRET", `is shorter than ${SHORTEST_SECRET} characters`);
  }

  const days = said(env.KSOR_SITE_SESSION_DAYS) || String(DEFAULT_DAYS);
  if (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > MOST_DAYS) {
    wrong("KSOR_SITE_SESSION_DAYS", `is "${days}": give a whole number from 1 to ${MOST_DAYS}`);
  }

  const keep = said(env.KSOR_SITE_KEEP_TOKENS);
  if (keep !== "" && keep !== "0" && keep !== "1") {
    wrong("KSOR_SITE_KEEP_TOKENS", `is "${keep}": 1 turns it on, and 0 or nothing leaves it off`);
  }

  const signOut = said(env.KSOR_SITE_SIGN_OUT_URL);
  if (signOut !== "" && safeAddress(signOut.replaceAll("{return}", "x")) === null) {
    wrong("KSOR_SITE_SIGN_OUT_URL", NOT_SAFE);
  }

  return {
    problems,
    settings: {
      issuer,
      clientId,
      clientSecret: said(env.KSOR_SITE_CLIENT_SECRET) || null,
      sessionSecret: secret,
      sessionSeconds: Number(days) * 24 * 60 * 60,
      keepTokens: keep === "1",
      signOutUrl: signOut || null,
      origin: site?.origin ?? "",
      basePath: built.basePath,
    },
  };
}

/**
 * The two addresses an owner registers with their provider.
 *
 * @param {{ origin: string, basePath: string }} settings
 */
export function registered(settings) {
  const home = `${settings.origin}${settings.basePath}/`;
  return { callback: `${home}auth/callback`, home };
}

const REMOVED = [
  "NEXT_PUBLIC_KSOR_SSO_URL",
  "NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID",
  "NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI",
];

const GUIDE = '"Sign-in on the website" in node_modules/@panaversity/ksor/docs/deploying.md';

/**
 * Why this build may not go ahead, or null. The session secret is left to the
 * server: a build that needed it would leave it in an image.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ siteUrl: string, basePath: string }} built
 * @returns {string | null}
 */
export function signInRefusal(env, built) {
  const old = REMOVED.filter((name) => said(env[name]) !== "");
  if (old.length > 0) {
    const callback = said(env.NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI);
    const address = safeAddress(said(env.KSOR_SITE_ORIGIN) || built.siteUrl);
    const { origin } = address ??
      safeAddress(callback) ?? { origin: "https://your-site.example.com" };
    const now = registered({ origin, basePath: built.basePath }).callback;
    return (
      "error: ksor-sign-in-moved\n" +
      `${old.join(", ")}: the sign-in that ran in the browser was removed.\n` +
      "  why: it kept the reader's token where any script on the page could read it. Sign-in now\n" +
      "       runs on a server, so a site on GitHub Pages, S3 or another static host cannot offer it.\n" +
      "  fix: to keep sign-in, run the site on a server and put these in place of the old lines:\n" +
      `         KSOR_SITE_CLIENT_ID=${said(env.NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID)}\n` +
      `         KSOR_SSO_URL=${said(env.KSOR_SSO_URL) || said(env.NEXT_PUBLIC_KSOR_SSO_URL)}\n` +
      "         KSOR_SITE_SESSION_SECRET=<32 characters or more: openssl rand -hex 32>\n" +
      (address === null
        ? `       Set site.url in instance.md to the address your readers open, such as ${origin}\n`
        : "") +
      `       and let the provider send readers back to ${now}\n` +
      (callback === "" || callback === now
        ? ""
        : `       which is not the address you use today, ${callback}\n`) +
      "       To publish without sign-in, delete the old lines.\n" +
      `       ${GUIDE}`
    );
  }
  const problems = (readSignIn(env, built)?.problems ?? []).filter(
    ({ name }) => name !== "KSOR_SITE_SESSION_SECRET",
  );
  if (problems.length === 0) return null;
  return (
    "error: ksor-sign-in-incomplete\n" +
    `KSOR_SITE_CLIENT_ID turns sign-in on, and it cannot work yet:\n${listed(problems)}\n` +
    "  why: a half-set sign-in shows readers a button that fails\n" +
    `  fix: set what is named above, or remove KSOR_SITE_CLIENT_ID. ${GUIDE}`
  );
}

/** @param {readonly { name: string, why: string }[]} problems */
export function listed(problems) {
  return problems.map(({ name, why }) => `  ${name} ${why}`).join("\n");
}

/**
 * What a build says about sign-in, or null. Said here because this is where it
 * is turned ON: a warning in `.env.example` is read before, or not at all. With
 * its other settings there and `KSOR_SITE_CLIENT_ID` forgotten, a site came out
 * with no sign-in and nothing said so. `KSOR_SSO_URL` alone is the agent
 * server's, and no sign of that.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ siteUrl: string, basePath: string }} built
 * @returns {string | null}
 */
export function signInNotice(env, built) {
  const signIn = readSignIn(env, built);
  if (signIn === null) {
    const idle = [...SERVER_NAMES].filter(
      (name) => name.startsWith("KSOR_SITE_") && said(env[name]) !== "",
    );
    if (idle.length === 0) return null;
    return (
      "[ksor] sign-in is off, because KSOR_SITE_CLIENT_ID is not set. " +
      `Without it these do nothing: ${idle.join(", ")}`
    );
  }
  const { callback, home } = registered(signIn.settings);
  return (
    "[ksor] sign-in is on. It shows a reader's name and does not make any page private: every " +
    "published page is open to anyone who has its address.\n" +
    '  To keep people out: "Keeping people out of the site" in ' +
    "node_modules/@panaversity/ksor/docs/deploying.md\n" +
    "  This site now needs a server: there is no system/site/out to upload.\n" +
    `  Register with your provider: ${callback}\n` +
    `  and, for signing out:        ${home}`
  );
}
