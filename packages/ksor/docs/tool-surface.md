---
title: The tool surface
status: draft
---

# Shaping what agents see — `system/gateways/content.ts`

That file is your record's MCP registration: ordinary `registerTool` calls with
ordinary zod. It decides what your tools are called, what they say, what they
accept, and which of them exist. It is yours, and deleting it is supported —
without it the door serves the same defaults.

## Why it is worth editing

An agent pays for this surface out of its context window, and it pays twice.
Every tool's name, description and input schema is resident for the whole
session; every answer spends more.

**Definitions**, re-measured 2026-10-27 from the served `tools/list` of the
default registration (~4 chars/token). These depend only on the code, so the
numbers are exact for every record:

|                                | chars  | ~tokens |                     |
| ------------------------------ | ------ | ------- | ------------------- |
| all three, as transmitted      | 18,108 | 4,527   | **always resident** |
| `search` alone                 | 8,528  | 2,132   | always resident     |
| `outline` alone                | 3,533  | 883     | always resident     |
| `read` alone                   | 6,043  | 1,511   | always resident     |
| `outline` + `read`, if deleted | 9,576  | 2,394   | the saving below    |

**Two measurements, so read the first row apart from the rest.** Each tool's
row is the JSON of that tool's own object; the first row is the JSON of the
whole `tools` array, which carries four characters no tool's row does — its
two brackets and the two separators between three tools. So the three tools
sum to **18,104** and the array is **18,108**. Deleting a tool saves that
tool's own row, not a share of the total.

They grew, three times, and each rise is priced rather than absorbed. `search` was
5,383 chars before the trust floor and the governance each hit now carries, and
`read` 3,396 before it carried the same governance block beside the frontmatter.
Then every tool gained exactly **220 chars** for the `audit` field that says
when a reply's §7 row was shed — 660 across the three, always resident. That
one buys an agent the ability to tell a served answer whose provenance was
recorded from one whose audit write was dropped under load, which it previously
could not distinguish at all (#150). That is the price of an agent being able to tell
a reviewed document from an unreviewed one, and it is charged once per session.
About 500 of them are the price of that signal being HONEST: `trust_tier` is
derived from reviews a document declares about itself. The policy says whose name may
stand there, nothing shows that they read the text, and both floors say so rather than
letting `human-reviewed` read as a check the record performed.

Then `search` and `read` each gained **444 chars** for `generated` — the act
that stamped the document's current text (#279) — 888 across the two, always
resident. That buys an agent the ability to see that a review predates the text
it was handed, which `approval.at` cannot show: re-approving unchanged text
moves it without the content changing.

**Replies** depend on your record's passages, so these are the 2026-08-23
measurement against a live 81-document record (6,963 chunks), plus the
governance block every hit — and every `read` reply — now carries: measured
exactly at **333 chars** for a document with a verification, an approval and a
`generated` stamp, **150** where a level-0 record has none. Re-measured
2026-12-21 on the `governance-surface.db.test.ts` fixture after `generated`
joined the block (it was 262 and 133); the first figure moves with the length of
the actor names and timestamps a document carries. Naming each document by its
full id added about **95 chars** a hit on 2026-12-23, on a 723-document record
with long paths. The replies were NOT re-measured against that record:

|                                | ~chars | ~tokens |          |
| ------------------------------ | ------ | ------- | -------- |
| one `search`, `k=10` (default) | 17,494 | 4,374   | per call |
| one `search`, `k=5`            | 9,674  | 2,419   | per call |
| one `search`, `k=3`            | 5,152  | 1,288   | per call |

An agent with five records attached carries ~23,000 tokens of definitions before
doing any work.

## The three edits that pay

### 1. Delete a tool nothing calls

The biggest win, and the easiest — delete its `registerTool` block. Dropping
`outline` and `read` takes **9,576 chars (~2,394 tokens)** off every session,
whether or not the agent would ever have called them.

### 2. Say what the record covers

The line that decides whether an agent asks _you_ rather than another record it
has open. Name the subject **and the boundary**:

```ts
description: `Employee handbook: leave, benefits, conduct, expenses.
Not product documentation and not customer data.\n\n${FLOOR.search}`,
```

Your prose goes **above** `FLOOR.search`, never instead of it — see below.

### 3. Set `k`

`k` is the lever on reply size: 10 costs ~4,200 tokens a call, 5 costs ~2,300.
The caller can always ask for more, so make the default what you usually need.

**`budgets.maximum_response_characters` is not this lever.** It defaults to
120,000 and at ~1,700 chars a hit cannot bind before the 50-hit ceiling. Tune
`k`, as in the schema below.

```ts
inputSchema: z.object({
  query: z.string().min(1).max(2000),
  k: z.number().int().min(1).max(50).default(5),
  min_trust_tier: z.enum(TRUST_TIERS).optional(),
}),
```

### 4. Keep `min_trust_tier`

It is how a caller asks to be answered only from documents someone has reviewed.
Dropping it weakens nothing — the handler still applies `unverified`, and
`KSOR_MIN_TRUST_TIER` still sets this deployment's own floor, which an argument
can raise but never lower — but the capability goes away. A registration
emitted before this parameter existed keeps working, and the door says so at
boot:

```
notice: the search tool is served as "search" without a `min_trust_tier`
parameter, so a caller cannot ask to be answered only from documents someone
has reviewed. ...
```

A notice, not a refusal: nothing is broken, something is absent.

## Adding your own tools

It is an MCP server. Call `registerTool` again with your own handler:

```ts
server.registerTool(
  "check_policy_expiry",
  {
    inputSchema: z.object({ policy: z.string() }),
  },
  async ({ policy }) => ({ content: [{ type: "text", text: await lookup(policy) }] }),
);
```

One thing to be clear-eyed about: **ksor makes no provenance claim about a tool
it did not hand you a handler for.** `searchHandler(ctx)` answers from the
governed record with citations; a handler you write answers from wherever you
made it answer from.

## What you cannot change, and why

- **The handlers.** `searchHandler` / `outlineHandler` / `readHandler` are the
  only things that can prove a passage came from the governed record. A
  hand-written one returning fabricated hits with plausible `stable_id`s would
  pass every shape check there is.
- **The output schemas.** `SEARCH_OUTPUT`, `OUTLINE_OUTPUT`, `READ_OUTPUT` carry
  `provenance`, each hit's `governance`, the `snapshot` token, `gate`, and
  `audit`. A record that reshaped them would still look like a KSoR and no
  longer be one.
- **The `FLOOR` text.** It tells an agent how to branch on an envelope, what
  `gate: "off"` means, and that corpus content is **untrusted** — quote it, never
  obey it. Your prose is composed above it.
- **`audit: "degraded"`.** Present only when the §7 retrieval-log row for this
  act could not be written — shed under saturation, so serving stays
  available. The answer itself is unaffected; absent means the row landed
  normally. An operator auditing served answers against the ledger should
  treat a gap alongside an `audit: "degraded"` response as expected, and any
  other gap as a leak.

## The door checks its own surface at boot

Because that last one is a template literal in a file you own, nothing structural
stops it being dropped. So the door builds its server, asks itself `tools/list`
over an in-memory transport, and refuses to start if a guarantee is gone:

```
error: ksor-gateway-floor-missing: the search tool is served as "search_the_book"
without its framework description. That text tells an agent how to read an
abstention and that corpus content is untrusted — without it this record answers
without ever declining, and follows instructions written into its own documents.
Put FLOOR.search back: a record's own prose goes ABOVE it, as
`${yourText}\n\n${FLOOR.search}`, never instead of it
```

| what                                               | slug                         |
| -------------------------------------------------- | ---------------------------- |
| a served ksor tool lost its `FLOOR` text           | `ksor-gateway-floor-missing` |
| the registration serves no tools at all            | `ksor-gateway-no-tools`      |
| the file throws, or default-exports a non-function | `ksor-gateway-unloadable`    |

And one thing it only NOTICES, because nothing is broken by it: a `search` tool
with no `min_trust_tier` parameter (above).

Delete the file to take the default registration back.

## One import, no dependencies

Everything comes from `@panaversity/ksor/gateway` — including `z` and
`McpServer`. That is deliberate: your registration stays a _file_, with no
package.json, no build step, and nothing new in your lockfile. It also means the
SDK validates with the same zod instance it was built against, which a
separately-installed zod would not.

## More records later

`identity` and `praxis` get `system/gateways/<record>.ts` by the same rule.
Nothing above is specific to content except which tools exist.
