import { decks, quizzes, slides, summaries } from "./collections";

import { cardHash, type Card, type Deck } from "./deck";
import { type Question, type Quiz } from "./quiz";
import { type Slide, type Slides } from "./slides";
import { embedUrlFor, providerOf } from "./slides-embed";
import { DEFAULT_QUESTIONS_PER_ROUND } from "./quiz-round";
import { questionHash } from "./identity";
import { stagePageOf } from "./stage-manifest";

/**
 * Finding a document's study attachments.
 *
 * Both collections are keyed by their record-relative path (fumadocs'
 * `info.path`), which is the same shape as a page's own `page.path` — so the
 * lookup is a suffix swap, not a second index to keep in step. `x.md` finds
 * `x.summary.md` and `x.flashcards.yaml`, and nothing else can be reached.
 *
 * Neither collection is ever handed to `loader()`, which is what keeps an
 * attachment off the route table, the sidebar, llms.txt, llms-full.txt, the
 * markdown twin and the search index — see lib/collections.ts.
 */

const DOC_SUFFIX = /\.mdx?$/;

/**
 * Where a reader's progress may be saved in their browser: under the page's
 * address, then under each one it had before (`ksor.moved_from`), so it follows
 * a page that moved.
 */
function savedUnder(documentPath: string, suffix: string): string[] {
  const before = stagePageOf(documentPath)?.movedFrom ?? [];
  return [attachmentPath(documentPath, suffix), ...before.map((old) => old + suffix)];
}

/** `policies/returns.md` + `.summary.md` → `policies/returns.summary.md`. */
function attachmentPath(documentPath: string, suffix: string): string {
  return documentPath.replace(DOC_SUFFIX, "") + suffix;
}

export interface SummaryEntry {
  readonly body: (props: { components?: Record<string, unknown> }) => React.ReactElement;
  readonly toc: unknown;
  /**
   * The summary's processed markdown, for counting its reading time. The
   * collection enables `includeProcessedMarkdown` so this is in memory —
   * `"raw"` would go back to disk and resolve against the wrong base.
   */
  readonly getText: (type: "raw" | "processed") => Promise<string>;
}

/**
 * The summary for a document, or null when it has none.
 *
 * Null is the ordinary case and never an error: the feature is presence-driven,
 * so a document with no summary renders no tab strip at all rather than an
 * empty one.
 */
export function summaryFor(documentPath: string): SummaryEntry | null {
  const wanted = attachmentPath(documentPath, ".summary.md");
  const wantedMdx = attachmentPath(documentPath, ".summary.mdx");
  const hit = summaries.entries.find(
    (entry) => entry.info.path === wanted || entry.info.path === wantedMdx,
  );
  return hit === undefined ? null : (hit as unknown as SummaryEntry);
}

/** One card as the deck UI consumes it: authored text plus its identity. */
export interface DeckCard extends Card {
  /** Identity: a hash of the card's own text, so an edit resets only this card. */
  readonly hash: string;
}

export interface DeckEntry {
  readonly title: string;
  readonly description?: string;
  readonly cards: readonly DeckCard[];
  /**
   * The deck's identity, used to key persisted review state. The record-relative
   * path — never an authored id, because the path IS the identity here.
   */
  readonly path: string;
  /** {@link savedUnder}: its own path first. */
  readonly savedUnder: readonly string[];
}

/** The deck for a document, or null when it has none. */
export function deckFor(documentPath: string): DeckEntry | null {
  const wanted = attachmentPath(documentPath, ".flashcards.yaml");
  const hit = decks.entries.find((entry) => entry.info.path === wanted);
  if (hit === undefined) return null;

  const parsed = hit as unknown as Deck & { readonly info: { readonly path: string } };
  return {
    title: parsed.deck.title,
    description: parsed.deck.description,
    path: parsed.info.path,
    savedUnder: savedUnder(documentPath, ".flashcards.yaml"),
    cards: parsed.cards.map((card) => ({ ...card, hash: cardHash(card) })),
  };
}

/** One question as the quiz UI consumes it: authored text plus its identity. */
export interface QuizQuestion extends Question {
  /** Identity: a hash of the question's own text, so an edit resets only this one. */
  readonly hash: string;
}

export interface QuizEntry {
  readonly title: string;
  readonly description?: string;
  readonly questionsPerRound: number;
  readonly questions: readonly QuizQuestion[];
  /** The record-relative path — the quiz's identity, used to key saved answers. */
  readonly path: string;
  /** {@link savedUnder}: its own path first. */
  readonly savedUnder: readonly string[];
}

/** The quiz for a document, or null when it has none. */
export function quizFor(documentPath: string): QuizEntry | null {
  const wanted = attachmentPath(documentPath, ".quiz.yaml");
  const hit = quizzes.entries.find((entry) => entry.info.path === wanted);
  if (hit === undefined) return null;

  const parsed = hit as unknown as Quiz & { readonly info: { readonly path: string } };
  return {
    title: parsed.quiz.title,
    description: parsed.quiz.description,
    questionsPerRound: parsed.quiz.questionsPerRound ?? DEFAULT_QUESTIONS_PER_ROUND,
    path: parsed.info.path,
    savedUnder: savedUnder(documentPath, ".quiz.yaml"),
    questions: parsed.questions.map((q) => ({ ...q, hash: questionHash(q) })),
  };
}

/** One slide the record carries. */
export type DeckSlide = Slide;

export interface SlidesEntry {
  readonly title: string;
  /** Absent when the record owns the deck — see `deck` below. */
  readonly url?: string;
  readonly description?: string;
  /** Explicit `provider:`, when the author named one. */
  readonly provider?: string;
  /** Derived from the host when they did not — never guessed beyond the table. */
  readonly derivedProvider?: string;
  /** The framable url: the author's `embed:`, or one derived from `url`. */
  readonly embed?: string;
  /**
   * Slides the record owns. When present this is the presentation, and there
   * is no url — the schema refuses both, because two decks have no answer to
   * which one governs.
   */
  readonly deck?: readonly DeckSlide[];
  readonly path: string;
}

/** The presentation for a document, or null. */
export function slidesFor(documentPath: string): SlidesEntry | null {
  const wanted = attachmentPath(documentPath, ".slides.yaml");
  const hit = slides.entries.find((entry) => entry.info.path === wanted);
  if (hit === undefined) return null;
  const parsed = hit as unknown as Slides & { readonly info: { readonly path: string } };
  const d = parsed.slides;
  return {
    title: d.title,
    url: d.url,
    deck: parsed.deck,
    description: d.description,
    provider: d.provider,
    derivedProvider: d.url === undefined ? undefined : (providerOf(d.url) ?? undefined),
    // An author's explicit embed wins; otherwise derive one, and a provider we
    // do not know simply renders as a link.
    embed: d.url === undefined ? undefined : (d.embed ?? embedUrlFor(d.url) ?? undefined),
    path: parsed.info.path,
  };
}
