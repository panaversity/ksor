/** What a message tells a person to type or to set, in the words of their own project. */

/**
 * A variable is set in the `.env` ksor reads, which a second terminal still
 * has tomorrow. `export` was the advice here once, and it is forgotten when
 * the window closes.
 */
export function howToSet(name: string, example: string): string {
  return `put ${name}=${example} in .env in this folder (on a server, in the host's settings) and run it again`;
}

/**
 * One of the project's own scripts, in the words of the manager running this
 * process, or the `ksor` command itself when no manager is in the loop.
 *
 * `npm_config_user_agent` is the signal `ksor init` reads to choose the
 * scaffold (#28), so a project is told a command it has.
 */
export function projectScript(
  script: string,
  command: string,
  userAgent: string | undefined = process.env["npm_config_user_agent"],
): string {
  const manager = (userAgent ?? "").split("/")[0]?.trim();
  if (manager === "pnpm") return `pnpm ${script}`;
  if (manager === "npm") return `npm run ${script}`;
  if (manager === "bun") return `bun run ${script}`;
  return command;
}

/** Preparing a database once: the tables, and leave to publish into them. */
export function provisionStep(): string {
  return projectScript("provision", "ksor schema --instance . --apply && ksor grant --instance .");
}

/** The first few names, and how many more. */
export function some(names: readonly string[]): string {
  const shown = names.slice(0, 10).join(", ");
  return names.length > 10 ? `${shown}, and ${names.length - 10} more` : shown;
}
