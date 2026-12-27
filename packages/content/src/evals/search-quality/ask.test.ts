import { describe, expect, it } from "vitest";

import { askAll, brokenCitations, MAX_PAUSES, NotMeasured, type Cited, type Reply } from "./ask.js";
import type { Question } from "./questions.js";

const Q: Question = { q: "how", style: "plain", answers: { "guide/a": "x" } };
const hit = (id: string, content = "some text", generation = 1): Cited => ({
  content,
  heading_path: "Title",
  provenance: { stable_id: `knowledge/${id}`, generation },
});
const reply = (over: Partial<Reply> = {}): Reply => ({
  unavailable: false,
  hits: [hit("guide/a")],
  ...over,
});

describe("asking every question", () => {
  it("gives the pages in order, each once, without knowledge/", async () => {
    const [row] = await askAll([Q], {
      search: async () => reply({ hits: [hit("b"), hit("guide/a"), hit("b")] }),
      pause: async () => undefined,
    });
    expect(row!.pages).toEqual(["b", "guide/a"]);
  });

  it("says whether a passage returned holds the words that answer, not only the page", async () => {
    const quoted = async (...hits: Cited[]) =>
      (await askAll([Q], { search: async () => reply({ hits }), pause: async () => undefined }))[0]!
        .quoted;
    expect(await quoted(hit("b"), hit("guide/a", "with an\n x in it"))).toBe(true);
    expect(await quoted(hit("guide/a", "nothing"), hit("b", "x"))).toBe(false);
  });

  it("asks again when the embedding provider did not answer, after a pause", async () => {
    let calls = 0;
    let pauses = 0;
    const rows = await askAll([Q], {
      search: async () => reply({ unavailable: ++calls < 3 }),
      pause: async () => {
        pauses += 1;
      },
    });
    expect({ calls, pauses, rows: rows.length }).toEqual({ calls: 3, pauses: 2, rows: 1 });
  });

  it("says NOT MEASURED, and gives no score, when it never answers", async () => {
    const run = askAll([Q], {
      search: async () => reply({ unavailable: true }),
      pause: async () => undefined,
    });
    await expect(run).rejects.toThrow(NotMeasured);
    await expect(run).rejects.toThrow(/NOT MEASURED.*"how"/s);
  });

  it("takes a search with no passages at all for a miss, not for an outage", async () => {
    const [row] = await askAll([Q], {
      search: async () => reply({ hits: [] }),
      pause: async () => undefined,
    });
    expect(row!.pages).toEqual([]);
  });
});

describe("a provider that answers now and then", () => {
  it("is given up on after a set number of pauses in the whole run", async () => {
    let pauses = 0;
    let calls = 0;
    const run = askAll(
      Array.from({ length: MAX_PAUSES + 5 }, () => Q),
      {
        search: async () => reply({ unavailable: ++calls % 2 === 1 }),
        pause: async () => {
          pauses += 1;
        },
      },
    );
    await expect(run).rejects.toThrow(NotMeasured);
    expect(pauses).toBe(MAX_PAUSES);
  });
});

describe("a citation that does not open", () => {
  const opened = {
    text: "Title. some\ntext here",
    provenance: { generation: 1 },
    passages: [
      { heading_path: "Title", content: "some text" },
      { heading_path: "Title", content: "" },
    ],
  };
  const read = async (id: string) => {
    if (id !== "knowledge/guide/a") throw new Error("nothing is called that");
    return opened;
  };

  it("is nothing to report when the page opens and holds the passage", async () => {
    expect(await brokenCitations([hit("guide/a")], read)).toEqual([]);
  });

  it("is reported when the page does not open", async () => {
    expect(await brokenCitations([hit("gone")], read)).toEqual([
      "knowledge/gone does not open: nothing is called that",
    ]);
  });

  it("is reported when the page does not hold the passage", async () => {
    expect(await brokenCitations([hit("guide/a", "made up")], read)).toEqual([
      'knowledge/guide/a does not contain the passage cited from it: "made up"',
    ]);
  });

  it("is reported when the passage was cut short, though the page holds what is left", async () => {
    for (const left of ["", "s", "some"]) {
      expect(await brokenCitations([hit("guide/a", left)], read)).toEqual([
        `knowledge/guide/a has no such passage under "Title": ${JSON.stringify(left)}`,
      ]);
    }
  });

  it("is reported when it names a heading the passage is not under", async () => {
    expect(await brokenCitations([{ ...hit("guide/a"), heading_path: "wrong" }], read)).toEqual([
      'knowledge/guide/a has no such passage under "wrong": "some text"',
    ]);
  });

  it("is reported when it names another version than the one that opens", async () => {
    expect(await brokenCitations([hit("guide/a", "some text", 2)], read)).toEqual([
      "knowledge/guide/a is cited from version 2, and version 1 opens",
    ]);
  });

  it("opens each page once", async () => {
    let reads = 0;
    await brokenCitations([hit("guide/a"), hit("guide/a")], async () => {
      reads += 1;
      return opened;
    });
    expect(reads).toBe(1);
  });
});
