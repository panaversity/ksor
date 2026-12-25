/**
 * A server open to everyone must not also serve a restricted group (decision 52).
 *
 * `KSOR_AUTH=disabled-public` says that anyone may ask, and `KSOR_AUDIENCE`
 * naming a group says that not everyone may read. Each is ordinary alone, and
 * together they hand the group's pages to strangers. This was one line in the
 * start-up report, which nobody reads on a host that came up green.
 *
 * An owner whose own gateway checks who is asking says so with the third value,
 * `disabled-behind-gateway`. A value of the same variable and not a second one,
 * so that no two settings have to agree to express one decision.
 */

import { AuthConfigError, type Auth } from "@panaversity/ksor-gateway-kit";

/** Every audience in the list that is a group and not everybody. */
export function restrictedAudiences(viewer: readonly string[]): string[] {
  return viewer.filter((audience) => audience !== "public");
}

/** The hosts in `KSOR_ALLOWED_HOSTS` that are not this machine, port or none. */
function otherHosts(allowedHosts: readonly string[]): string[] {
  const here = new Set(["localhost", "127.0.0.1", "[::1]"]);
  return allowedHosts.filter((host) => !here.has(host.replace(/:\d+$/, "")));
}

/**
 * The refusal, or `null` to go on. `viewer` is what the owner ASKED for and not
 * what was validated, so that a database asleep at start does not hide it.
 *
 * `disabled-public` is refused on this machine's own address too: a tunnel or a
 * proxy beside the server makes it public without the server knowing, and the
 * setting already says "everyone". `disabled-local` says "this machine only",
 * so there it takes an allowed host of another name to show that it is not so.
 */
export function openRestrictedRefusal(
  auth: Auth,
  viewer: readonly string[],
  loopback: boolean,
  allowedHosts: readonly string[],
): AuthConfigError | null {
  if (auth.mode !== "disabled" || auth.posture === "behind-gateway") return null;
  const local = auth.posture === "local";
  // A public bind on `disabled-local` has an older refusal of its own.
  if (local && !loopback) return null;
  const restricted = restrictedAudiences(viewer);
  if (restricted.length === 0) return null;
  const others = otherHosts(allowedHosts);
  if (local && others.length === 0) return null;
  const why = local
    ? "KSOR_AUTH=disabled-local is for a server only this machine can reach, and " +
      `KSOR_ALLOWED_HOSTS lets clients reach it as ${others.join(", ")}`
    : "KSOR_AUTH=disabled-public opens this server to everyone";
  const onThisMachine = local
    ? `  or, for a server only this machine can reach, remove ${others.join(", ")} from ` +
      "KSOR_ALLOWED_HOSTS and keep no proxy or tunnel in front\n"
    : loopback && others.length === 0
      ? "  or, for a server only this machine can reach, with no proxy or tunnel in front: " +
        "KSOR_AUTH=disabled-local\n"
      : "";
  return new AuthConfigError(
    `${why}. KSOR_AUDIENCE=${viewer.join(",")} makes it serve pages that only ` +
      `${restricted.join(", ")} may read\n` +
      "  fix: to have readers sign in, remove KSOR_AUTH and set KSOR_SSO_URL, " +
      "KSOR_MCP_RESOURCE_URL and KSOR_JWT_ALLOWED_AUDIENCES\n" +
      "  or, to serve only the public pages, remove KSOR_AUDIENCE\n" +
      onThisMachine +
      "  or, only if your own gateway in front of this server already checks who is asking: " +
      "KSOR_AUTH=disabled-behind-gateway",
    "ksor-open-restricted",
  );
}
