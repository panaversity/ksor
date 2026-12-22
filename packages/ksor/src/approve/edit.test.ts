import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { setIn } from "./edit.js";

describe("setIn", () => {
  it.each([
    ["replaces a scalar, keeping its comment", "a: 1 # why\nb: 2", ["a"], "9", "a: 9 # why\nb: 2"],
    [
      "replaces inside a one-line mapping",
      "g: {by: x, at: old}",
      ["g", "at"],
      "new",
      "g: {by: x, at: new}",
    ],
    [
      "replaces a nested block value",
      "k:\n  p:\n    by: x\n    at: y\nz: 1",
      ["k", "p"],
      "{ by: q }",
      "k:\n  p:\n    { by: q }\nz: 1",
    ],
    [
      "adds after the last key of a block",
      "k:\n    l: [a, b] # both\nz: 1",
      ["k", "p"],
      "9",
      "k:\n    l: [a, b] # both\n    p: 9\nz: 1",
    ],
    [
      "adds after a last value that is itself a block",
      "k:\n  l:\n    - a\n    - b\n\n# next\nz: 1",
      ["k", "p"],
      "9",
      "k:\n  l:\n    - a\n    - b\n  p: 9\n\n# next\nz: 1",
    ],
    [
      "adds inside a one-line mapping",
      "k: { l: [a] }\nz: 1",
      ["k", "p"],
      "9",
      "k: { l: [a], p: 9 }\nz: 1",
    ],
    ["adds a whole path", "z: 1", ["k", "p"], "9", "z: 1\nk:\n  p: 9"],
  ])("%s", (_name, block, at, text, expected) => {
    const out = setIn(block, at, text);
    expect(out).toBe(expected);
    expect(() => parse(out)).not.toThrow();
  });
});
