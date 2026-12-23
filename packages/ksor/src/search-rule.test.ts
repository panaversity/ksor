/**
 * The site's search, tested on the module every scaffolded project gets
 * (specs/ksor/search/spec.md). The build's half cuts a record into files and
 * the browser's half reads them back, so each test here goes through both.
 */

import { describe, expect, it, vi } from "vitest";

import {
  recordSearch,
  searchable,
  splitIndex,
  wordsOf,
  type SearchPage,
  type SearchRow,
} from "../templates/scaffold/system/site/lib/search-rule.js";

function page(name: string, body: string | readonly string[], more: Partial<SearchPage> = {}) {
  const contents = (typeof body === "string" ? [body] : body).map((content) => ({ content }));
  return {
    url: `/docs/${name}`,
    title: name,
    description: null,
    crumbs: ["Record"],
    headings: [],
    contents,
    ...more,
  };
}

/** A site holding these pages: what a browser can fetch, and what it did. */
function site(pages: readonly SearchPage[], version = "v1") {
  const files = splitIndex(pages);
  const served = new Map<string, string>([
    [
      "/api/search",
      JSON.stringify({ files: `/f/${version}`, pages: pages.length, starts: files.starts }),
    ],
  ]);
  files.words.forEach((text, i) => served.set(`/f/${version}/words/${i}.json`, text));
  files.pages.forEach((text, i) => served.set(`/f/${version}/pages/${i}.json`, text));
  return served;
}

function browser(served: ReadonlyMap<string, string>) {
  const fetched: string[] = [];
  const box = { served, fetched };
  const search = recordSearch("/api/search", async (url) => {
    fetched.push(url);
    const text = box.served.get(url);
    if (text === undefined) throw new Error(`${url} answered 404`);
    return JSON.parse(text) as unknown;
  });
  return Object.assign(box, { search });
}

const urls = (rows: readonly SearchRow[]): string[] =>
  rows.filter(({ type }) => type === "page").map(({ url }) => url);

async function find(pages: readonly SearchPage[], query: string): Promise<string[]> {
  return urls((await browser(site(pages)).search(query)).rows);
}

const FILLER = [
  "The team reviews the plan and the budget every month.",
  "Orders are packed before noon.",
  "A manager signs the form.",
].map((body, i) => page(`filler-${i}`, body));

describe("finding a page", () => {
  it.each([
    ["an English word", "Refunds are paid within thirty days.", "thirty"],
    ["the start of a longer word", "Our certification runs yearly.", "certif"],
    ["a name with an accent, typed without", "Ask Zoë Müller first.", "zoe muller"],
    ["a word with a curly apostrophe", "It is the buyer’s choice.", "buyer's"],
    ["an Urdu word", "رقم کی واپسی تیس دن میں ہوتی ہے۔", "واپسی"],
    ["an Arabic word with its vowel marks", "تَخْضَعُ المشترياتُ للموافقة.", "المشتريات"],
    ["a Hindi word", "वापसी तीस दिन में होती है।", "वापसी"],
    ["a Chinese word", "付款须经复核后方可执行。", "复核"],
    ["one Chinese character", "付款须经复核后方可执行。", "款"],
    ["a Japanese word", "返金は三十日以内に行います。", "返金"],
    ["a Korean word with its ending left off", "환불은 삼십 일 안에 처리됩니다.", "환불"],
    ["a Thai word", "การคืนเงินใช้เวลาสามสิบวัน", "คืนเงิน"],
    ["a Khmer word", "ការសងប្រាក់វិញត្រូវការសាមសិបថ្ងៃ", "ប្រាក់"],
    ["two single letters", "The R&D budget is fixed.", "R&D"],
  ])("finds %s in the body, and shows where", async (_what, body, query) => {
    const { rows } = await browser(site([...FILLER, page("answer", body)])).search(query);
    expect(rows.map(({ url, text }) => [url, text])).toEqual([
      ["/docs/answer", "answer"],
      ["/docs/answer", body],
    ]);
  });

  it("puts the page with the rare word first, however common the others are", async () => {
    const pages = [
      ...Array.from({ length: 30 }, (_, i) => page(`p${i}`, `The plan for the team, part ${i}.`)),
      page("answer", "Escrow is held by a bank."),
    ];
    expect((await find(pages, "the plan for escrow"))[0]).toBe("/docs/answer");
  });

  it("puts a page named after the question above one that mentions it", async () => {
    const pages = [
      page("mention", "See the refund policy. The refund policy is short."),
      ...FILLER,
      page("refund-policy", "Thirty days.", { title: "Refund policy" }),
    ];
    expect((await find(pages, "refund policy"))[0]).toBe("/docs/refund-policy");
  });

  it("answers with the passage and the heading it is under", async () => {
    const pages = [
      ...FILLER,
      page("answer", [], {
        title: "Travel",
        crumbs: ["Record", "Policies"],
        headings: [{ id: "hotels", content: "Hotels" }],
        contents: [
          { content: "How we travel." },
          { heading: "hotels", content: "A room may cost 140 euros a night." },
        ],
      }),
    ];
    expect((await browser(site(pages)).search("euros")).rows).toEqual([
      { type: "page", url: "/docs/answer", text: "Travel", crumbs: ["Record", "Policies"] },
      {
        type: "text",
        url: "/docs/answer#hotels",
        text: "A room may cost 140 euros a night.",
      },
    ]);
  });

  it("finds nothing for a word the record does not hold", async () => {
    expect(await find(FILLER, "zeppelin")).toEqual([]);
  });

  it("a record that publishes no page yet still has a file, and finds nothing", async () => {
    // Next refuses a static export whose route has no file at all.
    expect(splitIndex([]).words).toEqual(["[]"]);
    expect(await find([], "refund")).toEqual([]);
  });
});

describe("marking the reader's words", () => {
  const marked = async (text: string, query: string): Promise<string[]> => {
    const { mark } = await browser(site([...FILLER, page("answer", text)])).search(query);
    return (text.normalize("NFD").match(mark) ?? []).map((word) => word.normalize("NFC"));
  };

  it.each([
    ["Zoë met zoe.", "zoe", ["Zoë", "zoe"]],
    ["تَخْضَعُ المشتريات", "تخضع", ["تَخْضَعُ"]],
    ["付款须经复核", "复核", ["复核"]],
    ["การคืนเงินใช้เวลา", "คืนเงิน", ["คืน", "เงิน"]],
    ["Certified by a certifier.", "certif", ["Certif", "certif"]],
    ["A C++ (beta) build.", "c++ (beta)", ["C", "beta"]],
  ])("in %j, %j marks %j", async (text, query, words) => {
    expect(await marked(text, query)).toEqual(words);
  });

  it("leaves the words that are on every page unmarked", async () => {
    const pages = Array.from({ length: 40 }, (_, i) => page(`p${i}`, "The plan and the form."));
    const { mark } = await browser(site([...pages, page("x", "The escrow.")])).search("the escrow");
    expect("The escrow.".match(mark)).toEqual(["escrow"]);
  });
});

describe("when a search starts", () => {
  it.each([
    ["", false],
    ["  ", false],
    ["?", false],
    ["a", false],
    ["a ", false],
    ["و", false],
    ["ag", true],
    ["R&D", true],
    ["C++", true],
    ["退", true],
    ["か", true],
    ["환", true],
    ["a 退", true],
  ])("%j: %s", (query, starts) => {
    expect(searchable(query)).toBe(starts);
  });
});

describe("how much a search fetches", () => {
  const LETTERS = "abcdefghijklmnopqrstuvwxyz";
  const word = (n: number): string => {
    let out = "";
    for (let x = n + 700; x > 0; x = Math.floor(x / 26)) out += LETTERS[x % 26];
    return out;
  };
  const pages = Array.from({ length: 2000 }, (_, i) =>
    page(
      `doc-${i}`,
      Array.from(
        { length: 12 },
        (_, j) =>
          `Everywhere ${Array.from({ length: 24 }, (_, k) => word((i * 7919 + j * 104729 + k * 1299709) % 20000)).join(" ")}.`,
      ),
    ),
  );
  const served = site(pages);
  const size = (url: string): number => Buffer.byteLength(served.get(url) ?? "");

  it("no file of a 2,000-document record grows with the record", () => {
    const largest = [...served.keys()].reduce((a, b) => (size(b) > size(a) ? b : a));
    expect(size(largest), largest).toBeLessThan(64 * 1024);
  });

  it("a first search fetches the manifest, a file per word and ten pages", async () => {
    const reader = browser(served);
    expect((await reader.search(`everywhere ${word(4242)}`)).rows.length).toBeGreaterThan(0);
    expect(reader.fetched.length).toBeLessThanOrEqual(14);
    const bytes = reader.fetched.reduce((sum, url) => sum + size(url), 0);
    expect(bytes, reader.fetched.join(" ")).toBeLessThan(200 * 1024);
  });

  it("the same pages give the same files", () => {
    expect(site(pages.slice(0, 200))).toEqual(site(pages.slice(0, 200)));
  });
});

describe("a page left open while the site is published again", () => {
  const before = site([...FILLER, page("answer", "The escrow account.")], "v1");
  const after = site([...FILLER, page("moved", "The escrow account.")], "v2");

  it("reads the manifest again, once, and answers from the new files", async () => {
    const reader = browser(before);
    await reader.search("budget");
    reader.served = after;
    expect(urls((await reader.search("escrow")).rows)).toEqual(["/docs/moved"]);
    expect(reader.fetched.filter((url) => url === "/api/search")).toHaveLength(2);
  });

  it("fails when the files are still missing, and recovers when they are back", async () => {
    const broken = new Map(before);
    for (const url of before.keys()) if (url !== "/api/search") broken.delete(url);
    const reader = browser(broken);
    await expect(reader.search("escrow")).rejects.toThrow("answered 404");
    expect(reader.fetched.filter((url) => url === "/api/search")).toHaveLength(2);
    reader.served = before;
    expect(urls((await reader.search("escrow")).rows)).toEqual(["/docs/answer"]);
  });
});

it("a word is cut the same way wherever it stands", () => {
  const cut = wordsOf("付款须经复核后方可执行");
  expect(cut).toEqual(expect.arrayContaining(["复核", "核后", "复"]));
  expect(wordsOf("Zoë’s RÉSUMÉ")).toEqual(["zoe's", "resume"]);
  expect(wordsOf("が")).not.toEqual(wordsOf("か"));
});

it("a browser without Intl.Segmenter cuts ordinary words the same way", async () => {
  // Firefox before 125. Every page loads this module, so failing here fails the page.
  const { Segmenter } = Intl;
  const text = "Don't ask 'Zoë' about R&D: 30 days, رقم کی واپسی, 付款";
  const usual = wordsOf(text);
  vi.resetModules();
  Reflect.deleteProperty(Intl, "Segmenter");
  try {
    const without = await import("../templates/scaffold/system/site/lib/search-rule.js");
    expect(without.wordsOf(text)).toEqual(usual);
  } finally {
    Object.assign(Intl, { Segmenter });
  }
});
