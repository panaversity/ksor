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

/**
 * The refusal, or `null` to go on. `viewer` is what the owner ASKED for and not
 * what was validated, so that a database asleep at start does not hide it.
 *
 * This machine's own address is refused too: a tunnel or a proxy beside the
 * server makes it public without the server knowing, and the setting already
 * says "everyone".
 */
export function openRestrictedRefusal(
  auth: Auth,
  viewer: readonly string[],
  loopback: boolean,
): AuthConfigError | null {
  if (auth.mode !== "disabled" || auth.posture !== "public") return null;
  const restricted = restrictedAudiences(viewer);
  if (restricted.length === 0) return null;
  return new AuthConfigError(
    "KSOR_AUTH=disabled-public opens this server to everyone, and " +
      `KSOR_AUDIENCE=${viewer.join(",")} makes it serve pages that only ${restricted.join(", ")} ` +
      "may read\n" +
      "  fix: to have readers sign in, remove KSOR_AUTH and set KSOR_SSO_URL, " +
      "KSOR_MCP_RESOURCE_URL and KSOR_JWT_ALLOWED_AUDIENCES\n" +
      "  or, to serve only the public pages, remove KSOR_AUDIENCE\n" +
      (loopback
        ? "  or, for a server only this machine can reach, with no proxy or tunnel in front: " +
          "KSOR_AUTH=disabled-local\n"
        : "") +
      "  or, only if your own gateway in front of this server already checks who is asking: " +
      "KSOR_AUTH=disabled-behind-gateway",
    "ksor-open-restricted",
  );
}
