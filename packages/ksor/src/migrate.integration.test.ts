/**
 * `ksor migrate` (research/okf-native.md §1.8; record spec §7 acceptance 5):
 * driven through the built CLI against the pre-profile shapes it exists to
 * convert — the frozen starter, a ranked-audience record, and the repository's
 * own fixture corpus.
 *
 * The starter is asserted WITHOUT `--approve-by` (every `approved` document
 * becomes a draft) and the workbench fixture WITH it (its supersession pointer
 * needs a `stable` successor), so both halves of the acceptance are walked.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkRecord,
  loadRecord,
  parseInstant,
  parsePolicy,
  splitFrontmatter,
} from "@panaversity/ksor-content/record";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PRE_PROFILE_STARTER } from "./__fixtures__/pre-profile-starter.js";

/**
 * The fixture is the TEMPLATE; `ksor init` stamps it before it reaches an
 * adopter, and migrate reads what the adopter has. `KSOR-STAMP-NAME` is not a
 * legal instance `name` (it is uppercase), so a migration run against an
 * unstamped template would only ever prove that migrate refuses it.
 */
const STARTER: readonly (readonly [string, string])[] = PRE_PROFILE_STARTER.map(
  ([rel, text]) =>
    [
      rel,
      text.replaceAll("KSOR-STAMP-NAME", "acme").replaceAll("KSOR-STAMP-VERSION", "0.0.30"),
    ] as const,
);

const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}

/** A record of `files`, in a repository with one commit (so `generated.at` derives). */
function repo(files: readonly (readonly [string, string])[], commit = true): string {
  const root = mkdtempSync(path.join(tmpdir(), "ksor-migrate-"));
  roots.push(root);
  for (const [rel, text] of files) write(root, rel, text);
  if (!commit) return root;
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "first");
  return root;
}

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}
function run(root: string, verb: string, ...args: string[]): Run {
  const r = spawnSync(process.execPath, [distCli, verb, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, KSOR_DRAFTS: undefined },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const read = (root: string, rel: string): string => readFileSync(path.join(root, rel), "utf8");
const fm = (root: string, rel: string): Record<string, unknown> => {
  const split = splitFrontmatter(read(root, rel), rel);
  if (!split.ok) throw new Error(`${rel}: ${split.refusal.why}`);
  return { ...split.frontmatter };
};
const body = (root: string, rel: string): string => {
  const split = splitFrontmatter(read(root, rel), rel);
  if (!split.ok) throw new Error(`${rel}: ${split.refusal.why}`);
  return split.body;
};
/** Every file under the record, so "nothing was written" is a file-set claim too. */
function tree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else out.set(path.relative(root, p).split(path.sep).join("/"), readFileSync(p, "utf8"));
    }
  };
  walk(root);
  return out;
}
const refusalsOf = (root: string): readonly string[] =>
  checkRecord(loadRecord(root), { mode: "build", ledgerBaselines: [] }).refusals.map(
    (r) => `${r.path}: ${r.slug}`,
  );

const ACTOR = "human:kim";

/** An instance already in the current format, so nothing about the record itself moves. */
const INSTANCE_2 =
  "---\nformat: 2\nname: acme\ntitle: Acme\ndescription: The acme record.\n---\n\nAnswer from the record.\n";
const POLICY = `version: "0.1"\napproval_authorities:\n  - actors: [${ACTOR}]\ntakedown_authorities:\n  actors: [${ACTOR}]\n`;

beforeAll(() => {
  expect(existsSync(distCli), `${distCli} is missing — run pnpm build first`).toBe(true);
});

describe("ksor migrate — the contract", () => {
  it("--help prints the contract and performs nothing", () => {
    const root = repo(STARTER);
    const before = tree(root);
    const r = run(root, "migrate", "--help");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("--write");
    expect(r.stdout).toContain("--approve-by");
    expect(tree(root)).toEqual(before);
  });

  it("refuses an unknown flag with bad-args and writes nothing", () => {
    const root = repo(STARTER);
    const before = tree(root);
    const r = run(root, "migrate", "--wrote");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: bad-args");
    expect(tree(root)).toEqual(before);
  });

  it("refuses outside a record with ksor-instance-missing", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ksor-migrate-empty-"));
    roots.push(root);
    const r = run(root, "migrate");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-instance-missing");
  });

  it("without --write prints a unified diff and leaves the tree byte-identical", () => {
    const root = repo(STARTER);
    const before = tree(root);
    const r = run(root, "migrate", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("--- a/instance.md");
    expect(r.stdout).toContain("+++ b/instance.md");
    expect(r.stdout).toContain("+++ b/.ksor/governance.yaml");
    expect(r.stdout).toContain("+++ b/knowledge/surfaces/overview.md");
    expect(r.stdout).toContain("--- a/knowledge/surfaces/index.md");
    expect(r.stdout).toMatch(/^\+type: Document$/m);
    expect(tree(root)).toEqual(before);
  });
});

describe("ksor migrate --write on the pre-profile starter (no --approve-by)", () => {
  let root = "";
  beforeAll(() => {
    root = repo(STARTER);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
  });

  it("produces a tree the record checker accepts", () => {
    expect(refusalsOf(root)).toEqual([]);
  });

  it("`ksor build` then succeeds and writes the lock", () => {
    const r = run(root, "build");
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(root, "build.lock.json"))).toBe(true);
  });

  it("rewrites the instance: format 2, title from the H1, description derived, toolchain moved", () => {
    const instance = fm(root, "instance.md");
    expect(instance["format"]).toBe(2);
    expect(instance["name"]).toBe("acme");
    expect(instance["title"]).toBe("KSoR");
    expect(instance["description"]).toBe(
      "This record is authoritative for what a Knowledge System of Record is, how a project climbs the governance ladder, and which surfaces the same governed knowledge is published through.",
    );
    expect(instance["toolchain"]).toEqual({
      requires: ">=0.0.30",
      scaffolded: "0.0.30",
    });
    expect(instance["ksor"]).toBeUndefined();
    // The H1 is now `title:`; the body is the MCP instructions and carries none.
    expect(body(root, "instance.md")).not.toMatch(/^# /m);
  });

  it("writes a level-0 governance policy naming the migrating actor", () => {
    const policy = read(root, ".ksor/governance.yaml");
    expect(policy).toContain('version: "0.1"');
    expect(policy).toContain(ACTOR);
    expect(existsSync(path.join(root, ".ksor/takedowns.yaml"))).toBe(false);
  });

  it("maps every concept key: type, audience, owner, sources, effective_from, generated", () => {
    const doc = fm(root, "knowledge/what-is-a-ksor.md");
    expect(doc["type"]).toBe("Document");
    expect(doc["status"]).toBe("draft");
    expect(doc["order"]).toBe(1);
    expect(doc["ksor"]).toEqual({
      audience: ["public"],
      owner: "Product",
      effective_from: "2026-08-22T00:00:00Z",
    });
    expect(doc["sources"]).toEqual([
      {
        id: "ksor-readme-what-is-a-knowledge-system-of-record",
        title: 'KSoR README, "What Is a Knowledge System of Record?"',
        resource: 'KSoR README, "What Is a Knowledge System of Record?"',
      },
    ]);
    const generated = doc["generated"] as { by: string; at: string };
    expect(generated.by).toMatch(/^ksor-migrate\/\d+\.\d+\.\d+/);
    expect(parseInstant(generated.at)).not.toBeNull();
    // The last commit touching the file, not HEAD-of-now.
    expect(generated.at).toBe(
      git(root, "log", "-1", "--format=%cI", "--", "knowledge/what-is-a-ksor.md"),
    );
    for (const key of ["visibility", "provenance", "owner", "effective", "superseded"]) {
      expect(doc[key], key).toBeUndefined();
    }
  });

  // `ksor build` has already run above, so surfaces/index.md is a GENERATED
  // index here — which is the point: migrate empties the reserved name and the
  // build fills it back in with the record's own map.
  it("moves a reserved index carrying prose into overview.md", () => {
    expect(existsSync(path.join(root, "knowledge/surfaces/overview.md"))).toBe(true);
    expect(fm(root, "knowledge/surfaces/overview.md")["title"]).toBe("Surfaces");
    expect(body(root, "knowledge/surfaces/overview.md")).toContain("Why they cannot drift");
    // `ksor build` regenerates surfaces/index.md, and it is a generated index now.
    expect(read(root, "knowledge/surfaces/index.md")).toMatch(/^# Surfaces\n\n\* \[/);
  });

  it("marks the summary companion and leaves the other companions alone", () => {
    expect(fm(root, "knowledge/what-is-a-ksor.summary.md")).toEqual({ type: "Summary" });
    // A flashcards deck is invisible to OKF and to migrate alike: byte-identical.
    expect(read(root, "knowledge/what-is-a-ksor.flashcards.yaml")).toBe(
      STARTER.find(([p]) => p.endsWith(".flashcards.yaml"))![1],
    );
  });

  it("is idempotent — a second run has nothing to say", () => {
    const before = tree(root);
    const r = run(root, "migrate", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("nothing to migrate");
    expect(tree(root)).toEqual(before);
  });
});

describe("ksor migrate --approve-by", () => {
  it("makes every previously-approved document stable with that approval, and leaves drafts drafts", () => {
    const root = repo(STARTER);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", "human:cfo");
    expect(r.status, r.stderr).toBe(0);
    const approved = fm(root, "knowledge/what-is-a-ksor.md");
    expect(approved["status"]).toBe("stable");
    const approval = (approved["ksor"] as Record<string, unknown>)["approval"] as {
      by: string;
      at: string;
    };
    expect(approval.by).toBe("human:cfo");
    const generated = approved["generated"] as { at: string };
    expect(parseInstant(generated.at)!).toBeLessThanOrEqual(parseInstant(approval.at)!);
    expect(fm(root, "knowledge/governance-ladder.md")["status"]).toBe("draft");
    expect(refusalsOf(root)).toEqual([]);
  });
});

describe("ksor migrate — the ranked audience model expands upward", () => {
  const INSTANCE = [
    "instance.md",
    [
      "---",
      "format: 1",
      "name: acme",
      "audiences: [public, internal, board]",
      "default_visibility: internal",
      "---",
      "",
      "# Acme",
      "",
      "Acme's governed knowledge. It covers nothing else.",
      "",
    ].join("\n"),
  ] as const;
  const doc = (name: string, keys: string): readonly [string, string] =>
    [
      `knowledge/${name}.md`,
      `---\ntitle: ${name}\ndescription: About ${name}.\nstatus: draft\n${keys}---\n\nBody.\n`,
    ] as const;

  it("expands a tier to every tier at or above it, and defaults an absent one", () => {
    const root = repo([
      INSTANCE,
      doc("mid", "visibility: internal\n"),
      doc("open", "visibility: public\n"),
      doc("bare", ""),
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const audience = (rel: string): unknown =>
      (fm(root, rel)["ksor"] as Record<string, unknown>)["audience"];
    expect(audience("knowledge/mid.md")).toEqual(["internal", "board"]);
    expect(audience("knowledge/open.md")).toEqual(["public", "internal", "board"]);
    expect(audience("knowledge/bare.md")).toEqual(["internal", "board"]);
    const policy = read(root, ".ksor/governance.yaml");
    expect(policy).toContain("internal:");
    expect(policy).toContain("board:");
    expect(policy).not.toContain("public:");
    expect(refusalsOf(root)).toEqual([]);
  });

  it("defaults to [public] when the record declares no model", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      doc("bare", ""),
    ]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect((fm(root, "knowledge/bare.md")["ksor"] as Record<string, unknown>)["audience"]).toEqual([
      "public",
    ]);
  });
});

describe("ksor migrate — lifecycle mappings", () => {
  const instance = [
    "instance.md",
    "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n",
  ] as const;

  it("review becomes draft", () => {
    const root = repo([
      instance,
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: review\n---\n\nBody.\n"],
    ]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(fm(root, "knowledge/a.md")["status"]).toBe("draft");
  });

  it("superseded becomes deprecated with a resolved pointer and an attributed deprecation", () => {
    const root = repo([
      instance,
      [
        "knowledge/new.md",
        "---\ntitle: New\ndescription: The current one.\nstatus: approved\n---\n\nBody.\n",
      ],
      [
        "knowledge/old.md",
        "---\ntitle: Old\ndescription: The former one.\nstatus: superseded\nsuperseded_by: ./new.md\n---\n\nBody.\n",
      ],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", "human:cfo");
    expect(r.status, r.stderr).toBe(0);
    const old = fm(root, "knowledge/old.md");
    expect(old["status"]).toBe("deprecated");
    const ksor = old["ksor"] as Record<string, unknown>;
    expect(ksor["superseded_by"]).toBe("new");
    expect((ksor["deprecated"] as { by: string }).by).toBe(ACTOR);
    expect(old["superseded_by"]).toBeUndefined();
    expect(refusalsOf(root)).toEqual([]);
  });
});

describe("ksor migrate — what it refuses to invent", () => {
  const instance = [
    "instance.md",
    "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n",
  ] as const;

  it("refuses a document with no description by name, and writes nothing", () => {
    const root = repo([
      instance,
      ["knowledge/a.md", "---\ntitle: A\nstatus: draft\n---\n\nBody.\n"],
    ]);
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("knowledge/a.md");
    expect(r.stderr).toContain("description");
    expect(tree(root)).toEqual(before);
  });

  it("refuses a document whose title it cannot derive", () => {
    const root = repo([
      instance,
      ["knowledge/a.md", "---\nstatus: draft\ndescription: A doc.\n---\n\nBody with no heading.\n"],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("title");
  });

  it("derives a missing title from the body's H1", () => {
    const root = repo([
      instance,
      [
        "knowledge/a.md",
        "---\nstatus: draft\ndescription: A doc.\n---\n\n# The heading\n\nBody.\n",
      ],
    ]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(fm(root, "knowledge/a.md")["title"]).toBe("The heading");
  });

  it("refuses `generated.at` outside a repository, and accepts --generated-at there", () => {
    const files = [
      instance,
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    ] as const;
    const bare = repo(files, false);
    const r = run(bare, "migrate", "--write", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("--generated-at");

    const other = repo(files, false);
    const ok = run(
      other,
      "migrate",
      "--write",
      "--actor",
      ACTOR,
      "--generated-at",
      "2026-01-01T00:00:00Z",
    );
    expect(ok.status, ok.stderr).toBe(0);
    expect((fm(other, "knowledge/a.md")["generated"] as { at: string }).at).toBe(
      "2026-01-01T00:00:00Z",
    );
  });

  it("refuses without --actor when it would have to mint a policy", () => {
    const root = repo([
      instance,
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    ]);
    const r = run(root, "migrate", "--write");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: bad-args");
    expect(r.stderr).toContain("--actor");
  });

  /**
   * The two files this migration writes into `.ksor/` ARE the record, and
   * every scaffold ever emitted ignores that directory wholesale — so
   * `git add -A` staged neither, the migration committed green locally, and
   * the clone CI built from refused `ksor-policy-missing`. A directory
   * pattern cannot be negated, so the bare line is replaced.
   */
  it("un-ignores the policy and the ledger, and `ksor build` refuses while they are ignored", () => {
    const files = [
      instance,
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
      [
        ".gitignore",
        "# scratch space for ksor verbs — everything transient lives under one roof\n.ksor/\n\nnode_modules/\n",
      ],
    ] as const;
    const root = repo(files);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const after = read(root, ".gitignore");
    expect(after).toContain(".ksor/*");
    expect(after).toContain("!.ksor/governance.yaml");
    // The phone book too: ignored, it is invisible to a clone while still
    // changing what the local site publishes, and it is hashed into `build_id`
    // — so the two would disagree about the approver printed on every page.
    expect(after).toContain("!.ksor/people.yaml");
    expect(after).toContain("!.ksor/takedowns.yaml");
    expect(after).not.toContain("everything transient lives under one roof");
    expect(after).toContain("node_modules/");
    // The file is really tracked now — the claim is git's, not the text's.
    expect(
      spawnSync("git", ["check-ignore", "--", ".ksor/governance.yaml"], { cwd: root }).status,
    ).toBe(1);
    expect(run(root, "build").status).toBe(0);

    // And a record whose .gitignore was left alone is refused BY NAME rather
    // than building green here and failing in a clone. The refusal is about a
    // file that IS there: an ignored path a record does not have is not its
    // problem, so a level-0 record that never wanted a ledger still builds.
    const stale = repo(files);
    write(stale, ".ksor/governance.yaml", read(root, ".ksor/governance.yaml"));
    const refused = run(stale, "build");
    expect(refused.stderr.split("\n")[0]).toBe("error: ksor-governance-ignored");
    expect(refused.stderr).toContain(".gitignore");
    expect(refused.stderr).not.toContain("takedowns.yaml —");
  });

  // `ksor build` refused the ignored file and named `ksor migrate` as the way to
  // fix it, which answered "nothing to migrate" (an owner on 0.0.41, 2026-12-23).
  it.each([
    ["as 0.0.41 wrote it", "\n"],
    ["on a Windows checkout", "\r\n"],
  ])("un-ignores the people file in a .gitignore that has the others, %s", (_what, eol) => {
    const before = ["out/", ".ksor/*", "!.ksor/governance.yaml", "!.ksor/takedowns.yaml", "dist/"];
    const root = repo([
      ["instance.md", INSTANCE_2],
      [".ksor/governance.yaml", POLICY],
      [".gitignore", `${before.join(eol)}${eol}`],
      [".ksor/people.yaml", 'version: "0.1"\npeople: {}\n'],
    ]);
    const r = run(root, "migrate", "--write");
    expect(r.status, r.stderr).toBe(0);
    expect(read(root, ".gitignore")).toBe(
      `${[...before.slice(0, 4), "!.ksor/people.yaml", "dist/"].join(eol)}${eol}`,
    );
    const ignored = spawnSync("git", ["check-ignore", "--no-index", "--", ".ksor/people.yaml"], {
      cwd: root,
    });
    expect(ignored.status).toBe(1);
    expect(run(root, "migrate").stdout).toContain("nothing to migrate");
  });

  /**
   * The published runbook is `ksor migrate --write --actor human:<you>` then
   * `ksor build`, and on the commonest pre-profile shape — a withdrawn
   * document pointing at the approved one that replaced it — it ended RED:
   * `approved` becomes `draft` without `--approve-by`, and the checker then
   * strands the pointer. Migrate refuses that up front now, naming the flag.
   */
  it("refuses to demote a successor another document points at", () => {
    const files = [
      instance,
      [
        "knowledge/new.md",
        "---\ntitle: New\ndescription: The current policy.\nstatus: approved\n---\n\nBody.\n",
      ],
      [
        "knowledge/old.md",
        "---\ntitle: Old\ndescription: The 2019 policy.\nstatus: superseded\nsuperseded_by: ./new.md\n---\n\nBody.\n",
      ],
    ] as const;
    const root = repo(files);
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("--approve-by");
    expect(r.stderr).toContain("knowledge/old.md");
    expect(tree(root)).toEqual(before);

    // The same tree WITH the flag migrates and then builds green — the whole
    // point of naming it in the refusal.
    const other = repo(files);
    const ok = run(other, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(ok.status, ok.stderr).toBe(0);
    const built = run(other, "build");
    expect(built.status, built.stderr).toBe(0);
  });

  /**
   * The FIRST line of the published upgrade path is bare `ksor migrate` —
   * "prints the diff, writes nothing". It exited 1 on every pre-profile
   * record, because a pre-profile record by definition has no policy and the
   * `--actor` precondition never consulted `--write`. A dry run needs an actor
   * to APPLY the migration, not to SHOW it.
   */
  it("shows the diff without --actor, naming the placeholder it would replace", () => {
    const root = repo([
      instance,
      [
        "knowledge/a.md",
        "---\ntitle: A\ndescription: A doc.\nstatus: superseded\nsuperseded_by: ./b.md\n---\n\nBody.\n",
      ],
      ["knowledge/b.md", "---\ntitle: B\ndescription: B doc.\nstatus: draft\n---\n\nBody.\n"],
    ]);
    const before = tree(root);
    const r = run(root, "migrate");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("+++ b/.ksor/governance.yaml");
    // The placeholder is visible in the diff, not silently filled in, and the
    // closing line says what to re-run with.
    expect(r.stdout).toContain("human:<you>");
    expect(r.stdout).toContain("--actor human:<id>");
    expect(tree(root)).toEqual(before);
  });

  it("does not ask for --actor when nothing in the diff names one", () => {
    const root = repo([
      ["instance.md", INSTANCE_2],
      [".ksor/governance.yaml", POLICY],
      [".gitignore", ".ksor/\n"],
    ]);
    const r = run(root, "migrate");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("+++ b/.gitignore");
    expect(r.stdout).toContain("Re-run with --write to apply.");
    expect(r.stdout).not.toContain("--actor");
  });

  /**
   * The three LEGACY_KEYS migrate never handled. `sor_id` is refused because
   * dropping it changes the document's stable_id from the sor_id value to its
   * path, which silently breaks every denylist row and citation keyed on the
   * old one; `id`/`name` are deleted. Leaving them produced a tree the checker
   * refuses AND an infinite fix-loop, because `hasProfileShape` stays false
   * while any legacy key is present and each pass re-minted `ksor.approval.at`
   * — a governance instant moving on every run.
   */
  it("refuses sor_id by name and writes nothing", () => {
    const root = repo([
      instance,
      [
        "knowledge/a.md",
        "---\ntitle: A\ndescription: A doc.\nstatus: draft\nsor_id: legacy-a\n---\n\nBody.\n",
      ],
    ]);
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("legacy-a");
    expect(tree(root)).toEqual(before);
  });

  it("drops id and name, leaves a green record, and a second run reports nothing to migrate", () => {
    const root = repo([
      instance,
      [
        "knowledge/a.md",
        "---\nid: a\nname: a\ntitle: A\ndescription: A doc.\nstatus: approved\n---\n\nBody.\n",
      ],
    ]);
    const first = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(first.status, first.stderr).toBe(0);
    const written = read(root, "knowledge/a.md");
    expect(written).not.toContain("\nid:");
    expect(written).not.toContain("\nname:");
    expect(refusalsOf(root)).toEqual([]);

    const second = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(second.status, second.stderr).toBe(0);
    // The approval instant is a governance act: a second pass must not move it.
    expect(read(root, "knowledge/a.md")).toBe(written);
  });

  it("refuses a malformed --attribute", () => {
    const root = repo([instance]);
    const r = run(root, "migrate", "--attribute", "knowledge/x");
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: bad-args");
  });
});

/**
 * `index.md` and `README.md` in ONE directory both map to `overview.md`, and
 * README-beside-index is an ordinary repository layout — exactly the
 * population migrate exists to convert.
 *
 * The collision guard asked only whether `overview.md` was already on DISK,
 * never whether this run had already claimed it, so both were emptied, both
 * writes went to one path, and the second won: one document's prose deleted,
 * exit 0, nothing printed. Reproduced live before this test was written
 * (2026-08-25) — the dry run showed `+++ b/knowledge/hr/overview.md` twice
 * with different bodies, and `--write` left only the second.
 *
 * Refusing is the only correct answer: migrate never authors knowledge, and
 * choosing which of two documents governs a directory is an authoring
 * decision (record spec §7).
 */
/**
 * Decision 21 again, at the argument seam. `--actor` guarded only against
 * being ABSENT, so any string that was merely wrong went straight into the
 * Governance Policy: `--actor ""` — a CI variable that never got set — wrote
 * `actors: []`, a policy authorising NOBODY, exit 0; and one actor containing
 * a comma became TWO authorities in the emitted YAML, granting approval
 * authority to an identity the operator never named. Both reproduced live
 * (2026-08-25). The validator that rejects them already existed; it was not
 * applied here.
 */
describe("ksor migrate — the actor is validated, not merely present", () => {
  const record = (): string =>
    repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      [
        "knowledge/policy.md",
        "---\ntitle: Policy\ndescription: One sentence.\nstatus: approved\n---\n\nBody.\n",
      ],
    ]);

  it.each([
    ["an empty actor", "", "authorising nobody"],
    [
      "two actors in one string",
      "human:jane, human:john",
      "granting authority to a second identity",
    ],
    ["a bare handle", "jane", "with no kind"],
    ["a team, which is not an individual", "team:people-ops", "which names no person"],
    // `isIndividualActor` matches `^(human|process|team):(\\S+)$`, and `\\S+`
    // admits every one of these. They reached `renderPolicy`, which interpolated
    // them RAW into `actors: [...]` — a YAML flow sequence — so the string could
    // close the sequence, split into two authorities, comment the rest of the
    // line out, or open a quote the parser never sees closed.
    ["a bracket that closes the flow sequence", "human:a]", "structure"],
    ["a comma with no space", "human:a,b", "two authorities"],
    ["a comment marker", "human:a#c", "structure"],
    ["quotes", 'human:"a"', "structure"],
    ["a newline", "human:a\nb", "structure"],
    ["10 kB of id", `human:${"a".repeat(10240)}`, "not an identity"],
  ])("refuses %s, before writing anything", (_label, value) => {
    const root = record();
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", value);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("--actor");
    expect(tree(root), "migrate wrote despite refusing the actor").toEqual(before);
  });

  it("refuses the same forms on --approve-by", () => {
    const root = record();
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", "");
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("--approve-by");
  });

  it("still accepts a well-formed one", () => {
    const root = record();
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
  });

  /**
   * Defence in depth behind the argument guard: whatever reaches the renderer,
   * the file it produces is a policy this record's OWN reader accepts, with the
   * authorities it was given and no others. Hand-interpolation could not promise
   * that — `actors: [${a.join(", ")}]` is only YAML when nothing in `a` is an
   * indicator.
   */
  it("writes a policy `parsePolicy` reads back, naming exactly the actors it was given", () => {
    const root = record();
    expect(
      run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", "human:j.smith").status,
    ).toBe(0);
    const parsed = parsePolicy(read(root, ".ksor/governance.yaml"), ".ksor/governance.yaml");
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.policy.takedownActors).toEqual([ACTOR]);
    expect(parsed.policy.approvalRules.flatMap((r) => [...r.actors]).sort()).toEqual([
      "human:j.smith",
      ACTOR,
    ]);
  });
});

/**
 * The instance's H1 was the display title of a format-1 record, and `title:`
 * is the display title of a format-2 one. Migrate stripped the H1
 * UNCONDITIONALLY and preferred `title:` — so a record carrying both, saying
 * two different things, had one of them silently deleted and the OTHER one
 * silently promoted to the name every page, `llms.txt` and the MCP discovery
 * document leads with. Migrate never authors knowledge, and deleting a heading
 * an author wrote is not a smaller act than writing one.
 */
describe("ksor migrate — the instance H1 against a declared title", () => {
  const instance = (frontmatter: string, heading: string): readonly [string, string] => [
    "instance.md",
    `---\nformat: 1\nname: acme\n${frontmatter}---\n\n# ${heading}\n\nOne sentence of scope.\n`,
  ];
  const concept = [
    "knowledge/a.md",
    "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n",
  ] as const;

  it("refuses when the two disagree, names both, and writes nothing", () => {
    const root = repo([instance("title: The Handbook\n", "Acme HR"), concept]);
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("ksor-migrate-underivable");
    expect(r.stderr).toContain("The Handbook");
    expect(r.stderr).toContain("Acme HR");
    expect(tree(root), "migrate wrote despite refusing the instance").toEqual(before);
  });

  it("strips a heading that merely repeats the declared title", () => {
    const root = repo([instance("title: Acme HR\n", "Acme HR"), concept]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(fm(root, "instance.md")["title"]).toBe("Acme HR");
    expect(body(root, "instance.md")).not.toMatch(/^# /m);
  });

  it("still promotes the H1 when the frontmatter declares no title", () => {
    const root = repo([instance("", "Acme HR"), concept]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(fm(root, "instance.md")["title"]).toBe("Acme HR");
    expect(body(root, "instance.md")).not.toMatch(/^# /m);
  });
});

/**
 * Decision 24: a summary companion inherits its parent's audience, status and
 * takedown entirely, so any frontmatter key but `type: Summary` claims
 * governance a non-node cannot carry — and the record checker refuses that as a
 * CLASS (`ksor-attachment-frontmatter`). Migrate treated those keys as STALE
 * and replaced the whole block, so `visibility: internal` on a summary was
 * deleted, exit 0, nothing printed: a refusal turned into a silent rewrite of
 * an author's governance.
 */
describe("ksor migrate — a summary companion's frontmatter", () => {
  const files = (summary: string): readonly (readonly [string, string])[] => [
    [
      "instance.md",
      "---\nformat: 1\nname: acme\naudiences: [public, internal]\n---\n\n# Acme\n\nOne sentence of scope.\n",
    ],
    ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    ["knowledge/a.summary.md", summary],
  ];

  it("refuses a summary carrying governance, names the keys, and writes nothing", () => {
    const root = repo(
      files("---\nvisibility: internal\nowner: Legal\n---\n\nThe short version.\n"),
    );
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("ksor-attachment-frontmatter");
    expect(r.stderr).toContain("visibility");
    expect(r.stderr).toContain("owner");
    expect(tree(root), "migrate rewrote a summary it had refused").toEqual(before);
  });

  it("still marks a bare summary, which declares nothing to destroy", () => {
    const root = repo(files("The short version.\n"));
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(fm(root, "knowledge/a.summary.md")).toEqual({ type: "Summary" });
    expect(body(root, "knowledge/a.summary.md")).toContain("The short version.");
  });
});

/**
 * `description:` seeds `llms.txt` and the MCP discovery document, and migrate
 * derives it from the instance's first prose paragraph. `firstSentence` skipped
 * headings and lists but not FENCED CODE, so a record whose body opens with a
 * quickstart block published a line of shell as the sentence saying what the
 * record is — to every agent that reads the discovery document.
 */
describe("ksor migrate — the derived description skips fenced code", () => {
  it.each([["```"], ["~~~"]])("%s-fenced", (fence) => {
    const root = repo([
      [
        "instance.md",
        `---\nformat: 1\nname: acme\n---\n\n# Acme\n\n${fence}sh\npnpm install. Then run it.\n${fence}\n\nThe record of how Acme runs payroll. Everything else is elsewhere.\n`,
      ],
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(fm(root, "instance.md")["description"]).toBe("The record of how Acme runs payroll.");
  });
});

/**
 * The leak: ONE stray legacy key on an already-profiled document makes
 * `hasProfileShape` false, and the checker's printed remedy for that is "run
 * `ksor migrate`". Migrate then rebuilt the whole `ksor:` block from scratch
 * from the pre-profile keys — so a declared `ksor.audience: [internal]` became
 * `[public]` (no `visibility:`, so `expandTier` fell to the record default),
 * `ksor.approval` was deleted, and `generated` was overwritten with
 * `ksor-migrate/<version>` at now. Exit 0, one `rewrote` line, and `pnpm check`
 * afterwards said the record was well-formed.
 *
 * Critical rule 1 and decision 18's audience leak, reached by obeying the tool.
 */
describe("ksor migrate — an existing ksor: block is governance, not scratch", () => {
  const profiled = (extra: string): readonly (readonly [string, string])[] => [
    [
      "instance.md",
      "---\nformat: 1\nname: acme\naudiences: [public, internal]\n---\n\n# Acme\n\nOne sentence of scope.\n",
    ],
    [
      "knowledge/pay.md",
      "---\ntype: Document\ntitle: Pay\ndescription: How pay works.\nstatus: stable\n" +
        "generated: { by: human:kim, at: 2026-08-01T00:00:00Z }\n" +
        "ksor: { audience: [internal], approval: { by: human:ciso, at: 2026-08-02T00:00:00Z } }\n" +
        `${extra}---\n\nBody.\n`,
    ],
  ];

  it("keeps the declared audience, the approval and the generated stamp", () => {
    const root = repo(profiled("owner: policy-team\n"));
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(0);
    const doc = fm(root, "knowledge/pay.md");
    const ksor = doc["ksor"] as Record<string, unknown>;
    expect(ksor["audience"], "a restricted document was widened to public").toEqual(["internal"]);
    expect(ksor["approval"], "the approval an authorised actor gave was deleted").toEqual({
      by: "human:ciso",
      at: "2026-08-02T00:00:00Z",
    });
    expect(doc["generated"], "migrate claimed it generated content it reformatted").toEqual({
      by: "human:kim",
      at: "2026-08-01T00:00:00Z",
    });
    // The stray legacy key is what it was asked to move, and it moved.
    expect(ksor["owner"]).toBe("policy-team");
  });

  it("refuses when visibility: and an existing ksor.audience name different readers", () => {
    const root = repo(profiled("visibility: public\n"));
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("ksor-migrate-underivable");
    expect(r.stderr).toContain("internal");
    expect(tree(root), "migrate wrote despite refusing").toEqual(before);
  });
});

describe("ksor migrate — two reserved names in one directory", () => {
  const collision = (): string =>
    repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      [
        "knowledge/hr/index.md",
        "---\ntitle: HR\ndescription: The HR section.\nstatus: approved\n---\n\nThe leave-carryover exception, written down nowhere else.\n",
      ],
      [
        "knowledge/hr/README.md",
        "---\ntitle: HR readme\ndescription: How the handbook is maintained.\nstatus: approved\n---\n\nSeparate prose that also exists.\n",
      ],
    ]);

  it("refuses, names both files, and writes nothing", () => {
    const root = collision();
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("ksor-migrate-underivable");
    const said = `${r.stdout}${r.stderr}`;
    expect(said).toContain("knowledge/hr/README.md");
    expect(said).toContain("knowledge/hr/index.md");
    expect(tree(root), "migrate wrote to a record it had refused").toEqual(before);
  });

  it("writes the replacement BEFORE deleting the original it replaces", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      [
        "knowledge/hr/index.md",
        "---\ntitle: HR\ndescription: The HR section.\nstatus: approved\n---\n\nProse that exists nowhere else.\n",
      ],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const wrote = r.stdout.indexOf("knowledge/hr/overview.md");
    const deleted = r.stdout.indexOf("deleted knowledge/hr/index.md");
    expect(wrote, `stdout:\n${r.stdout}`).toBeGreaterThan(-1);
    expect(deleted, `stdout:\n${r.stdout}`).toBeGreaterThan(-1);
    // Interrupted between the two, the prose must already exist somewhere.
    expect(wrote, "the delete was applied before its replacement was written").toBeLessThan(
      deleted,
    );
  });

  it("does not refuse when the index is a generated one, which carries no prose", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      ["knowledge/hr/index.md", "# HR\n\n* [HR readme](README.md)\n"],
      [
        "knowledge/hr/README.md",
        "---\ntitle: HR readme\ndescription: How the handbook is maintained.\nstatus: approved\n---\n\nSeparate prose that also exists.\n",
      ],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(0);
    expect(body(root, "knowledge/hr/overview.md")).toContain("Separate prose that also exists");
  });
});

describe("ksor migrate — the takedown ledger is never regenerated", () => {
  const instance = [
    "instance.md",
    "---\nformat: 1\nname: acme\ndatabase:\n  dsn_env: KSOR_WALK_DSN\n---\n\n# Acme\n\nOne sentence of scope.\n",
  ] as const;
  const concept = [
    "knowledge/a.md",
    "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n",
  ] as const;

  // Reading the denylist is how a pre-profile record's takedowns survive; a
  // record that declares a database whose DSN is absent is refused rather than
  // migrated without them.
  it("refuses a declared database it cannot read, naming the variable", () => {
    const root = repo([instance, concept]);
    const r = run(root, "migrate", "--actor", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr.split("\n")[0]).toBe("error: ksor-migrate-underivable");
    expect(r.stderr).toContain("KSOR_WALK_DSN");
  });

  it("does not need the database for a record already in the current format", () => {
    const root = repo([
      [
        "instance.md",
        instance[1].replace("format: 1", "format: 2\ntitle: Acme\ndescription: Scope."),
      ],
      [concept[0], concept[1].replace("---\n\nBody", "ksor:\n  audience: [public]\n---\n\nBody")],
    ]);
    const r = run(root, "migrate", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("KSOR_WALK_DSN");
    expect(r.stderr).toContain("ksor-takedown-unledgered");
  });

  /**
   * With a ledger already in the record, an unreadable database is a NOTE, not
   * a refusal: the denials are in the file, so nothing is republished, and the
   * commonest run in that state is an offline `--write-site`. What it must
   * never do is regenerate the file — `ksor takedown` may have appended to it,
   * and an append-only ledger cannot lose an entry.
   */
  it("never regenerates an existing ledger, and says why it did not read the database", () => {
    const root = repo([instance, concept, [".ksor/takedowns.yaml", "[]\n"]]);
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(read(root, ".ksor/takedowns.yaml")).toBe(before.get(".ksor/takedowns.yaml"));
    // Naming the variable and the consequence: the state this leaves is exactly
    // the one `ksor ingest` refuses, and the operator is the only one who can
    // export it.
    expect(r.stderr).toContain("KSOR_WALK_DSN");
    expect(r.stderr).toContain("ksor-takedown-unledgered");
  });
});

describe("ksor migrate --write-site", () => {
  it("offers the byte-copied rule modules as a diff, and copies them under --write", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
      ["system/site/lib/audience-rule.ts", "// an old copy\n"],
    ]);
    const shown = run(root, "migrate", "--actor", ACTOR, "--write-site");
    expect(shown.status, shown.stderr).toBe(0);
    expect(shown.stdout).toContain("+++ b/system/site/lib/audience-rule.ts");
    expect(read(root, "system/site/lib/audience-rule.ts")).toBe("// an old copy\n");

    const applied = run(root, "migrate", "--write", "--actor", ACTOR, "--write-site");
    expect(applied.status, applied.stderr).toBe(0);
    const canonical = readFileSync(
      path.join(repoRoot, "packages/ksor/templates/scaffold/system/site/lib/audience-rule.ts"),
      "utf8",
    );
    expect(read(root, "system/site/lib/audience-rule.ts")).toBe(canonical);
  });

  /**
   * `--write-site` offered `*-rule.ts` and nothing else, so every other
   * adopter-owned site file this release changed — the copied record modules,
   * `source.config.ts`, the staging library — stayed at the pre-profile
   * version and a correctly migrated record could not be built at all.
   */
  it("offers the WHOLE site, stamped the way init stamps it", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
      ["system/site/lib/audience-rule.ts", "// an old copy\n"],
      ["system/site/source.config.ts", "// an old config\n"],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--write-site");
    expect(r.status, r.stderr).toBe(0);
    const template = path.join(repoRoot, "packages/ksor/templates/scaffold/system/site");
    for (const rel of [
      "source.config.ts",
      "record/check.ts",
      "record/profile.ts",
      "lib/source.ts",
    ]) {
      expect(read(root, `system/site/${rel}`), rel).toBe(
        readFileSync(path.join(template, rel), "utf8"),
      );
    }
    // The stamped file is stamped, not shipped with its placeholder.
    const version = read(root, "system/site/lib/rules-version.ts");
    expect(version).not.toContain("KSOR-STAMP-VERSION");
  });

  /**
   * The site's package.json is a register with TWO authors, so it is merged
   * rather than reissued.
   *
   * Byte-copying it deleted whatever the adopter had added — walked live on a
   * scaffold carrying one extra dependency, which the upgrade removed inside
   * the same hunk that carried a security pin, so the site stopped building on
   * the release meant to fix it. The diff shows the removal, but a line an
   * adopter has to spot inside a whole-site diff is not a line they chose.
   */
  it("merges the site manifest: ksor's pins win, the adopter's own entries stay", () => {
    const template = JSON.parse(
      readFileSync(
        path.join(repoRoot, "packages/ksor/templates/scaffold/system/site/package.json"),
        "utf8",
      ),
    ) as { dependencies: Record<string, string>; scripts: Record<string, string> };

    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
      [
        "system/site/package.json",
        `${JSON.stringify(
          {
            name: "site",
            private: true,
            type: "module",
            scripts: { build: "next build", dev: "next dev", "check:css": "stylelint ." },
            dependencies: { next: "16.0.0", "date-fns": "4.1.0", "rehype-katex": "7.0.1" },
            // Not the version ksor pinned, so it is the adopter's.
            devDependencies: { "@types/katex": "0.16.7" },
          },
          null,
          2,
        )}\n`,
      ],
    ]);

    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--write-site");
    expect(r.status, r.stderr).toBe(0);
    const after = JSON.parse(read(root, "system/site/package.json")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };

    expect(after.dependencies, "a package ksor retired goes").not.toHaveProperty("rehype-katex");
    expect(after.devDependencies["@types/katex"], "one they changed stays").toBe("0.16.7");
    expect(after.dependencies["next"], "ksor owns the pin it ships").toBe(
      template.dependencies["next"],
    );
    expect(after.dependencies["date-fns"], "the adopter's own dependency survives").toBe("4.1.0");
    expect(after.dependencies["fumadocs-core"], "a pin they were missing is added").toBe(
      template.dependencies["fumadocs-core"],
    );
    expect(after.scripts["build"], "ksor owns the build script it ships").toBe(
      template.scripts["build"],
    );
    expect(after.scripts["check:css"], "the adopter's own script survives").toBe("stylelint .");
  });

  // An update, never a creation: a record with no site of its own does not
  // want one conjured into it by a migration.
  it("offers nothing to a record that has no site", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--write-site");
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(root, "system"))).toBe(false);
  });
});

/**
 * The two adopter-owned files the migration itself breaks, and which no flag
 * gates: the emitted checker (its own skill says a ksor upgrade replaces it,
 * and nothing did, so a migrated record was refused by the adopter's `check`
 * script and by their shipped CI with fixes that undo the migration) and the
 * root `build` script, which called a `ksor takedown` flag this release
 * removed and died on `error: bad-args`.
 */
describe("ksor migrate — the adopter's own gate", () => {
  const files = [
    ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
    ["knowledge/a.md", "---\ntitle: A\ndescription: A doc.\nstatus: draft\n---\n\nBody.\n"],
    [".agents/skills/format-checker/check.mjs", "// the pre-profile checker\n"],
    [".claude/skills/format-checker/check.mjs", "// the pre-profile checker\n"],
    ["AGENTS.md", "# Acme\n\nThe contract.\n"],
    ["CLAUDE.md", "@AGENTS.md\n"],
    [
      "package.json",
      JSON.stringify(
        {
          name: "acme",
          scripts: {
            dev: "pnpm -C system/site dev",
            build: "pnpm export-denylist && pnpm -C system/site build",
            "export-denylist": "ksor takedown --instance instance.md --export .ksor-denylist.json",
            // The two an 0.0.40 record actually shipped. `refresh` had no
            // `ksor build` because there was no lock gate to satisfy; there is
            // now, so migrate has to add one or the upgrade leaves the
            // adopter's own gate red.
            refresh: "pnpm ingest && pnpm gc",
            ingest: "ksor ingest --instance instance.md --knowledge knowledge --flip",
            check: "node .agents/skills/format-checker/check.mjs",
          },
        },
        null,
        2,
      ) + "\n",
    ],
  ] as const;

  it("rewrites both copies of the emitted checker, with no flag", () => {
    const root = repo(files);
    const shown = run(root, "migrate", "--actor", ACTOR);
    expect(shown.status, shown.stderr).toBe(0);
    // A 1,400-line bundle is summarised, not diffed line by line.
    expect(shown.stdout).toContain("@@ generated @@");

    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const canonical = readFileSync(
      path.join(
        repoRoot,
        "packages/ksor/templates/scaffold/.agents/skills/format-checker/check.mjs",
      ),
      "utf8",
    );
    for (const tree of [".agents", ".claude"]) {
      expect(read(root, `${tree}/skills/format-checker/check.mjs`), tree).toBe(canonical);
    }
    // And the record it just wrote passes that checker — the whole point.
    // (`ksor build` writes the indexes the checker refuses to author.)
    expect(run(root, "build").status).toBe(0);
    const check = spawnSync(
      process.execPath,
      [path.join(root, ".agents/skills/format-checker/check.mjs")],
      { cwd: root, encoding: "utf8" },
    );
    expect(check.status, check.stderr).toBe(0);
  });

  // An npm project made a minute earlier was offered `pnpm check` in place of
  // the `npm run check` its own scaffold had written.
  it.each(["pnpm/11.0.0", "npm/11.0.0"])("has nothing to offer a new project (%s)", (agent) => {
    const parent = mkdtempSync(path.join(tmpdir(), "ksor-migrate-new-"));
    roots.push(parent);
    const made = spawnSync(process.execPath, [distCli, "init", "acme"], {
      cwd: parent,
      encoding: "utf8",
      env: { ...process.env, npm_config_user_agent: agent },
    });
    expect(made.status, made.stderr).toBe(0);
    const r = spawnSync(process.execPath, [distCli, "migrate", "--actor", ACTOR], {
      cwd: path.join(parent, "acme"),
      encoding: "utf8",
      // The scaffold names this variable, and the database behind it is not this project's.
      env: { ...process.env, KSOR_DB_URL: undefined },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/^(---|\+\+\+) /m);
    expect(r.stdout).toContain("nothing to migrate");
  });

  it("drops the export-denylist script and the build step that called it", () => {
    const root = repo(files);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const manifest = JSON.parse(read(root, "package.json")) as {
      scripts: Record<string, string>;
    };
    expect(manifest.scripts["export-denylist"]).toBeUndefined();
    expect(manifest.scripts["build"]).toBe("ksor build && pnpm -C system/site build");
    // Everything else is left exactly as the adopter had it.
    expect(manifest.scripts["dev"]).toBe("pnpm -C system/site dev");
  });

  it("gives refresh the build it now needs, and does not touch the ingest script itself", () => {
    const root = repo(files);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const manifest = JSON.parse(read(root, "package.json")) as {
      scripts: Record<string, string>;
    };
    // Without this, the first `pnpm refresh` after a successful upgrade
    // refuses `ksor-lock-stale` — the scaffold's own `refresh` gained
    // `ksor build &&` on this branch and migrate did not follow it across.
    expect(
      manifest.scripts["refresh"],
      "a migrated record's refresh must build before it ingests",
    ).toBe("ksor build && pnpm ingest && pnpm gc");
    // Matched by the script it CALLS, so the ingest script itself — which
    // runs `ksor ingest` directly — keeps its shape and only loses the flag.
    expect(manifest.scripts["ingest"]).toBe("ksor ingest --instance instance.md --flip");
  });

  /**
   * The last line said only `ksor build`. An owner followed it, and the website
   * stopped at a package nobody had installed (2026-12-23).
   */
  it("ends by naming the next steps, in the project's own package manager", () => {
    const pnpm = run(repo(files), "migrate", "--write", "--actor", ACTOR);
    expect(pnpm.status, pnpm.stderr).toBe(0);
    expect(pnpm.stdout).toContain(
      "file(s) written. Next:\n  1. pnpm build\n  2. pnpm check\n  3. commit the result\n",
    );
    const asNpm = repo([...files, ["package-lock.json", "{}\n"]]);
    const npm = run(asNpm, "migrate", "--write", "--actor", ACTOR);
    expect(npm.stdout).toContain("Next:\n  1. npm run build\n  2. npm run check\n");
    // A record with no scripts of its own.
    const bare = run(repo(files.slice(0, 2)), "migrate", "--write", "--actor", ACTOR);
    expect(bare.stdout).toContain("Next:\n  1. ksor build\n  2. commit the result\n");
  });

  /**
   * A path with a space is quoted, and the strip's `[^\s"]+` could not match a
   * value that starts with a quote — so the flag survived, silently, in the one
   * shape a hand-written script is most likely to have. `--knowledge` refuses
   * like any other unknown flag now, so what survives is not cosmetic: it is
   * the adopter's first `ingest` after upgrading, failing.
   */
  it("strips --knowledge whether the path is bare, `=`-joined or quoted", () => {
    const root = repo([
      files[0],
      files[1],
      [
        "package.json",
        JSON.stringify(
          {
            name: "acme",
            scripts: {
              bare: "ksor ingest --instance instance.md --knowledge ./knowledge --flip",
              joined: "ksor ingest --knowledge=./knowledge --flip",
              quoted: 'ksor ingest --knowledge "my knowledge" --flip',
              "quoted-joined": 'ksor ingest --knowledge="my knowledge" --flip',
            },
          },
          null,
          2,
        ) + "\n",
      ],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const scripts = (JSON.parse(read(root, "package.json")) as { scripts: Record<string, string> })
      .scripts;
    for (const [name, script] of Object.entries(scripts)) {
      expect(script, `${name} still carries the flag`).not.toContain("--knowledge");
    }
    expect(scripts["bare"]).toBe("ksor ingest --instance instance.md --flip");
    expect(scripts["quoted"]).toBe("ksor ingest --flip");
  });

  /**
   * The manifest is the adopter's file, formatted the way their repository is.
   * Re-emitting the whole of it at `JSON.stringify(…, 2)` rewrote every line
   * of a 4-space or tab-indented manifest, so the one script migrate actually
   * changed arrived as a whole-file hunk nobody can review — and the next
   * `prettier`/`biome` run in their CI reverted it.
   */
  it.each([
    ["four spaces", "    "],
    ["a tab", "\t"],
  ])("keeps the manifest's own indentation (%s)", (_label, indent) => {
    const manifest = {
      name: "acme",
      scripts: { "export-denylist": "ksor takedown --export", dev: "x" },
    };
    const root = repo([
      files[0],
      files[1],
      ["package.json", `${JSON.stringify(manifest, null, indent)}\n`],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const after = read(root, "package.json");
    expect(after.split("\n").filter((l) => l.startsWith(indent)).length).toBeGreaterThan(0);
    expect(after, "the manifest was re-indented").toBe(
      `${JSON.stringify({ name: "acme", scripts: { dev: "x" } }, null, indent)}\n`,
    );
  });

  // Two more shapes of "the adopter's formatting is theirs": a minified
  // manifest re-indented to two spaces is a whole-file hunk too, and
  // `JSON.stringify` emits LF only, so a CRLF one came back with every line
  // ending changed.
  it("leaves a minified manifest minified, and a CRLF one CRLF", () => {
    const manifest = {
      name: "acme",
      scripts: { "export-denylist": "ksor takedown --export", dev: "x" },
    };
    const minified = repo([files[0], files[1], ["package.json", JSON.stringify(manifest)]]);
    expect(run(minified, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(read(minified, "package.json")).toBe(
      JSON.stringify({ name: "acme", scripts: { dev: "x" } }),
    );

    const crlf = repo([
      files[0],
      files[1],
      ["package.json", `${JSON.stringify(manifest, null, 2)}\n`.replaceAll("\n", "\r\n")],
    ]);
    expect(run(crlf, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    const after = read(crlf, "package.json");
    expect(after).toBe(
      `${JSON.stringify({ name: "acme", scripts: { dev: "x" } }, null, 2)}\n`.replaceAll(
        "\n",
        "\r\n",
      ),
    );
    expect(after.split("\n").filter((l) => l !== "" && !l.endsWith("\r"))).toEqual([]);
  });

  it("leaves a record that carries neither alone", () => {
    const root = repo([files[0], files[1]]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(root, ".agents"))).toBe(false);
    expect(existsSync(path.join(root, "package.json"))).toBe(false);
  });
});

describe("the repository's own fixture corpus is a migrated record", () => {
  const workbench = path.join(repoRoot, "workbench", "example-corpus");

  // Read-only, in process: `check` mode also refuses a stale committed index,
  // so this asserts the indexes in the repository are the ones the tree
  // generates — without writing a byte into the working tree.
  it("passes the record checker, committed indexes included", () => {
    const result = checkRecord(loadRecord(workbench), { mode: "check", ledgerBaselines: [] });
    expect(result.refusals.map((r) => `${r.path}: ${r.slug}`)).toEqual([]);
    expect(result.concepts.map((c) => [c.id, c.status])).toEqual([
      ["about", "stable"],
      ["policies/purchase-approval", "stable"],
      ["policies/purchase-approval-2019", "deprecated"],
    ]);
  });

  // And end to end through the verb, in a COPY: `ksor build` writes, and a
  // test must never leave the repository dirty.
  it("builds green through the CLI", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ksor-workbench-"));
    roots.push(root);
    cpSync(workbench, root, { recursive: true });
    const r = run(root, "build");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    for (const rel of ["knowledge/index.md", "knowledge/policies/index.md"]) {
      expect(read(root, rel), rel).toBe(readFileSync(path.join(workbench, rel), "utf8"));
    }
  });
});

/**
 * The audience model lives in ONE place — `audiences:` and `default_visibility:`
 * on the pre-profile instance — and the very first thing migrate does is delete
 * it. So the model exists for exactly one run, and a record that reaches a
 * SECOND run with pre-profile documents still on it has nothing to expand them
 * against.
 *
 * The route needs no crash: `ksor migrate --write` without `--approve-by`,
 * knowledge/ restored from git, `ksor migrate --write --approve-by human:x`.
 * `expandTier` then fell through to `["public"]` for every document that had
 * relied on `default_visibility`, exit 0, no warning — an `internal` record
 * republished to every unauthenticated caller by re-running the documented
 * command (reproduced live, 2026-08-26).
 */
describe("ksor migrate — the audience model it deleted is never re-derived", () => {
  const RANKED = [
    "instance.md",
    [
      "---",
      "format: 1",
      "name: acme",
      "audiences: [public, internal, restricted]",
      "default_visibility: internal",
      "---",
      "",
      "# Acme",
      "",
      "Acme's governed knowledge. It covers nothing else.",
      "",
    ].join("\n"),
  ] as const;
  /** Relies on `default_visibility` — the population the leak reached. */
  const BARE = [
    "knowledge/what-is-a-ksor.md",
    "---\ntitle: What is a KSoR\ndescription: The internal explanation.\nstatus: approved\n---\n\nBody.\n",
  ] as const;

  const audienceOf = (root: string, rel: string): unknown =>
    (fm(root, rel)["ksor"] as Record<string, unknown>)["audience"];

  it("refuses a document whose audience the deleted model can no longer expand", () => {
    const root = repo([RANKED, BARE]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(audienceOf(root, BARE[0])).toEqual(["internal", "restricted"]);

    // The hiccup: knowledge/ is back at its pre-profile bytes and instance.md
    // is already `format: 2`.
    write(root, BARE[0], BARE[1]);
    const before = tree(root);
    const again = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(again.status, `stdout: ${again.stdout}\nstderr: ${again.stderr}`).toBe(1);
    expect(again.stderr).toContain("ksor-migrate-underivable");
    expect(again.stderr).toContain(BARE[0]);
    expect(again.stderr).toContain("audiences:");
    expect(tree(root), "migrate rewrote a record it could not derive an audience for").toEqual(
      before,
    );
  });

  it("still defaults to [public] for a record that never declared a model", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      BARE,
    ]);
    expect(run(root, "migrate", "--write", "--actor", ACTOR).status).toBe(0);
    expect(audienceOf(root, BARE[0])).toEqual(["public"]);
  });

  /**
   * The ordering half. instance.md is the ONLY file that carries the model, so
   * it is written last: interrupt the run anywhere — Ctrl-C, a full disk, a
   * killed CI step — and the next run still has a model to expand against.
   */
  it("writes instance.md LAST, so an interrupted run leaves the model readable", () => {
    const root = repo([RANKED, BARE]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.split("\n").filter((l) => /^(wrote|rewrote|deleted) /.test(l));
    expect(lines.length, r.stdout).toBeGreaterThan(1);
    expect(lines[lines.length - 1], `stdout:\n${r.stdout}`).toBe("rewrote instance.md");
  });
});

/**
 * A supersession pointer migrate RESOLVES but nothing satisfies. The
 * neighbouring guard refuses a successor this run demotes to `draft`; a
 * successor that does not exist at all never reached it, so migrate wrote
 * `ksor.superseded_by: handbook/refunds`, said "Run `ksor build`", and
 * `ksor build` refused its own output as `ksor-supersession-strands` — with
 * `ksor migrate` answering "nothing to migrate" from then on.
 */
describe("ksor migrate — a supersession pointer that names no concept", () => {
  const files = (pointer: string): readonly (readonly [string, string])[] => [
    ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
    [
      "knowledge/handbook/old-refunds.md",
      `---\ntitle: Old refunds\ndescription: The refunds policy we no longer use.\nstatus: superseded\nsuperseded_by: ${pointer}\n---\n\nReturns were 14 days.\n`,
    ],
    [
      "knowledge/refunds.md",
      "---\ntitle: Refunds\ndescription: The current refunds policy.\nstatus: approved\n---\n\nReturns are 30 days.\n",
    ],
  ];

  it("refuses, naming what was written and what it resolved to, and writes nothing", () => {
    // Resolved against the document's own folder: `handbook/refunds`, which
    // this record does not have — the concept is `refunds`.
    const root = repo(files("refunds"));
    const before = tree(root);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, `stdout: ${r.stdout}\nstderr: ${r.stderr}`).toBe(1);
    expect(r.stderr).toContain("ksor-migrate-underivable");
    expect(r.stderr).toContain("knowledge/handbook/old-refunds.md");
    expect(r.stderr, "the refusal must name the value it resolved to").toContain(
      "handbook/refunds",
    );
    expect(r.stderr, "and the concept that is actually there").toContain("/refunds");
    expect(tree(root), "migrate wrote a tree its own checker refuses").toEqual(before);
  });

  it("migrates and then BUILDS once the pointer names a concept", () => {
    const root = repo(files("/refunds"));
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status, r.stderr).toBe(0);
    expect(
      (fm(root, "knowledge/handbook/old-refunds.md")["ksor"] as Record<string, unknown>)[
        "superseded_by"
      ],
    ).toBe("refunds");
    const built = run(root, "build");
    expect(built.status, built.stderr + built.stdout).toBe(0);
  });

  /**
   * The successor's document is in the record and this run REFUSED it, so it is
   * missing from the id set without being missing from the tree. Two refusals
   * about one file, the second of them false, sends the operator editing a
   * pointer that is correct.
   */
  it("does not call a successor missing when its document is merely refused", () => {
    const root = repo([
      ["instance.md", "---\nformat: 1\nname: acme\n---\n\n# Acme\n\nOne sentence of scope.\n"],
      [
        "knowledge/old.md",
        "---\ntitle: Old\ndescription: The policy we replaced.\nstatus: superseded\nsuperseded_by: /new\n---\n\nBody.\n",
      ],
      // No `description:`: refused, so `new` never reaches the concept-id set.
      ["knowledge/new.md", "---\ntitle: New\nstatus: approved\n---\n\nBody.\n"],
    ]);
    const r = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("no `description:`");
    expect(r.stderr, "the pointer is fine; only the document it names is not").not.toContain(
      "this record has no such concept",
    );
  });
});

/**
 * The upgrade path for a lock an older ksor wrote. `build.lock.json` gains
 * keys as the record's surfaces grow (`bundles[]` is the newest), and a lock
 * without one is `ksor-lock-invalid` — deliberately, because a lock nothing
 * can read is a takedown baseline that quietly holds nothing (record spec).
 * `ksor build` therefore REFUSES rather than regenerating it, so the first
 * `pnpm build` after an upgrade — which is the deploy command under decision
 * 29 — is red until the file is gone.
 *
 * Decision 28 allows removing a shape only when the removal is paired with a
 * MIGRATION, and `ksor migrate` is that vehicle: it offers the deletion the
 * refusal asks for, so the four steps in `docs/upgrading.md` carry it and no
 * adopter has to be told to `rm` a committed file by hand.
 */
describe("ksor migrate — a build.lock.json this ksor cannot read", () => {
  it("offers the deletion, applies it under --write, and `ksor build` writes a current lock", () => {
    const root = repo(STARTER);
    const migrated = run(root, "migrate", "--write", "--actor", ACTOR, "--approve-by", ACTOR);
    expect(migrated.status, migrated.stderr).toBe(0);
    expect(run(root, "build").status).toBe(0);

    // What an adopter's committed lock looks like to a ksor that has since
    // added a key: every other field current, the new one simply absent.
    const lockPath = path.join(root, "build.lock.json");
    const lock = JSON.parse(read(root, "build.lock.json")) as Record<string, unknown>;
    expect(Object.hasOwn(lock, "bundles"), "the fixture must start from a lock that HAS it").toBe(
      true,
    );
    delete lock["bundles"];
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const refused = run(root, "build");
    expect(refused.status, refused.stdout).toBe(1);
    expect(refused.stderr.split("\n")[0]).toBe("error: ksor-lock-invalid");

    const offered = run(root, "migrate", "--actor", ACTOR);
    expect(offered.status, offered.stderr).toBe(0);
    expect(offered.stdout, `stdout:\n${offered.stdout}`).toContain("a/build.lock.json");
    expect(offered.stdout).toContain("+++ /dev/null");
    expect(existsSync(lockPath), "a diff run must change nothing").toBe(true);

    const applied = run(root, "migrate", "--write", "--actor", ACTOR);
    expect(applied.status, applied.stderr).toBe(0);
    expect(applied.stdout).toContain("deleted build.lock.json");
    expect(existsSync(lockPath)).toBe(false);

    const rebuilt = run(root, "build");
    expect(rebuilt.status, rebuilt.stderr).toBe(0);
    expect(Object.hasOwn(JSON.parse(read(root, "build.lock.json")), "bundles")).toBe(true);

    // And it is not a change migrate keeps offering.
    const again = run(root, "migrate", "--actor", ACTOR);
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("nothing to migrate");
  });
});
