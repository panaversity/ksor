// What the root `.env` gives the site's BUILD: its `NEXT_PUBLIC_*` values.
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
