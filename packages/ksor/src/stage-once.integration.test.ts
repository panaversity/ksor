/**
 * The site's collections share ONE staging of the record, made before the
 * bundler reads any of it.
 *
 * Once: reported from a live project, 2026-12-22. The staging call was written
 * once per collection — five times — and each call stages the whole record
 * again under the stage lock. A build loads the config twice, so a fresh
 * project staged ten times; on a 172-document record two pages opened together
 * waited out the lock and answered 500 after 204 seconds.
 *
 * Before: since Fumadocs 17 the collections are read when `lib/collections.ts`
 * compiles, by a glob over whatever the stage holds. A stage made later than
 * that would publish the LAST build's documents, for the last build's readers.
 * And a collection that reads any directory but the stage skips the filter.
 *
 * SOURCE assertions, because a site that is already right renders the same
 * pages either way. What a rebuild for fewer readers publishes is held in
 * visibility-conformance.integration.test.ts.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SITE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../templates/scaffold/system/site",
);
const read = (rel: string): string => readFileSync(path.join(SITE, rel), "utf8");
const CONFIG = read("next.config.mjs");
const COLLECTIONS = read("lib/collections.ts");
const STAGE_DIR = /STAGE_DIR = (".+?")/.exec(read("lib/stage-manifest.ts"))?.[1];

describe("the site stages the record once, before the bundler reads it", () => {
  it("calls knowledgeSourceDir() exactly once, in next.config.mjs and nowhere else", () => {
    const count = (text: string): number => text.match(/knowledgeSourceDir\(\)/g)?.length ?? 0;
    expect(count(CONFIG), "each call stages the whole record again").toBe(1);
    expect(count(COLLECTIONS) + count(read("source.config.ts"))).toBe(0);
  });

  it("has staged before it gives Next.js a configuration to build with", () => {
    const body = CONFIG.slice(CONFIG.indexOf("export default async function config"));
    const staged = body.indexOf("await stageTheRecord();");
    const first = body.indexOf("withRecord(");
    expect(staged, "the build never stages").toBeGreaterThan(-1);
    expect(first, "nothing is built").toBeGreaterThan(-1);
    expect(staged, "a stage made later publishes the last build's").toBeLessThan(first);
  });

  it("every collection reads the stage", () => {
    const dirs = [...COLLECTIONS.matchAll(/^\s*dir:\s*(.+?),?\s*$/gm)].map((match) => match[1]);
    expect(dirs.length, "the five collections").toBe(5);
    expect(new Set(dirs), "a directory that is not the stage is not filtered").toEqual(
      new Set([STAGE_DIR]),
    );
  });
});
