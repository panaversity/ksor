import path from "node:path";

/** `npx` comes with Node, so it is right for npm and wherever nobody says which manager it is. */
export const NPX = "npx ksor";
const RUNNERS: ReadonlyMap<string, string> = new Map([
  ["pnpm", "pnpm exec ksor"],
  ["bun", "bunx ksor"],
]);

/** Does this text name a `ksor` command? A heading (`ksor build: 2 problem(s)`, `ksor serve · acme`) is not one. */
export function namesCommand(text: string): boolean {
  return /\bksor [a-z]+\b(?!:| ·)/.test(text);
}

/** The line that ends such a text. */
export function commandNote(command: string): string {
  return `  note: where this says \`ksor\`, type \`${command}\` in this project`;
}

/**
 * What a person types to run the ksor installed in the project they are in, or
 * null when `ksor` is a command of its own (installed globally, or fetched once).
 *
 * A project's own scripts find it; the person's shell does not, so a printed
 * `ksor build` was "command not found" in every new npm project.
 */
export function localCommand(
  cliPath: string,
  cwd: string,
  userAgent: string | undefined,
): string | null {
  const at = cliPath.indexOf(`${path.sep}node_modules${path.sep}`);
  if (at === -1) return null;
  const project = cliPath.slice(0, at);
  if (cwd !== project && !cwd.startsWith(project + path.sep)) return null;
  return RUNNERS.get(userAgent?.split("/")[0] ?? "") ?? NPX;
}
