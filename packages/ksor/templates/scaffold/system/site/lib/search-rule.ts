/**
 * The site's search: how the build cuts the record into files, and how the
 * browser finds a page with a few of them.
 *
 * The index is split BY WORD. A reader's question fetches the files its words
 * are in, then the text of the best pages, and nothing else, so what a search
 * costs grows with the question and hardly with the record. One file holding
 * everything is what this replaced: on a 723-page record it was 68 MiB, which
 * some hosts refuse and every reader had to download (specs/ksor/search/spec.md).
 *
 * Both halves live in this one file because the files are a contract between
 * them: a word cut one way by the build and another by the browser loses a
 * document, and nothing goes red.
 *
 * Import-free, so it is unit-tested where the package tests live
 * (packages/ksor/src/search-rule.test.ts).
 */

// ─── Words ───────────────────────────────────────────────────────────────────
// No language is named anywhere here, because a record may be written in any.

/** Written without spaces, so where a word ends is a guess. */
const UNSPACED = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}ー";
const RUNS = new RegExp(`[${UNSPACED}]+|[^${UNSPACED}]+`, "gu");
const IS_UNSPACED = new RegExp(`^[${UNSPACED}]+$`, "u");
/** Also written without spaces, but cut into words by the dictionary. */
const JOINED = /[\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

/**
 * What a keyboard leaves out or a phone puts in: accents on Latin, Greek and
 * Cyrillic, vowel marks on Arabic and Hebrew, invisible joiners. NOT every
 * mark: in Hindi or Thai a mark is the vowel, and in Japanese it tells が from か.
 */
const OPTIONAL =
  "\\u0300-\\u036f\\u0591-\\u05c7\\u0610-\\u061a\\u064b-\\u065f\\u0670\\u06d6-\\u06dc\\u06df-\\u06ed\\p{Cf}";
const OPTIONAL_MARKS = new RegExp(`[${OPTIONAL}]`, "gu");

/** Firefox before 125 has none, and every page of the site loads this file. */
const segmenter: Intl.Segmenter | null =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;
/** What such a browser takes for a word: wrong only where words are written together. */
const LETTERS = /[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu;

/**
 * The words of a text, in one spelling each.
 *
 * Chinese and Japanese are cut into every character and every pair of
 * characters rather than by a dictionary: dictionaries differ between
 * browsers, and one cuts the same phrase differently in two sentences.
 */
export function wordsOf(text: string): string[] {
  const folded = text
    .normalize("NFKD")
    .replace(OPTIONAL_MARKS, "")
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .normalize("NFC");
  const words: string[] = [];
  for (const run of folded.match(RUNS) ?? []) {
    if (IS_UNSPACED.test(run)) {
      const chars = [...run];
      chars.forEach((char, i) => {
        words.push(char);
        const next = chars[i + 1];
        if (next !== undefined) words.push(char + next);
      });
    } else if (segmenter === null) {
      words.push(...(run.match(LETTERS) ?? []));
    } else {
      for (const { segment, isWordLike } of segmenter.segment(run)) {
        if (isWordLike === true) words.push(segment);
      }
    }
  }
  return words;
}

// ─── The build's half ────────────────────────────────────────────────────────

/** A page as the index takes it in. */
export interface SearchPage {
  readonly url: string;
  readonly title: string;
  readonly description: string | null;
  /** The names of the folders above it, outermost first. */
  readonly crumbs: readonly string[];
  readonly headings: readonly { readonly id: string; readonly content: string }[];
  readonly contents: readonly {
    readonly heading?: string | undefined;
    readonly content: string;
  }[];
}

/** One page's own file: what a result row can show. */
export interface PageFile {
  readonly url: string;
  readonly title: string;
  readonly crumbs: readonly string[];
  /** `[anchor, text]` */
  readonly headings: readonly (readonly [string, string])[];
  /** `[index of its heading or -1, text]` */
  readonly texts: readonly (readonly [number, string])[];
}

/** One word file: its words in order, each with `page, strength, page, strength…`. */
export type WordFile = readonly (readonly [string, readonly number[]])[];

/** The files, as the JSON text of each. */
export interface SearchFiles {
  /** The first word of each word file. */
  readonly starts: readonly string[];
  readonly words: readonly string[];
  readonly pages: readonly string[];
}

/** A search fetches one of these per word, so small; a record has few enough of them. */
const WORD_FILE_BYTES: number = 32 * 1024;

/** How much more a word counts here than once in the body. */
const WEIGHT = { description: 3, heading: 2 } as const;
/** Added for a word in the title, whatever else the page says: about what repeating it for ever earns. */
const IN_TITLE = 2;

/** BM25's usual constants: how fast repeats stop counting, and how much length does. */
const REPEATS = 1.2;
const LENGTH = 0.75;
/** Strengths are whole numbers up to about 42: enough to rank by, and short to write. */
const SCALE = 10;

const saturate = (count: number): number => (count * (REPEATS + 1)) / (count + REPEATS);
const lengthened = (length: number, average: number): number =>
  1 - LENGTH + (LENGTH * length) / Math.max(average, 1);

/** Cut the record into its search files. Same pages in, same bytes out. */
export function splitIndex(pages: readonly SearchPage[]): SearchFiles {
  const bodies = pages.map((page) => page.contents.flatMap(({ content }) => wordsOf(content)));
  const average = bodies.reduce((sum, words) => sum + words.length, 0) / Math.max(pages.length, 1);

  const holders = new Map<string, number[]>();
  pages.forEach((page, index) => {
    const body = bodies[index] ?? [];
    const counts = new Map<string, number>();
    const add = (words: readonly string[], weight: number): void => {
      for (const word of words) counts.set(word, (counts.get(word) ?? 0) + weight);
    };
    add(body, 1 / lengthened(body.length, average));
    add(wordsOf(page.description ?? ""), WEIGHT.description);
    for (const { content } of page.headings) add(wordsOf(content), WEIGHT.heading);
    const title = new Set(wordsOf(page.title));
    add([...title], 0);
    for (const [word, count] of counts) {
      const worth = saturate(count) + (title.has(word) ? IN_TITLE : 0);
      const strength = Math.max(1, Math.round(worth * SCALE));
      const held = holders.get(word);
      if (held === undefined) holders.set(word, [index, strength]);
      else held.push(index, strength);
    }
  });

  const starts: string[] = [];
  const words: string[] = [];
  let entries: string[] = [];
  let size = 0;
  for (const [word, held] of [...holders].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const entry = JSON.stringify([word, held]);
    if (size > 0 && size + entry.length > WORD_FILE_BYTES) {
      words.push(`[${entries.join(",")}]`);
      entries = [];
      size = 0;
    }
    if (size === 0) starts.push(word);
    entries.push(entry);
    size += entry.length;
  }
  // Written even when it is empty: a record may publish no page yet, and Next
  // refuses an export whose route has no file.
  if (size > 0 || words.length === 0) words.push(`[${entries.join(",")}]`);

  return { starts, words, pages: pages.map((page) => JSON.stringify(pageFile(page))) };
}

function pageFile(page: SearchPage): PageFile {
  const at = new Map(page.headings.map(({ id }, i) => [id, i] as const));
  const texts = page.contents.map(
    ({ heading, content }) => [at.get(heading ?? "") ?? -1, content] as const,
  );
  return {
    url: page.url,
    title: page.title,
    crumbs: page.crumbs,
    headings: page.headings.map(({ id, content }) => [id, content] as const),
    texts:
      page.description === null || texts.some(([, text]) => text === page.description)
        ? texts
        : [[-1, page.description], ...texts],
  };
}

// ─── The browser's half ──────────────────────────────────────────────────────

/** What `/api/search` answers: where the files are and which word each starts at. */
export interface SearchManifest {
  /** The address of the folder the files are in. Its name changes with their content. */
  readonly files: string;
  readonly pages: number;
  readonly starts: readonly string[];
}

export interface SearchRow {
  readonly type: "page" | "heading" | "text";
  readonly url: string;
  readonly text: string;
  readonly crumbs?: readonly string[];
}

export interface SearchResult {
  readonly rows: readonly SearchRow[];
  /** Matches the reader's words in a row's text, for the highlighter. */
  readonly mark: RegExp;
}

interface Term {
  readonly word: string;
  /** Whether a longer word that begins with it counts too. */
  readonly open: boolean;
}

/** Pages a search shows, and so the page files it fetches. */
const PAGES_SHOWN = 10;
/** Passages shown under one page. */
const PASSAGES_SHOWN = 3;
/** A longer word than the reader typed counts for at most this much. */
const OPEN_WEIGHT = 0.5;
/** Characters in an ordinary passage, for the length rule. */
const PASSAGE_LENGTH = 120;

/** Counted taken apart, because one Korean syllable is a word of several letters. */
const letters = (word: string): number => word.normalize("NFD").length;

/**
 * Is there enough here to look for? One letter alone is somebody starting to
 * type, but "R&D" and "C++" are questions, and one Chinese or Japanese
 * character can be a whole word.
 */
export function searchable(query: string): boolean {
  const words = wordsOf(query);
  return (
    words.some((word) => IS_UNSPACED.test(word) || letters(word) > 1) ||
    (words.length > 0 && [...query.trim()].length > 1)
  );
}

/**
 * The reader's words. A short word is taken as written, except the last one,
 * which they may still be typing.
 */
function termsOf(query: string): Term[] {
  const words = [...new Set(wordsOf(query))];
  // A pair says everything its two characters do.
  const pairs = words.filter((word) => IS_UNSPACED.test(word) && [...word].length === 2);
  return words
    .filter((word) => pairs.includes(word) || !pairs.some((pair) => pair.includes(word)))
    .map((word, i, all) => ({
      word,
      open: !IS_UNSPACED.test(word) && letters(word) > (i === all.length - 1 ? 1 : 2),
    }));
}

/** Finds a term in a text as its author wrote it: accents and vowel marks and all. */
function patternOf({ word, open }: Term): string {
  const written = [...word.normalize("NFD")]
    .map((char) => char.replace(/[.*+?^${}()|[\]\\/]/, "\\$&").replace("'", "['\u2018\u2019]"))
    .map((char) => `${char}[${OPTIONAL}]*`)
    .join("");
  if (IS_UNSPACED.test(word) || JOINED.test(word)) return written;
  return `(?<![\\p{L}\\p{N}])${written}${open ? "" : `(?![\\p{L}\\p{M}\\p{N}])`}`;
}

/** How rare a word is, so that "the" counts for almost nothing. */
const rarity = (holding: number, pages: number): number =>
  Math.log(1 + (pages - holding + 0.5) / (holding + 0.5));

async function find(
  query: string,
  { pages, starts }: SearchManifest,
  load: (name: string) => Promise<unknown>,
): Promise<SearchResult> {
  const terms = termsOf(query);
  const matches = await Promise.all(
    terms.map(async ({ word, open }) => {
      const last = open ? `${word}\uffff` : word;
      const names = starts.flatMap((start, i) => {
        const next = starts[i + 1];
        return start <= last && (next === undefined || next > word) ? [`words/${i}.json`] : [];
      });
      const files = (await Promise.all(names.map(load))) as WordFile[];
      const best = new Map<number, number>();
      let exact = 0;
      for (const [found, held] of files.flat()) {
        if (found !== word && !(open && found.startsWith(word))) continue;
        if (found === word) exact = held.length / 2;
        const worth = found === word ? 1 : (OPEN_WEIGHT * word.length) / found.length;
        for (let i = 0; i < held.length; i += 2) {
          const page = held[i] ?? 0;
          best.set(page, Math.max(best.get(page) ?? 0, ((held[i + 1] ?? 0) / SCALE) * worth));
        }
      }
      const weight = rarity(exact || best.size, pages);
      return { pattern: patternOf({ word, open }), weight, best };
    }),
  );

  const scores = new Map<number, number>();
  for (const { best, weight } of matches) {
    for (const [page, strength] of best) {
      scores.set(page, (scores.get(page) ?? 0) + strength * weight);
    }
  }

  const top = [...scores].sort(([a, x], [b, y]) => y - x || a - b).slice(0, PAGES_SHOWN);
  const patterns = matches.map(({ pattern, weight }) => ({
    pattern: new RegExp(pattern, "giu"),
    weight,
  }));
  const strengthOf = (text: string): number => {
    const plain = text.normalize("NFKD");
    const long = lengthened(plain.length, PASSAGE_LENGTH);
    return patterns.reduce((sum, { pattern, weight }) => {
      const count = plain.match(pattern)?.length ?? 0;
      return sum + weight * saturate(count / long);
    }, 0);
  };

  const found = await Promise.all(
    top.map(async ([page, score]) => {
      const file = (await load(`pages/${page}.json`)) as PageFile;
      const passages = [
        ...file.headings.map(([id, text]): SearchRow => ({
          type: "heading",
          url: `${file.url}#${id}`,
          text,
        })),
        ...file.texts.map(([heading, text]): SearchRow => {
          const id = file.headings[heading]?.[0];
          return { type: "text", url: id === undefined ? file.url : `${file.url}#${id}`, text };
        }),
      ]
        .map((row) => ({ row, strength: strengthOf(row.text) }))
        .filter(({ strength }) => strength > 0)
        .sort((a, b) => b.strength - a.strength);
      const best = passages[0]?.strength ?? 0;
      const rows: SearchRow[] = [
        { type: "page", url: file.url, text: file.title, crumbs: file.crumbs },
        ...passages
          .filter(({ strength }) => strength >= best / 2)
          .slice(0, PASSAGES_SHOWN)
          .map(({ row }) => row),
      ];
      return { rows, score: score + Math.max(best, strengthOf(file.title)) };
    }),
  );
  found.sort((a, b) => b.score - a.score);

  // "the" is on every page, and marked everywhere it would hide the word that matters.
  const heaviest = Math.max(0, ...matches.map(({ weight }) => weight));
  const telling = matches.filter(({ weight }) => weight > heaviest / 10);
  return {
    rows: found.flatMap(({ rows }) => rows),
    mark: new RegExp(telling.map(({ pattern }) => pattern).join("|") || "$^", "giu"),
  };
}

/**
 * Search the record whose manifest is at `api`.
 *
 * Every file's address changes when the site is published again, so a page
 * opened before that asks for files that are gone. One failure therefore reads
 * the manifest again and tries once more; a second one is the caller's to say.
 */
export function recordSearch(
  api: string,
  get: (url: string, init?: RequestInit) => Promise<unknown> = getJson,
): (query: string) => Promise<SearchResult> {
  let manifest: Promise<unknown> | null = null;
  const files = new Map<string, Promise<unknown>>();
  const attempt = async (query: string): Promise<SearchResult> => {
    manifest ??= get(api, { cache: "no-cache" });
    const read = (await manifest) as SearchManifest;
    return find(query, read, (name) => {
      const url = `${read.files}/${name}`;
      const file = files.get(url) ?? get(url);
      files.set(url, file);
      return file;
    });
  };
  return async (query) => {
    try {
      return await attempt(query);
    } catch {
      manifest = null;
      files.clear();
      return attempt(query);
    }
  };
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}
