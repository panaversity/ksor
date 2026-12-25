import { describe, expect, it, vi } from "vitest";

import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

import {
  abstainPosture,
  authPosture,
  bootHeader,
  bootLine,
  generationPosture,
  SDK_RESPONSE_MODE_WARNING,
  STARTER_RECORD,
  UNDESCRIBED_RECORD,
  snapshotPosture,
  weakSnapshotKeys,
  withoutSdkResponseModeWarning,
} from "./boot-report.js";

const AT = "2026-12-23T07:32:15.000Z";

describe("generationPosture — what this door is serving, or that it is serving nothing", () => {
  // The door booted green on a provisioned, never-ingested record and printed
  // db/audience/trust/auth/abstain/serving — six lines about a record with
  // nothing in it, and not one saying so. Following `ksor init`'s own steps
  // reaches this state (found live, 2026-09-02).
  it("says NONE, and names the command that publishes, when nothing is published", () => {
    const out = generationPosture(null, "npm run refresh");
    expect(out).toContain("NONE");
    expect(out).toContain("nothing published");
    expect(out, "the remedy travels with the absence").toContain("run npm run refresh");
  });

  it("states the generation, what it holds and where it came from", () => {
    const out = generationPosture(
      { generation: 1, nodes: 7, sourceCommit: "3807493d3f2f1b4c", publishedAt: AT },
      "pnpm refresh",
    );
    expect(out).toBe("1 · 7 nodes · source 3807493d3f2f1b4c");
    expect(out, "a served record needs no remedy").not.toContain("refresh");
  });

  it("never claims a count it does not have", () => {
    const published = { generation: 3, nodes: 1, sourceCommit: "unspecified", publishedAt: AT };
    expect(generationPosture(published, "x")).toBe("3 · 1 node · source unspecified");
  });
});

describe("the boot report reads as one aligned block", () => {
  it("starts every value at the same column, whatever the label's length", () => {
    const cases: readonly [string, string][] = [
      ["db", "direct endpoint · TLS required"],
      ["db pool", "prewarmed 2 connection(s)"],
      ["auth", "DISABLED"],
      ["abstain", "OFF"],
      ["serving", "http://127.0.0.1:8080/mcp"],
      ["trust", "unverified"],
    ];
    const columns = new Set(cases.map(([label, value]) => bootLine(label, value).indexOf(value)));
    expect([...columns]).toHaveLength(1);
    for (const [label, value] of cases) {
      const line = bootLine(label, value);
      expect(line.startsWith(`  ${label}`), line).toBe(true);
      // The label must never run INTO the value — the longest label still
      // leaves a gap, or the block stops being scannable.
      expect(line.indexOf(value), line).toBeGreaterThan(2 + label.length);
    }
  });

  it("aligns a label that exactly FILLS the field, like every shorter one", () => {
    // `padEnd` returns a label of exactly the field width unchanged, so the
    // over-long branch fired and added a space — starting the value one column
    // right of every shorter label. Inert while the longest live label was 8;
    // a surprise waiting for the first 9 (review finding 63).
    const short = bootLine("db", "value");
    const exact = bootLine("123456789", "value");
    expect(exact.indexOf("value"), `${exact}\n${short}`).toBe(short.indexOf("value"));
    // …and it must still not run INTO the value.
    expect(exact.indexOf("value")).toBeGreaterThan(2 + "123456789".length);
  });

  it("still separates a label longer than the column from its value", () => {
    // `padEnd` returns an over-long label unchanged, which printed
    // `trust floorunverified` — one unreadable word — and every alignment
    // assertion above stayed green, because none of them used a long label.
    expect(bootLine("trust floor", "unverified")).toBe("  trust floor unverified");
  });

  it("names the record in the header, so a multi-instance host is legible", () => {
    expect(bootHeader("my-ksor")).toContain("my-ksor");
  });
});

describe("authPosture", () => {
  const LOCAL = { mode: "disabled", posture: "local" } as const;
  const ANYONE = { mode: "disabled", posture: "public" } as const;
  const BEHIND = { mode: "disabled", posture: "behind-gateway" } as const;
  const LOOPBACK = { host: "127.0.0.1", loopback: true };
  const OPEN = { host: "0.0.0.0", loopback: false };

  it("does not promise a refusal the setting has switched off", () => {
    // `disabled-public` on this machine's own address: the same file started in
    // a container DOES serve the record to anyone, so "will refuse to boot" was
    // the wrong thing to read just before deploying it.
    const out = authPosture(ANYONE, LOOPBACK, ["public"]);
    expect(out).toContain("127.0.0.1 only");
    expect(out).not.toContain("refuse to boot");
    expect(out).toContain("KSOR_AUTH=disabled-public");
  });

  it("shouts DISABLED and names the bind it is survivable on", () => {
    const out = authPosture(LOCAL, LOOPBACK, ["public"]);
    expect(out).toContain("DISABLED");
    expect(out).toContain("127.0.0.1");
    // The mitigation must travel with the scary word, or an operator reading
    // "DISABLED" cannot tell whether the door is open to the internet.
    expect(out).toContain("refuse to boot");
  });

  it("says what verification actually happens in public mode", () => {
    expect(authPosture({ mode: "public" }, OPEN, ["public"])).toContain("verified");
  });
  it("names the RESTRICTED groups of a server meant for this machine only", () => {
    // Loopback is all this server can check. What stands in front of it is not.
    const out = authPosture(LOCAL, LOOPBACK, ["public", "internal"]);
    expect(out).toContain("internal");
    expect(out).toContain("no proxy or tunnel");
    expect(authPosture(LOCAL, LOOPBACK, ["public"])).not.toContain("RESTRICTED");
  });

  it("names the RESTRICTED groups a server behind the owner's own gateway hands out", () => {
    // Nobody is checked here, so the line says what rests on the gateway alone.
    const out = authPosture(BEHIND, OPEN, ["public", "internal"]);
    expect(out).toContain("UNAUTHENTICATED");
    expect(out).toContain("KSOR_AUTH=disabled-behind-gateway");
    expect(out, "the group by name, not a count").toContain("internal");
    expect(out).toContain("RESTRICTED");
    expect(out).toContain("your own gateway");
  });

  it("says the same on this machine's own address, where a gateway often sits", () => {
    const out = authPosture(BEHIND, LOOPBACK, ["public", "internal"]);
    expect(out).toContain("your own gateway");
    expect(out).toContain("internal");
    expect(out).not.toContain("refuse to boot");
  });

  it("does not cry RESTRICTED behind a gateway that hands out only `public`", () => {
    expect(authPosture(BEHIND, OPEN, ["public"])).not.toContain("RESTRICTED");
  });

  it("does not cry RESTRICTED over a door that only serves `public`", () => {
    // The overstatement in the other direction: the line said "the whole
    // record" whatever the viewer was, so the word meant nothing by the time
    // it was true.
    const out = authPosture(ANYONE, OPEN, ["public"]);
    expect(out).toContain("UNAUTHENTICATED");
    expect(out).not.toContain("RESTRICTED");
  });

  it("does NOT reassure when the escape hatch is serving the record to anyone", () => {
    // The one configuration that needs a loud line printed the reassurance
    // meant for a loopback dev run: "DISABLED — 0.0.0.0 only, and a public bind
    // will refuse to boot", which is false on both counts once
    // KSOR_AUTH=disabled-public permits exactly that bind.
    const out = authPosture(ANYONE, OPEN, ["public"]);
    expect(out, "must not claim a public bind would refuse").not.toContain("refuse to boot");
    expect(out).toContain("UNAUTHENTICATED");
    expect(out).toContain("KSOR_AUTH=disabled-public");
    expect(out, "says what it actually means for the record").toContain("anyone who can reach");
  });
});

describe("abstainPosture — the line that decides whether answers can be trusted", () => {
  it("spells out the CONSEQUENCE of no floor, not just the state", () => {
    const out = abstainPosture(null, null);
    expect(out).toContain("OFF");
    // "OFF (no floor)" told the operator a status. What they need to know is
    // that an out-of-corpus question comes back answered and cited.
    expect(out).toMatch(/answered, not refused/);
  });

  it("distinguishes a declared-but-uncalibrated floor from an absent one", () => {
    expect(abstainPosture("uncalibrated", null)).toContain("REFUSING");
    expect(abstainPosture("uncalibrated", null)).not.toBe(abstainPosture(null, null));
  });

  it("states the number and what it means", () => {
    expect(abstainPosture(0.631, "sha256:abc")).toContain("0.631");
    expect(abstainPosture(0.631, "sha256:abc")).toContain("abstains");
  });

  it("does NOT claim an armed gate for a floor whose digest is gone", () => {
    // A floor measured against a predicate that has since changed is not a
    // floor: the gate reports `uncalibrated` and every search is refused. The
    // line said "floor 0.631 — below it, this record abstains", so the operator
    // was told the record was abstaining at a measured threshold while the door
    // was in fact answering nothing at all — the honest state reported as the
    // healthy one, which is "honest absence, never silent weakness" inverted.
    // It is also the FIRST state a real adopter meets after upgrading.
    const out = abstainPosture(0.631, null);
    expect(out, "must not read as armed").not.toMatch(/below it, this record abstains/);
    expect(out).toContain("REFUSING");
    expect(out, "and the way out").toContain("ksor calibrate");
  });
});

describe("withoutSdkResponseModeWarning — narrow, and only for the call", () => {
  it("is the sentence the installed SDK prints", () => {
    // A copy of somebody else's sentence, so it is compared with the original:
    // an SDK upgrade reworded it and the line came back at every start.
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      createMcpHandler(() => new McpServer({ name: "x", version: "0" }), { responseMode: "json" });
      expect(spy.mock.calls).toEqual([[SDK_RESPONSE_MODE_WARNING]]);
    } finally {
      spy.mockRestore();
    }
  });

  it("swallows exactly the SDK's responseMode note", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withoutSdkResponseModeWarning(() => console.warn(SDK_RESPONSE_MODE_WARNING));
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("lets every OTHER warning through — including a reworded upstream one", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withoutSdkResponseModeWarning(() => {
        console.warn("something else entirely");
        console.warn(`${SDK_RESPONSE_MODE_WARNING} and more`);
        console.warn(SDK_RESPONSE_MODE_WARNING, "with an extra argument");
      });
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
  });

  it("restores console.warn even when the body throws", () => {
    const before = console.warn;
    expect(() =>
      withoutSdkResponseModeWarning(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(console.warn).toBe(before);
  });

  it("returns the body's value", () => {
    expect(withoutSdkResponseModeWarning(() => 42)).toBe(42);
  });
});

describe("UNDESCRIBED_RECORD", () => {
  it("states the runtime consequence, not just the omission", () => {
    // A level-0 record is ALLOWED to be undescribed. What the operator needs to
    // know is that the omission reaches every agent, not that a file is unedited.
    expect(UNDESCRIBED_RECORD).toContain("scope is unstated");
    expect(UNDESCRIBED_RECORD).toContain("intake interview");
    expect(UNDESCRIBED_RECORD).not.toMatch(/error|must|failed/i);
  });
});

describe("STARTER_RECORD", () => {
  it("says what assistants are told, and what to do", () => {
    expect(STARTER_RECORD).toMatch(/starter text/);
    expect(STARTER_RECORD).toContain("intake interview");
  });
});

describe("weakSnapshotKeys", () => {
  it("names a short secret by its id, never by its value", () => {
    const out = weakSnapshotKeys(new Map([["k1", Buffer.from("abc")]]));
    expect(out).toContain("k1");
    expect(out).toContain("32");
    expect(out).not.toContain("abc");
  });

  it("says nothing about a long one", () => {
    expect(weakSnapshotKeys(new Map([["k1", Buffer.alloc(32)]]))).toBeNull();
  });
});

describe("snapshotPosture", () => {
  // Written because the door said NOTHING about this and a real deployment
  // found it by observing one read in three come back unpinned.
  it("warns on a public bind with an ephemeral key", () => {
    expect(snapshotPosture("ephemeral", false)).toContain("EPHEMERAL");
    expect(snapshotPosture("ephemeral", false)).toContain("KSOR_SNAPSHOT_KEYS");
  });

  it("says nothing once a shared key is configured", () => {
    expect(snapshotPosture("k1", false)).toBeNull();
  });

  // Not a scold: a loopback dev run is one process, which is the exact case the
  // ephemeral default was designed for.
  it("says nothing on loopback, where the default is honest", () => {
    expect(snapshotPosture("ephemeral", true)).toBeNull();
  });
});
