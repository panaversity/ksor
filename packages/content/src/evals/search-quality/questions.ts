/**
 * What the search check asks, and which pages answer it.
 *
 * Written by an AI agent (Claude), 2026-12-27, from the pages in `corpus.ts`.
 * NO PERSON HAS READ THIS LIST. Until one has, and `QUESTIONS_READ_BY` names
 * them, the score is reported and never fails a build (decision 53).
 *
 * Each accepted page carries a quotation that answers the question, and a test
 * finds that quotation in the page. So a page is accepted because of what it
 * says and never because search returned it. A page that only mentions the
 * subject is not accepted.
 *
 * The questions use a reader's words, not the page's, because the opposite
 * would measure string matching.
 */

export type Style =
  /** An ordinary question, in full. */
  | "plain"
  /** The need described without the product's own words. */
  | "indirect"
  /** A few words, as typed into a search box. */
  | "keywords"
  /** Misspelled, as people type. */
  | "misspelled"
  /** Urdu in Latin letters, as many of this project's readers write. */
  | "roman-urdu";

export interface Question {
  readonly q: string;
  readonly style: Style;
  /** Page id → the words in that page that answer the question. */
  readonly answers: Readonly<Record<string, string>>;
}

/** Who read the list and agreed to it, and when. Null: nobody has. */
export const QUESTIONS_READ_BY: { readonly by: string; readonly on: string } | null = null;

export const QUESTIONS: readonly Question[] = [
  // ── plain ────────────────────────────────────────────────────────────────
  {
    q: "How do I undo a bad publish?",
    style: "plain",
    answers: {
      "guide/ingesting": "`ksor rollback` serves the previous generation again",
      "specs/rollback": "ksor rollback --instance <path> [--apply --actor <actor>]",
    },
  },
  {
    q: "How long is the history of who read what kept, and can I shorten it?",
    style: "plain",
    answers: {
      "guide/ingesting": "By default the rows are kept for ever.",
      "decisions/38": "`budgets.log_retention_days` is the owner's number",
    },
  },
  {
    q: "What should I run after restoring the database from a backup?",
    style: "plain",
    answers: { "guide/ingesting": "ANALYZE chunks, content_nodes, sources;" },
  },
  {
    q: "Can I try the agent server before I have an API key?",
    style: "plain",
    answers: { "guide/serving": "embedding: provider: fake" },
  },
  {
    q: "Which file formats can study aids be written in, next to a document?",
    style: "plain",
    answers: {
      "guide/writing": "`<doc>.flashcards.yaml` (a recall deck)",
      "specs/study-attachments": "The deck extension is exactly `.flashcards.yaml`.",
      "decisions/24": "`<doc>.quiz.yaml`, on the same rule",
    },
  },
  {
    q: "Does changing only the title of an approved page need a new approval?",
    style: "plain",
    answers: {
      "guide/writing": "the title or the description",
      "decisions/49":
        "An approved page now needs a new approval when its title or its description changes",
      "guide/overview": "That approval covers the text, the title, the description",
    },
  },
  {
    q: "How wide is the lighter copy of a picture that readers get?",
    style: "plain",
    answers: {
      "guide/writing": "at most 1344 pixels wide",
      "decisions/46": "at most 1344 pixels wide",
      "specs/pictures": "at most 1344 pixels wide",
    },
  },
  {
    q: "Which licence do the files written by ksor init have?",
    style: "plain",
    answers: {
      "decisions/10": "Scaffold templates are MIT-0",
      "guide/overview": "Everything emitted belongs to the adopter (templates are MIT-0).",
      "specs/init": "the grant sentence (templates are MIT-0",
    },
  },
  {
    q: "Which embedding model does ksor use unless I choose another?",
    style: "plain",
    answers: {
      "guide/ingesting": "the default embedding provider is `gemini-embedding-001`",
      "decisions/30": "gemini-embedding-001 at 1536 dimensions",
      "guide/serving": "defaults to `provider: gemini`, `model: gemini-embedding-001`",
    },
  },
  {
    q: "Can the person who wrote a page also approve it?",
    style: "plain",
    answers: {
      "decisions/42": "An author may approve their own text",
      "guide/building":
        "`ksor build` says when the same actor wrote a published document and approved it",
    },
  },
  {
    q: "Can some pages be in Urdu and others in English?",
    style: "plain",
    answers: {
      "guide/writing": "so one English page in an Urdu record says `language: en`",
      "decisions/44": "`language: ur` on a document, or in `instance.md` as the default",
    },
  },
  {
    q: "Does the agent server hold a database connection open when nobody is asking?",
    style: "plain",
    answers: {
      "guide/deploying": "The agent server keeps no database connection open while it is idle",
      "decisions/17": "A pool with a floor of ZERO",
    },
  },
  {
    q: "How do I limit how many requests one reader can send?",
    style: "plain",
    answers: {
      "guide/deploying": "how many requests each signed-in reader may send",
      "decisions/39": "A reader can be limited, by identity and per process",
      "guide/authorization": "so that one reader cannot run up the embedding bill",
    },
  },
  {
    q: "Can I put website sign-in on GitHub Pages?",
    style: "plain",
    answers: {
      "guide/deploying": "GitHub Pages, S3 and plain nginx cannot offer it.",
      "decisions/48": "There is no way round that for GitHub Pages or S3",
      "guide/upgrading": "On GitHub Pages, S3 or another static host, only the second is possible.",
      "specs/server-sign-in": "**GitHub Pages, S3, plain nginx**: only with sign-in off.",
    },
  },
  {
    q: "How do I publish from GitLab instead of GitHub?",
    style: "plain",
    answers: { "guide/ingesting": "GitLab CI, a cron job on a small server" },
  },
  {
    q: "What happens to a link whose heading was renamed?",
    style: "plain",
    answers: {
      "guide/writing": "A link to a heading that is not there is refused",
      "guide/upgrading": "A link whose `#…` names no heading of the page it opens is refused",
    },
  },
  {
    q: "Which signing algorithm must my identity provider use for tokens?",
    style: "plain",
    answers: { "guide/authorization": "Does it issue RS256 JWTs, not opaque tokens?" },
  },
  {
    q: "How do I connect Auth0 to the agent server?",
    style: "plain",
    answers: {
      "guide/authorization": 'Auth0\'s "API" is your ksor door.',
    },
  },
  {
    q: "What does ksor accept as a risk instead of preventing?",
    style: "plain",
    answers: { "product/threat-model": "Known, and left as they are." },
  },
  {
    q: "How many tokens do the tool descriptions cost, and how can I cut them?",
    style: "plain",
    answers: {
      "guide/tool-surface": "Dropping `outline` and `read` takes",
    },
  },
  {
    q: "How much contrast must text on the site have?",
    style: "plain",
    answers: { "product/design": "4.5:1 for text against the surface it is really on" },
  },
  {
    q: "How long does a first hello world take, and what do I need for the first part?",
    style: "plain",
    answers: {
      "tutorials/overview": "**Part 1 needs nothing but Node**",
      "tutorials/01-hello-world": "in about fifteen minutes",
    },
  },
  {
    q: "Why do AI agents give different answers to the same question?",
    style: "plain",
    answers: {
      "tutorials/00-introduction-to-ksor":
        "If you ask the same model the same question several times, it may answer differently.",
    },
  },
  {
    q: "How are the slides of a presentation written?",
    style: "plain",
    answers: {
      "specs/slides": "Headings, bullets and presenter notes in the attachment",
      "guide/writing": "A **presentation** is slides the record owns.",
    },
  },
  {
    q: "How soon does a flashcard I got wrong come back?",
    style: "plain",
    answers: {
      "guide/writing": "a missed card returns in about a minute",
      "specs/study-attachments": "a missed card returns in about a minute",
    },
  },
  {
    q: "What does ksor build print for a program to read?",
    style: "plain",
    answers: {
      "guide/building": "`ksor build --json` prints one JSON object on stdout",
      "specs/approve": "One object on stdout; exit codes and stderr do not change.",
    },
  },
  {
    q: "Why is Pagefind not used for the website's search?",
    style: "plain",
    answers: {
      "decisions/45": "Not Pagefind, and not a service.",
      "specs/search": "Pagefind adds a program of 13.5 MB per platform",
    },
  },
  {
    q: "Why was drizzle left out?",
    style: "plain",
    answers: { "decisions/12": "`drizzle-orm` was proposed here for typed queries" },
  },
  {
    q: "What does a Cloudflare Worker answer when a secret is missing?",
    style: "plain",
    answers: {
      "guide/deploying-workers": "Without either one the Worker answers `503` to every request.",
    },
  },
  {
    q: "Can I use the site's own sign-in to make some pages private?",
    style: "plain",
    answers: {
      "guide/deploying": "**It makes no page private.**",
      "decisions/48": "because no page is private",
    },
  },

  // ── indirect ─────────────────────────────────────────────────────────────
  {
    q: "We got a legal letter and a page has to disappear today, for everyone",
    style: "indirect",
    answers: {
      "guide/overview": "withdraw a document from EVERY surface",
      "specs/record": "ksor takedown --actor <actor>",
      "guide/ingesting": "Withdrawing is for a text nobody may see any more",
      "tutorials/04-serve-it": "Take `finance/late-claims` down",
      "tutorials/03-governance-in-practice": "npx ksor takedown --actor human:priya --file-only",
    },
  },
  {
    q: "I moved a file to another folder and now old bookmarks are broken",
    style: "indirect",
    answers: {
      "guide/writing": "Write the old one on the document, and it goes on working",
      "specs/moved-pages": "every address this document had before",
      "decisions/43": "A document that moved keeps its old addresses",
    },
  },
  {
    q: "Our team keeps a column of internal remarks in the header of each file and nobody outside should see it",
    style: "indirect",
    answers: {
      "guide/overview": "To keep one of yours for the team, name it in `.ksor/governance.yaml`",
      "decisions/33": "`private_keys` in `.ksor/governance.yaml` names them.",
      "specs/record": "`# withheld by .ksor/governance.yaml: editors`",
    },
  },
  {
    q: "The server says it is healthy but the assistant finds nothing at all",
    style: "indirect",
    answers: {
      "guide/ingesting": "a healthy door serving an empty record",
      "tutorials/04-serve-it": "Serve nothing, and be told so",
    },
  },
  {
    q: "I want staff to see more pages than the public, from the same repository",
    style: "indirect",
    answers: {
      "guide/deploying": "**Publish two builds from one repository.**",
      "tutorials/03-governance-in-practice": "Build for employees and it is there.",
      "specs/visibility": "Enforcement: staging, per audience",
    },
  },
  {
    q: "It worked on my Windows laptop but the build number differs from the one on Linux",
    style: "indirect",
    answers: {
      "guide/upgrading":
        "the same commit then builds a different `build_id` on Windows than on Linux",
    },
  },
  {
    q: "The first question in the morning takes about ten seconds, later ones are quick",
    style: "indirect",
    answers: { "guide/deploying": "the first after a pause about 9.1" },
  },
  {
    q: "Somebody typed a colleague's name as reviewer though they never looked at it",
    style: "indirect",
    answers: {
      "guide/writing":
        "ksor checks that the name is allowed, and not that the person read the text.",
      "product/threat-model": "**A name is typed, not proved.**",
      "decisions/51": "A review counts only from somebody the policy names",
      "product/product": "A name in the record is typed, not proved",
    },
  },
  {
    q: "Stop the coding assistant from signing off documents on its own",
    style: "indirect",
    answers: {
      "decisions/47": "Claude Code asks a person before it records a decision",
      "guide/writing": "Claude Code stops and asks you before it runs `ksor approve`",
      "guide/upgrading": "Claude Code then asks you before it runs `ksor approve`",
    },
  },
  {
    q: "Is a wrong but signed-off page something the product protects me from?",
    style: "indirect",
    answers: {
      "product/threat-model": "**A wrong document that was properly approved.**",
      "product/product": "provenance is not correctness",
    },
  },
  {
    q: "We already have a company gateway that checks who is calling",
    style: "indirect",
    answers: {
      "product/threat-model": "An owner whose own gateway checks who is asking can say so",
      "decisions/7": "is for an owner whose own gateway checks who is asking",
      "decisions/52": "An owner with their own gateway says so",
      "guide/deploying": "is for a server that only your own gateway can reach",
      "guide/authorization": "`disabled-behind-gateway` when your own gateway checks who is asking",
      "guide/serving": "when your own gateway checks who is asking",
    },
  },
  {
    q: "I only know how to do this in my head, how does it get into the record?",
    style: "indirect",
    answers: {
      "tutorials/02-make-it-yours": "Bring in something nobody ever wrote down",
      "tutorials/overview": "write down one procedure that only ever lived in someone's head",
      "decisions/31": "write down what only lives in someone's head",
    },
  },
  {
    q: "Turning a PDF policy into a page without getting the numbers wrong",
    style: "indirect",
    answers: {
      "tutorials/02-make-it-yours": "every number, date and name in DOC's body is in EXTRACT",
      "tutorials/overview": "catch the one number the conversion got wrong",
    },
  },
  {
    q: "The assistant replies that the record does not cover it, but I know the page is there",
    style: "indirect",
    answers: {
      "guide/ingesting": "When you believe the record does cover it, look at these in order.",
    },
  },
  {
    q: "Dollar prices in the text must not turn into formulas",
    style: "indirect",
    answers: { "specs/math": "`$5 and $10` parses as maths" },
  },
  {
    q: "The assistant should answer only from pages that somebody has checked",
    style: "indirect",
    answers: {
      "guide/tool-surface":
        "how a caller asks to be answered only from documents someone has reviewed",
      "specs/serve": "The deployment's own floor is `KSOR_MIN_TRUST_TIER`",
    },
  },
  {
    q: "What will the vectors for a whole book cost me?",
    style: "indirect",
    answers: { "guide/ingesting": "That book is two million tokens, about $0.30" },
  },
  {
    q: "A half-finished page should not leave our hands, not even to the company that makes the vectors",
    style: "indirect",
    answers: {
      "decisions/50": "Text that nobody can be served is not sent to the embedding provider",
      "guide/ingesting": "never a draft, a withdrawn document",
      "product/threat-model": "a deprecated or an expired document is not sent there",
    },
  },
  {
    q: "I left a remark for my co-author in the text, will readers see it?",
    style: "indirect",
    answers: {
      "decisions/40": "An editor's note is not published",
      "guide/overview": "Editors' notes are never published",
      "product/threat-model": "editor's notes, are left out of what is published",
    },
  },
  {
    q: "The machine hosting it was hacked. Could the attacker change our documents through the database?",
    style: "indirect",
    answers: {
      "guide/deploying": "then cannot change, withdraw or delete a document through the database",
      "product/threat-model": "cannot change a document",
    },
  },
  {
    q: "Every correct option in the test was the first one and students noticed",
    style: "indirect",
    answers: {
      "specs/quiz": "every correct answer at position A across 9 quizzes and 451 questions",
      "guide/writing": "one quiz had every correct answer in the same position",
      "decisions/24": "every correct answer at one position across 9 quizzes",
    },
  },
  {
    q: "Our lawyers want to see only the documents meant for them, as a folder they can open",
    style: "indirect",
    answers: {
      "specs/build": "for `public` and each registered audience X, an OKF bundle at",
      "guide/overview": "one OKF bundle per viewer",
      "guide/building": "one OKF bundle per viewer",
    },
  },
  {
    q: "The site I host is full of pages I removed weeks ago",
    style: "indirect",
    answers: {
      "guide/deploying": "**Replace the folder on your web server, never copy over it.**",
    },
  },
  {
    q: "Upgrading brought changes I never asked for into my own site code",
    style: "indirect",
    answers: {
      "guide/upgrading": "nothing is written until you add `--write`",
      "decisions/4": "migrate prints the diff and changes nothing until `--write`",
    },
  },
  {
    q: "Two copies of a rule disagreed and an internal page leaked to agents",
    style: "indirect",
    answers: {
      "decisions/15":
        "a document marked `visibility: internal` was hidden from the website and served in full to every agent",
      "decisions/18": "So the rule stops living in two heads",
      "decisions/19": "served the restricted half",
    },
  },

  // ── keywords ─────────────────────────────────────────────────────────────
  {
    q: "rollback who is allowed",
    style: "keywords",
    answers: {
      "specs/rollback": "`ksor-rollback-unauthorised`",
      "guide/ingesting": ".ksor/governance.yaml says who may",
      "decisions/37": "`--actor` must be somebody the policy names",
    },
  },
  {
    q: "docker own server https caddy",
    style: "keywords",
    answers: {
      "guide/deploying": "The website and the agent server on one Linux machine, with https.",
    },
  },
  {
    q: "keycloak setup",
    style: "keywords",
    answers: { "guide/authorization": "Recipe: Keycloak" },
  },
  {
    q: "mermaid diagram not drawn",
    style: "keywords",
    answers: {
      "guide/writing": "One the site cannot draw is shown as its source",
      "decisions/35": "a diagram it cannot draw stays a code block",
      "specs/diagrams": "One that cannot be drawn is shown as its source",
    },
  },
  {
    q: "ksor-lock-stale",
    style: "keywords",
    answers: {
      "guide/ingesting": "does not match the tree (`ksor-lock-stale`)",
      "decisions/29": "`ksor-lock-stale` when a document changed since one was written",
    },
  },
  {
    q: "vercel 404 everywhere after deploy",
    style: "keywords",
    answers: { "guide/deploying": "answered `404` everywhere" },
  },
  {
    q: "hyperdrive cache off",
    style: "keywords",
    answers: {
      "guide/deploying-workers": "Create it with its cache **off**",
      "specs/workers": "Hyperdrive's query cache: off by default, and why",
    },
  },
  {
    q: "session cookie how many days",
    style: "keywords",
    answers: {
      "guide/deploying": "1 to 400 days, 30 when unset",
      "specs/server-sign-in": "Days a sign-in lasts after the last visit: 1 to 400. Default 30",
      "decisions/48": "Thirty days from the last visit",
    },
  },
  {
    q: "tabs for different tools in one code sample",
    style: "keywords",
    answers: { "guide/writing": "**One instruction per tool, as tabs.**" },
  },
  {
    q: "warning box note tip syntax",
    style: "keywords",
    answers: { "guide/writing": "Five kinds: `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`." },
  },
  {
    q: "simulation page iframe sandbox",
    style: "keywords",
    answers: {
      "guide/upgrading": "Give that page a frame **without** `allow-same-origin`",
      "decisions/41": "A page the record carries runs apart from the site that serves it",
      "product/threat-model":
        "**A page the record carries runs in a frame that belongs to no site**",
    },
  },
  {
    q: "grant revoke ingest permission",
    style: "keywords",
    answers: { "specs/grant": "`ksor grant --instance PATH --revoke` withdraws it" },
  },
  {
    q: "table on phone cards",
    style: "keywords",
    answers: {
      "guide/writing": "becomes one card per row on a phone",
      "specs/diagrams": "a table of three or more columns is one card per row",
    },
  },
  {
    q: "equation latex fence",
    style: "keywords",
    answers: {
      "guide/writing": "A displayed equation is a fence whose language is `math`",
      "specs/math": "a fenced block, info string `math`",
    },
  },
  {
    q: "npm bun pnpm which project does init write",
    style: "keywords",
    answers: {
      "guide/overview": "The scaffold is emitted for the package manager that ran init",
      "decisions/25": "Unrecognized or absent falls back to pnpm",
      "tutorials/01-hello-world": "`init` reads which package manager invoked it",
      "guide/deploying": "`ksor init` writes a project for the package manager that ran it.",
    },
  },
  {
    q: "file limit cloudflare pages large record",
    style: "keywords",
    answers: {
      "guide/deploying": "Cloudflare Pages takes 20,000 on its free plan",
      "decisions/45": "which Cloudflare Pages refuses",
      "specs/search": "Cloudflare Pages refuses a file over 25 MiB",
    },
  },
  {
    q: "snapshot keys several replicas",
    style: "keywords",
    answers: {
      "guide/deploying": "on a second copy of the server",
      "guide/authorization": "a citation minted by one replica fails on another",
      "guide/serving": "on more than one replica, set a shared `KSOR_SNAPSHOT_KEYS`",
    },
  },
  {
    q: "embedding time estimate passages per second",
    style: "keywords",
    answers: { "guide/ingesting": "two or three passages a second" },
  },
  {
    q: "takedown folder new files later",
    style: "keywords",
    answers: {
      "decisions/14": "must also cover descendants a FUTURE re-ingest adds",
      "product/threat-model": "**A folder's takedown covers what is added",
    },
  },
  {
    q: "approve command options generated-by",
    style: "keywords",
    answers: { "specs/approve": "--by <actor> [--generated-by <actor>]" },
  },
  {
    q: "refresh token kept by website",
    style: "keywords",
    answers: {
      "guide/deploying": "The access and refresh tokens then stay in the sealed cookie",
      "decisions/48": "By default no access or refresh token is kept.",
      "specs/server-sign-in": "keeps the reader's access and refresh tokens in the cookie",
    },
  },
  {
    q: "migration drop recreate database",
    style: "keywords",
    answers: { "decisions/16": 'This retires "drop and recreate"' },
  },
  {
    q: "add my own MCP tool",
    style: "keywords",
    answers: {
      "specs/gateway": "`registerTool` is available, so a record can add its own",
      "decisions/23": "`registerTool` lets a record add its own tools",
      "guide/tool-surface": "Call `registerTool` again with your own handler",
    },
  },

  // ── misspelled ───────────────────────────────────────────────────────────
  {
    q: "how to widthdraw a documnet",
    style: "misspelled",
    answers: {
      "guide/overview": "withdraw a document from EVERY surface",
      "guide/ingesting": "Withdrawing is for a text nobody may see any more",
      "tutorials/04-serve-it": "Withdraw a document, between two questions",
      "tutorials/03-governance-in-practice": "npx ksor takedown --actor human:priya --file-only",
      "specs/record": "ksor takedown --actor <actor>",
    },
  },
  {
    q: "calibrat the abstension floor",
    style: "misspelled",
    answers: {
      "guide/ingesting": "pnpm exec ksor calibrate --instance instance.md",
      "tutorials/04-serve-it": "Measure the floor",
    },
  },
  {
    q: "publsh automaticaly on merge github secrts",
    style: "misspelled",
    answers: {
      "guide/ingesting": "It does nothing until you add repository secrets",
      "decisions/36": "The scaffold ships a publishing job",
    },
  },
  {
    q: "conect claude to my recrod",
    style: "misspelled",
    answers: {
      "guide/serving": "`http://127.0.0.1:8080/mcp`",
      "tutorials/01-hello-world": "Point your agent at your own record",
      "guide/authorization": "you want to open an assistant and have it read your record",
    },
  },
  {
    q: "how meny databse round trips per serch",
    style: "misspelled",
    answers: {
      "specs/round-trips":
        "| `search` | 12 | 3 | is anything published · the search · the audit row |",
    },
  },
  {
    q: "flashcrads and quizes for a page",
    style: "misspelled",
    answers: {
      "guide/writing": "`<doc>.quiz.yaml` (a multiple-choice check)",
      "specs/study-attachments": "The deck extension is exactly `.flashcards.yaml`.",
      "specs/quiz": "a multiple-choice quiz derived from `<doc>.md`",
      "decisions/24": "`<doc>.quiz.yaml`, on the same rule",
    },
  },
  {
    q: "upgarde to new verson keep my chnages",
    style: "misspelled",
    answers: {
      "guide/upgrading": "Your changes to the site are kept",
      "decisions/4": "the site is MERGED, not offered whole",
    },
  },
  {
    q: "delte old generatons gc",
    style: "misspelled",
    answers: {
      "guide/serving": "Reap the superseded ones when you think of it",
      "guide/ingesting": "It never collects the active generation, the rollback generation",
    },
  },
  {
    q: "worker vs contaner whcih to chose",
    style: "misspelled",
    answers: {
      "guide/deploying-workers":
        "Choose the container when you want the host ksor is tested on every day",
      "decisions/32": "The container stays the default",
    },
  },
  {
    q: "aproval expird after text edit",
    style: "misspelled",
    answers: {
      "product/threat-model": "**Approved text that changed without a newer date is refused**",
      "guide/writing": "yes (`ksor-generated-stale`)",
      "guide/ingesting": "a `stable` document whose body differs from a committed version",
      "decisions/49": "An approval covers what readers are told a page is",
    },
  },
  {
    q: "serach engine spelling mistkes suport",
    style: "misspelled",
    answers: { "specs/search": "Spelling mistakes, word endings" },
  },
  {
    q: "effctive date policy starts next month",
    style: "misspelled",
    answers: {
      "tutorials/03-governance-in-practice": "effective_from: 2027-04-01T00:00:00Z",
      "specs/record": "effective_from: 2026-09-01T00:00:00Z",
    },
  },

  // ── Urdu in Latin letters ────────────────────────────────────────────────
  {
    q: "website par login kaise lagayen",
    style: "roman-urdu",
    answers: {
      "guide/deploying": "Readers can sign in with your own provider",
      "specs/server-sign-in": "Server sign-in",
    },
  },
  {
    q: "document approve kaun kar sakta hai",
    style: "roman-urdu",
    answers: {
      "guide/writing": "an actor must be in `approval_authorities` to approve a document",
      "tutorials/02-make-it-yours":
        "replace `human:you` with your handle in **both** authority lists",
      "product/threat-model": "needs an approval from a name in the policy",
      "specs/record":
        "an owner who wants no AI to approve lists only people in `approval_authorities`",
      "guide/overview": "by an actor the Governance Policy authorises",
      "decisions/42": "An author may approve their own text",
      "guide/building": "list only `human:` actors under `approval_authorities`",
      "decisions/51": "Whoever may approve a page may review it",
    },
  },
  {
    q: "ghalti se publish ho gaya, wapas kaise karun",
    style: "roman-urdu",
    answers: {
      "guide/ingesting": "`ksor rollback` serves the previous generation again",
      "specs/rollback": "ksor rollback --instance <path> [--apply --actor <actor>]",
    },
  },
  {
    q: "kya mujhe database chahiye sirf website ke liye",
    style: "roman-urdu",
    answers: {
      "guide/deploying": "It needs no database and no key.",
      "guide/serving": "It is not needed for `pnpm dev` or for the website.",
      "tutorials/overview": "**Part 1 needs nothing but Node** — no database, no key, no account.",
    },
  },
  {
    q: "tasveer kaise lagayen document mein",
    style: "roman-urdu",
    answers: { "guide/writing": "**Keep a picture beside the document that uses it**" },
  },
  {
    q: "agent kehta hai mujhe nahi pata, yeh kyun hota hai",
    style: "roman-urdu",
    answers: {
      "guide/ingesting": '"This record does not cover that" is often the right answer.',
      "tutorials/04-serve-it": "the record refuses below that line",
      "tutorials/00-introduction-to-ksor":
        'why an AI agent must sometimes say **"I don\'t know,"**',
    },
  },
  {
    q: "naya version aaya hai, project update kaise karein",
    style: "roman-urdu",
    answers: { "guide/upgrading": "npm install --save-exact @panaversity/ksor@latest" },
  },
  {
    q: "quiz kaise banate hain",
    style: "roman-urdu",
    answers: {
      "guide/writing": "`<doc>.quiz.yaml` (a multiple-choice check)",
      "specs/quiz": "a multiple-choice quiz derived from `<doc>.md`",
    },
  },
  {
    q: "purana policy document hata kar naya kaise lagayen",
    style: "roman-urdu",
    answers: {
      "guide/ingesting": "`status: deprecated` with `ksor.superseded_by`",
      "specs/record": "superseded_by: policies/purchase-approval-v2",
    },
  },
  {
    q: "server ka kharcha kaise kam karein embedding ka",
    style: "roman-urdu",
    answers: {
      "guide/ingesting": "An unchanged record costs nothing at all.",
      "decisions/39": "protects the owner's embedding bill",
      "guide/deploying": "Set a spending limit with your provider too.",
      "guide/authorization": "so that one reader cannot run up the embedding bill",
    },
  },
];
