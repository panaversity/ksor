import { describe, expect, it } from "vitest";

import { settledInOrder } from "./settled-in-order.js";

const later = <T>(ms: number, value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms));
const failLater = (ms: number, message: string): Promise<never> =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms));

describe("settledInOrder", () => {
  it("returns every value in the order the tasks were given, not the order they finished", async () => {
    const values = await settledInOrder([() => later(20, "slow"), () => later(0, 2)] as const);
    expect(values).toEqual(["slow", 2]);
  });

  it("starts every task before any has finished", async () => {
    const started: string[] = [];
    await settledInOrder([
      async () => {
        started.push("a");
        await later(15, null);
        expect(started, "b must already be running").toEqual(["a", "b"]);
      },
      async () => {
        started.push("b");
      },
    ]);
  });

  it("reports the EARLIEST-LISTED failure, even when a later one fails first", async () => {
    await expect(
      settledInOrder([
        () => later(0, "fine"),
        () => failLater(25, "the schema is too old"),
        () => failLater(0, "the embedding space differs"),
      ]),
    ).rejects.toThrow("the schema is too old");
  });

  it("waits for every task before reporting, so none is left running behind a throw", async () => {
    let finished = false;
    await expect(
      settledInOrder([
        () => failLater(0, "first"),
        async () => {
          await later(20, null);
          finished = true;
        },
      ]),
    ).rejects.toThrow("first");
    expect(finished).toBe(true);
  });

  it("turns a task that throws synchronously into the same ordered failure", async () => {
    await expect(
      settledInOrder([
        () => {
          throw new Error("thrown, not rejected");
        },
        () => failLater(0, "second"),
      ]),
    ).rejects.toThrow("thrown, not rejected");
  });
});
