/**
 * KSP R23, the pure half: a `stable` concept whose BODY differs from a
 * committed version that was stable under the SAME `generated.at` is refused
 * `ksor-generated-stale`, and one whose title, description or readers grew
 * past the approval it carries is refused `ksor-approval-outdated` (decision
 * 49). History is handed in as a list, so every shape the rule must judge is a
 * fixture here and the git reader is tested once, against a real repository,
 * in `build.integration.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  approveTogether,
  changedSinceApproval,
  checkStillApproved,
  type CommittedVersion,
} from "./change-control.js";
import { splitFrontmatter } from "./frontmatter.js";
import { parseConcept, type Concept } from "./profile.js";

const PATH = "knowledge/policies/purchase-approval.md";
const T0 = "2026-08-10T09:00:00Z";
const T1 = "2026-08-20T09:00:00Z";
const T2 = "2026-08-27T09:00:00Z";
const A1 = "2026-08-21T09:00:00Z";
const A2 = "2026-08-28T09:00:00Z";
const BODY = "A purchase above 10,000 needs a director's signature.\n";
const EDITED = "A purchase above 20,000 needs a director's signature.\n";

interface Shape {
  readonly status?: "draft" | "stable";
  readonly generatedAt?: string;
  readonly approvalAt?: string;
  readonly body?: string;
  /** YAML source for the value, so that a test can spell one value two ways. */
  readonly title?: string;
  readonly description?: string;
  readonly audience?: string;
  /** Extra top-level frontmatter lines, verbatim. */
  readonly extra?: string;
}

function text(o: Shape = {}): string {
  return `---
type: Document
title: ${o.title ?? "Purchase approval"}
description: ${o.description ?? "Who signs what."}
status: ${o.status ?? "stable"}
generated: { by: "claude-code/1.0", at: ${o.generatedAt ?? T1} }
${o.extra ?? ""}ksor:
  audience: ${o.audience ?? "[public]"}
  approval: { by: "human:cfo", at: ${o.approvalAt ?? A1} }
---

${o.body ?? BODY}`;
}

function concept(t: string): Concept {
  const split = splitFrontmatter(t, PATH);
  if (!split.ok) throw new Error(split.refusal.why);
  const parsed = parseConcept(PATH, split.frontmatter ?? {});
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.refusals));
  return parsed.concept;
}

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const COMMITTED_A = "2026-08-26T10:00:00+00:00";
const COMMITTED_B = "2026-08-25T10:00:00+00:00";
const COMMITTED_C = "2026-08-27T10:00:00+00:00";
const version = (sha: string, committedAt: string, t: string): CommittedVersion => ({
  sha,
  committedAt,
  text: t,
});

/** Judge one working-tree text against a history, newest first. */
function judge(working: string, history: readonly CommittedVersion[]) {
  return checkStillApproved(
    [concept(working)],
    new Map([[PATH, working]]),
    new Map([[PATH, history]]),
  );
}

describe("ksor-generated-stale (KSP R23)", () => {
  it("refuses a body edit under the same generated.at, naming the commit, its instant and the stamp", () => {
    const refusals = judge(text({ body: EDITED }), [version(SHA_A, COMMITTED_A, text())]);
    expect(refusals.map((r) => [r.slug, r.path])).toEqual([["ksor-generated-stale", PATH]]);
    const [r] = refusals;
    expect(r!.why).toContain("aaaaaaa");
    expect(r!.why).toContain(COMMITTED_A);
    expect(r!.why).toContain(T1);
    expect(r!.why).toContain("R23");
    // One command dates the text and approves it; two hand edits were asked for.
    expect(r!.fix).toContain(`\`ksor approve ${PATH} --by human:<you>\``);
  });

  // Agents read "the body differs from the one committed at …" as a fault of the
  // repository, and looked in git for what an approval settles.
  it("says first what happened, and only what is true", () => {
    const first = (working: string, committed: string): string | undefined =>
      judge(working, [version(SHA_A, COMMITTED_A, committed)])[0]?.why.split(". ")[0];
    const day = A1.slice(0, 10);
    expect(first(text({ body: EDITED }), text())).toBe(
      `the text changed after it was approved on ${day}, and nobody has approved the new text since`,
    );
    // Approved again by hand, and the date of the text forgotten.
    expect(first(text({ body: EDITED, approvalAt: A2 }), text())).toBe(
      `the text changed after it was approved on ${day}, and \`generated.at\` still dates the old text`,
    );
    const unapproved = text().replace(/ {2}approval: .*\n/, "");
    expect(first(text({ body: EDITED }), unapproved)).toBe(
      "the text changed after commit aaaaaaa, and `generated.at` still dates the old text",
    );
  });

  it("passes the same edit once generated.at advanced past every committed stable version", () => {
    expect(
      judge(text({ body: EDITED, generatedAt: T2, approvalAt: A2 }), [
        version(SHA_A, COMMITTED_A, text()),
      ]),
    ).toEqual([]);
  });

  it("is about the body: a frontmatter-only edit under the same stamp passes", () => {
    const verified = 'verified: { by: "human:kim", at: 2026-08-26T09:00:00Z }\n';
    expect(judge(text({ extra: verified }), [version(SHA_A, COMMITTED_A, text())])).toEqual([]);
  });

  it("passes a concept with no committed version at all — stable for the first time, or renamed", () => {
    expect(judge(text({ body: EDITED }), [])).toEqual([]);
    expect(
      checkStillApproved(
        [concept(text({ body: EDITED }))],
        new Map([[PATH, text({ body: EDITED })]]),
        new Map(),
      ),
    ).toEqual([]);
  });

  it("catches the edit that was COMMITTED without a bump: the newest version matches the tree, an older stable one does not", () => {
    const refusals = judge(text({ body: EDITED }), [
      version(SHA_A, COMMITTED_A, text({ body: EDITED })),
      version(SHA_B, COMMITTED_B, text()),
    ]);
    expect(refusals.map((r) => r.slug)).toEqual(["ksor-generated-stale"]);
    expect(refusals[0]!.why).toContain("bbbbbbb");
    expect(refusals[0]!.why).not.toContain("aaaaaaa");
  });

  it("skips draft versions — a draft's body is free — but still compares the stable one behind it", () => {
    const draftOnly = [version(SHA_A, COMMITTED_A, text({ status: "draft", body: EDITED }))];
    expect(judge(text({ body: EDITED }), draftOnly)).toEqual([]);
    expect(judge(text({ body: "A third body.\n" }), draftOnly)).toEqual([]);

    const draftThenStable = [
      version(SHA_A, COMMITTED_A, text({ status: "draft", body: EDITED })),
      version(SHA_B, COMMITTED_B, text()),
    ];
    const refusals = judge(text({ body: "A third body.\n" }), draftThenStable);
    expect(refusals.map((r) => r.slug)).toEqual(["ksor-generated-stale"]);
    expect(refusals[0]!.why).toContain("bbbbbbb");
  });

  it("passes a stable version under an EARLIER stamp with a different body — the stamp already moved", () => {
    expect(
      judge(text({ body: EDITED }), [version(SHA_A, COMMITTED_A, text({ generatedAt: T0 }))]),
    ).toEqual([]);
  });

  it("refuses a stamp moved BACKWARD: a committed stable version under a LATER stamp is not advanced past", () => {
    const refusals = judge(text({ body: EDITED, generatedAt: T1, approvalAt: A1 }), [
      version(SHA_A, COMMITTED_A, text({ generatedAt: T2, approvalAt: A2 })),
    ]);
    expect(refusals.map((r) => r.slug)).toEqual(["ksor-generated-stale"]);
    expect(refusals[0]!.why).toContain(T2);
    expect(refusals[0]!.why).toContain(T1);
  });

  it("refuses a body edit that only RE-USES a stamp an older committed version already carried", () => {
    const refusals = judge(text({ body: "A third body.\n", generatedAt: T1 }), [
      version(SHA_A, COMMITTED_A, text({ body: EDITED, generatedAt: T2, approvalAt: A2 })),
      version(SHA_B, COMMITTED_B, text({ generatedAt: T1 })),
    ]);
    expect(refusals.map((r) => r.slug)).toEqual(["ksor-generated-stale"]);
    expect(refusals[0]!.why).toContain("aaaaaaa");
  });

  it("reads line endings and trailing whitespace as the checkout's, not the text's", () => {
    const crlf = text().replace(/\n/g, "\r\n");
    expect(judge(text(), [version(SHA_A, COMMITTED_A, crlf)])).toEqual([]);
    expect(judge(`${text()}\n\n`, [version(SHA_A, COMMITTED_A, text())])).toEqual([]);
  });

  it("skips a committed version the profile cannot read — no fence, broken YAML, no stamp", () => {
    const history = [
      version(SHA_A, COMMITTED_A, "no frontmatter at all\n"),
      version(SHA_B, COMMITTED_B, "---\nstatus: stable\ngenerated: [\n---\n\nbroken\n"),
      version("c".repeat(40), COMMITTED_B, "---\nstatus: stable\n---\n\nunstamped\n"),
    ];
    expect(judge(text({ body: EDITED }), history)).toEqual([]);
  });

  it("checks stable concepts only: a working-tree draft is never compared", () => {
    expect(
      judge(text({ status: "draft", body: EDITED }), [version(SHA_A, COMMITTED_A, text())]),
    ).toEqual([]);
  });
});

describe("ksor-approval-outdated (decision 49)", () => {
  const slugs = (working: string, history: readonly CommittedVersion[]): string[] =>
    judge(working, history).map((r) => r.slug);
  const was = (o: Shape): CommittedVersion[] => [version(SHA_A, COMMITTED_A, text(o))];

  it("refuses a new title under the old approval, saying from what to what, and names one command", () => {
    const [r, ...more] = judge(text({ title: "Who may buy" }), was({}));
    expect(more).toEqual([]);
    expect([r?.slug, r?.path]).toEqual(["ksor-approval-outdated", PATH]);
    expect(r?.why).toContain(
      'the title was "Purchase approval" in commit aaaaaaa and is "Who may buy" now',
    );
    expect(r?.why).toContain(A1);
    expect(r?.fix).toContain(`\`ksor approve ${PATH} --by human:<you>\``);
    // The text did not change, so nothing may say that its date is wrong.
    expect(`${r?.why}${r?.fix}`).not.toContain("generated.at");
  });

  it("refuses a new description", () => {
    const [r] = judge(text({ description: "Nobody signs." }), was({}));
    expect(r?.slug).toBe("ksor-approval-outdated");
    expect(r?.why).toContain('"Who signs what."');
    expect(r?.why).toContain('"Nobody signs."');
  });

  it("passes each of them under a newer approval, with the date of the text left alone", () => {
    const history = was({ audience: "[staff]" });
    for (const now of [
      { title: "Who may buy", audience: "[staff]" },
      { description: "Nobody signs.", audience: "[staff]" },
      { audience: "[public]" },
    ]) {
      expect(slugs(text({ ...now, approvalAt: A2 }), history)).toEqual([]);
      expect(slugs(text(now), history)).toEqual(["ksor-approval-outdated"]);
    }
  });

  it.each([
    ["[public]", "[staff]", false],
    ["[public, staff]", "[staff, board]", false],
    ["[staff, board]", "[staff]", false],
    ["[staff, board]", "[board, staff]", false],
    ["[staff]", "[staff, public]", true],
    ["[staff]", "[public]", true],
    ["[staff]", "[staff, board]", true],
    ["[staff]", "[board]", true],
  ])("readers %s to %s: a new approval is needed is %s", (then, now, wider) => {
    expect(slugs(text({ audience: now }), was({ audience: then }))).toEqual(
      wider ? ["ksor-approval-outdated"] : [],
    );
  });

  it("says who the readers were and are, in words", () => {
    const [r] = judge(text(), was({ audience: "[staff, board]" }));
    expect(r?.why).toContain(
      "in commit aaaaaaa it was for staff and board, and now it is for everyone",
    );
  });

  it.each([
    ["quotes", { title: '"Purchase approval"', description: "'Who signs what.'" }],
    ["folding", { description: ">-\n  Who signs\n  what." }],
    ["a block list", { audience: "\n    - public" }],
  ])("compares the values and not their spelling: %s", (_name, now) => {
    expect(slugs(text(now), was({}))).toEqual([]);
  });

  it("reads all of history: closed without an approval and opened again needs one", () => {
    const history = [
      version(SHA_A, COMMITTED_A, text({ audience: "[staff]" })),
      version(SHA_B, COMMITTED_B, text()),
    ];
    expect(slugs(text(), history)).toEqual(["ksor-approval-outdated"]);
    expect(slugs(text({ approvalAt: A2 }), history)).toEqual([]);
  });

  it("refuses a revert to the old title under the old approval", () => {
    const [r] = judge(text(), [
      version(SHA_A, COMMITTED_A, text({ title: "Who may buy", approvalAt: A2 })),
      version(SHA_B, COMMITTED_B, text()),
    ]);
    expect(r?.slug).toBe("ksor-approval-outdated");
    expect(r?.why).toContain('was "Who may buy" in commit aaaaaaa and is "Purchase approval" now');
  });

  it("lets a mistake be taken back: the title that this same approval covers", () => {
    const history = [
      version(SHA_B, COMMITTED_B, text({ title: "A mistake", description: "Also a mistake." })),
      version(SHA_A, COMMITTED_A, text()),
    ];
    expect(slugs(text(), history)).toEqual([]);
    // Committed as well, so that the same text stands in the history twice.
    expect(slugs(text(), [version(SHA_C, COMMITTED_C, text()), ...history])).toEqual([]);
    expect(slugs(text({ title: "A mistake" }), history)).toEqual(["ksor-approval-outdated"]);
  });

  it("names what was approved, not the unapproved step in between", () => {
    const [r] = judge(text({ title: "Third" }), [
      version(SHA_A, COMMITTED_A, text({ title: "Second" })),
      version(SHA_B, COMMITTED_B, text({ title: "First" })),
    ]);
    expect(r?.why).toContain('was "First" in commit bbbbbbb and is "Third" now');
  });

  it("is one refusal when the text changed too, and it says both", () => {
    const refusals = judge(text({ body: EDITED, title: "Who may buy", audience: "[public]" }), [
      version(SHA_A, COMMITTED_A, text({ audience: "[staff]" })),
    ]);
    expect(refusals.map((r) => r.slug)).toEqual(["ksor-generated-stale"]);
    expect(refusals[0]!.why).toContain('"Who may buy"');
    expect(refusals[0]!.why).toContain("now it is for everyone");
    expect(refusals[0]!.fix.match(/ksor approve/g)).toHaveLength(1);
  });

  it("asks nothing of a draft, of a first approval, or of a version nobody approved", () => {
    const now = text({ title: "Who may buy" });
    expect(slugs(text({ status: "draft", title: "Who may buy" }), was({}))).toEqual([]);
    expect(slugs(now, [])).toEqual([]);
    expect(slugs(now, was({ status: "draft" }))).toEqual([]);
    const unapproved = text().replace(/ {2}approval: .*\n/, "");
    expect(slugs(now, [version(SHA_A, COMMITTED_A, unapproved)])).toEqual([]);
  });

  // An approval typed in for next year refused every real one until then, and
  // the refusal named the very command that could not settle it.
  it("lets an approval given today follow one that was dated in the future", () => {
    const future = "2027-08-28T09:00:00Z";
    const history = was({ approvalAt: future, generatedAt: future });
    const changed = { title: "Who may buy", body: EDITED };
    const today = { approvalAt: A2, generatedAt: T2 };
    expect(slugs(text({ ...changed, ...today }), history)).toEqual([]);
    expect(slugs(text({ ...changed, approvalAt: future, generatedAt: future }), history)).toEqual([
      "ksor-generated-stale",
    ]);
    expect(slugs(text({ title: "Who may buy", approvalAt: future }), history)).toEqual([
      "ksor-approval-outdated",
    ]);
  });

  // The stamp is after the commit, so it looks like a later one. The approval is
  // still the old one, so nobody has approved this text.
  it("takes no text moved back behind a future date without an approval of its own", () => {
    const future = "2027-08-28T09:00:00Z";
    const history = was({ approvalAt: future, generatedAt: future });
    const back = { body: EDITED, generatedAt: "2026-09-01T09:00:00Z" };
    expect(slugs(text({ ...back, approvalAt: future }), history)).toEqual(["ksor-generated-stale"]);
    expect(slugs(text({ ...back, approvalAt: "2026-09-01T09:00:00Z" }), history)).toEqual([]);
  });

  it("says what a new approval covers, for `ksor approve` to print", () => {
    const history = was({ audience: "[staff]" });
    const said = (o: Shape): string[] =>
      changedSinceApproval(PATH, concept(text(o)).frontmatter, history);
    expect(said({ title: "Who may buy" })).toEqual([
      'the title was "Purchase approval" in commit aaaaaaa and is "Who may buy" now',
      "in commit aaaaaaa it was for staff, and now it is for everyone",
    ]);
    expect(said({ audience: "[staff]" })).toEqual([]);
  });
});

describe("approveTogether", () => {
  const approve = (path: string) => ({
    path,
    fix: `have it approved: \`ksor approve ${path} --by human:<you>\``,
  });
  const other = (path: string) => ({ path, fix: "take `ksor.approval` out of it" });

  it("ends several refusals with one command for all of them", () => {
    const said = approveTogether(
      ["knowledge/a.md", "knowledge/b.md", "knowledge/c.md"].map(approve),
      "npx ksor",
    );
    expect(said).toContain(
      "npx ksor approve knowledge/a.md knowledge/b.md knowledge/c.md --by human:<you>\n",
    );
  });

  it("names a page once, and leaves out one that an approval does not settle", () => {
    const said = approveTogether(
      [
        approve("knowledge/a.md"),
        approve("knowledge/a.md"),
        approve("knowledge/b.md"),
        approve("knowledge/c.md"),
        other("knowledge/c.md"),
        other("knowledge/a-draft.md"),
      ],
      "ksor",
    );
    expect(said).toContain("ksor approve knowledge/a.md knowledge/b.md --by human:<you>\n");
  });

  it("says nothing for one page: its own refusal has the command", () => {
    expect(approveTogether([approve("knowledge/a.md")], "ksor")).toBe("");
    expect(approveTogether([], "ksor")).toBe("");
  });
});
