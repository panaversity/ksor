import { describe, expect, it } from "vitest";

import { messageCount, READER_LIMIT_ENV, readerLimit, readerLimitFromEnv } from "./reader-limit.js";

describe("the per-reader limit", () => {
  it("is off when unset or empty", () => {
    expect(readerLimitFromEnv({})).toBeNull();
    expect(readerLimitFromEnv({ [READER_LIMIT_ENV]: " " })).toBeNull();
    expect(readerLimitFromEnv({ [READER_LIMIT_ENV]: "60" })).toBe(60);
  });

  it.each(["0", "-1", "1.5", "sixty", "60/min"])("refuses to start on %s", (value) => {
    expect(() => readerLimitFromEnv({ [READER_LIMIT_ENV]: value })).toThrow(READER_LIMIT_ENV);
  });

  it("stops one reader and not another, and refills with time", () => {
    let clock = 0;
    const limit = readerLimit(3, () => clock);
    expect([1, 2, 3].map(() => limit.take("a", 1))).toEqual([0, 0, 0]);
    expect(limit.take("a", 1), "one refills every 20s").toBe(20);
    expect(limit.take("b", 1)).toBe(0);
    clock = 10_000;
    expect(limit.take("a", 1), "being refused does not move the wait").toBe(10);
    clock = 20_000;
    expect(limit.take("a", 1)).toBe(0);
    expect(limit.take("a", 1)).toBe(20);
  });

  it("never lets time bank more than one minute's worth", () => {
    let clock = 0;
    const limit = readerLimit(2, () => clock);
    limit.take("a", 1);
    clock = 3_600_000;
    expect([1, 2, 3].map(() => limit.take("a", 1))).toEqual([0, 0, 30]);
  });

  it("counts every message in a batch", () => {
    expect(messageCount({ method: "tools/call" })).toBe(1);
    expect(messageCount([])).toBe(1);
    expect(messageCount([{}, {}, {}])).toBe(3);
    const limit = readerLimit(3);
    expect(limit.take("a", 4), "a batch over the whole allowance never passes").toBeGreaterThan(0);
  });

  it("keeps a reader who is over the limit when it forgets idle ones", () => {
    let clock = 0;
    const limit = readerLimit(1, () => clock);
    for (let i = 0; i < 1_500; i += 1) limit.take(`idle-${i}`, 1);
    clock = 59_000;
    limit.take("busy", 1);
    clock = 61_000;
    expect(limit.take("busy", 1)).toBeGreaterThan(0);
  });
});
