/**
 * Staging on the profile — build spec §3, run against the SHIPPED
 * `system/site/lib/stage-knowledge.ts` in a temporary record, with no Next
 * install: the module runs under Node's type stripping the way
 * `stage-concurrency` runs it, and every assertion reads the stage it wrote.
 *
 * The record here is a conformant fixture of its own rather than the scaffold's
 * starter, because it needs one document per state the §2.5 table names and the
 * starter has no reason to carry them: an `[internal]` canary, a folder that
 * only an internal viewer may see, a companion, an asset, and a ledger with a
 * denial, a revocation and a subtree.
 */

import { createHash } from "node:crypto";
// The fixture must classify companions the way the code under test does. It
// used to carry its own regex, which is how a stage/lock disagreement could
// have shipped with this suite green.
import { isAttachment } from "../templates/scaffold/system/site/lib/attachment-rule.js";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ledgerDigests, parseLedger } from "@panaversity/ksor-content/record";

const SITE = fileURLToPath(new URL("../templates/scaffold/system/site/", import.meta.url));
const DIST_CLI = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const KSOR_NODE_MODULES = fileURLToPath(new URL("../node_modules/", import.meta.url));

/** What the record module imports; the site declares the same (record-module-drift). */
const SITE_RECORD_DEPS = [
  "mdast-util-from-markdown",
  "mdast-util-gfm",
  "micromark-extension-gfm",
  "yaml",
  "zod",
];

/** Node strips types but resolves neither `./x` nor `./x.js` to `x.ts`. */
const RELATIVE_IMPORT = /(from ")(\.{1,2}\/[A-Za-z0-9._/-]+?)(\.js)?(")/g;

const HARNESS = `
import { readFileSync } from "node:fs";
import path from "node:path";
try {
  const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
  const dir = path.resolve(knowledgeSourceDir());
  const manifest = JSON.parse(readFileSync(path.resolve(".staged-knowledge.json"), "utf8"));
  console.log(JSON.stringify({ dir, manifest }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
`;

const STABLE = (
  title: string,
  description: string,
  audience: string,
  extra = "",
  order = "",
): string =>
  `---
type: Document
title: ${title}
description: ${description}
status: stable
${order === "" ? "" : `order: ${order}\n`}generated: { by: "ksor-test/1.0", at: 2026-08-01T00:00:00Z }
${extra}ksor:
  audience: [${audience}]
  approval: { by: "human:kim", at: 2026-08-02T00:00:00Z }
---

Body of ${title}.
`;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * A second 1x1 PNG — valid, and different bytes. The staleness assertion below
 * needs an asset that CHANGED and is otherwise unimpeachable: the record's own
 * checker runs before the lock's file-by-file comparison, so garbage bytes are
 * refused as `ksor-asset-corrupt` (the better diagnosis, and not the one that
 * test is about) and never reach it.
 */
const PNG_EDITED = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

const AS_OF = "2026-08-25T12:00:00Z";

/** What the record loader skips (`packages/content/src/record/load.ts`). */
const OS_JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

interface Fixture {
  readonly root: string;
  readonly site: string;
  readonly stage: string;
}

function writeRecord(root: string): Fixture {
  const site = path.join(root, "system", "site");
  const knowledge = path.join(root, "knowledge");
  mkdirSync(path.join(root, ".ksor"), { recursive: true });
  mkdirSync(path.join(knowledge, "guides"), { recursive: true });
  mkdirSync(path.join(knowledge, "secret"), { recursive: true });
  mkdirSync(path.join(knowledge, "archive"), { recursive: true });
  mkdirSync(path.join(knowledge, "empty"), { recursive: true });

  writeFileSync(
    path.join(root, "instance.md"),
    `---
format: 2
name: acme
title: Acme Handbook
description: Authoritative for how Acme runs internally.
toolchain: { requires: ">=0.1.0", scaffolded: "0.1.0" }
---

You are answering from the Acme Handbook. Cite every passage.
`,
  );
  writeFileSync(
    path.join(root, ".ksor", "governance.yaml"),
    `version: "0.1"
audiences:
  internal:
    description: Employees
approval_authorities:
  - actors: [human:kim]
takedown_authorities:
  actors: [human:ciso]
`,
  );
  writeFileSync(
    path.join(root, ".ksor", "takedowns.yaml"),
    `- id: 2026-08-20T10:00:00Z-aaaaaa
  stable_id: knowledge/denied
  scope: node
  expected: present
  by: human:ciso
  at: 2026-08-20T10:00:00Z
- id: 2026-08-20T11:00:00Z-bbbbbb
  stable_id: knowledge/revoked
  scope: node
  expected: present
  by: human:ciso
  at: 2026-08-20T11:00:00Z
- id: 2026-08-21T11:00:00Z-cccccc
  revokes: 2026-08-20T11:00:00Z-bbbbbb
  by: human:ciso
  at: 2026-08-21T11:00:00Z
- id: 2026-08-22T11:00:00Z-dddddd
  stable_id: knowledge/archive#section
  scope: subtree
  expected: present
  by: human:ciso
  at: 2026-08-22T11:00:00Z
`,
  );

  const w = (rel: string, text: string | Buffer): void =>
    writeFileSync(path.join(knowledge, rel), text);
  w(
    "public-policy.md",
    STABLE("Public policy PUBTITLE1", "PUBDESC1 in one line", "public", "", "1"),
  );
  // A summary that references an asset the PARENT's body never mentions. The
  // checker validates a companion's links (record/check.ts), so this image is
  // in the lock and inside `build_id` — and the stage used to scan the concept's
  // body only, so the byte never arrived and the export died on it.
  w(
    "public-policy.summary.md",
    "---\ntype: Summary\n---\n\nSUMMARYBODY1\n\n![s](./sumchart.png)\n",
  );
  w("sumchart.png", PNG);
  w(
    "internal-note.md",
    STABLE("Internal note CANARYTITLE", "CANARYDESC internal only", "internal", "", "2"),
  );
  w(
    "draft-doc.md",
    `---
type: Document
title: Draft DRAFTTITLE
description: DRAFTDESC still being written
status: draft
ksor:
  audience: [public]
---

DRAFTBODY
`,
  );
  w(
    "old-policy.md",
    `---
type: Document
title: Old policy OLDTITLE
description: OLDDESC replaced
status: deprecated
generated: { by: "ksor-test/1.0", at: 2026-08-01T00:00:00Z }
ksor:
  audience: [public]
  superseded_by: public-policy
  deprecated: { by: "human:ciso", at: 2026-08-10T00:00:00Z }
---

OLDBODY
`,
  );
  w(
    "future.md",
    STABLE("Future FUTURETITLE", "FUTUREDESC", "public", "", "").replace(
      "ksor:\n",
      "ksor:\n  effective_from: 2030-01-01T00:00:00Z\n",
    ),
  );
  w(
    "stale.md",
    STABLE("Stale STALETITLE", "STALEDESC", "public", "stale_after: 2020-01-01T00:00:00Z\n"),
  );
  w("denied.md", STABLE("Denied DENIEDTITLE", "DENIEDDESC", "public"));
  w("revoked.md", STABLE("Revoked REVOKEDTITLE", "REVOKEDDESC", "public"));
  w(
    "guides/getting-started.md",
    STABLE("Getting started GUIDETITLE", "GUIDEDESC", "public", "", "1").replace(
      "Body of",
      "![diagram](./diagram.png)\n\nBody of",
    ),
  );
  w("guides/diagram.png", PNG);
  w("guides/unused.png", PNG);
  w("secret/plan.md", STABLE("Plan SECRETPLAN", "SECRETDESC", "internal"));
  w("archive/gone.md", STABLE("Gone ARCHIVETITLE", "ARCHIVEDESC", "public"));

  // The shipped site lib, extensions made explicit for Node; the record module
  // beside it; the two runtime deps it needs linked from this package.
  const copy = (from: string, to: string): void => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const source = path.join(from, entry.name);
      const target = path.join(to, entry.name);
      if (entry.isDirectory()) copy(source, target);
      else {
        const text = readFileSync(source, "utf8");
        writeFileSync(target, text.replace(RELATIVE_IMPORT, "$1$2.ts$4"));
      }
    }
  };
  copy(path.join(SITE, "lib"), path.join(site, "lib"));
  copy(path.join(SITE, "record"), path.join(site, "record"));
  writeFileSync(
    path.join(site, "lib", "rules-version.ts"),
    'export const RULES_VERSION: string = "0.1.0";\n',
  );
  mkdirSync(path.join(site, "node_modules"), { recursive: true });
  for (const dep of SITE_RECORD_DEPS) {
    symlinkSync(
      path.join(KSOR_NODE_MODULES, dep),
      path.join(site, "node_modules", dep),
      process.platform === "win32" ? "junction" : "dir",
    );
  }
  writeFileSync(path.join(site, "stage.mjs"), HARNESS);
  return { root, site, stage: path.join(site, ".staged-knowledge") };
}

/** The lock `ksor build` writes (build spec §2), reduced to what the site reads. */
function writeLock(
  root: string,
  options: { asOf?: string; drafts?: "hidden" | "shown"; ksorVersion?: string } = {},
): void {
  // The three control files are hashed the way `composeLock` hashes them: over
  // the text `loadRecord` read, and the empty string for a ledger that is not
  // there. They are part of the lock's freshness claim, not commentary on it.
  const controlText = (rel: string): string | null =>
    existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), "utf8") : null;
  const ledgerText = controlText(".ksor/takedowns.yaml");
  const parsedLedger = parseLedger(ledgerText, ".ksor/takedowns.yaml");
  const ledgerEntries = parsedLedger.ok ? ledgerDigests(parsedLedger.ledger) : [];
  const knowledge = path.join(root, "knowledge");
  const documents: { path: string; sha256: string }[] = [];
  const companions: { path: string; sha256: string }[] = [];
  const assets: { path: string; sha256: string }[] = [];
  // The §8 indexes: the only files under knowledge/ the build WRITES rather
  // than reads, so the lock records the bytes it wrote (record/lock.ts).
  const indexes: { path: string; sha256: string }[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}${entry.name}`;
      // What `ksor build` would have written: the record loader skips OS junk
      // and never reads a symlink as bytes, so a lock containing either is a
      // state no real build can produce — and a fabricated lock like that made
      // the symlink case below reach the checker for the wrong reason.
      if (entry.isSymbolicLink() || OS_JUNK.has(entry.name)) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), `${rel}/`);
      else if (isAttachment(entry.name)) {
        companions.push({ path: rel, sha256: sha(path.join(dir, entry.name)) });
      } else if (entry.name === "index.md") {
        indexes.push({ path: rel, sha256: sha(path.join(dir, entry.name)) });
      } else if (entry.name.endsWith(".md") && entry.name !== "index.md") {
        documents.push({ path: rel, sha256: sha(path.join(dir, entry.name)) });
      } else if (!entry.name.endsWith(".md")) {
        assets.push({ path: rel, sha256: sha(path.join(dir, entry.name)) });
      }
    }
  };
  walk(knowledge, "");
  writeFileSync(
    path.join(root, "build.lock.json"),
    JSON.stringify(
      {
        format: 1,
        build_id: "sha256:0123456789abcdef",
        ksor_version: options.ksorVersion ?? "0.1.0",
        okf: { version: "0.2", commit: "ad30107c", spec_sha256: "26aa5da0" },
        source_commit: "abc1234",
        dirty: false,
        as_of: options.asOf ?? AS_OF,
        drafts: options.drafts ?? "hidden",
        instance_sha256: sha256Text(controlText("instance.md") ?? ""),
        policy_sha256: sha256Text(controlText(".ksor/governance.yaml") ?? ""),
        people_sha256: sha256Text(controlText(".ksor/people.yaml") ?? ""),
        ledger_sha256: sha256Text(ledgerText ?? ""),
        ledger_entries: ledgerEntries,
        audiences: { registry: ["internal"], viewers: { public: ["public"] } },
        documents,
        companions,
        assets,
        indexes,
      },
      null,
      2,
    ),
  );
}

function sha(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function sha256Text(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

interface Staged {
  readonly status: number | null;
  readonly stderr: string;
  readonly dir: string;
  readonly manifest: Record<string, unknown> & {
    readonly pages: Record<string, Record<string, unknown>>;
    readonly stamps: Record<string, unknown>;
  };
}

/**
 * A whole evaluation of this fixture stages in milliseconds, so anything near
 * this is a child that will never return — and `spawnSync` waits forever by
 * default, which is how one hung evaluation became a silent 15-minute CI
 * timeout with no file named (Integration tests, 2026-08-25). A named failure
 * is worth more than a job that dies with nothing to read.
 */
const EVALUATION_TIMEOUT_MS = 60_000;

function stage(fixture: Fixture, env: Record<string, string> = {}): Staged {
  const clean = { ...process.env };
  delete clean["NODE_ENV"];
  delete clean["KSOR_AUDIENCE"];
  delete clean["KSOR_DRAFTS"];
  const result = spawnSync(process.execPath, ["stage.mjs"], {
    cwd: fixture.site,
    encoding: "utf8",
    env: { ...clean, NODE_ENV: "production", ...env },
    timeout: EVALUATION_TIMEOUT_MS,
  });
  // A killed child reports `null` and carries the reason in `error`; without
  // this the assertion downstream says only "expected null to be 0".
  const timedOut =
    result.status === null
      ? `\nthe evaluation did not exit within ${EVALUATION_TIMEOUT_MS}ms and was killed (${String(result.error ?? result.signal ?? "no reason given")})`
      : "";
  const line = (result.stdout ?? "").trim().split("\n").pop() ?? "";
  const parsed = result.status === 0 ? JSON.parse(line) : { dir: "", manifest: { pages: {} } };
  return { status: result.status, stderr: `${result.stderr ?? ""}${timedOut}`, ...parsed };
}

function walkFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? walkFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    )
    .sort();
}

function bytesOf(dir: string): Buffer {
  return Buffer.concat(
    walkFiles(dir).map((f) => Buffer.concat([Buffer.from(f), readFileSync(path.join(dir, f))])),
  );
}

describe("encoded asset links", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-encoded-assets-")));
    fixture = writeRecord(path.join(work, "record"));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it.each(["%64iagram.png", "./%64iagram.png#chart", "/guides/%64iagram.png"])(
    "stages the asset referenced by %s",
    (target) => {
      const document = path.join(fixture.root, "knowledge/guides/getting-started.md");
      writeFileSync(
        document,
        STABLE("Getting started", "A guide", "public") + `\n![diagram](${target})\n`,
      );
      writeLock(fixture.root);
      const r = stage(fixture);
      expect(r.status, r.stderr).toBe(0);
      const asset = path.join(fixture.stage, "guides/diagram.png");
      expect(existsSync(asset), `missing staged asset for ${target}`).toBe(true);
      expect(readFileSync(asset)).toEqual(PNG);
    },
  );

  it("decodes companion links without publishing a draft's companion as an asset", () => {
    writeFileSync(
      path.join(fixture.root, "knowledge/draft-doc.summary.md"),
      "---\ntype: Summary\n---\n\nDRAFT_COMPANION_CANARY\n",
    );
    writeFileSync(
      path.join(fixture.root, "knowledge/public-policy.md"),
      STABLE("Public policy", "A policy", "public") + "\n[Draft summary](%64raft-doc.summary.md)\n",
    );
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(fixture.stage, "draft-doc.summary.md"))).toBe(false);
    expect(bytesOf(fixture.stage).toString("utf8")).not.toContain("DRAFT_COMPANION_CANARY");
  });

  it("does not turn a Markdown destination into an asset after removing its extension", () => {
    writeFileSync(
      path.join(fixture.root, "knowledge/guides/getting-started.md"),
      STABLE("Getting started", "A guide", "public") + "\n[Document](diagram.png%2Emd)\n",
    );
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(fixture.stage, "guides/diagram.png"))).toBe(false);
  });
});

describe("notes (record spec §4)", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-staged-notes-")));
    fixture = writeRecord(path.join(work, "record"));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("stages a document and its summary without them, and no file only a note names", () => {
    const knowledge = path.join(fixture.root, "knowledge");
    writeFileSync(
      path.join(knowledge, "public-policy.md"),
      STABLE("Public policy", "A policy", "public", "", "1").replace(
        "---\n",
        "---\n# NOTECANARY\n",
      ) +
        "\n## Rates <!-- NOTECANARY -->\n\nOne <!-- NOTECANARY --> two.\n\n[//]: # (NOTECANARY)\n" +
        "\n<!-- ![old](guides/unused.png) -->\n",
    );
    writeFileSync(
      path.join(knowledge, "public-policy.summary.md"),
      "---\ntype: Summary\n---\n\nShort. <!-- NOTECANARY ![s](./sumchart.png) -->\n",
    );
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(bytesOf(fixture.stage).toString("utf8")).not.toContain("NOTECANARY");
    const staged = readFileSync(path.join(fixture.stage, "public-policy.md"), "utf8");
    expect(staged).toContain("\n## Rates\n\nOne <!-- --> two.\n\n[//]: # ()\n\n<!-- -->\n");
    expect(existsSync(path.join(fixture.stage, "guides/unused.png"))).toBe(false);
    expect(existsSync(path.join(fixture.stage, "sumchart.png"))).toBe(false);
  });
});

describe("old addresses (specs/ksor/moved-pages)", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-staged-moves-")));
    fixture = writeRecord(path.join(work, "record"));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("reach the build only with the page they lead to", () => {
    const knowledge = path.join(fixture.root, "knowledge");
    const moved = (rel: string, old: string): void => {
      const file = path.join(knowledge, rel);
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("ksor:\n", `ksor:\n  moved_from: [${old}]\n`));
    };
    moved("public-policy.md", "was/public-policy, was/older");
    moved("stale.md", "was/stale");
    moved("internal-note.md", "was/moved-internal");
    moved("draft-doc.md", "was/moved-draft");
    moved("denied.md", "was/moved-denied");
    moved("archive/gone.md", "was/moved-archived");
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    const { pages } = r.manifest;
    expect(pages["public-policy.md"]?.["movedFrom"]).toEqual(["was/public-policy", "was/older"]);
    expect(pages["stale.md"]).toMatchObject({ machine: false, movedFrom: ["was/stale"] });
    expect(pages["revoked.md"]?.["movedFrom"]).toEqual([]);
    const all = JSON.stringify(r.manifest) + bytesOf(fixture.stage).toString("latin1");
    expect(all).not.toMatch(/was\/moved-/);
  });

  it("refuses the site build when one was withdrawn", () => {
    const file = path.join(fixture.root, "knowledge", "public-policy.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("was/older", "archive/old"));
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(
      /^ksor-moved-from-denied: knowledge\/public-policy\.md/,
    );
  });
});

describe("a takedown, from the command to the site", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-takedown-to-site-")));
    fixture = writeRecord(path.join(work, "record"));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  const takedown = (id: string) => {
    const flags = ["--instance", fixture.root, "--actor", "human:ciso", "--reason", "legal"];
    return spawnSync(process.execPath, [DIST_CLI, "takedown", ...flags, id], { encoding: "utf8" });
  };

  it("a slip writes nothing and is named; the file's own name withdraws the page", () => {
    const ledger = path.join(fixture.root, ".ksor", "takedowns.yaml");
    const before = readFileSync(ledger, "utf8");
    const slip = takedown("knowledge/public-polcy");
    expect(slip.status, slip.stdout + slip.stderr).toBe(1);
    expect(slip.stderr.split("\n")[0]).toBe("error: ksor-takedown-unmatched");
    expect(slip.stderr).toContain("knowledge/public-policy");
    expect(readFileSync(ledger, "utf8")).toBe(before);

    writeLock(fixture.root);
    expect(stage(fixture).status).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("public-policy.md");

    const done = takedown("knowledge/public-policy.md");
    expect(done.status, done.stdout + done.stderr).toBe(0);
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("public-policy.md");
    expect(bytesOf(fixture.stage).toString("utf8")).not.toContain("PUBTITLE1");
  });
});

describe("staging on the profile (build spec §3)", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-site-stage-")));
    fixture = writeRecord(path.join(work, "record"));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("refuses without a lock outside development — ksor-lock-missing", () => {
    const r = stage(fixture);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-missing/);
    expect(r.stderr).toMatch(/ksor build/);
    expect(existsSync(fixture.stage), "a refused build left a stage").toBe(false);
  });

  it("[public] with a fresh lock: admits by the §2.5 table, regenerates every index, leaks nothing", () => {
    writeLock(fixture.root);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(r.dir).toBe(fixture.stage);

    const files = walkFiles(fixture.stage);
    expect(files).toEqual([
      "future.md",
      "guides/diagram.png",
      "guides/getting-started.md",
      "guides/index.md",
      "index.md",
      "old-policy.md",
      "public-policy.md",
      "public-policy.summary.md",
      "revoked.md",
      "stale.md",
      "sumchart.png",
    ]);

    // Acceptance 3: no byte of the internal concept's title, path or
    // description anywhere in the stage — indexes included.
    const all = bytesOf(fixture.stage).toString("latin1");
    for (const canary of ["CANARYTITLE", "CANARYDESC", "internal-note", "SECRETPLAN", "secret/"]) {
      expect(all, `${canary} reached the [public] stage`).not.toContain(canary);
    }
    for (const canary of ["DRAFTTITLE", "DENIEDTITLE", "ARCHIVETITLE", "archive/"]) {
      expect(all, `${canary} reached the build`).not.toContain(canary);
    }

    // The regenerated root index, in OKF §8 form, from the STAGED tree — never
    // the committed one (there is none). ONE bullet list: concepts and folders
    // by `order:` then name, so `guides/` lands BETWEEN two documents rather
    // than behind all of them; the internal-only folder gets no bullet.
    const root = readFileSync(path.join(fixture.stage, "index.md"), "utf8");
    expect(root).toBe(
      `---
okf_version: "0.2"
---

# Acme Handbook

* [Guides](guides/)
* [Public policy PUBTITLE1](public-policy.md) - PUBDESC1 in one line
* [Future FUTURETITLE](future.md) - FUTUREDESC
* [Old policy OLDTITLE](old-policy.md) - OLDDESC replaced
* [Revoked REVOKEDTITLE](revoked.md) - REVOKEDDESC
* [Stale STALETITLE](stale.md) - STALEDESC
`,
    );
    expect(readFileSync(path.join(fixture.stage, "guides", "index.md"), "utf8")).toBe(
      "# Guides\n\n* [Getting started GUIDETITLE](getting-started.md) - GUIDEDESC\n",
    );

    // The manifest: machine admission and the badge, per page, at the lock's as_of.
    const pages = r.manifest.pages;
    expect(pages["public-policy.md"]).toMatchObject({ machine: true, badge: null });
    expect(pages["future.md"]).toMatchObject({ machine: false, badge: "effective-from" });
    expect(pages["stale.md"]).toMatchObject({ machine: false, badge: "stale" });
    expect(pages["old-policy.md"]).toMatchObject({
      machine: false,
      badge: "deprecated",
      supersededBy: "public-policy",
    });
    expect(pages["revoked.md"]).toMatchObject({ machine: true });
    expect(Object.keys(pages).sort()).toEqual([
      "future.md",
      "guides/getting-started.md",
      "old-policy.md",
      "public-policy.md",
      "revoked.md",
      "stale.md",
    ]);
    expect(r.manifest.stamps).toEqual({
      build_id: "sha256:0123456789abcdef",
      source_commit: "abc1234",
      dirty: false,
      ksor_version: "0.1.0",
      unstamped: false,
    });
    expect(r.manifest["viewer"]).toEqual(["public"]);
    expect(r.manifest["asOf"]).toBe(AS_OF);
    expect(r.manifest["drafts"]).toBe("hidden");
    expect(r.manifest["title"]).toBe("Acme Handbook");
    expect(r.manifest["description"]).toBe("Authoritative for how Acme runs internally.");
  });

  it("the old denylist export is not read: a stray .ksor-denylist.json changes nothing", () => {
    writeFileSync(
      path.join(fixture.root, ".ksor-denylist.json"),
      JSON.stringify({
        format: 1,
        source: "database",
        denied: [{ stable_id: "knowledge/public-policy" }],
      }),
    );
    const r = stage(fixture);
    rmSync(path.join(fixture.root, ".ksor-denylist.json"));
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(fixture.stage, "public-policy.md"))).toBe(true);
  });

  it("a comma-list viewer including a registered audience admits its concepts and folder", () => {
    const r = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(r.status, r.stderr).toBe(0);
    const files = walkFiles(fixture.stage);
    expect(files).toContain("internal-note.md");
    expect(files).toContain("secret/plan.md");
    expect(files).toContain("secret/index.md");
    const root = readFileSync(path.join(fixture.stage, "index.md"), "utf8");
    expect(root).toContain(
      "* [Internal note CANARYTITLE](internal-note.md) - CANARYDESC internal only",
    );
    expect(root).toContain("* [Secret](secret/)");
    expect(r.manifest["viewer"]).toEqual(["public", "internal"]);
    // Denials apply to every viewer.
    expect(files).not.toContain("denied.md");
    expect(files).not.toContain("archive/gone.md");
  });

  it("a viewer that omits public is refused — ksor-viewer-omits-public", () => {
    const r = stage(fixture, { KSOR_AUDIENCE: "internal" });
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-viewer-omits-public/);
    expect(existsSync(fixture.stage), "a refused build left the previous stage").toBe(false);
  });

  it("a viewer naming an unregistered audience is refused — ksor-viewer-unregistered", () => {
    const r = stage(fixture, { KSOR_AUDIENCE: "public, board" });
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-viewer-unregistered/);
    expect(r.stderr).toContain("board");
    expect(r.stderr).toContain("internal");
  });

  it("drafts: hidden on every build; KSOR_DRAFTS=show admits them to human surfaces only when the lock agrees", () => {
    const hidden = stage(fixture, { KSOR_DRAFTS: "show" });
    expect(hidden.status).not.toBe(0);
    expect(hidden.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(hidden.stderr).toContain("KSOR_DRAFTS=show");

    writeLock(fixture.root, { drafts: "shown" });
    const shown = stage(fixture, { KSOR_DRAFTS: "show" });
    expect(shown.status, shown.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("draft-doc.md");
    expect(shown.manifest.pages["draft-doc.md"]).toMatchObject({ machine: false, badge: "draft" });
    expect(shown.manifest["drafts"]).toBe("shown");
    writeLock(fixture.root);
  });

  it("moving as_of across an effectivity boundary moves the machine set", () => {
    writeLock(fixture.root, { asOf: "2031-01-01T00:00:00Z" });
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(r.manifest.pages["future.md"]).toMatchObject({ machine: true, badge: null });
    writeLock(fixture.root);
  });

  it("a stale lock is refused — ksor-lock-stale names the document", () => {
    const file = path.join(fixture.root, "knowledge", "public-policy.md");
    const before = readFileSync(file, "utf8");
    writeFileSync(file, before.replace("PUBDESC1 in one line", "PUBDESC1 edited"));
    const r = stage(fixture);
    writeFileSync(file, before);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("public-policy.md");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  // `.ksor/people.yaml` is the phone book the SITE publishes names from: it
  // replaces the stored actor on every Owner, Approved, Withdrawn and Trust
  // row. It sat outside `build_id` and outside this gate, so an edit to it
  // republished a different approver with `pnpm check` green, the lock
  // byte-identical, and the `/md/` twin of the SAME build still naming the
  // actor as stored (review, 2026-09-01). Provenance is load-bearing, and the
  // reason it was excluded — that a name correction would refuse the next site
  // build — is the trade critical rule 1 forbids.
  it("an edited phone book the lock never saw is refused — ksor-lock-stale", () => {
    const file = path.join(fixture.root, ".ksor", "people.yaml");
    const before = existsSync(file) ? readFileSync(file, "utf8") : null;
    writeFileSync(
      file,
      'version: "0.1"\npeople:\n  "human:someone": "A Name Nobody Approved Under"\n',
    );
    const r = stage(fixture);
    if (before === null) rmSync(file);
    else writeFileSync(file, before);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain(".ksor/people.yaml");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  it("a lock built by a newer ksor than the site's rules is refused — ksor-site-outdated", () => {
    writeLock(fixture.root, { ksorVersion: "0.2.0" });
    const r = stage(fixture);
    writeLock(fixture.root);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-site-outdated/);
    expect(r.stderr).toContain("0.2.0");
    expect(r.stderr).toContain("ksor migrate --write-site");
  });

  it("a checker refusal refuses the build by its slug, before anything is staged", () => {
    // `stale.md`: nothing points at it, so the one refusal is its own.
    const file = path.join(fixture.root, "knowledge", "stale.md");
    const before = readFileSync(file, "utf8");
    writeFileSync(file, before.replace("  audience: [public]\n", ""));
    writeLock(fixture.root);
    const r = stage(fixture);
    writeFileSync(file, before);
    writeLock(fixture.root);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-audience-missing/);
    expect(r.stderr).toContain("knowledge/stale.md");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  it("a record with nothing approved yet builds — the empty stage is not a refusal", () => {
    // Build spec §4 acceptance 4 requires this to BUILD: "a level-0 record with
    // one draft and a committed index builds out/ with no byte of the draft's
    // title". It is the state an adopter reaches by writing their first
    // documents before anyone has approved them — a wall there would meet them
    // before the record does. `ksor-audience-empty` is about a mis-scoped
    // VIEWER, which is a different state with a different remedy.
    const alt = writeRecord(path.join(work, "all-draft"));
    // The draft is the ONE document left: a record with no concept at all is a
    // different state again, and `ksor-record-empty` refuses it by name.
    for (const rel of walkFiles(path.join(alt.root, "knowledge"))) {
      if (rel !== "draft-doc.md") rmSync(path.join(alt.root, "knowledge", rel));
    }
    // Its denials name concepts that are gone, which is its own refusal. The
    // ledger is DELETED rather than blanked: a file that exists and holds
    // nothing is `ksor-ledger-empty`, because that is what an interrupted write
    // leaves — "this record has withdrawn nothing" is written by absence.
    rmSync(path.join(alt.root, ".ksor", "takedowns.yaml"));
    writeLock(alt.root);

    const r = stage(alt);
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(alt.stage)).toEqual(["index.md"]);
    expect(readFileSync(path.join(alt.stage, "index.md"), "utf8")).not.toContain("DRAFTTITLE");
    expect(Object.keys(r.manifest.pages)).toEqual([]);
  });

  it("a viewer that admits no concept the record has is still refused — ksor-audience-empty", () => {
    // Same emptiness, the other cause: every concept is stable and in the
    // record, and this viewer's slice of it is empty. The message says which.
    const alt = writeRecord(path.join(work, "viewer-empty"));
    for (const rel of walkFiles(path.join(alt.root, "knowledge"))) {
      if (rel !== "internal-note.md") rmSync(path.join(alt.root, "knowledge", rel));
    }
    rmSync(path.join(alt.root, ".ksor", "takedowns.yaml"));
    writeLock(alt.root);

    const r = stage(alt);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-audience-empty/);
    expect(r.stderr).toContain("KSOR_AUDIENCE");
    expect(existsSync(alt.stage), "a refused build left a stage").toBe(false);
  });

  /**
   * Errors are documentation (product principle 4). The lock's freshness claim
   * is a statement ABOUT a record, so asking whether it still holds for a tree
   * that is not a legal record answers the wrong question — and answers it in a
   * way the operator cannot act on: `.mdx` under `knowledge/` is refused BY
   * NAME (`ksor-file-type`, the bundle is CommonMark), so no `ksor build` can
   * ever have put it in the lock, and "the lock does not match the tree, run
   * ksor build again" names neither the rule nor the fix.
   */
  it("an .mdx in the record is diagnosed as ksor-file-type, not as a stale lock", () => {
    // The lock first, then the file — an adopter adds one after their last
    // `ksor build`, which is the only way this state exists at all.
    writeLock(fixture.root);
    const file = path.join(fixture.root, "knowledge", "notes.mdx");
    writeFileSync(file, "# Notes\n\n<Callout>Not CommonMark.</Callout>\n");
    const r = stage(fixture);
    rmSync(file);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-file-type: knowledge\/notes\.mdx/);
    expect(r.stderr).toContain("CommonMark");
    expect(
      r.stderr,
      "the operator was told to re-run the build that refuses this file",
    ).not.toContain("ksor-lock-stale");
    expect(existsSync(fixture.stage), "a refused build left a stage").toBe(false);
  });

  /**
   * The record watcher runs in development only, and it may never be the reason
   * a process refuses to exit — `spawnSync` waits for the child, so a watcher
   * that holds the event loop open is a build that never ends.
   *
   * This passes on macOS whatever the code does, because a recursive watch is
   * NATIVE there and `unref()` works. On Linux — every container, every CI
   * runner — Node substitutes a JS implementation whose `unref()` is a no-op,
   * so only `persistent: false` keeps this promise. Green here, and the thing
   * that goes red there: one CI job died at its 15-minute timeout on exactly
   * this (2026-08-25), with no file named.
   */
  it("a development evaluation exits on its own, watcher and all", () => {
    const before = Date.now();
    const r = stage(fixture, { NODE_ENV: "development" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      Date.now() - before,
      "the evaluation took long enough to suggest the watcher held the process open",
    ).toBeLessThan(EVALUATION_TIMEOUT_MS / 2);
  });

  /**
   * A companion is staged with its parent or not at all — that is the whole of
   * decision 24's "it inherits its parent's tier and its parent's takedown",
   * obtained by POSITION rather than by a second rule.
   *
   * The asset probe was a second position. It resolves a link against the
   * FILESYSTEM, where a denied document's deck is an ordinary file, and the
   * link rules cannot stop it: they judge a companion by its parent's AUDIENCE
   * (`nonConceptWidens`), and a takedown is not an audience — so a public
   * document linking a taken-down document's deck admitted the deck, past a
   * ledger that had withdrawn it.
   */
  it("a taken-down document's companion is not staged by linking it from a published one", () => {
    const knowledge = path.join(fixture.root, "knowledge");
    const doc = path.join(knowledge, "public-policy.md");
    const before = readFileSync(doc, "utf8");
    writeFileSync(
      path.join(knowledge, "denied.flashcards.yaml"),
      "cards:\n  - front: DENIEDCARDFRONT\n    back: DENIEDCARDBACK\n",
    );
    writeFileSync(doc, before.replace("Body of", "[Cards](./denied.flashcards.yaml)\n\nBody of"));
    writeLock(fixture.root);
    const r = stage(fixture);
    writeFileSync(doc, before);
    rmSync(path.join(knowledge, "denied.flashcards.yaml"));
    writeLock(fixture.root);

    // The build is legal — the link widens nothing — so this is not a refusal;
    // it is what the stage may hold.
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("denied.flashcards.yaml");
    expect(
      bytesOf(fixture.stage).toString("latin1"),
      "a denied document's deck reached the stage through a link in a published one",
    ).not.toContain("DENIEDCARD");
  });

  // Reported by a new owner (2026-12-23): a staff-only page they had approved
  // answered 500 and then 404 in the preview, with nothing saying why.
  it("a development evaluation names the documents its viewer may not read, and how to see them", () => {
    const r = stage(fixture, { NODE_ENV: "development" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("may read:\n  knowledge/internal-note.md (for internal)\n");
    expect(r.stderr).toContain("knowledge/secret/plan.md (for internal)");
    expect(r.stderr).toContain("KSOR_AUDIENCE=public,internal");

    const wider = stage(fixture, { NODE_ENV: "development", KSOR_AUDIENCE: "public,internal" });
    expect(wider.stderr).not.toContain("not in this preview");

    // The dev server starts processes that load this file too. Five of them
    // said the same thing, one after the page was put right.
    const helper = stage(fixture, { NODE_ENV: "development", KSOR_DEV_VOICE: "1" });
    expect(helper.stderr).not.toContain("not in this preview");
  });

  it("a development evaluation names what was withdrawn apart, since no wider viewer shows it", () => {
    for (const KSOR_AUDIENCE of ["public", "public,internal"]) {
      const { stderr } = stage(fixture, { NODE_ENV: "development", KSOR_AUDIENCE });
      expect(stderr).toContain(
        "ksor: withdrawn in .ksor/takedowns.yaml, so in no preview:\n" +
          "  knowledge/archive/gone.md\n  knowledge/denied.md\n",
      );
      expect(stderr).toContain("ksor takedown --revoke");
    }
  });

  it("says it once, though a dev server loads this in one process after another", () => {
    writeFileSync(
      path.join(fixture.site, "twice.mjs"),
      `import { spawnSync } from "node:child_process";
await import("./stage.mjs");
const again = spawnSync(process.execPath, ["stage.mjs"], { encoding: "utf8" });
console.error(again.stderr + "second process: " + again.status);
`,
    );
    const { NODE_ENV: _, KSOR_AUDIENCE: _wider, ...env } = process.env;
    const { stderr } = spawnSync(process.execPath, ["twice.mjs"], {
      cwd: fixture.site,
      encoding: "utf8",
      env: { ...env, NODE_ENV: "development" },
      timeout: EVALUATION_TIMEOUT_MS,
    });
    expect(stderr).toContain("second process: 0");
    expect(stderr.split("not in this preview"), stderr).toHaveLength(2);
    expect(stderr.split("so in no preview"), stderr).toHaveLength(2);
  });

  it("the manifest counts what this viewer's site leaves out, and a build prints no names", () => {
    writeLock(fixture.root);
    const narrow = stage(fixture);
    expect(narrow.manifest["leftOut"]).toEqual({ restricted: 2, drafts: 1, withdrawn: 2 });
    expect(narrow.stderr).not.toContain("knowledge/");
    expect(readFileSync(path.join(fixture.site, ".staged-knowledge.json"), "utf8")).not.toContain(
      "internal-note",
    );
    const wide = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(wide.manifest["leftOut"]).toEqual({ restricted: 0, drafts: 1, withdrawn: 2 });
  });

  it("development needs no lock: drafts admitted and marked, stamps null and unstamped", () => {
    rmSync(path.join(fixture.root, "build.lock.json"));
    const r = stage(fixture, { NODE_ENV: "development" });
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("draft-doc.md");
    expect(r.manifest.pages["draft-doc.md"]).toMatchObject({ machine: false, badge: "draft" });
    expect(r.manifest["drafts"]).toBe("shown");
    expect(r.manifest.stamps).toEqual({
      build_id: null,
      source_commit: null,
      dirty: false,
      ksor_version: null,
      unstamped: true,
    });
    // Lifecycle at now: the 2030 concept is still not effective.
    expect(r.manifest.pages["future.md"]).toMatchObject({ machine: false });
  });
});

/**
 * The lock's freshness claim has to cover the CONTROL files, not only the
 * documents. It did not, and the hole was the whole governance surface: with a
 * lock written and untouched, deleting a denial's four lines from
 * `.ksor/takedowns.yaml` staged the denied document, deleting the ledger
 * outright staged the denied document AND the subtree, and editing
 * `instance.md`'s title published a title nothing checked — all exit 0, no
 * slug. `readLock`'s own refusal text claims "the lock records the exact record
 * `ksor build` checked", which was false for the two files holding the
 * governance (reproduced 2026-08-25).
 */
describe("the lock's freshness claim covers the control files", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-lock-control-")));
    fixture = writeRecord(path.join(work, "record"));
    writeLock(fixture.root);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  const restore = (rel: string, before: string): void =>
    writeFileSync(path.join(fixture.root, rel), before);

  it("a denial deleted from the ledger refuses ksor-lock-stale, naming the ledger", () => {
    const rel = ".ksor/takedowns.yaml";
    const before = readFileSync(path.join(fixture.root, rel), "utf8");
    writeFileSync(
      path.join(fixture.root, rel),
      before.replace(
        `- id: 2026-08-20T10:00:00Z-aaaaaa
  stable_id: knowledge/denied
  scope: node
  expected: present
  by: human:ciso
  at: 2026-08-20T10:00:00Z
`,
        "",
      ),
    );
    const r = stage(fixture);
    restore(rel, before);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain(".ksor/takedowns.yaml");
    expect(existsSync(fixture.stage), "a refused build left a stage").toBe(false);
  });

  it("the whole ledger deleted refuses too, and never stages the denied documents", () => {
    const rel = ".ksor/takedowns.yaml";
    const before = readFileSync(path.join(fixture.root, rel), "utf8");
    rmSync(path.join(fixture.root, rel));
    const r = stage(fixture);
    restore(rel, before);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toContain(".ksor/takedowns.yaml");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  it("an edited instance.md refuses, naming instance.md", () => {
    const rel = "instance.md";
    const before = readFileSync(path.join(fixture.root, rel), "utf8");
    writeFileSync(path.join(fixture.root, rel), before.replace("Acme Handbook", "TAMPERED TITLE"));
    const r = stage(fixture);
    restore(rel, before);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("instance.md");
  });

  it("an edited governance policy refuses, naming the policy", () => {
    const rel = ".ksor/governance.yaml";
    const before = readFileSync(path.join(fixture.root, rel), "utf8");
    writeFileSync(path.join(fixture.root, rel), `${before}# a comment nobody checked\n`);
    const r = stage(fixture);
    restore(rel, before);
    expect(r.status).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain(".ksor/governance.yaml");
  });

  it("a ledger entry RETARGETED in place refuses ksor-ledger-amended at the site build", () => {
    // Same id, same actor, a different `stable_id`: the id set is unchanged, so
    // only the entry digests the lock carries can see it.
    const rel = ".ksor/takedowns.yaml";
    const before = readFileSync(path.join(fixture.root, rel), "utf8");
    writeFileSync(
      path.join(fixture.root, rel),
      before.replace("stable_id: knowledge/denied", "stable_id: knowledge/revoked"),
    );
    // The lock is re-written so the FILE hash agrees; only the entry moved.
    const lockBefore = readFileSync(path.join(fixture.root, "build.lock.json"), "utf8");
    const lock = JSON.parse(lockBefore) as Record<string, unknown>;
    lock["ledger_sha256"] = sha256Text(readFileSync(path.join(fixture.root, rel), "utf8"));
    writeFileSync(path.join(fixture.root, "build.lock.json"), JSON.stringify(lock, null, 2));
    const r = stage(fixture);
    restore(rel, before);
    writeFileSync(path.join(fixture.root, "build.lock.json"), lockBefore);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toContain("ksor-ledger-amended");
    expect(r.stderr).toContain("2026-08-20T10:00:00Z-aaaaaa");
  });

  /**
   * The lock is hand-editable and travels in the SAME change as the ledger, so
   * it cannot prove on its own that an entry was never deleted — the reasoning
   * that gave the emitted checker a git-history baseline. The site is the
   * surface that publishes, and it had only the lock: recorded a denial,
   * committed it, deleted the entry, recomputed `ledger_sha256` and emptied
   * `ledger_entries`, and the denied document was staged again with exit 0.
   */
  it("a denial deleted from BOTH the ledger and the lock is caught by git history", () => {
    const repo = path.join(work, "history");
    const f = writeRecord(repo);
    const git = (...args: string[]): void => {
      const r = spawnSync("git", args, { cwd: f.root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    };
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "T");
    git("add", "-A");
    git("commit", "-qm", "record with the denial in the ledger");

    const rel = ".ksor/takedowns.yaml";
    const ledger = readFileSync(path.join(f.root, rel), "utf8");
    writeFileSync(
      path.join(f.root, rel),
      ledger.replace(
        `- id: 2026-08-20T10:00:00Z-aaaaaa
  stable_id: knowledge/denied
  scope: node
  expected: present
  by: human:ciso
  at: 2026-08-20T10:00:00Z
`,
        "",
      ),
    );
    // The forgery: a lock that AGREES with the shrunken ledger.
    writeLock(f.root);
    const r = stage(f);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toContain("ksor-ledger-shrank");
    expect(r.stderr).toContain("2026-08-20T10:00:00Z-aaaaaa");
    expect(r.stderr).toContain("git history");
    expect(existsSync(f.stage)).toBe(false);
  });

  /** `ksor build` was told to go on, so a line that looks like its refusal is a false alarm. */
  it("on a short clone it publishes, and says what it compared with, in no refusal's words", () => {
    const f = writeRecord(path.join(work, "short"));
    const git = (...args: string[]): void => {
      const me = [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
      ];
      const r = spawnSync("git", [...me, ...args], { cwd: f.root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    };
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "one");
    git("commit", "-q", "--allow-empty", "-m", "two");
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: f.root, encoding: "utf8" });
    writeFileSync(path.join(f.root, ".git/shallow"), head.stdout);
    writeLock(f.root);

    const r = stage(f);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/note: .*not every past withdrawal was checked/);
    expect(r.stderr).toContain("build.lock.json");
    expect(r.stderr).toContain("git fetch --unshallow");
    expect(r.stderr).not.toMatch(/ksor-ledger-unverifiable|error|fix:/);
  });

  it("an as_of that is not an instant refuses instead of admitting everything", () => {
    // NaN made every date comparison false, which is fail-OPEN on both sides:
    // a policy effective in 2030 was published as current and carried no badge.
    for (const bad of ["not-a-date", "yesterday", "2026-08-25"]) {
      writeLock(fixture.root, { asOf: bad });
      const r = stage(fixture);
      expect(r.status, `as_of ${bad} was accepted`).not.toBe(0);
      expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
      expect(r.stderr).toContain("as_of");
    }
    writeLock(fixture.root);
  });

  it("a ksor_version the site cannot compare refuses instead of passing the outdated gate", () => {
    for (const bad of ["999", "next"]) {
      writeLock(fixture.root, { ksorVersion: bad });
      const r = stage(fixture);
      expect(r.status, `ksor_version ${bad} was accepted`).not.toBe(0);
      expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
      expect(r.stderr).toContain("ksor_version");
    }
    writeLock(fixture.root);
  });

  it("a lock built with drafts shown refuses a plain build — the switch must agree both ways", () => {
    // One accidental `KSOR_DRAFTS=show ksor build` committed would otherwise
    // publish every draft on every later production deploy, with no
    // environment signal and nothing red; noindex is a hint, not a control.
    writeLock(fixture.root, { drafts: "shown" });
    const r = stage(fixture);
    writeLock(fixture.root);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("KSOR_DRAFTS");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  /**
   * `assetTarget` checked that the resolved LINK PATH stays under the record,
   * then followed the link with `statSync`/`readFileSync`, so a symlink inside
   * `knowledge/` published any file the build could read under the record's own
   * name (real run, 2026-08-25: `TOP-SECRET-OUTSIDE-THE-RECORD` staged as
   * `guides/leak.png`). The record loader refuses a symlink by name, so both
   * halves are asserted here: the refusal fires, and nothing is staged.
   */
  it("a symlinked asset is refused as ksor-symlink and never staged", () => {
    const outside = path.join(work, "OUTSIDE-SECRET.txt");
    writeFileSync(outside, "TOP-SECRET-OUTSIDE-THE-RECORD\n");
    const link = path.join(fixture.root, "knowledge", "guides", "leak.png");
    symlinkSync(outside, link);
    const doc = path.join(fixture.root, "knowledge", "guides", "getting-started.md");
    const before = readFileSync(doc, "utf8");
    writeFileSync(doc, `${before}\n![leak](./leak.png)\n`);
    writeLock(fixture.root);
    const r = stage(fixture);
    rmSync(link);
    writeFileSync(doc, before);
    writeLock(fixture.root);
    expect(r.status, r.stderr).not.toBe(0);
    // The stage used to re-walk the tree itself and see the link as an ordinary
    // asset, so the lock read stale before the checker ever ran and the operator
    // was handed `ksor-lock-stale` — a diagnosis naming the wrong problem and a
    // fix (`ksor build`) that could not apply. The record must refuse the LINK,
    // by name. (`ksor-link-dead` on the linking document prints first only
    // because refusals sort by path; both are the symlink, said twice.)
    expect(r.stderr).not.toContain("ksor-lock-stale");
    expect(r.stderr).toContain("ksor-symlink: knowledge/guides/leak.png");
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-[a-z-]+: knowledge\//);
    expect(existsSync(fixture.stage)).toBe(false);
  });

  /**
   * Finder writes `.DS_Store` the first time an adopter opens `knowledge/`.
   * The record loader skips it, so `ksor build` can never list it in the lock;
   * the stage re-walked the tree with no exclusions, saw a file the lock did
   * not have, and refused `ksor-lock-stale` — whose own fix line says to run
   * `ksor build`, which writes the identical lock. Every local `pnpm build` on
   * a mac was unbuildable and unfixable, and the scaffold's gitignore hides the
   * file from review.
   */
  it("an OS junk file in the record does not make the build unfixable", () => {
    const junk = path.join(fixture.root, "knowledge", ".DS_Store");
    writeFileSync(junk, Buffer.from([0x00, 0x00, 0x00, 0x01]));
    const r = stage(fixture);
    rmSync(junk);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(fixture.stage, ".DS_Store"))).toBe(false);
  });

  /**
   * Assets were absent from the lock entirely, so the bytes the site publishes
   * for every image were never compared against anything `ksor build` checked.
   * Real run: replacing `knowledge/guides/diagram.png` after the lock was
   * written → exit 0, tampered bytes staged and published. For a record whose
   * diagrams and PDFs carry the substance, "a projection only publishes what
   * was checked" stopped at the markdown.
   */
  it("an asset whose bytes changed since the lock refuses, naming it", () => {
    const file = path.join(fixture.root, "knowledge", "guides", "diagram.png");
    const before = readFileSync(file);
    writeFileSync(file, PNG_EDITED);
    const r = stage(fixture);
    writeFileSync(file, before);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("guides/diagram.png");
    expect(existsSync(fixture.stage)).toBe(false);
  });

  /**
   * The other half of the same ordering: bytes that are not a PNG at all are a
   * RECORD problem, and the record is judged by its own rules before the lock's
   * file-by-file claim is asked (see `assertLockCoversTree`). This one used to
   * be reported as a stale lock, whose fix — re-run `ksor build` — leads to
   * this refusal anyway, one step later and under the wrong name.
   */
  it("bytes that are not an image are refused as ksor-asset-corrupt, not as a stale lock", () => {
    const file = path.join(fixture.root, "knowledge", "guides", "diagram.png");
    const before = readFileSync(file);
    writeFileSync(file, Buffer.from("TAMPERED-ASSET-BYTES"));
    const r = stage(fixture);
    writeFileSync(file, before);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-asset-corrupt: knowledge\/guides\/diagram\.png/);
    expect(existsSync(fixture.stage)).toBe(false);
  });

  it("still builds when every control file is the one the lock recorded", () => {
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("denied.md");
  });
});

/**
 * A SIM is a page the record carries — `<name>.sim.html`, framed click-to-load
 * at the point in the prose its link sits at (`lib/embed-rule.ts`). It is an
 * ASSET, not a study attachment: named freely, many per document, and reaching
 * a reader only through a link in a document that survived every filter.
 *
 * Which makes its governance entirely inherited, and worth asserting rather
 * than assuming — a sim is the one asset that becomes a URL of its own, so a
 * copy that escapes the filter is not an unreferenced byte in the bundle, it is
 * a page anyone can open. The four states below are the ones that decide it.
 */
describe("a carried sim inherits its document's governance", () => {
  let work: string;
  let fixture: Fixture;
  let publicSims: string;

  /** Put `link` in this document's body, where an author would write it. */
  const linkFrom = (root: string, rel: string, target: string): void => {
    const file = path.join(root, "knowledge", rel);
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("Body of", `[Play it](${target} "embed")\n\nBody of`),
    );
  };

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-site-sims-")));
    fixture = writeRecord(path.join(work, "record"));
    publicSims = path.join(fixture.site, "public", "sims");
    const knowledge = path.join(fixture.root, "knowledge");
    const sim = (rel: string, marker: string): void =>
      writeFileSync(path.join(knowledge, rel), `<!doctype html><title>${marker}</title>\n`);

    sim("pubsim.sim.html", "PUBSIMBODY");
    linkFrom(fixture.root, "public-policy.md", "pubsim.sim.html");
    sim("secret/plansim.sim.html", "SECRETSIMBODY");
    linkFrom(fixture.root, "secret/plan.md", "plansim.sim.html");
    sim("deniedsim.sim.html", "DENIEDSIMBODY");
    linkFrom(fixture.root, "denied.md", "deniedsim.sim.html");
    sim("archive/gonesim.sim.html", "ARCHIVESIMBODY");
    linkFrom(fixture.root, "archive/gone.md", "gonesim.sim.html");
    // Linked by nothing. The record has never refused an unreferenced asset,
    // so what has to be true is that it never reaches a url either.
    sim("orphan.sim.html", "ORPHANSIMBODY");
    writeLock(fixture.root);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("a public document's sim is staged and published where it can be served", () => {
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("pubsim.sim.html");
    // The record path is the identity, and `.sim.html` becomes `.html`.
    expect(readFileSync(path.join(publicSims, "pubsim.html"), "utf8")).toContain("PUBSIMBODY");
  });

  it("and published apart from the site: the author's page is data, not the page itself", () => {
    const published = path.join(publicSims, "pubsim.html");
    expect(readFileSync(published, "utf8")).not.toContain("<!doctype html><title>PUBSIMBODY");

    // An earlier version left the author's page here as it was written. Nothing
    // about its size or its date may keep it.
    const raw = "<!doctype html><title>LEFTBEHIND</title>\n";
    const { size } = statSync(published);
    writeFileSync(published, raw.padEnd(size, " "));
    utimesSync(published, new Date(), new Date(Date.now() + 3_600_000));
    expect(statSync(published).size).toBe(size);
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(published, "utf8")).not.toContain("LEFTBEHIND");
    expect(readFileSync(published, "utf8")).toContain("PUBSIMBODY");

    // The same page again is left alone, so a build does not touch what did not change.
    const { mtimeMs } = statSync(published);
    expect(stage(fixture).status).toBe(0);
    expect(statSync(published).mtimeMs).toBe(mtimeMs);
  });

  it("an internal document's sim reaches no public build, bytes or name", () => {
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("secret/plansim.sim.html");
    expect(existsSync(path.join(publicSims, "secret", "plansim.html"))).toBe(false);
    expect(bytesOf(publicSims).toString("utf8")).not.toContain("SECRETSIMBODY");
  });

  it("and the internal viewer, who may read the document, gets its sim", () => {
    const r = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("secret/plansim.sim.html");
    expect(readFileSync(path.join(publicSims, "secret", "plansim.html"), "utf8")).toContain(
      "SECRETSIMBODY",
    );
  });

  it("a taken-down document's sim is denied with it — node and subtree alike", () => {
    // Widest possible viewer, so nothing here is explained by the audience
    // filter: a takedown beats every other consideration, for every viewer.
    const r = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(r.status, r.stderr).toBe(0);
    const staged = walkFiles(fixture.stage);
    expect(staged).not.toContain("deniedsim.sim.html");
    expect(staged).not.toContain("archive/gonesim.sim.html");
    const published = bytesOf(publicSims).toString("utf8");
    expect(published, "a denied document's sim was published").not.toContain("DENIEDSIMBODY");
    expect(published, "a subtree denial's sim was published").not.toContain("ARCHIVESIMBODY");
  });

  /**
   * The order the cases above happen to run in is what makes them pass: the
   * public build comes FIRST, so `public/sims/` has never held the internal
   * sim when it is asserted absent. Reverse it — the documented sequence, since
   * `KSOR_AUDIENCE=public,internal pnpm build` beside a plain `pnpm build` is
   * how a record produces its two staged surfaces — and the internal sim is
   * still sitting there, at a live URL, in a directory `.gitignore` hides.
   *
   * `publishSims` copied and never pruned, and static export ships `public/`
   * verbatim, so the narrower build inherits every byte the wider one left.
   * Nothing else would have gone red: the STAGE is correct in both builds, and
   * every existing assertion reads the stage or a directory that happened to
   * be clean (2026-08-25 review, second BLOCKING finding).
   */
  it("a wider build's sim does not survive into the next narrower one", () => {
    const wide = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(wide.status, wide.stderr).toBe(0);
    expect(
      existsSync(path.join(publicSims, "secret", "plansim.html")),
      "the two-audience build did not publish the internal sim, so this proves nothing",
    ).toBe(true);

    const narrow = stage(fixture);
    expect(narrow.status, narrow.stderr).toBe(0);
    expect(
      existsSync(path.join(publicSims, "secret", "plansim.html")),
      "the internal sim survived a public-only build and is served at /sims/secret/plansim.html",
    ).toBe(false);
    expect(bytesOf(publicSims).toString("utf8")).not.toContain("SECRETSIMBODY");
    // …and the public one is still there, so this prunes rather than empties.
    expect(readFileSync(path.join(publicSims, "pubsim.html"), "utf8")).toContain("PUBSIMBODY");
  });

  it("a sim no document links is never published, so it is never a url", () => {
    const r = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(r.status, r.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("orphan.sim.html");
    expect(existsSync(path.join(publicSims, "orphan.html"))).toBe(false);
  });
});

/**
 * The stage is a deterministic function of the record, the ledger and the
 * lock, so the SECOND evaluation of one build must find the stage it wants
 * already there and touch nothing (`stageHolds`). That check is not a saving:
 * a wipe-and-refill has a window in which the stage is not the record, and an
 * evaluation that has already returned is reading it — the shape that shorted
 * 27 of 48 measured runs and PUBLISHED the result.
 *
 * `stageHolds` compares a COUNT before it compares bytes, so one path emitted
 * twice makes it answer false forever: the plan holds n+1 entries, the disk
 * holds n, and every evaluation wipes and refills a stage that was already
 * correct. The count is invisible from outside the module; what it decides is
 * not, and that is what these assert.
 */
describe("the stage holds when nothing changed", () => {
  let work: string;
  let fixture: Fixture;

  /** Identity and last write of every staged file — what a rewrite moves. */
  const stamps = (dir: string): Record<string, string> =>
    Object.fromEntries(
      walkFiles(dir).map((rel) => {
        const s = statSync(path.join(dir, rel));
        return [rel, `ino ${s.ino} · mtime ${s.mtimeMs}`] as const;
      }),
    );

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-holds-")));
    fixture = writeRecord(path.join(work, "record"));
    // A deck named after its document, linked from the document the way an
    // author would link it. Legal in the record — the checker resolves the
    // target to its parent concept and admits it — and staged by POSITION,
    // because its parent survived every filter. Probing the filesystem for
    // link targets then found it a SECOND time, as an asset.
    writeFileSync(
      path.join(fixture.root, "knowledge", "public-policy.flashcards.yaml"),
      "cards:\n  - front: What is the record?\n    back: The governed markdown.\n",
    );
    const doc = path.join(fixture.root, "knowledge", "public-policy.md");
    writeFileSync(
      doc,
      readFileSync(doc, "utf8").replace(
        "Body of",
        "[Cards](./public-policy.flashcards.yaml)\n\nBody of",
      ),
    );
    writeLock(fixture.root);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("a companion the document links is staged once, and the second evaluation rewrites nothing", () => {
    const first = stage(fixture);
    expect(first.status, first.stderr).toBe(0);
    expect(walkFiles(fixture.stage).filter((f) => f.endsWith(".flashcards.yaml"))).toEqual([
      "public-policy.flashcards.yaml",
    ]);

    const before = stamps(fixture.stage);
    const second = stage(fixture);
    expect(second.status, second.stderr).toBe(0);
    expect(
      stamps(fixture.stage),
      "the stage was wiped and refilled though the record, the ledger and the lock all stood still",
    ).toEqual(before);
  });

  it("…and an edit still rewrites it, so the observation above can move", () => {
    const first = stage(fixture);
    expect(first.status, first.stderr).toBe(0);
    const before = stamps(fixture.stage);

    const doc = path.join(fixture.root, "knowledge", "public-policy.md");
    const original = readFileSync(doc, "utf8");
    writeFileSync(doc, original.replace("Body of", "EDITEDBODY\n\nBody of"));
    writeLock(fixture.root);
    const second = stage(fixture);
    writeFileSync(doc, original);
    writeLock(fixture.root);
    expect(second.status, second.stderr).toBe(0);
    expect(stamps(fixture.stage)).not.toEqual(before);
  });
});

/**
 * One development evaluation that the record changes under: stage, delete a
 * document, move another out of its folder the way `git mv` leaves it, narrow a
 * third to an audience this viewer does not hold, and wait for the record
 * watcher to carry that into the stage.
 *
 * The moved document's ARRIVAL is the signal, not a timeout. The changes are
 * synchronous, so no refresh can run between them, and a refresh runs
 * synchronously too: once the arrival is on disk, the refresh that wrote it has
 * finished, and it planned from a record that had already lost the others.
 */
const REFRESH_HARNESS = `
import { existsSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
const walk = (dir, prefix = "") =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name), prefix + e.name + "/") : [prefix + e.name],
    )
    .sort();

const stage = path.resolve(knowledgeSourceDir());
const record = path.resolve("../../knowledge");
const before = walk(stage);
// Let the watcher come up first: off macOS and Windows it is Node's own
// implementation, one watcher per directory.
await sleep(500);
rmSync(path.join(record, "doomed.md"));
renameSync(path.join(record, "leaving", "moved.md"), path.join(record, "arrived.md"));
rmdirSync(path.join(record, "leaving"));
const narrowed = path.join(record, "narrowed.md");
writeFileSync(narrowed, readFileSync(narrowed, "utf8").replace("audience: [public]", "audience: [internal]"));
const arrival = path.join(stage, "arrived.md");
const deadline = Date.now() + 15_000;
while (!existsSync(arrival) && Date.now() < deadline) await sleep(50);
console.log(JSON.stringify({ before, after: walk(stage), arrived: existsSync(arrival) }));
`;

/** A document that breaks a rule arrives while the preview runs, and is then put right. */
const REFUSED_HARNESS = `
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const said = [];
console.error = (text) => said.push(String(text));
const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
const stage = path.resolve(knowledgeSourceDir());
await sleep(500);
said.length = 0;
const until = async (done) => {
  const deadline = Date.now() + 15_000;
  while (!done() && Date.now() < deadline) await sleep(50);
};
const file = path.resolve("../../knowledge/returns.md");
const good = ${JSON.stringify(STABLE("Returns", "How a return works", "public"))};
writeFileSync(file, good.replace(/ {2}audience: .*\\n/, ""));
await until(() => said.length > 0);
const refused = [...said];
writeFileSync(file, good);
await until(() => existsSync(path.join(stage, "returns.md")));
console.log(JSON.stringify({ refused, shown: existsSync(path.join(stage, "returns.md")) }));
`;

/** Many documents break a rule at once, and then the preview starts a program. */
const MANY_REFUSED_HARNESS = `
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

let said = "";
console.error = (text) => (said = String(text));
const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
knowledgeSourceDir();
await sleep(500);
said = "";
const bad = ${JSON.stringify(STABLE("Returns", "How a return works", "public"))}.replace(/ {2}audience: .*\\n/, "");
for (let i = 0; i < 600; i += 1) writeFileSync(path.resolve("../../knowledge/returns-" + i + ".md"), bad);
const deadline = Date.now() + 30_000;
while (!said.includes("returns-599.md") && Date.now() < deadline) await sleep(50);
const started = spawnSync(process.execPath, ["--version"]);
console.log(JSON.stringify({ said: said.length, status: started.status, error: String(started.error ?? "") }));
`;

/**
 * `pnpm dev` carries the record into the stage as the owner writes it, and a
 * removal is part of that. It was not: the refresh wrote every new and edited
 * file and removed none, so a document deleted while the dev server ran went
 * on answering 200 at its url and stayed in the sidebar, and a moved one was
 * listed twice, once at each path, until a restart. The comment on
 * `refreshStage` held removals back on a 2026-08-18 measurement that a deleted
 * staged file took the dev server down; re-measured on fumadocs-mdx 15.4.0 and
 * Next 16.3.3 the server recovers on its own, so the refresh now removes what
 * its plan no longer holds.
 */
describe("the dev refresh carries removals into the stage", () => {
  let work: string;
  let fixture: Fixture;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-refresh-")));
    fixture = writeRecord(path.join(work, "record"));
    const knowledge = path.join(fixture.root, "knowledge");
    mkdirSync(path.join(knowledge, "leaving"), { recursive: true });
    writeFileSync(
      path.join(knowledge, "doomed.md"),
      STABLE("Doomed DOOMEDTITLE", "DOOMEDDESC", "public"),
    );
    writeFileSync(
      path.join(knowledge, "leaving", "moved.md"),
      STABLE("Moved MOVEDTITLE", "MOVEDDESC", "public"),
    );
    writeFileSync(
      path.join(knowledge, "narrowed.md"),
      STABLE("Narrowed NARROWEDTITLE", "NARROWEDDESC", "public"),
    );
    writeFileSync(path.join(fixture.site, "refresh.mjs"), REFRESH_HARNESS);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("a deleted document, a moved one's old path, the folder it emptied and a narrowed one leave the stage", () => {
    const clean = { ...process.env };
    delete clean["KSOR_AUDIENCE"];
    delete clean["KSOR_DRAFTS"];
    const r = spawnSync(process.execPath, ["refresh.mjs"], {
      cwd: fixture.site,
      encoding: "utf8",
      env: { ...clean, NODE_ENV: "development" },
      timeout: EVALUATION_TIMEOUT_MS,
    });
    expect(r.status, `${r.stderr}${String(r.error ?? "")}`).toBe(0);
    const { before, after, arrived } = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as {
      before: string[];
      after: string[];
      arrived: boolean;
    };

    // What the change removes was staged, so its absence below means something.
    expect(before).toEqual(
      expect.arrayContaining(["doomed.md", "leaving/index.md", "leaving/moved.md", "narrowed.md"]),
    );
    expect(
      arrived,
      `the watcher never carried the move in; the stage held ${after.join(", ")}`,
    ).toBe(true);
    // Exactly these are gone and exactly the one arrived: nothing the record
    // still holds went with them, and the moved document is listed once.
    expect(before.filter((f) => !after.includes(f))).toEqual([
      "doomed.md",
      "leaving/index.md",
      "leaving/moved.md",
      "narrowed.md",
    ]);
    expect(after.filter((f) => !before.includes(f))).toEqual(["arrived.md"]);
    expect(
      existsSync(path.join(fixture.stage, "leaving")),
      "the folder the move emptied is still in the stage",
    ).toBe(false);
  });
});

/**
 * Reported by a new owner (2026-12-23): their first document had no audience,
 * and the preview answered 500 at its address, then 404. The log held a page
 * of the framework's own words and nothing that named the document.
 */
describe("the dev refresh says why a document is not shown", () => {
  it("prints the rule and its fix once, and shows the document when it is put right", () => {
    const work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-refused-")));
    try {
      const fixture = writeRecord(path.join(work, "record"));
      writeFileSync(path.join(fixture.site, "refused.mjs"), REFUSED_HARNESS);
      const r = spawnSync(process.execPath, ["refused.mjs"], {
        cwd: fixture.site,
        encoding: "utf8",
        env: { ...process.env, KSOR_AUDIENCE: "public,internal", NODE_ENV: "development" },
        timeout: EVALUATION_TIMEOUT_MS,
      });
      expect(r.status, `${r.stderr}${String(r.error ?? "")}`).toBe(0);
      const { refused, shown } = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as {
        refused: string[];
        shown: boolean;
      };
      expect(refused).toHaveLength(1);
      expect(refused[0]).toContain("ksor-audience-missing: knowledge/returns.md");
      expect(refused[0]).toContain("fix: ");
      expect(shown, "the corrected document never arrived").toBe(true);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  // What was said is remembered in the environment, and the system starts no
  // program with 128 KB in one variable: git first, which reads the ledger's past.
  it("can still start a program after a refusal of hundreds of documents", () => {
    const work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-many-")));
    try {
      const fixture = writeRecord(path.join(work, "record"));
      writeFileSync(path.join(fixture.site, "many.mjs"), MANY_REFUSED_HARNESS);
      const r = spawnSync(process.execPath, ["many.mjs"], {
        cwd: fixture.site,
        encoding: "utf8",
        env: { ...process.env, KSOR_AUDIENCE: "public,internal", NODE_ENV: "development" },
        timeout: EVALUATION_TIMEOUT_MS,
      });
      expect(r.status, `${r.stderr}${String(r.error ?? "")}`).toBe(0);
      const seen = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as { said: number };
      expect(seen.said).toBeGreaterThan(128 * 1024);
      expect(seen).toMatchObject({ status: 0, error: "" });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

/**
 * A build tool may not hang on a lock file, and this one did — twice, live:
 * `pnpm dev` repeating "waiting on .staged-knowledge.lock" on every request
 * with no build running, until the file was deleted by hand.
 *
 * The mechanism is not exotic. A holder killed mid-stage (Ctrl-C on `pnpm dev`,
 * a cancelled CI job, an OOM) never runs the `finally` that removes its lock,
 * so a lock outliving its holder is ordinary — and the waiter breaks one only
 * when the recorded pid is GONE. A pid that has since been recycled reads as
 * alive, and on Linux a recycled pid owned by another user reads as alive
 * through EPERM as well, so the waiter polls forever.
 *
 * Breaking the lock on a timeout is NOT the fix: `fillStage` removes the stage
 * and refills it IN PLACE, so a lock broken under a live holder hands the next
 * reader a half-written record — the 27-of-48 partial stage this file already
 * carries scar tissue for. So it refuses, and the refusal carries the evidence.
 */
describe("the stage lock refuses rather than waiting forever", () => {
  let work: string;
  let fixture: Fixture;
  let lockFile: string;

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-lock-")));
    fixture = writeRecord(path.join(work, "record"));
    lockFile = `${fixture.stage}.lock`;
    writeLock(fixture.root);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  /** A lock held by a process that is certainly alive, taken `agoMs` ago. */
  const holdLock = (pid: number, agoMs: number): void => {
    writeFileSync(lockFile, String(pid));
    const when = new Date(Date.now() - agoMs);
    utimesSync(lockFile, when, when);
  };

  it("a lock held past the give-up point refuses ksor-stage-locked with its evidence", () => {
    // THIS test runner's pid: alive beyond argument, so `lockIsAbandoned`
    // cannot break the lock — which is exactly the state that used to spin.
    holdLock(process.pid, 10 * 60_000);
    const r = stage(fixture);
    rmSync(lockFile, { force: true });
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-stage-locked/);
    // The three things an operator needs: which file, which pid, and what the
    // tool actually knows about that pid — never a guess dressed as a fact.
    expect(r.stderr).toContain(".staged-knowledge.lock");
    expect(r.stderr).toContain(String(process.pid));
    expect(r.stderr).toMatch(/alive/);
    expect(r.stderr).toContain("delete");
    // A refusal may not leave a stage behind, like every other refusal here.
    expect(existsSync(fixture.stage), "a refused build left a stage").toBe(false);
  });

  it("a lock with no pid in it is broken, not waited on", () => {
    // The one write that can be interrupted: `wx` creates the file and records
    // the pid in one call, so a blank lock is a holder that died inside it.
    holdLock(NaN, 0);
    writeFileSync(lockFile, "");
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(lockFile), "the broken lock was not released").toBe(false);
  });

  it("…and a lock a live holder took a moment ago is still waited on, then honoured", async () => {
    // The case the lock exists FOR. Held for a beat by a live process, then
    // released: the waiter must sit through it and go on to stage, not refuse.
    holdLock(process.pid, 0);
    const child = spawn(process.execPath, ["stage.mjs"], {
      cwd: fixture.site,
      env: { ...process.env, NODE_ENV: "production" },
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(existsSync(lockFile), "the waiter broke a lock a live holder still held").toBe(true);
    rmSync(lockFile, { force: true });
    expect(await exited, stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("public-policy.md");
  });
});

/**
 * A dev server and a build load the config in several processes at once, and
 * each staged the whole record in turn: on a record of 724 pages that was a
 * minute of waiting before the first page. Seen here by taking a file out of
 * the stage while the evaluation waits: a second staging would put it back.
 */
describe("an evaluation that waited takes the stage it waited for", () => {
  let work: string;
  let fixture: Fixture;
  const DOC = "public-policy.md";

  beforeAll(async () => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-stage-waited-")));
    fixture = writeRecord(path.join(work, "record"));
    writeLock(fixture.root);
    writeFileSync(
      path.join(fixture.site, "waiter.mjs"),
      `import { knowledgeSourceDir } from "./lib/stage-knowledge.ts";
console.log("ready");
try {
  knowledgeSourceDir();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
`,
    );
    // A file changed a moment ago is never taken as unchanged.
    await new Promise((resolve) => setTimeout(resolve, 2_200));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  /** Let an evaluation wait while `meanwhile` happens. */
  const waits = async (
    env: Record<string, string>,
    meanwhile: () => void = () => undefined,
  ): Promise<{ status: number | null; stderr: string }> => {
    writeFileSync(`${fixture.stage}.lock`, String(process.pid));
    const child = spawn(process.execPath, ["waiter.mjs"], {
      cwd: fixture.site,
      env: { ...process.env, KSOR_AUDIENCE: "public", ...env },
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
    await new Promise((resolve) => child.stdout.once("data", resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    meanwhile();
    rmSync(`${fixture.stage}.lock`, { force: true });
    return { status: await exited, stderr };
  };
  /** Stage; then let a second evaluation wait while `meanwhile` happens. */
  const waited = async (
    env: Record<string, string>,
    meanwhile: () => void,
  ): ReturnType<typeof waits> => {
    const first = stage(fixture, { KSOR_AUDIENCE: "public", ...env });
    expect(first.status, first.stderr).toBe(0);
    return waits(env, meanwhile);
  };
  const mark = (): void => rmSync(path.join(fixture.stage, DOC));
  const isMarked = (): boolean => !existsSync(path.join(fixture.stage, DOC));
  // One of the processes a dev server starts, and not the one that speaks.
  const WORKER = { NODE_ENV: "development", KSOR_DEV_VOICE: "1" };

  it.each([
    ["a build", { NODE_ENV: "production" }],
    ["development", WORKER],
  ])("%s: nothing changed, so the record is not staged again", async (_name, env) => {
    const run = await waited(env, mark);
    expect(run.status, run.stderr).toBe(0);
    expect(isMarked(), "the record was staged a second time").toBe(true);
  });

  it("a document changed meanwhile, to the same length and the same date, is staged again", async () => {
    const file = path.join(fixture.root, "knowledge", DOC);
    const [original, { atime, mtime }] = [readFileSync(file, "utf8"), statSync(file)];
    const run = await waited(WORKER, () => {
      writeFileSync(file, original.replace("Body of", "Text of"));
      utimesSync(file, atime, mtime);
    });
    const staged = readFileSync(path.join(fixture.stage, DOC), "utf8");
    writeFileSync(file, original);
    utimesSync(file, atime, mtime);
    expect(run.status, run.stderr).toBe(0);
    expect(staged).toContain("Text of");
  });

  it("and a build refuses it, as it would have without the wait", async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_200));
    const file = path.join(fixture.root, "knowledge", DOC);
    const original = readFileSync(file, "utf8");
    const run = await waited({ NODE_ENV: "production" }, () =>
      writeFileSync(file, original.replace("Body of", "Text of")),
    );
    writeFileSync(file, original);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("ksor-lock-stale");
    expect(existsSync(fixture.stage), "a refused build left its stage on disk").toBe(false);
  });

  it("another viewer's stage is never taken", async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_200));
    const wide = stage(fixture, { KSOR_AUDIENCE: "public,internal" });
    expect(wide.status, wide.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain("secret/plan.md");
    writeFileSync(`${fixture.stage}.lock`, String(process.pid));
    const child = spawn(process.execPath, ["waiter.mjs"], {
      cwd: fixture.site,
      env: { ...process.env, KSOR_AUDIENCE: "public", NODE_ENV: "production" },
    });
    const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
    await new Promise((resolve) => child.stdout.once("data", resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    rmSync(`${fixture.stage}.lock`, { force: true });
    expect(await exited).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("secret/plan.md");
  });

  /**
   * A process stopped in the middle of its work (Ctrl-C, out of memory) leaves
   * the stage as it is at that instant. `wrap` stands in front of the file
   * calls of one evaluation, and `stop()` ends it there.
   */
  const stopped = async (
    env: Record<string, string>,
    wrap: string,
    then: () => void = () => undefined,
  ): Promise<void> => {
    writeFileSync(
      path.join(fixture.site, "stopped.mjs"),
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { rmSync, writeFileSync } = fs;
const stop = () => process.kill(process.pid, "SIGKILL");
let staged = false;
${wrap}
syncBuiltinESMExports();
const { knowledgeSourceDir } = await import("./lib/stage-knowledge.ts");
knowledgeSourceDir();
staged = true;
setTimeout(() => console.log("ready"), 500);
setTimeout(() => {}, 15_000);
`,
    );
    const child = spawn(process.execPath, ["stopped.mjs"], {
      cwd: fixture.site,
      env: { ...process.env, ...env },
    });
    child.stdout.once("data", then);
    const signal = await new Promise((resolve) => child.on("close", (_code, by) => resolve(by)));
    expect(signal, "the evaluation was not stopped where this test means it to be").toBe("SIGKILL");
  };
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 2_200));

  it("a stage that another process was stopped in the middle of removing is not taken", async () => {
    await settled();
    expect(stage(fixture, { KSOR_AUDIENCE: "public" }).status).toBe(0);
    await stopped(
      { KSOR_AUDIENCE: "public,internal", NODE_ENV: "production" },
      `fs.rmSync = (target, options) => {
  if (!String(target).endsWith(".staged-knowledge")) return rmSync(target, options);
  rmSync(target + "/${DOC}");
  stop();
};`,
    );
    const run = await waits({ NODE_ENV: "production" });
    expect(run.status, run.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).toContain(DOC);
  });

  it("nor one whose sims were not brought up to date", async () => {
    await settled();
    const left = path.join(fixture.site, "public", "sims", "secret", "plan.html");
    mkdirSync(path.dirname(left), { recursive: true });
    writeFileSync(left, "left by a build for more readers");
    await stopped(
      { KSOR_AUDIENCE: "public", NODE_ENV: "production" },
      `fs.writeFileSync = (file, ...rest) => {
  writeFileSync(file, ...rest);
  if (String(file).endsWith(".staged-knowledge.json")) stop();
};`,
    );
    const run = await waits({ NODE_ENV: "production" });
    expect(run.status, run.stderr).toBe(0);
    expect(existsSync(left)).toBe(false);
  });

  it("nor one that a running preview for more readers was stopped in the middle of refreshing", async () => {
    // A name the record does not read, so it breaks no rule while it is there.
    const passing = path.join(fixture.root, "knowledge", ".DS_Store");
    await settled();
    await stopped(
      { KSOR_AUDIENCE: "public,internal", NODE_ENV: "development" },
      `fs.writeFileSync = (file, ...rest) => {
  writeFileSync(file, ...rest);
  if (staged && String(file).replaceAll("\\\\", "/").endsWith("/secret/plan.md")) stop();
};`,
      () => {
        // The public site is built beside it, and a file comes and goes.
        const built = stage(fixture, { KSOR_AUDIENCE: "public" });
        expect(built.status, built.stderr).toBe(0);
        writeFileSync(passing, "");
      },
    );
    rmSync(passing);
    expect(walkFiles(fixture.stage)).toContain("secret/plan.md");
    const run = await waits({ NODE_ENV: "production" });
    expect(run.status, run.stderr).toBe(0);
    expect(walkFiles(fixture.stage)).not.toContain("secret/plan.md");
  });

  it("the process that speaks for a dev server still names what is left out", async () => {
    const run = await waited({ NODE_ENV: "development" }, () => undefined);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("knowledge/secret/plan.md (for internal)");
  });
});

/**
 * The lock's freshness claim has to cover the INDEXES, which are the one thing
 * under `knowledge/` the build writes rather than reads — and the one thing the
 * site never copies, because it regenerates its own per-viewer set. So nothing
 * else in this file would notice a committed index that no longer matches what
 * `ksor build` wrote, and the site published it while `ksor ingest` refused the
 * same tree `ksor-lock-stale` (2026-08-25 review). Fail-closed on the door
 * side, but decision 19 asks what the OTHER surface does, in both directions.
 */
describe("the lock's freshness claim covers the generated indexes", () => {
  let work: string;
  let fixture: Fixture;
  let committed: string;

  /** What `ksor build` would have written and committed for `guides/`. */
  const GUIDES_INDEX =
    "# Guides\n\n* [Getting started GUIDETITLE](getting-started.md) - GUIDEDESC\n";
  /**
   * …and for the record root, where `ksor build` lists the WHOLE record —
   * the internal concept included, because the lock is a statement about the
   * record and not about any one viewer's slice of it.
   */
  const ROOT_INDEX =
    "# Acme Handbook\n\n* [Public policy PUBTITLE1](public-policy.md) - PUBDESC1 in one line\n* [Internal note CANARYTITLE](internal-note.md) - CANARYDESC internal only\n";

  beforeAll(() => {
    work = realpathSync(mkdtempSync(path.join(tmpdir(), "ksor-lock-indexes-")));
    fixture = writeRecord(path.join(work, "record"));
    committed = path.join(fixture.root, "knowledge", "guides", "index.md");
    writeFileSync(committed, GUIDES_INDEX);
    writeFileSync(path.join(fixture.root, "knowledge", "index.md"), ROOT_INDEX);
    writeLock(fixture.root);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("an index edited since the lock refuses, naming it", () => {
    // The shape that produces this: a merge resolution leaves one branch's
    // bytes in place and nobody re-runs `ksor build`.
    writeFileSync(committed, `${GUIDES_INDEX}* [A document from the other branch](other.md)\n`);
    const r = stage(fixture);
    writeFileSync(committed, GUIDES_INDEX);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("guides/index.md");
    expect(existsSync(fixture.stage), "a refused build left a stage").toBe(false);
  });

  it("an index the lock never saw refuses too", () => {
    const extra = path.join(fixture.root, "knowledge", "secret", "index.md");
    writeFileSync(extra, "# Secret\n");
    const r = stage(fixture);
    rmSync(extra);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr.split("\n")[0]).toMatch(/^ksor-lock-stale/);
    expect(r.stderr).toContain("secret/index.md");
  });

  /**
   * …and the comparison is against the COMMITTED bytes, never against the ones
   * the stage is about to write. The lock records what `ksor build` generated
   * for the WHOLE record; a per-viewer stage regenerates a SHORTER index by
   * design — `[public]` here omits the internal concept and the internal
   * folder. Comparing the staged bytes would therefore refuse every correct
   * build of any record that has a restricted document, which is most of them.
   */
  it("…and a viewer whose staged index is legitimately shorter still builds", () => {
    const r = stage(fixture);
    expect(r.status, r.stderr).toBe(0);
    const staged = readFileSync(path.join(fixture.stage, "index.md"), "utf8");
    // The two are different objects, and only one of them is the lock's
    // business: the committed index lists the internal concept, the [public]
    // stage's regenerated one may not. Comparing the staged bytes against the
    // lock would refuse this build — a correct build — by design.
    expect(staged, "the staged index is the whole record's, so this proves nothing").not.toContain(
      "CANARYTITLE",
    );
    expect(readFileSync(path.join(fixture.root, "knowledge", "index.md"), "utf8")).toContain(
      "CANARYTITLE",
    );
    expect(staged).not.toBe(ROOT_INDEX);
    // …and staging left the committed indexes exactly where the lock left them.
    expect(readFileSync(committed, "utf8")).toBe(GUIDES_INDEX);
  });
});
