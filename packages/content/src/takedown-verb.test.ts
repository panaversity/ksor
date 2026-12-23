/**
 * Record spec §5's decision table, one test per branch. These are the rules a
 * live walk is most expensive to cover and most likely to leave a hole in — an
 * unauthorised actor reaching a DSN, a declared database quietly writing only
 * the entry — so they are decided in a pure function and asserted here.
 */

import { describe, expect, it } from "vitest";

import { parseLedger, type Denial, type TreeShape } from "./record/ledger.js";
import { parsePolicy, type Policy } from "./record/policy.js";
import {
  authorizeActor,
  buildAhead,
  checkActorNamed,
  checkMovedTarget,
  checkNotLifted,
  decideExpected,
  decideRowStep,
  planTakedown,
  writesLedger,
  type TakedownArgs,
} from "./takedown-verb.js";

const ARGS: TakedownArgs = {
  stableId: undefined,
  others: [],
  scope: undefined,
  reason: undefined,
  revoke: undefined,
  removed: undefined,
  alreadyRemoved: false,
  apply: false,
  list: false,
  ledger: false,
};
const args = (over: Partial<TakedownArgs>): TakedownArgs => ({ ...ARGS, ...over });

const POLICY: Policy = (() => {
  const parsed = parsePolicy(
    'version: "0.1"\napproval_authorities:\n  - actors: [human:cfo]\ntakedown_authorities:\n  actors: [human:ciso, process:legal-bot]\n',
    ".ksor/governance.yaml",
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.refusals));
  return parsed.policy;
})();

describe("which act was asked for", () => {
  it("refuses an invocation that names none", () => {
    const p = planTakedown(ARGS);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.refusal.slug).toBe("ksor-takedown-unspecified");
  });

  it("refuses two acts in one invocation rather than picking one", () => {
    const p = planTakedown(args({ stableId: "knowledge/x", reason: "r", apply: true }));
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.refusal.slug).toBe("ksor-takedown-ambiguous");
  });

  // `knowledge/policies/*` is one word to type and many to receive. The first
  // page was withdrawn, the rest were not, and nothing said so.
  it("refuses a second page rather than leaving it out in silence", () => {
    const p = planTakedown(
      args({ stableId: "knowledge/x", others: ["knowledge/y", "knowledge/z"], reason: "r" }),
    );
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.refusal.slug).toBe("ksor-takedown-ambiguous");
    expect(p.refusal.why).toContain("knowledge/y, knowledge/z");
    expect(p.refusal.fix).toContain("--scope subtree");
  });

  it("reads a denial, a revocation, an amendment, apply, list and ledger", () => {
    const deny = planTakedown(args({ stableId: "knowledge/policies/x", reason: "superseded" }));
    expect(deny).toMatchObject({
      ok: true,
      mode: { kind: "deny", stableId: "knowledge/policies/x", scope: "node" },
      reason: "superseded",
    });
    expect(planTakedown(args({ revoke: "e1" }))).toMatchObject({
      mode: { kind: "revoke", target: "e1" },
    });
    expect(planTakedown(args({ removed: "e1" }))).toMatchObject({
      mode: { kind: "removed", target: "e1" },
    });
    expect(planTakedown(args({ apply: true }))).toMatchObject({ mode: { kind: "apply" } });
    expect(planTakedown(args({ list: true }))).toMatchObject({ mode: { kind: "list" } });
    expect(planTakedown(args({ ledger: true }))).toMatchObject({ mode: { kind: "ledger" } });
  });

  it("only the three writing acts need an actor", () => {
    expect(
      writesLedger({
        kind: "deny",
        stableId: "knowledge/x",
        scope: "node",
        alreadyRemoved: false,
      }),
    ).toBe(true);
    expect(writesLedger({ kind: "revoke", target: "e" })).toBe(true);
    expect(writesLedger({ kind: "removed", target: "e" })).toBe(true);
    expect(writesLedger({ kind: "apply" })).toBe(false);
    expect(writesLedger({ kind: "list" })).toBe(false);
    expect(writesLedger({ kind: "ledger" })).toBe(false);
  });
});

describe("a denial's arguments", () => {
  it("refuses a denial with no reason — the entry is the only place the withdrawal is explained", () => {
    const p = planTakedown(args({ stableId: "knowledge/x" }));
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.refusal.slug).toBe("ksor-takedown-unreasoned");
    // whitespace is not a reason
    const q = planTakedown(args({ stableId: "knowledge/x", reason: "   " }));
    expect(q.ok).toBe(false);
  });

  it("refuses an id that is not a stable_id, and names the one it meant", () => {
    const p = planTakedown(args({ stableId: "policies/x", reason: "r" }));
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.refusal.slug).toBe("ksor-takedown-stable-id");
      expect(p.refusal.fix).toContain("knowledge/policies/x");
    }
  });

  it.each(["./knowledge/policies/x.md", "/knowledge/policies/x"])("reads %s as a path", (typed) => {
    const p = planTakedown(args({ stableId: typed, reason: "r" }));
    expect(p.ok && p.mode.kind === "deny" && p.mode.stableId).toBe("knowledge/policies/x");
  });

  it("refuses a scope that is not one of the two", () => {
    const p = planTakedown(args({ stableId: "knowledge/x", reason: "r", scope: "everything" }));
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.refusal.slug).toBe("ksor-takedown-scope");
  });

  it("--scope subtree names the directory's section anchor, appended when the operator did not", () => {
    expect(
      planTakedown(args({ stableId: "knowledge/policies", reason: "r", scope: "subtree" })),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section", scope: "subtree" } });
    // already anchored, and a trailing slash
    expect(
      planTakedown(args({ stableId: "knowledge/policies/", reason: "r", scope: "subtree" })),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section" } });
    expect(
      planTakedown(args({ stableId: "knowledge/policies#section", reason: "r", scope: "subtree" })),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section" } });
  });

  it("refuses a section anchor at the DEFAULT scope rather than silently denying one node of it", () => {
    const p = planTakedown(args({ stableId: "knowledge/policies#section", reason: "r" }));
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.refusal.fix).toContain("--scope subtree");
  });

  /**
   * A trailing slash is never part of a concept id, and a shell puts one on
   * every completed directory. Both shapes below exited 0 and recorded a
   * governance act that no surface could carry out (walked live 2026-08-25):
   *
   * At NODE scope `knowledge/policies/x/` matched no concept, so `denies()` —
   * an equality test — and the denylist row denied nothing, while `expected`
   * recorded `removed` about a document that is present. That last part is why
   * it is the worse of the two: `expected: removed` AGREES with "no such
   * concept", so the checker stays green and nothing ever says the hold is
   * fake.
   *
   * At SUBTREE scope the anchor is typed after the completed path, and
   * `knowledge/policies/#section` became the directory `policies//` — an entry
   * every later `ksor build` refuses, in a ledger that is append-only.
   */
  it("normalizes a trailing slash away rather than recording an id nothing matches", () => {
    expect(planTakedown(args({ stableId: "knowledge/policies/x/", reason: "r" }))).toMatchObject({
      mode: { kind: "deny", stableId: "knowledge/policies/x", scope: "node" },
    });
    expect(
      planTakedown(
        args({ stableId: "knowledge/policies/#section", reason: "r", scope: "subtree" }),
      ),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section", scope: "subtree" } });
    expect(
      planTakedown(
        args({ stableId: "knowledge/policies/#section/", reason: "r", scope: "subtree" }),
      ),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section", scope: "subtree" } });
  });

  it("takes `.md` off once, as it does a trailing slash — a person names the file they see", () => {
    for (const [typed, id] of [
      ["knowledge/policies/x.md", "knowledge/policies/x"],
      ["knowledge/policies/x.md/", "knowledge/policies/x"],
      ["knowledge/policies/x.md.md", "knowledge/policies/x.md"],
    ] as const) {
      expect(planTakedown(args({ stableId: typed, reason: "r" })), typed).toMatchObject({
        mode: { kind: "deny", stableId: id, scope: "node" },
      });
    }
    expect(
      planTakedown(args({ stableId: "knowledge/policies.md", reason: "r", scope: "subtree" })),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section" } });
  });

  it("--already-removed belongs to a denial, and to nothing else", () => {
    expect(
      planTakedown(args({ stableId: "knowledge/x", reason: "r", alreadyRemoved: true })),
    ).toMatchObject({ mode: { kind: "deny", alreadyRemoved: true } });
    for (const act of [{ revoke: "e1" }, { removed: "e1" }, { apply: true }, { list: true }]) {
      const p = planTakedown(args({ ...act, alreadyRemoved: true }));
      expect(p.ok, JSON.stringify(act)).toBe(false);
      if (!p.ok) expect(p.refusal.slug).toBe("ksor-takedown-ambiguous");
    }
  });

  /**
   * The record ROOT, refused at the ACT rather than at the entry it would
   * write. `checkLedgerAgainstTree` already refuses the recorded form, and it
   * has to keep doing so for the entries an older verb wrote — but a verb that
   * writes an entry the very next `ksor build` refuses is the worst place to
   * find out, because the ledger is append-only: the operator's only exit is a
   * revocation recording a lift that never happened (walked live 2026-08-25 —
   * `--scope subtree knowledge/#section` exited 0, and `ksor build` then exited
   * 1 with `ksor-takedown-dangling` forever).
   *
   * Both scopes, because the failure is one cause wearing two costumes. At
   * subtree scope the surfaces INVERT (the site goes dark, the door serves
   * everything); at node scope the id matches no concept at all, so `denies()`
   * — an equality test — and the denylist row both deny NOTHING while the verb
   * prints "knowledge/ denied". A false report of a governance act is the
   * quieter half and the worse one.
   *
   * Every shape the root can be typed in, since the operator's shell supplies
   * the trailing slash: a rule that catches five of six is the sixth shipping.
   */
  it("refuses the record ROOT at either scope, however it is typed", () => {
    for (const stableId of [
      "knowledge",
      "knowledge/",
      "knowledge//",
      "knowledge/#section",
      "knowledge/#section/",
      "knowledge#section",
    ]) {
      for (const scope of [undefined, "subtree"]) {
        const p = planTakedown(args({ stableId, reason: "r", scope }));
        expect(p.ok, `\`${stableId}\` at ${scope ?? "node"} scope`).toBe(false);
        if (!p.ok) {
          expect(p.refusal.slug).toBe("ksor-takedown-record-root");
          // The ONE reasoning, shared with the checker's refusal of the same
          // form — two explanations of one rule is how they drift apart.
          expect(p.refusal.why).toContain("parent_id");
          expect(p.refusal.fix).toContain("--scope subtree knowledge/<section>");
        }
      }
    }
  });

  it("a top-level SECTION is still deniable — the refusal is the root, not the depth", () => {
    expect(
      planTakedown(args({ stableId: "knowledge/policies/", reason: "r", scope: "subtree" })),
    ).toMatchObject({ mode: { stableId: "knowledge/policies#section", scope: "subtree" } });
  });
});

describe("who may perform the act", () => {
  it("refuses an unnamed actor from the ARGUMENTS alone — no policy needed to know", () => {
    expect(checkActorNamed(undefined)?.slug).toBe("ksor-takedown-unattributed");
    expect(checkActorNamed("  ")?.slug).toBe("ksor-takedown-unattributed");
    expect(authorizeActor(undefined, POLICY)?.slug).toBe("ksor-takedown-unattributed");
  });

  it("refuses a shape that is not an actor — a team cannot perform an act", () => {
    expect(checkActorNamed("you@example.com")?.slug).toBe("ksor-actor-form");
    expect(checkActorNamed("team:legal")?.slug).toBe("ksor-actor-form");
    expect(authorizeActor("team:legal", POLICY)?.slug).toBe("ksor-actor-form");
  });

  it("a NAMED, well-formed actor passes the file-free half whatever the policy says", () => {
    expect(checkActorNamed("human:intern")).toBeNull();
  });

  it("refuses an actor the policy does not name, exactly as the checker refuses a hand-appended entry", () => {
    const r = authorizeActor("human:intern", POLICY);
    expect(r?.slug).toBe("ksor-takedown-unauthorised");
    expect(r?.why).toContain("human:ciso");
  });

  it("admits every actor takedown_authorities names, person or process", () => {
    expect(authorizeActor("human:ciso", POLICY)).toBeNull();
    expect(authorizeActor("process:legal-bot", POLICY)).toBeNull();
  });
});

describe("the entry, and whether a row follows it (record spec §5)", () => {
  const base = { kind: "deny", dsnEnv: "KSOR_DSN", fileOnly: false } as const;

  it("no database: the entry is the whole act", () => {
    const d = decideRowStep({ ...base, declaresDatabase: false, dsnPresent: false });
    expect(d).toMatchObject({ ok: true, step: "entry-only" });
  });

  it("a database and the DSN: the entry, then the row", () => {
    const d = decideRowStep({ ...base, declaresDatabase: true, dsnPresent: true });
    expect(d).toMatchObject({ ok: true, step: "entry-and-row" });
  });

  it("a database and NO DSN: refused, because the door would keep serving it", () => {
    const d = decideRowStep({ ...base, declaresDatabase: true, dsnPresent: false });
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.refusal.slug).toBe("ksor-takedown-dsn-missing");
      expect(d.refusal.fix, "both ways out are named").toContain("--file-only");
      expect(d.refusal.fix).toContain("KSOR_DSN");
    }
  });

  it.each([
    ["deny", "keep serving"],
    ["revoke", "keep it withdrawn"],
    ["removed", "nothing changes for readers"],
  ] as const)("says what the server would do without the row: %s", (kind, said) => {
    const d = decideRowStep({ ...base, kind, declaresDatabase: true, dsnPresent: false });
    expect(!d.ok && d.refusal.why).toContain(said);
    if (kind !== "deny") expect(!d.ok && d.refusal.why).not.toContain("keep serving");
  });

  it("--file-only takes the entry-only branch deliberately, DSN or not", () => {
    for (const dsnPresent of [true, false]) {
      expect(
        decideRowStep({ ...base, fileOnly: true, declaresDatabase: true, dsnPresent }),
      ).toMatchObject({ ok: true, step: "entry-only" });
    }
  });
});

describe("what a denial names must be there, or be said to be gone", () => {
  const tree = {
    documentIds: new Set([
      "policies/refunds",
      "policies/returns",
      "guides/setup",
      "archive/2024/refunds",
    ]),
    dirs: new Set(["policies", "guides", "archive", "archive/2024"]),
  };
  const deny = (typed: string, over: Partial<TakedownArgs> = {}) => {
    const p = planTakedown(args({ stableId: typed, reason: "r", ...over }));
    if (!p.ok || p.mode.kind !== "deny") throw new Error(JSON.stringify(p));
    return decideExpected(p.mode, tree);
  };

  it("present, by scope", () => {
    expect(deny("knowledge/policies/refunds")).toMatchObject({ ok: true, expected: "present" });
    expect(deny("knowledge/policies/refunds.md")).toMatchObject({ ok: true, expected: "present" });
    expect(deny("knowledge/policies", { scope: "subtree" })).toMatchObject({
      ok: true,
      expected: "present",
    });
  });

  it("refuses an id that names nothing, and names the closest ones first", () => {
    const slip = deny("knowledge/policies/refund");
    expect(slip.ok).toBe(false);
    if (slip.ok) return;
    expect(slip.refusal.slug).toBe("ksor-takedown-unmatched");
    expect(slip.refusal.why).toContain("`knowledge/policies/refund`");
    expect(slip.refusal.fix).toMatch(/knowledge\/policies\/refunds/);
    expect(slip.refusal.fix, "the honest case is named too").toContain("--already-removed");

    // The right page name under the wrong folder is a near miss, however far apart the two paths are.
    const elsewhere = deny("knowledge/refunds");
    expect(!elsewhere.ok && elsewhere.refusal.fix).toMatch(
      /knowledge\/archive\/2024\/refunds.*knowledge\/policies\/refunds|knowledge\/policies\/refunds.*knowledge\/archive\/2024\/refunds/,
    );

    const nothing = deny("knowledge/entirely-unrelated-thing");
    expect(
      !nothing.ok && nothing.refusal.fix,
      "no guess is offered when none is close",
    ).not.toMatch(/policies|guides|archive/);
  });

  it("a name that is the start of a longer one, or the longer one, is a near miss too", () => {
    const near = (typed: string): string => {
      const d = decideExpected(
        { kind: "deny", stableId: `knowledge/${typed}`, scope: "node", alreadyRemoved: false },
        { documentIds: new Set(["shop/price-list-2025", "shop/hours"]), dirs: new Set() },
      );
      return d.ok ? "" : d.refusal.fix;
    };
    expect(near("price-list")).toContain("the closest: knowledge/shop/price-list-2025");
    expect(near("shop/price-list-2025-final")).toContain("knowledge/shop/price-list-2025");
    expect(near("ho"), "two letters begin too many names").not.toContain("the closest");
  });

  it("the same rule for a folder, and says which of the two it is", () => {
    const slip = deny("knowledge/polices", { scope: "subtree" });
    expect(!slip.ok && slip.refusal.slug).toBe("ksor-takedown-unmatched");
    expect(!slip.ok && slip.refusal.fix).toContain("knowledge/policies");

    const folder = deny("knowledge/policies");
    expect(!folder.ok && folder.refusal.why).toContain("folder");
    expect(!folder.ok && folder.refusal.fix).toContain("--scope subtree");

    const page = deny("knowledge/policies/refunds", { scope: "subtree" });
    expect(!page.ok && page.refusal.why).toContain("document");
    expect(!page.ok && page.refusal.fix).toContain("--scope node");
  });

  it("`expected: removed` is recorded only when it is said, and only when it is true", () => {
    expect(deny("knowledge/policies/gone", { alreadyRemoved: true })).toEqual({
      ok: true,
      expected: "removed",
      untouched: [],
    });
    expect(deny("knowledge/embargo", { scope: "subtree", alreadyRemoved: true })).toMatchObject({
      ok: true,
      expected: "removed",
    });
    const there = deny("knowledge/policies/refunds", { alreadyRemoved: true });
    expect(!there.ok && there.refusal.slug).toBe("ksor-takedown-not-removed");
  });

  it("a page said to be deleted leaves the ones like it named, because a slip looks the same", () => {
    expect(deny("knowledge/policies/refund", { alreadyRemoved: true })).toMatchObject({
      ok: true,
      untouched: expect.arrayContaining(["knowledge/policies/refunds"]),
    });
    expect(deny("knowledge/policies", { alreadyRemoved: true })).toMatchObject({
      ok: true,
      untouched: ["knowledge/policies/"],
    });
  });
});

describe("a denial of an address its page has left", () => {
  const moves = new Map([
    ["money/refunds", ["policies/refunds", "old/refunds"]],
    ["money/fees", ["policies/fees"]],
    ["welcome", []],
  ]);
  const node = (stableId: string) => checkMovedTarget({ stableId, scope: "node" }, moves);

  it("is refused, naming where the page is now", () => {
    const r = node("knowledge/policies/refunds");
    expect(r?.slug).toBe("ksor-takedown-moved");
    expect(r?.why).toContain("moved to `knowledge/money/refunds`");
    expect(r?.fix).toContain("ksor takedown --actor <who> --reason <why> knowledge/money/refunds");
  });

  it("names every page that left a folder, and no other", () => {
    const folder = { stableId: "knowledge/policies#section", scope: "subtree" } as const;
    const r = checkMovedTarget(folder, moves);
    expect(r?.why).toContain("2 document(s)");
    expect(r?.fix).toContain("knowledge/money/refunds");
    expect(r?.fix).toContain("knowledge/money/fees");
  });

  it("is not in the way of any other denial", () => {
    expect(node("knowledge/policies/gone")).toBeNull();
    expect(node("knowledge/money/refunds")).toBeNull();
    expect(
      checkMovedTarget({ stableId: "knowledge/polic#section", scope: "subtree" }, moves),
    ).toBeNull();
  });

  it("is refused in those words even where the operator says the page was deleted", () => {
    const tree = { documentIds: new Set(["money/refunds"]), dirs: new Set(["money"]) };
    const deny = (stableId: string) =>
      decideExpected({ kind: "deny", stableId, scope: "node", alreadyRemoved: true }, tree, moves);
    const left = deny("knowledge/policies/refunds");
    expect(!left.ok && left.refusal.slug).toBe("ksor-takedown-moved");
    expect(deny("knowledge/policies/gone")).toMatchObject({ ok: true, expected: "removed" });
  });
});

describe("lifting an entry somebody lifted already", () => {
  const T = "2026-12-01T00:00:00Z";
  const entry = (id: string, rest: string): string =>
    `- { id: ${id}, by: "human:ciso", at: "${T}", ${rest} }\n`;
  const denial = (id: string): string =>
    entry(id, 'stable_id: "knowledge/pay", scope: node, expected: present, reason: "wrong"');
  const refusal = (text: string): ReturnType<typeof checkNotLifted> => {
    const parsed = parseLedger(text, ".ksor/takedowns.yaml");
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.refusals));
    const first = parsed.ledger.entries.find((e): e is Denial => e.kind === "denial")!;
    return checkNotLifted(first, parsed.ledger);
  };
  const lifted = denial("first") + entry("lift", "revokes: first");

  it("points at a server that has not heard of the lift", () => {
    expect(refusal(denial("first"))).toBeNull();
    expect(refusal(lifted)?.fix).toContain("ksor takedown --apply");
  });

  it("names the entry that withdraws the page now, and blames no server", () => {
    const fix = refusal(lifted + denial("second"))?.fix;
    expect(fix).toContain("ksor takedown --actor <who> --revoke second");
    expect(fix, "the server withholds it because it should").not.toContain("--apply");
  });
});

describe("buildAhead — an act names the build refusal it causes, and the way out", () => {
  const tree: TreeShape = {
    documentIds: new Set(["money/refunds", "policies/fees"]),
    dirs: new Set(["money", "policies"]),
  };
  const denial = (stableId: string, over: Partial<Denial> = {}): Denial => ({
    kind: "denial",
    id: "e1",
    by: "human:ciso",
    at: "2026-12-01T09:00:00Z",
    reason: null,
    stableId,
    scope: "node",
    expected: "present",
    ...over,
  });
  const none = { standing: [], tree, moves: new Map<string, string[]>(), older: false };

  it("a removal recorded while the file or the folder is there", () => {
    const say = (target: Denial): string[] => buildAhead({ ...none, kind: "removed", target });
    expect(say(denial("knowledge/money/refunds"))[0]).toContain("ksor-takedown-readded");
    expect(say(denial("knowledge/money#section", { scope: "subtree" }))).toHaveLength(1);
    expect(say(denial("knowledge/policies/refunds"))).toEqual([]);
  });

  it("a lift that leaves an older entry on an address the page had", () => {
    const moves = new Map([["money/refunds", ["policies/refunds", "older/refunds"]]]);
    const target = denial("knowledge/money/refunds", { id: "e2" });
    const standing = [denial("knowledge/policies/refunds")];
    const lift = { ...none, kind: "revoke", target, moves } as const;
    expect(buildAhead({ ...lift, standing })).toEqual([
      expect.stringContaining("ksor takedown --actor <who> --revoke e1"),
    ]);
    expect(buildAhead(lift), "nothing else holds it").toEqual([]);
    const withdrawn = [...standing, denial("knowledge/money#section", { scope: "subtree" })];
    expect(buildAhead({ ...lift, standing: withdrawn }), "still withdrawn itself").toEqual([]);
  });

  it("a denial written in a checkout older than the page", () => {
    const target = denial("knowledge/policies/refunds");
    const deny = { ...none, kind: "deny", target } as const;
    expect(buildAhead(deny)).toEqual([]);
    expect(buildAhead({ ...deny, older: true })[0]).toContain("--removed e1");
    const gone = denial("knowledge/money/refunds", { expected: "removed" });
    expect(buildAhead({ ...deny, target: gone, older: true })[0]).toContain(
      "ksor-takedown-readded",
    );
  });
});
