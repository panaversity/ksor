/**
 * What went wrong between ksor and its database, in words somebody can act on.
 *
 * The driver's sentences are correct and name no remedy, and three of them are
 * what a first deployment meets: a database that speaks no TLS, `localhost`
 * from inside a container, and a connection string whose quotation marks
 * arrived with it.
 */

import { isOperationalError } from "./db.js";

export interface ConnectionProblem {
  /** The driver's own words: the address and the failure, never the credentials. */
  readonly said: string;
  /** What to do about it, or null when nothing more is known than what was said. */
  readonly fix: string | null;
}

/** An error's text. Node reports a name tried at two addresses with no message of its own. */
function textOf(error: Error): string {
  if (error.message !== "" || !(error instanceof AggregateError)) return error.message;
  return error.errors.map((e: unknown) => (e instanceof Error ? e.message : String(e))).join(", ");
}

const NO_TLS = "does not support SSL connections";

export function connectionProblem(error: unknown): ConnectionProblem | null {
  if (!(error instanceof Error)) return null;
  const said = textOf(error);
  if (said.includes(NO_TLS)) {
    return {
      said,
      fix:
        "this database has no TLS, and ksor asks for it on every host but this machine. If only " +
        "a private network can reach the database (a container beside this one, say), add " +
        "?sslmode=disable to the end of the connection string. Over the internet, use a " +
        "database that has TLS.",
    };
  }
  if ((error as { code?: unknown }).code === "28P01") {
    return {
      said,
      fix:
        "correct the user name or the password in the connection string. A password that holds " +
        "@ : / ? # or % is written encoded there: @ is %40, / is %2F, # is %23.",
    };
  }
  if (!isOperationalError(error)) return null;
  if (/ECONNREFUSED (127\.|::1)/.test(said)) {
    return {
      said,
      fix:
        "start the database, or correct the address. Inside a container `localhost` is the " +
        "container itself: use host.docker.internal for a database on your own computer, or " +
        "the name of the database's container.",
    };
  }
  return { said, fix: null };
}

/**
 * Why a connection string cannot be one, or null. The value is never repeated:
 * it holds a password.
 */
export function dsnProblem(dsn: string): string | null {
  const value = dsn.trim();
  if (/^["']/.test(value)) {
    return (
      "the value has quotation marks round it. `docker run --env-file` and most hosts' settings " +
      "pages keep them as part of the value\n  fix: remove the quotation marks"
    );
  }
  if (value === "" || value.startsWith("/") || value.startsWith("socket:")) return null;
  if (value.includes("://")) return null;
  return (
    "the value is not a connection string\n" +
    "  fix: write it as postgresql://user:password@host:5432/database"
  );
}

/**
 * `<database> on <host>`, or null where the string does not say it plainly.
 * Those two and nothing else of the value, which holds a password. For a
 * connection that was made: in a string nobody has connected with, a password
 * written the wrong way can stand where the host belongs.
 */
export function databaseIn(dsn: string): string | null {
  if (!URL.canParse(dsn)) return null;
  const url = new URL(dsn);
  let name: string;
  try {
    name = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return null;
  }
  // The driver then takes the one called like its user. Said and not left out: on
  // a machine that several projects share, that one is often somebody else's.
  if (name === "") name = "<called like its user>";
  // As the driver reads it: the last of several, and an empty one is none.
  const host = url.searchParams.getAll("host").at(-1) || url.hostname;
  return host === "" ? name : `${name} on ${host}`;
}
