/** `ksor approve` and `ksor build --json` against the built CLI (specs/ksor/approve/spec.md). */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const DRAFT = `---
type: Document
title: "Refunds"   # the author's spacing
description: How refunds work.
status: draft
generated: { by: "human:ada", at: 2026-08-01T00:00:00Z }
campus: [north, south]
ksor:
  audience: [public]
---

Refunds take thirty days.
`;

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}
const ksor = (root: string, ...args: string[]): Run => {
  const r = spawnSync(process.execPath, [distCli, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, USER: "someone", KSOR_DRAFTS: undefined },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const git = (root: string, ...args: string[]): void => gitAt(undefined, root, ...args);
/** `when` is the clock of the machine that commits. */
const gitAt = (when: string | undefined, root: string, ...args: string[]): void => {
  const r = spawnSync(
    "git",
    ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: when } },
  );
  expect(r.status, `git ${args.join(" ")}: ${r.stderr}`).toBe(0);
};

function repo(docs: Readonly<Record<string, string>> = { "refunds.md": DRAFT }): string {
  const root = mkdtempSync(path.join(tmpdir(), "ksor-approve-"));
  roots.push(root);
  const files: Record<string, string> = {
    "instance.md":
      "---\nformat: 2\nname: acme\ntitle: Acme\ndescription: The Acme record.\n---\n\nAnswer from the record.\n",
    ".ksor/governance.yaml":
      'version: "0.1"\napproval_authorities:\n  - actors: [human:kim]\nverification_authorities:\n  - actors: [human:ada]\ntakedown_authorities: { actors: [human:kim] }\n',
    ...Object.fromEntries(Object.entries(docs).map(([k, v]) => [`knowledge/${k}`, v])),
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "first");
  return root;
}
const DOC = "knowledge/refunds.md";
const read = (root: string, rel = DOC): string => readFileSync(path.join(root, rel), "utf8");

describe("ksor approve", () => {
  it("approves a draft, changes nothing else in the file, and the record then publishes it", () => {
    const root = repo();
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.status, r.stderr).toBe(0);
    const at = /approval: \{ by: "human:kim", at: (?<at>\S+) \}/.exec(read(root))?.groups?.["at"];
    expect(Math.abs(Date.now() - Date.parse(at ?? ""))).toBeLessThan(60_000);
    // The whole diff: the status, and one line. The text is as committed, so
    // its date is too.
    expect(read(root)).toBe(
      DRAFT.replace("status: draft", "status: stable").replace(
        "[public]\n",
        `[public]\n  approval: { by: "human:kim", at: ${at} }\n`,
      ),
    );
    const built = JSON.parse(ksor(root, "build", "--json").stdout);
    expect(built).toMatchObject({ format: 1, ok: true, documents: 1, admitted: 1 });
  });

  it("dates an edited text now, which is what the build refuses without it", () => {
    const root = repo();
    expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
    git(root, "commit", "-qam", "approved");
    writeFileSync(path.join(root, DOC), read(root).replace("thirty", "sixty"));

    const refused = JSON.parse(ksor(root, "build", "--json").stdout);
    expect(refused.ok).toBe(false);
    expect(refused.refusals[0]).toMatchObject({ slug: "ksor-generated-stale", path: DOC });

    expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
    expect(read(root)).not.toContain("2026-08-01T00:00:00Z");
    expect(read(root)).toMatch(/generated: \{ by: "human:ada", at: /);
    expect(ksor(root, "build").status).toBe(0);
  });

  // Agents obey a printed fix. One that names the keys gets them typed in by
  // hand, past the question Claude Code asks before the command (found live).
  const approved = (by: string, at: string): string =>
    DRAFT.replace("status: draft", "status: stable").replace(
      "[public]\n",
      `[public]\n  approval: { by: "${by}", at: ${at} }\n`,
    );
  it.each([
    ["ksor-stable-unapproved", DRAFT.replace("status: draft", "status: stable")],
    ["ksor-generated-after-approval", approved("human:kim", "2026-07-01T00:00:00Z")],
    ["ksor-approver-unauthorised", approved("human:eve", "2026-08-02T00:00:00Z")],
    ["ksor-generated-stale", approved("human:kim", "2026-08-02T00:00:00Z")],
    ["ksor-approval-outdated", approved("human:kim", "2026-08-02T00:00:00Z")],
  ])("%s is answered by the command it names", (slug, text) => {
    const root = repo({ "refunds.md": text });
    if (slug === "ksor-generated-stale") {
      writeFileSync(path.join(root, DOC), read(root).replace("thirty", "sixty"));
    }
    if (slug === "ksor-approval-outdated") {
      writeFileSync(path.join(root, DOC), read(root).replace('"Refunds"', '"Returns"'));
    }
    const refused = JSON.parse(ksor(root, "build", "--json").stdout);
    expect(refused.refusals.map((r: { slug: string }) => r.slug)).toEqual([slug]);
    expect(refused.refusals[0].fix).toContain(`\`ksor approve ${DOC} --by human:<you>\``);

    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.status, r.stderr).toBe(0);
    expect(ksor(root, "build").status).toBe(0);
  });

  /** What git cannot show, and what to do then: it follows every page left as it is. */
  const UNSEEN =
    "  git cannot show an edit made between an approval and its commit, or that an approval came with a copied page.\n" +
    "  If you are approving a new text, write `status: draft` in it and approve it again\n";

  // A new date on an unchanged page is a changed record, and a changed record
  // ends the hold that `ksor rollback` put on it.
  it("leaves a page alone when nothing in it changed since the same approval", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z");
    const root = repo({ "refunds.md": text, "b.md": text });
    expect(ksor(root, "build").status).toBe(0);
    const id = (): unknown => JSON.parse(read(root, "build.lock.json")).build_id;
    const before = id();
    for (const who of [[], ["--generated-by", "human:ada"]]) {
      const r = ksor(root, "approve", DOC, "--by", "human:kim", ...who);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe(
        "ksor approve: no document needed approving, so nothing was written\n" +
          `  ${DOC}: already approved by human:kim on 2026-08-02, and git shows no change since that needs an approval: left as it is\n` +
          UNSEEN,
      );
      expect(read(root)).toBe(text);
    }
    expect(ksor(root, "build").status).toBe(0);
    expect(id()).toBe(before);

    // One of a list: the others are approved.
    writeFileSync(path.join(root, "knowledge/b.md"), text.replace("thirty", "sixty"));
    const both = ksor(root, "approve", DOC, "knowledge/b.md", "--by", "human:kim");
    expect(both.status, both.stderr).toBe(0);
    expect(both.stdout).toMatch(/^ksor approve: 1 document\(s\) approved by human:kim at /);
    expect(both.stdout).toContain(`${DOC}: already approved by human:kim`);
    expect(read(root)).toBe(text);
    expect(read(root, "knowledge/b.md")).not.toContain("2026-08-02T00:00:00Z");
    expect(ksor(root, "build").status).toBe(0);
  });

  it.each([
    ["another approver", ["--by", "human:lee"], () => {}],
    ["another author", ["--by", "human:kim", "--generated-by", "scribe/1.2.0"], () => {}],
    [
      "an edit that is not committed, of any kind",
      ["--by", "human:kim"],
      (root: string) =>
        writeFileSync(path.join(root, DOC), read(root).replace("[north, south]", "[north]")),
    ],
    [
      "a page that git does not hold",
      ["--by", "human:kim"],
      (root: string) => {
        git(root, "rm", "-q", "--cached", DOC);
        git(root, "commit", "-qm", "taken out");
      },
    ],
    [
      "no git",
      ["--by", "human:kim"],
      (root: string) => rmSync(path.join(root, ".git"), { recursive: true, force: true }),
    ],
  ])("approves an approved page again for %s", (_name, args, change) => {
    const root = repo({ "refunds.md": approved("human:kim", "2026-08-02T00:00:00Z") });
    const policy = path.join(root, ".ksor/governance.yaml");
    writeFileSync(
      policy,
      readFileSync(policy, "utf8").replace("actors: [human:kim]", "actors: [human:kim, human:lee]"),
    );
    change(root);
    const r = ksor(root, "approve", DOC, ...args);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^ksor approve: 1 document\(s\) approved by /);
    expect(read(root)).toContain(`approval: { by: "${args[1]}", at: `);
    expect(read(root)).not.toContain("at: 2026-08-02T00:00:00Z }");
  });

  // An owner who is told that nothing changed takes the text for approved.
  it("approves a page whose text git shows to have changed under the same date", () => {
    const root = repo();
    expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
    writeFileSync(path.join(root, DOC), read(root).replace("thirty", "sixty"));
    git(root, "commit", "-qam", "approved, and edited after that");
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.stdout, r.stderr).toMatch(/^ksor approve: 1 document\(s\) approved by human:kim at /);
    expect(read(root)).not.toContain("2026-08-01T00:00:00Z");
  });

  it("approves what it is given where git holds only the latest commits", () => {
    const from = repo({ "refunds.md": approved("human:kim", "2026-08-02T00:00:00Z") });
    writeFileSync(path.join(from, DOC), read(from).replace('"Refunds"', '"Returns"'));
    git(from, "commit", "-qam", "another title");
    const refused = ksor(from, "build");
    expect(refused.stderr.split("\n")[0], "with all of it").toBe("error: ksor-approval-outdated");

    const root = mkdtempSync(path.join(tmpdir(), "ksor-approve-"));
    roots.push(root);
    git(root, "clone", "-q", "--depth", "1", `file://${from}`, ".");
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.stdout, r.stderr).toMatch(/^ksor approve: 1 document\(s\) approved by human:kim at /);
    expect(r.stdout).toContain("git holds only the latest commits here");
    writeFileSync(path.join(from, DOC), read(root));
    expect(ksor(from, "build").status, "and that settles it").toBe(0);
  });

  it("approves a page whose approval is dated in the future", () => {
    const root = repo({ "refunds.md": approved("human:kim", "2099-08-02T00:00:00Z") });
    expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
    expect(read(root)).not.toContain("2099");
  });

  it("approves a page it had left, by the way it says", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z");
    const root = repo({ "refunds.md": text });
    expect(ksor(root, "approve", DOC, "--by", "human:kim").stdout).toContain(UNSEEN);
    writeFileSync(path.join(root, DOC), text.replace("status: stable", "status: draft"));
    expect(ksor(root, "approve", DOC, "--by", "human:kim").stdout).toContain("draft → stable");
    expect(read(root)).not.toContain("2026-08-02T00:00:00Z");
  });

  // What the build refuses an unchanged page for is not answered by leaving it.
  it("still refuses an unchanged page whose approver may no longer approve", () => {
    const root = repo({ "refunds.md": approved("human:eve", "2026-08-02T00:00:00Z") });
    const r = ksor(root, "approve", DOC, "--by", "human:eve");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-approver-unauthorised");
  });

  it("clears a stale stamp that was committed, and one that was committed and undone", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z");
    for (const now of [text.replace("thirty", "sixty"), text]) {
      const root = repo({ "refunds.md": text });
      writeFileSync(path.join(root, DOC), text.replace("thirty", "sixty"));
      git(root, "commit", "-qam", "edit without a new approval");
      writeFileSync(path.join(root, DOC), now);
      expect(ksor(root, "build").stderr).toMatch(/^error: ksor-generated-stale/);

      expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
      expect(ksor(root, "build").status).toBe(0);
    }
  });

  it("approves a new title without touching the text's date or its author, and says what it covered", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z");
    const root = repo({ "refunds.md": text });
    writeFileSync(path.join(root, DOC), text.replace('"Refunds"', '"Returns"'));
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('the title was "Refunds" in commit ');
    expect(r.stdout).toContain('and is "Returns" now');
    // The title is not the text: nobody is asked who wrote it.
    expect(r.stdout).not.toMatch(/text dated|--generated-by/);
    expect(read(root)).toContain('generated: { by: "human:ada", at: 2026-08-01T00:00:00Z }');
    expect(ksor(root, "build").status).toBe(0);
    git(root, "commit", "-qam", "approved");
    expect(ksor(root, "approve", DOC, "--by", "human:kim").stdout).not.toContain("the title was");
  });

  // The date was moved by hand, so the build names the text and nothing else.
  it("says that it opened a page, whatever the build had refused it for", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z").replace("[public]", "[staff]");
    const root = repo({ "refunds.md": text });
    writeFileSync(
      path.join(root, ".ksor/governance.yaml"),
      `${readFileSync(path.join(root, ".ksor/governance.yaml"), "utf8")}audiences:\n  staff:\n    description: Staff\n`,
    );
    writeFileSync(
      path.join(root, DOC),
      text
        .replace("[staff]", "[public]")
        .replace("2026-08-01", "2026-08-03")
        .replace("thirty", "sixty"),
    );
    expect(ksor(root, "build").stderr).toMatch(/^error: ksor-generated-after-approval/);
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("it was for staff, and now it is for everyone");
    expect(ksor(root, "build").status).toBe(0);
  });

  it("settles several pages with the one command the build ends with", () => {
    const text = approved("human:kim", "2026-08-02T00:00:00Z");
    const names = ["a.md", "b.md", "c.md"];
    const root = repo(Object.fromEntries(names.map((n) => [n, text])));
    for (const [i, name] of names.entries()) {
      const to = i === 0 ? ["thirty", "sixty"] : ['"Refunds"', `"Returns ${i}"`];
      writeFileSync(path.join(root, "knowledge", name), text.replace(to[0] ?? "", to[1] ?? ""));
    }
    const refused = ksor(root, "build");
    expect(refused.stderr).toContain("ksor build: 3 problem(s)");
    const command = /^ {4}ksor (approve .+)$/m.exec(refused.stderr)?.[1] ?? "";
    const typed = command.replace("human:<you>", "human:kim").split(" ");
    expect(typed).toEqual(["approve", ...names.map((n) => `knowledge/${n}`), "--by", "human:kim"]);
    const r = ksor(root, ...typed);
    expect(r.status, r.stderr).toBe(0);
    expect(ksor(root, "build").status).toBe(0);
    // Again, at once: an approval has whole seconds, and this one must be later.
    git(root, "commit", "-qam", "approved");
    writeFileSync(
      path.join(root, "knowledge/a.md"),
      read(root, "knowledge/a.md").replace('"Refunds"', '"Money"'),
    );
    expect(ksor(root, "approve", "knowledge/a.md", "--by", "human:kim").status).toBe(0);
    expect(ksor(root, "build").status).toBe(0);
  });

  // `ksor approve` makes a draft stable, so the list would have published it.
  it("offers no approval for a page that is not published on one", () => {
    const page = approved("human:eve", "2026-08-02T00:00:00Z");
    const root = repo({
      "a.md": page,
      "b.md": page,
      "held-back.md": page.replace("status: stable", "status: draft"),
      "old.md": page
        .replace("status: stable", "status: deprecated")
        .replace(
          "  approval:",
          '  deprecated: { by: "human:kim", at: 2026-08-03T00:00:00Z }\n  approval:',
        ),
    });
    const refused = ksor(root, "build");
    expect(refused.stderr).toContain("approve knowledge/a.md knowledge/b.md --by human:<you>\n");
    for (const rel of ["knowledge/held-back.md", "knowledge/old.md"]) {
      expect(refused.stderr).not.toMatch(new RegExp(`approve [^\n]*${rel}`));
      // What its own refusal says instead is enough.
      writeFileSync(path.join(root, rel), read(root, rel).replace(/ {2}approval: .*\n/, ""));
    }
    expect(
      ksor(root, "approve", "knowledge/a.md", "knowledge/b.md", "--by", "human:kim").status,
    ).toBe(0);
    const built = ksor(root, "build");
    expect(built.status, built.stderr).toBe(0);
    expect(read(root, "knowledge/held-back.md")).toContain("status: draft");
  });

  it("knows which title came first when the clock of one machine was behind", () => {
    const root = repo();
    expect(ksor(root, "approve", DOC, "--by", "human:kim").status).toBe(0);
    const good = read(root);
    gitAt("2030-01-01T12:10:00Z", root, "commit", "-qam", "approved");
    git(root, "switch", "-qc", "side");
    writeFileSync(path.join(root, DOC), good.replace(/^title: .*/m, "title: Nobody approved this"));
    gitAt("2030-01-01T12:05:00Z", root, "commit", "-qam", "renamed");
    git(root, "switch", "-q", "main");
    writeFileSync(path.join(root, "note.txt"), "x");
    git(root, "add", "-A");
    gitAt("2030-01-01T12:20:00Z", root, "commit", "-qm", "other work");
    gitAt("2030-01-01T12:21:00Z", root, "merge", "-q", "--no-edit", "side");
    expect(ksor(root, "build").stderr.split("\n")[0]).toBe("error: ksor-approval-outdated");
  });

  it("reads the history of a record in a folder of its repository, whatever git is set to", () => {
    const outer = mkdtempSync(path.join(tmpdir(), "ksor-approve-outer-"));
    roots.push(outer);
    const root = path.join(outer, "docs");
    cpSync(repo(), root, { recursive: true, filter: (from) => path.basename(from) !== ".git" });
    git(outer, "init", "-q", "-b", "main");
    git(outer, "config", "diff.relative", "true");
    expect(
      ksor(root, "approve", DOC, "--by", "human:kim", "--generated-by", "human:ada").status,
    ).toBe(0);
    git(outer, "add", "-A");
    git(outer, "commit", "-qm", "approved");
    expect(ksor(root, "approve", DOC, "--by", "human:kim").stdout).toContain("left as it is");
    writeFileSync(path.join(root, DOC), read(root).replace(/^title: .*/m, "title: Another"));
    expect(ksor(root, "build").stderr.split("\n")[0]).toBe("error: ksor-approval-outdated");
  });

  it("says when the approved text is newer than its review, and so does the build", () => {
    const reviewed = DRAFT.replace(
      "status: draft\n",
      'status: draft\nverified:\n  - { by: "human:ada", at: 2026-08-02T00:00:00Z }\n',
    );
    const root = repo({ "refunds.md": reviewed });
    const first = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).not.toContain("latest review");
    expect(ksor(root, "build", "--json").stdout).not.toContain("latest review");
    git(root, "commit", "-qam", "approved");

    writeFileSync(path.join(root, DOC), read(root).replace("thirty", "sixty"));
    const again = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(again.stdout).toContain("refunds.md — human-reviewed by human:ada at 2026-08-02");
    // Told, not refused: OKF keeps a review independent of the text's date.
    const built = JSON.parse(ksor(root, "build", "--json").stdout);
    expect(built.ok).toBe(true);
    expect(built.notices.join("\n")).toContain("human-reviewed by human:ada at 2026-08-02");
    expect(ksor(root, "build").stdout).toContain("changed after their latest review");
  });

  it("lets an author approve their own text; the build that follows says so, once", () => {
    const root = repo();
    const own = ksor(root, "approve", DOC, "--by", "human:kim", "--generated-by", "human:kim");
    expect(own.status, own.stderr).toBe(0);
    expect(own.stdout).not.toContain("human:kim — approved 1");
    const built = JSON.parse(ksor(root, "build", "--json").stdout);
    expect(built).toMatchObject({ ok: true, admitted: 1 });
    expect(built.notices.join("\n")).toContain("human:kim — approved 1");
    expect(ksor(root, "build").stdout.match(/human:kim — approved 1\n/g)).toHaveLength(1);
  });

  it("where git has no history yet, asks who wrote an edited text, unless it was just told", () => {
    const root = repo();
    rmSync(path.join(root, ".git"), { recursive: true, force: true });
    const asked = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(asked.stdout).toContain("add --generated-by");
    const told = ksor(root, "approve", DOC, "--by", "human:kim", "--generated-by", "human:ada");
    expect(told.status, told.stderr).toBe(0);
    expect(told.stdout).not.toContain("--generated-by");
  });

  it("says whose name it kept when the text changed and nobody said who changed it", () => {
    const root = repo();
    const first = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(first.stdout, "an unchanged text").not.toContain("--generated-by");
    git(root, "commit", "-qam", "approved");
    writeFileSync(path.join(root, DOC), read(root).replace("thirty", "sixty"));
    const kept = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(kept.status, kept.stderr).toBe(0);
    expect(kept.stdout).toContain("still says human:ada wrote it");
    expect(kept.stdout).toContain("--generated-by");
    const named = ksor(root, "approve", DOC, "--by", "human:kim", "--generated-by", "scribe/1.2.0");
    expect(named.stdout).not.toContain("still says");
  });

  it("records who wrote the text when told", () => {
    const root = repo();
    const r = ksor(root, "approve", DOC, "--by", "human:kim", "--generated-by", "scribe/1.2.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(root)).toMatch(/generated: \{ by: "scribe\/1\.2\.0", at: 20/);
  });

  // The example used to name a person only, which nudged an agent to say that
  // somebody had written what it wrote itself.
  it("asks for it when the document does not say, and shows how a tool names itself", () => {
    const root = repo({ "refunds.md": DRAFT.replace(/^generated: .*\n/m, "") });
    const r = ksor(root, "approve", DOC, "--by", "human:kim");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-stable-ungenerated");
    expect(r.stderr).toMatch(/a tool and its version \(`my-agent\/1\.0`\), or the person/);
  });

  it.each([
    ["nobody named", [DOC], "ksor-approve-unattributed"],
    ["an actor the policy does not name", [DOC, "--by", "human:eve"], "ksor-approver-unauthorised"],
    ["no document", ["--by", "human:kim"], "bad-args"],
    ["a file outside the record", ["instance.md", "--by", "human:kim"], "ksor-approve-target"],
    ["an unknown flag", [DOC, "--by", "human:kim", "--force"], "bad-args"],
  ])("refuses %s and writes nothing", (_name, args, slug) => {
    const root = repo();
    const r = ksor(root, "approve", ...args);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe(`error: ${slug}`);
    expect(read(root)).toBe(DRAFT);
  });

  it("writes none of several when one is refused", () => {
    const withdrawn = DRAFT.replace("status: draft", "status: deprecated").replace(
      "  audience: [public]\n",
      "  audience: [public]\n  deprecated: { by: human:kim, at: 2026-08-02T00:00:00Z }\n",
    );
    const root = repo({ "refunds.md": DRAFT, "old.md": withdrawn });
    const r = ksor(root, "approve", DOC, "knowledge/old.md", "--by", "human:kim");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ksor-approve-deprecated");
    expect(read(root)).toBe(DRAFT);
  });
});

describe("ksor build --json", () => {
  it("prints one object and nothing else, whether it passes or refuses", () => {
    const root = repo();
    const ok = ksor(root, "build", "--json");
    expect(ok.status).toBe(0);
    const result = JSON.parse(ok.stdout);
    const lock = JSON.parse(readFileSync(path.join(root, "build.lock.json"), "utf8"));
    expect(result.build_id).toBe(lock.build_id);
    expect(result.wrote).toEqual(["knowledge/index.md", "build.lock.json"]);

    for (const args of [["--strict"], ["--nonsense"]]) {
      const bad = ksor(root, "build", "--json", ...args);
      expect(bad.status).toBe(1);
      const refused = JSON.parse(bad.stdout);
      expect(refused.ok).toBe(false);
      expect(bad.stderr.split("\n")[0]).toBe(`error: ${refused.refusals[0].slug}`);
    }
  });
});
