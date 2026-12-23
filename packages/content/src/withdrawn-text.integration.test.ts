/**
 * The text of a withdrawn page at another address, found through real history:
 * a move that is taken back, a folder that is renamed, a page moved again.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { profileDoc } from "./ingest/fixtures/record-fixture.js";
import { loadRecord } from "./record/load.js";
import { withdrawnElsewhere, withdrawnLines } from "./withdrawn-text.js";

const TEXT = "# Refunds\n\nRefunds take thirty days from the day the parcel comes back.\n";
const doc = (ksor = "", body = TEXT): string => profileDoc({ title: "Refunds", body, ksor });
const MOVED = "  moved_from: [policies/refunds]\n";
const denial = (stableId: string, scope: "node" | "subtree" = "node") => ({
  id: "entry-1",
  stableId,
  scope,
});

describe("withdrawnElsewhere", () => {
  let root = "";
  const git = (...args: string[]): unknown =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
    });
  /** Commit exactly these documents; `null` leaves the tree as it is. */
  const commit = (docs: Record<string, string>): void => {
    rmSync(join(root, "knowledge"), { recursive: true, force: true });
    for (const [path, text] of Object.entries(docs)) {
      mkdirSync(dirname(join(root, "knowledge", path)), { recursive: true });
      writeFileSync(join(root, "knowledge", path), text);
    }
    git("add", "-A");
    git("-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x");
  };
  const found = (...denials: ReturnType<typeof denial>[]) =>
    withdrawnElsewhere(root, loadRecord(root).files, denials);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ksor-withdrawn-text-"));
    git("init", "-q");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("finds it when a move is taken back, although the two files differ", () => {
    commit({ "money/refunds.md": doc(MOVED) });
    commit({ "policies/refunds.md": doc() });
    const back = found(denial("knowledge/money/refunds"));
    expect(back).toEqual([
      {
        entry: "entry-1",
        was: "knowledge/money/refunds",
        now: "knowledge/policies/refunds",
        same: "text",
      },
    ]);
    expect(withdrawnLines(back)).toContain(
      "ksor takedown --actor <who> --reason <why> knowledge/policies/refunds",
    );
    expect(withdrawnLines(back)).toContain("ksor takedown --actor <who> --revoke entry-1");
  });

  it("finds an address the page had, with other words on it", () => {
    commit({ "money/refunds.md": doc(MOVED) });
    commit({ "policies/refunds.md": doc("", "# Refunds\n\nAn older text, or another page.\n") });
    expect(found(denial("knowledge/money/refunds"))).toEqual([
      expect.objectContaining({ now: "knowledge/policies/refunds", same: "address" }),
    ]);
  });

  it("finds the pages of a withdrawn folder that was renamed", () => {
    commit({ "policies/refunds.md": doc() });
    commit({ "money/refunds.md": doc() });
    expect(found(denial("knowledge/policies#section", "subtree"))).toEqual([
      expect.objectContaining({ now: "knowledge/money/refunds", same: "text" }),
    ]);
  });

  it("says nothing of a page that is withdrawn too, a draft, or one that is still there", () => {
    commit({ "money/refunds.md": doc(MOVED) });
    commit({ "policies/refunds.md": doc() });
    const gone = denial("knowledge/money/refunds");
    expect(found(gone, denial("knowledge/policies/refunds"))).toEqual([]);
    commit({ "policies/refunds.md": doc().replace("status: stable", "status: draft") });
    expect(found(gone)).toEqual([]);
    commit({ "money/refunds.md": doc(), "copy.md": doc() });
    expect(found(gone), "the denial covers it where it is").toEqual([]);
  });

  it("says nothing where there is no history to read", () => {
    rmSync(join(root, ".git"), { recursive: true, force: true });
    expect(found(denial("knowledge/money/refunds"))).toEqual([]);
  });
});
