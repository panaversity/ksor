/** The `NEXT_PUBLIC_*` entries of a root `.env`, parsed as the `ksor` CLI parses it. */
export function publicEnvFrom(contents: string): Record<string, string>;
export function signInNotice(env: Record<string, string | undefined>): string | null;
