// What the root `.env` gives the site's BUILD: its `NEXT_PUBLIC_*` values, and
// what the build says about them.
//
// Parsed with Node's own `.env` parser, which is what the `ksor` CLI reads
// the same file with — so a line means one thing to both. A hand-written
// pattern here kept everything after `=`, and a comment after a value became
// part of it: `…=https://sso.example.com   # our issuer` built a sign-in
// address ending in `# our issuer`, with no warning (reported from a live
// project, 2026-12-22).
//
// Only `NEXT_PUBLIC_` names are returned. Next inlines those into the browser
// bundle; the same file holds the database DSN and the provider key, and this
// filter is what keeps them out of it.
import { parseEnv } from "node:util";

/**
 * @param {string} contents The text of the root `.env`.
 * @returns {Record<string, string>} Its `NEXT_PUBLIC_*` entries.
 */
export function publicEnvFrom(contents) {
  return Object.fromEntries(
    Object.entries(parseEnv(contents)).filter(([name]) => name.startsWith("NEXT_PUBLIC_")),
  );
}

const SIGN_IN = [
  "NEXT_PUBLIC_KSOR_SSO_URL",
  "NEXT_PUBLIC_KSOR_OAUTH_CLIENT_ID",
  "NEXT_PUBLIC_KSOR_OAUTH_REDIRECT_URI",
];

/**
 * What a build says when sign-in is on, or null when no control will render
 * (`auth/config.ts` needs all three). Said here because this is where it is
 * turned ON: the warning in `.env.example` is read before, or not at all.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string | null}
 */
export function signInNotice(env) {
  if (SIGN_IN.some((name) => (env[name] ?? "").trim() === "")) return null;
  return (
    "[ksor] sign-in is on. It shows a reader's name and does not make any page private: every " +
    "published page is open to anyone who has its address.\n" +
    '  To keep people out: "Keeping people out of the site" in ' +
    "node_modules/@panaversity/ksor/docs/deploying.md"
  );
}
