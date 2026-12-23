/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import type axe from "axe-core";
import type { Page } from "playwright";

/** One element that failed one rule, with what axe measured. */
export interface Failure {
  readonly where: string;
  readonly rule: string;
  readonly element: string;
  readonly measured: string;
}

/**
 * WCAG 2.2 A and AA, plus the rules below, which axe leaves off by default or
 * files as advice. Each is here because the site once failed it.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const ALSO = [
  "label-content-name-mismatch",
  "aria-allowed-role",
  "landmark-one-main",
  "landmark-main-is-top-level",
  "landmark-no-duplicate-main",
  "landmark-no-duplicate-banner",
  "region",
];

/**
 * Failures that stand, each with its reason. The check goes red when an entry
 * no longer matches anything, so a fixed one has to be deleted here.
 */
const KNOWN: readonly { rule: string; element: RegExp; because: string }[] = [
  {
    rule: "aria-allowed-attr",
    element: /<button[^>]* aria-selected=/,
    because: "search results are buttons that say which one is selected",
  },
  {
    rule: "label-content-name-mismatch",
    element: /<button[^>]* aria-label="Close Search"/,
    because: "the search box's close button shows ESC and is named Close Search",
  },
  {
    rule: "color-contrast",
    element: /data-tab-value="Claude Code"/,
    because: "white on that vendor's own colour, 3.1:1; the colour is the adopter's to change",
  },
  {
    rule: "color-contrast",
    element: /data-tab-value="OpenCode"/,
    because: "white on that vendor's own colour, 4.46:1; the colour is the adopter's to change",
  },
];

const source = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/**
 * Every failure on the page as it stands, open dialogs and all. What axe cannot
 * decide is not in the list: words over a gradient, such as the home page's
 * cover, are measured by hand.
 */
export async function audit(page: Page, where: string): Promise<readonly Failure[]> {
  await page.evaluate(source);
  const found = await page.evaluate(
    async ({ tags, also }) => {
      const { axe: checker } = window as unknown as { axe: typeof axe };
      const { violations } = await checker.run(document, {
        runOnly: { type: "tag", values: tags },
        rules: Object.fromEntries(also.map((rule) => [rule, { enabled: true }])),
      });
      return violations.flatMap(({ id, nodes }) =>
        nodes.map((node) => ({
          rule: id,
          element: `${node.target.join(" ")}  ${node.html.slice(0, 200)}`,
          measured: [...node.any, ...node.all, ...node.none].map((c) => c.message).join("; "),
        })),
      );
    },
    { tags: TAGS, also: ALSO },
  );
  return found.map((failure) => ({ where, ...failure }));
}

const isKnown = (failure: Failure, known: (typeof KNOWN)[number]): boolean =>
  failure.rule === known.rule && known.element.test(failure.element);

/** What is wrong and not listed above, ready to print. */
export function unexpected(failures: readonly Failure[]): readonly string[] {
  return failures
    .filter((failure) => !KNOWN.some((known) => isKnown(failure, known)))
    .map((f) => `${f.where}: ${f.rule}\n    ${f.element}\n    ${f.measured}`);
}

/** Entries above that nothing matched: fixed, so to be deleted. */
export function alreadyFixed(failures: readonly Failure[]): readonly string[] {
  return KNOWN.filter((known) => !failures.some((failure) => isKnown(failure, known))).map(
    (known) => `${known.rule}: ${known.because}`,
  );
}
