/**
 * The site's collections share ONE staging of the record.
 *
 * Reported from a live project, 2026-12-22: `source.config.ts` called
 * `knowledgeSourceDir()` once per collection — five times — and each call
 * stages the whole record again under the stage lock. A build loads the config
 * twice, so a fresh project staged ten times; on a 172-document record two
 * pages opened together waited out the lock and answered 500 after 204 seconds.
 *
 * A SOURCE assertion, because that is where the defect lives: every call
 * returns the same directory, so no rendered page differs and no behavioural
 * test here would go red.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const CONFIG = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../templates/scaffold/system/site/source.config.ts",
  ),
  "utf8",
);

describe("source.config.ts stages the record once", () => {
  it("calls knowledgeSourceDir() exactly once", () => {
    const calls = CONFIG.match(/knowledgeSourceDir\(\)/g) ?? [];
    expect(
      calls.length,
      "each call stages the whole record again — stage once and share the directory",
    ).toBe(1);
  });

  it("every collection reads the shared directory", () => {
    const dirs = [...CONFIG.matchAll(/^\s*dir:\s*(.+?),?\s*$/gm)].map((match) => match[1]);
    expect(dirs.length, "the five collections").toBe(5);
    expect(new Set(dirs), "one staged directory, named once").toEqual(new Set(["stagedDir"]));
  });
});
