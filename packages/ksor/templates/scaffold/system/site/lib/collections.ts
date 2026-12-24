import { defineCollections, defineDocs } from "fumadocs-mdx/macro";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { z } from "zod";
import { DeckSchema } from "./deck";
import { QuizSchema } from "./quiz";
import { SlidesSchema } from "./slides";

// The record lives at <repo>/knowledge — two levels up from this site. The
// profile's governance frontmatter (record spec §2) is tolerated on top of
// the default page schema so a governed document always renders; the record
// checker, which staging runs, is what enforces it.
//
// Every collection reads the STAGE: the documents this build's viewer may see,
// copied there by next.config.mjs before this module compiles
// (lib/stage-knowledge.ts). One directory, one filter, every surface downstream.
// It is written out each time because the bundler reads these calls without
// running them, so a constant would not reach it; stage-once.integration.test.ts
// holds the five to `STAGE_DIR`.
//
// `async: false`: a page's text, headings and search records are all read while
// the site is built, by the index, the search files and the reading times.

export const docs = defineDocs({
  dir: "./.staged-knowledge",
  docs: {
    // TWO exclusions, and they are the whole of "an attachment is not a
    // document" and "an index is not a document". The route table, the
    // sidebar, llms.txt, llms-full.txt, /md/, the search index and the badge
    // map ALL read `source`, and `source` reads exactly this collection — so
    // subtracting here subtracts from every surface at once. Doing it
    // per-surface is the failure mode research/visibility.md §4-§5 is cited
    // for; pruning the page tree is not even sufficient, because the search
    // index never consults the tree. The regenerated `index.md` is rendered by
    // the folder page component instead (record spec §1: no route, no twin,
    // no llms.txt line — it carries no governance to publish under).
    // `.md` only: the record is CommonMark (record spec §1), the checker
    // refuses an `.mdx` under knowledge/ by name (`ksor-file-type`), and
    // staging copies nothing else — so an `.mdx` pattern here advertised a
    // shape the stage can never contain.
    files: ["**/*.md", "!**/*.summary.md", "!**/index.md"],
    async: false,
    schema: pageSchema
      .extend({
        type: z.string().optional(),
        status: z.string().optional(),
        language: z.string().optional(),
        order: z.number().optional(),
        ksor: z.record(z.string(), z.any()).optional(),
      })
      .catchall(z.any()),
    postprocess: {
      // Exposes each page's processed markdown, for the page's reading time.
      // NOT for the machine surfaces: `/md/` and `llms-full.txt` republish the
      // STAGED bytes, because the processed markdown is the mdast serialized
      // after every remark plugin has run and carries this shell's rendering
      // rather than the record's grammar (lib/stage-manifest.ts, `stagedBody`).
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    // PINNED, and not optional. The default meta glob is `**/*.{yaml,json}`,
    // which swallows every `<doc>.flashcards.yaml` in the record and fails the
    // build with a zod error naming neither the file's purpose nor the rule
    // (verified against the real record: the default glob returned the deck).
    files: ["**/meta.{json,yaml}"],
    schema: metaSchema,
  },
});

/**
 * A document's summary, rendered on the document's own page.
 *
 * Its own collection rather than a page: it goes through the SAME MDX pipeline
 * as the record — the same prose voice, code handling and heading anchors — but
 * is never handed to `loader()`, so it has no route and appears on no agent
 * surface. The parent's own bytes are untouched by its presence.
 */
export const summaries = defineCollections({
  type: "doc",
  dir: "./.staged-knowledge",
  files: ["**/*.summary.md"],
  async: false,
  postprocess: {
    // So the page can count the summary's words for its reading time without
    // reading the file again. `getText("raw")` would go back to disk, and it
    // resolves against the working directory rather than the collection's dir
    // — which fails the export outright (found live: ENOENT on
    // knowledge/<doc>.md during prerender).
    includeProcessedMarkdown: true,
  },
});

/**
 * A document's recall deck.
 *
 * `type: "meta"` because fumadocs parses YAML for meta collections itself
 * (dist/meta-BR_rkCyY.js: `.yaml` -> yaml.parse, `.json` -> JSON.parse, and
 * anything else throws). That is why this needs no YAML parser and no new
 * dependency — `yaml` is already fumadocs-mdx's own — and why the extension is
 * exactly `.yaml`: `.yml` reaches that `throw` and names only the path.
 */
export const decks = defineCollections({
  type: "meta",
  dir: "./.staged-knowledge",
  files: ["**/*.flashcards.yaml"],
  schema: DeckSchema,
});

/**
 * Quizzes, on the deck's terms exactly — same loader, same reason for `.yaml`.
 *
 * `QuizSchema` runs the hygiene audit as part of parsing, so a quiz whose
 * answers are guessable fails HERE, during the build, naming the questions.
 * That is the point of putting it in the schema rather than in a script: the
 * predecessor had these checks and shipped the bugs anyway.
 */
export const quizzes = defineCollections({
  type: "meta",
  dir: "./.staged-knowledge",
  files: ["**/*.quiz.yaml"],
  schema: QuizSchema,
});

/** The presentation that teaches a document — see components/slides.tsx. */
export const slides = defineCollections({
  type: "meta",
  dir: "./.staged-knowledge",
  files: ["**/*.slides.yaml"],
  schema: SlidesSchema,
});
