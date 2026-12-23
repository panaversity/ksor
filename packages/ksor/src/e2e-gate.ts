/**
 * What a gated browser suite tells the reader when it does not run.
 *
 * Some suites gate on `KSOR_E2E=1` because they launch a real browser and most
 * build a real scaffold, which the ordinary integration run must not pay for.
 * Gated, a run reports them as skipped tests and nothing else — and
 * "skipped" with no reason is what let a green local run hide the browser
 * suites entirely. The note carries BOTH commands, in order, because the
 * second fails without the first: playwright is a devDependency of
 * `packages/ksor`, so its browser must be installed from that directory
 * (`pnpm exec` at the root does not see it — found live, 2026-08-18).
 */

/** The one-time browser install, from the package that declares playwright. */
export const E2E_INSTALL: string = "pnpm --dir packages/ksor exec playwright install chromium";

/** The skip note for one gated suite: the install, then the run. */
export function e2eSkipNote(file: string): string {
  return (
    `KSOR_E2E is unset — this suite drives a real browser. Run \`${E2E_INSTALL}\` once, then ` +
    `\`KSOR_E2E=1 pnpm exec vitest run --config vitest.integration.config.ts ${file}\` ` +
    "(or `pnpm test:e2e` for every browser suite)"
  );
}

/**
 * Which cases of a suite this run takes. CI runs the long walkthrough in parts,
 * side by side (`E2E_PART=1/2` and `2/2`), and each part takes every n-th case,
 * so a new case always lands in exactly one. Unset, a run takes them all. A
 * value nobody can read throws: it would otherwise run nothing and stay green.
 */
export function e2ePart(asked: string | undefined): (index: number) => boolean {
  if (asked === undefined) return () => true;
  const [, part, parts] = (/^([1-9])\/([1-9])$/.exec(asked) ?? []).map(Number);
  if (part === undefined || parts === undefined || part > parts) {
    throw new Error(`E2E_PART is "${asked}": write it as part/parts, for example 1/2`);
  }
  return (index) => index % parts === part - 1;
}
