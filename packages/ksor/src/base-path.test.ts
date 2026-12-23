/**
 * The sub-path a site is hosted under, as an owner types it. Reported from a
 * walk by a new deployer (2026-12-23): `repo` and `/repo/` both ended the
 * build in the framework's stack trace, and no page said which form is right.
 */
import { describe, expect, it } from "vitest";

import { basePathFrom } from "../templates/scaffold/system/site/lib/base-path.mjs";

describe("basePathFrom — KSOR_BASE_PATH, however its slashes are written", () => {
  it.each(["repo", "/repo", "/repo/", "repo/"])("%s is /repo", (typed) => {
    expect(basePathFrom(typed)).toBe("/repo");
  });

  it("unset or empty is a site at the root", () => {
    expect(basePathFrom(undefined)).toBe("");
    expect(basePathFrom("")).toBe("");
  });

  it("keeps a path of several parts, and the names a repository may have", () => {
    expect(basePathFrom("docs/handbook/")).toBe("/docs/handbook");
    expect(basePathFrom("/My_repo-2.0")).toBe("/My_repo-2.0");
    expect(basePathFrom(".github")).toBe("/.github");
  });

  it.each([
    "/",
    "//repo",
    "/a//b",
    "/repo?x",
    "/../repo",
    "/a/./b",
    "my repo",
    "https://example.com/repo",
    // What Git Bash on Windows turns a leading slash into.
    "C:/Program Files/Git/repo",
  ])("refuses %s, naming the variable and the form it wants", (typed) => {
    expect(() => basePathFrom(typed)).toThrow(/^KSOR_BASE_PATH .*like repo or \/repo/);
  });
});
