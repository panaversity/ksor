/**
 * `@panaversity/ksor/worker` as SHIPPED: the built file, not the source.
 *
 * A Worker bundles everything its entry imports, so the claim "the Worker host
 * carries no Node listener" is a claim about `dist/worker.mjs` and the chunks
 * it reaches. The source-level test in the gateway package cannot see a
 * bundler hoisting the listener into a chunk both hosts share; this can.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(PKG, "dist");

/** Every file `entry` reaches through relative imports, and every package it names. */
function reach(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const walk = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    // Block comments are dropped first: the entry's own doc comment shows an
    // adopter's `import … from "./instance.md"`, which is prose, not an import.
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of text.matchAll(
      /(?:import|export)\s[^;]*?from\s*"([^"]+)"|import\s*"([^"]+)"|import\(\s*"([^"]+)"\s*\)/g,
    )) {
      const specifier = (match[1] ?? match[2] ?? match[3])!;
      if (specifier.startsWith(".")) walk(path.join(path.dirname(file), specifier));
      else packages.add(specifier);
    }
  };
  walk(path.join(DIST, entry));
  return { files: [...files], packages: [...packages].sort() };
}

describe("the shipped Worker entry", () => {
  it("is exported from the package, with types", () => {
    const manifest = JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8")) as {
      exports: Record<string, { import?: string; types?: string }>;
    };
    const entry = manifest.exports["./worker"];
    expect(entry, "package.json must export ./worker").toBeDefined();
    for (const file of [entry!.import, entry!.types]) {
      expect(file, "the export must name a file").toBeTypeOf("string");
      expect(existsSync(path.join(PKG, file!)), `${file} must be built`).toBe(true);
    }
  });

  it("reaches no Node listener, and nothing a Worker cannot load", () => {
    const { packages } = reach("worker.mjs");
    expect(packages, "a Worker would bundle the Node listener").not.toContain("@hono/node-server");
    // The runtime provides these under `nodejs_compat`; everything else has to
    // be a dependency this package declares, or the adopter's install lacks it.
    const declared = Object.keys(
      (
        JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8")) as {
          dependencies: Record<string, string>;
        }
      ).dependencies,
    );
    const undeclared = packages.filter(
      (specifier) =>
        !specifier.startsWith("node:") &&
        !declared.some((name) => specifier === name || specifier.startsWith(`${name}/`)),
    );
    expect(undeclared, "imported by the Worker entry but not a dependency").toEqual([]);
  });

  it("carries the package version, since a Worker has no package.json to read", () => {
    const version = (
      JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8")) as { version: string }
    ).version;
    expect(readFileSync(path.join(DIST, "worker.mjs"), "utf8")).toContain(`"${version}"`);
  });
});
