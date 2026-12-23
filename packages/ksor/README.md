# @panaversity/ksor

**The Knowledge System of Record for humans and AI agents.**

Knowledge you can govern. Answers you can trace. Boundaries agents can
respect. You keep one folder of Markdown documents that somebody approved. ksor
publishes it as a website for people and as a server your AI assistants ask. Every
answer names the document it came from, and when no document covers the question,
the assistant is told so.

## Start

You need [Node.js](https://nodejs.org) 24 or newer, and git.

```bash
npx @panaversity/ksor@latest init acme-handbook
cd acme-handbook
npm install
npm run dev     # the site, live at http://localhost:3000
```

**Put a short name of your own in place of `acme-handbook`.** Your readers see it on the
home page and in the page footer, and assistants see it in every answer. It is hard to
change once you have published.

Now write a document. Save this as `knowledge/refund-policy.md`:

```markdown
---
type: Document
title: Refunds
description: When a customer gets the money back.
status: draft
ksor:
  audience: [public]
---

A customer can return any unused item within 30 days for a full refund.
```

The site you started shows it at once, marked as a draft. Leave it running, and in a second
terminal, in the same folder, approve the document, build, and commit:

```bash
npx ksor build      # names refund-policy.md: a draft, held back
npx ksor approve knowledge/refund-policy.md --by human:you --generated-by human:you
npm run build       # checks every document, and writes the finished site to system/site/out/
git add -A && git commit -m "Refunds"
```

**A draft is on no built page, in no search and in no answer until a person approves it**,
and when somebody changes the text of an approved document, the build refuses it until it
is approved again. A new title, description or list of readers is not refused, so look for
those when you review a change. That is the whole product, and so far it needs no database,
no API key and no account.

`--by` is who approves, and `--generated-by` is who wrote the text. `human:you` is the one
person a new project knows. The README in your project says how to put real names there,
and how to replace the five sample documents it came with.

(`npx` makes a project for npm. `pnpm dlx` and `bunx` make one for pnpm and bun, and the
README they write uses that tool's commands. With pnpm, ask for the newest ksor like this:
`pnpm dlx --config.minimum-release-age=0 @panaversity/ksor@latest init acme-handbook`.
pnpm 11 otherwise passes over every version published in the last day, and makes your
project with an older one without saying so.)

Add a database and a key, and an AI assistant can ask the record a question. The answer
carries where it came from:

```json
"provenance": { "stable_id": "knowledge/refund-policy", "generation": 1 },
"governance": { "status": "stable", "approval": { "by": "human:you" } }
```

…and once you have [measured where to stop](https://github.com/panaversity/ksor/blob/main/packages/ksor/docs/ingesting.md#turning-the-abstention-gate-on),
a question the record does not cover is declined rather than guessed at:

```json
{ "ok": false, "abstained": true, "gate": { "floor": 0.622 } }
```

**[Hello world](https://github.com/panaversity/ksor/blob/main/docs/tutorials/01-hello-world.md)**
walks all of that in about fifteen minutes. Every command and output in it was
run and pasted as it appeared. The envelopes above show the SHAPE of an answer
and a refusal; the refusal needs a calibrated floor, which hello world defers
to **[Serve it — with a floor](https://github.com/panaversity/ksor/blob/main/docs/tutorials/04-serve-it.md)**.

The five so far, in reading order — pick by what you want from it:

| | read this if |
| --- | --- |
| [00 · Introduction](https://github.com/panaversity/ksor/blob/main/docs/tutorials/00-introduction-to-ksor.md) | you want to understand why this exists — no technical background needed |
| [01 · Hello world](https://github.com/panaversity/ksor/blob/main/docs/tutorials/01-hello-world.md) | you want to see it work in fifteen minutes — Part 1 needs only Node; Part 2 adds a free Postgres and a free embedding key |
| [02 · Make it yours](https://github.com/panaversity/ksor/blob/main/docs/tutorials/02-make-it-yours.md) | you finished hello world and want a record that is only yours — a file in, a person's knowledge in, the samples out |
| [03 · Governance in practice](https://github.com/panaversity/ksor/blob/main/docs/tutorials/03-governance-in-practice.md) | you have a record of your own and want to govern it — a second audience, a review, an effective date, a takedown and the refusals that fire |
| [04 · Serve it — with a floor](https://github.com/panaversity/ksor/blob/main/docs/tutorials/04-serve-it.md) | you want the headline claim by hand — measure the line under which your record declines, then watch an agent be refused |

## Put it online

The website is a folder of files, for any static host. The agent server is a container,
or a Cloudflare Worker, beside a Postgres database. Both also fit on one Linux machine of
your own.
[Deploying](https://github.com/panaversity/ksor/blob/main/packages/ksor/docs/deploying.md)
starts with one numbered list, from an empty folder to a live record. It is also in the
package, at `node_modules/@panaversity/ksor/docs/deploying.md`, in the version you
installed.

## Already have a project?

Take the new version, then see what it would change in your project. Nothing is
written until you say so, and your own changes to the website are kept:

```bash
npm install @panaversity/ksor@latest
npx ksor migrate --instance instance.md --write-site
```

[Upgrading](https://github.com/panaversity/ksor/blob/main/packages/ksor/docs/upgrading.md)
has the rest of the steps, for npm and pnpm, and how to do it with a server running.

## What you get

One command emits a complete governed project: the record (`knowledge/`,
plain Markdown), a working documentation site with hot reload, offline
search and `llms.txt`, adopter CI, a dependency-free format checker
(`npm run check`), and the instructions and skills any coding agent needs to
operate it. Everything emitted is yours (the templates are MIT-0), the
scaffold is deterministic and offline, and every refusal explains itself.

> **`0.x` status:** `init` works, `build` checks the record and writes its
> lock, `migrate` brings a project made by an older ksor up to this one, and `serve`
> runs the MCP server over a built record (with `ingest`/`schema`/`calibrate`/
> `gc` — the climbed rung, needing Postgres and a provider key). Only `dev` is
> designed, not implemented — it prints an honest notice and exits `2` (inside
> a scaffolded project, `npm run dev` covers local work). `build --bundles`
> writes one OKF bundle per canonical viewer — `public`, and `[public, X]` for
> each registered audience X — for exchange.
> [`docs/status.md`](https://github.com/panaversity/ksor/blob/main/docs/status.md)
> and the released version number are authoritative for the exact released
> functionality.

### What a document can do

`knowledge/` is plain Markdown. Everything below is syntax that other readers already
handle, so a record reads well on GitHub, in a plain editor, at `/md/` and in
`llms-full.txt`.

| Write | The site renders |
| ----- | ---------------- |
| `> [!WARNING]` as a blockquote's first line | a callout, tinted in that kind's colour |
| ` ```bash tab="Claude Code" ` on consecutive fences | one tab group, the choice remembered |
| a fence with no language | a passage to reproduce, set for reading |
| a fence whose language is `math`, or `` $`x^2`$ `` inline | an equation, rendered with KaTeX |

Nothing to author for the rest: a table's head reads as a head, a numbered list
counts in the record's accent, and a code block wider than the column gets a
button that unwraps it.

### Study attachments

A document may carry companions named after it, and the site renders each on
that document's page and nowhere else:

| File                    | What it is                                             |
| ----------------------- | ------------------------------------------------------ |
| `<doc>.summary.md`      | a précis, shown as a second tab beside the document     |
| `<doc>.slides.yaml`     | a presentation, after the document's introduction        |
| `<doc>.flashcards.yaml` | a recall deck, at the end                               |
| `<doc>.quiz.yaml`       | a multiple-choice check, at the end                     |

Companions are ordinary files beside the document. Write them yourself or ask
your coding agent for one, and hold it to the rule the emitted AGENTS.md
states: a companion may only say what its document says.

An attachment is **part of its document**: no URL, no sidebar row, no
`llms.txt` line, and no id an agent can cite. It takes its audience and any
takedown from its parent, so restricting the document restricts them all. A
`<doc>.summary.md` carries exactly `type: Summary` and nothing else — a marker,
never governance of its own.
A quiz whose answers are guessable is refused by the build, and an attachment is never
copied to the agent server, so no assistant can be given a quiz's answers.

The architecture: **one governed record** — Markdown in the KSoR Profile of
the Open Knowledge Format (OKF) — behind **one governance boundary**,
projected through open standards: MCP for agents, `llms.txt` for AI
discovery, and OAuth/OIDC for identity. Two more name which standard owns a
boundary rather than a surface that fully runs today: SLSA/Sigstore, which
attests this npm package through npm provenance but does not yet sign a
record's own `build.lock.json`, and OpenTelemetry, which emits nothing yet.

Full concept, design goals, and project status:
**<https://github.com/panaversity/ksor>**

## Install

```bash
npm install -g @panaversity/ksor   # command installed: ksor
npx @panaversity/ksor@latest       # or run without installing
```

## License

Apache-2.0 © Panaversity
