/**
 * Sentences a reader ACTS on, held against what the code actually does.
 *
 * Product principle 1 is that docs are priority #1 — an agent reads them before
 * it runs the product — and AGENTS.md adds that a count or a list rendered into
 * a doc is generated from source with a drift test, or not rendered at all.
 * `verbs-documented` and `env-documented` are that rule applied to two lists;
 * this is it applied to the individual claims that a review found false, each
 * anchored to the thing that decides it: a template's own frontmatter, a
 * schema's declaration, a refusal in the code, a golden capture.
 *
 * Every assertion here failed before its fix, and each names in its message the
 * file:line a reader would have followed. When the CODE changes so that a
 * sentence becomes true (or false) again, this fails on the sentence rather
 * than in production.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

import { countLine } from "./build/held-back.js";
import { releaseNote } from "./release-note.js";

import { verbs } from "./index.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const read = (rel: string): string =>
  rel.startsWith(".changeset/")
    ? releaseNote(repoRoot, rel).text
    : readFileSync(path.join(repoRoot, rel), "utf8");
/** True when this note is still a pending changeset a reviewer can change. */
const isPending = (rel: string): boolean =>
  !rel.startsWith(".changeset/") || releaseNote(repoRoot, rel).pending;

const SCAFFOLD = "packages/ksor/templates/scaffold";

/**
 * One line, single-spaced. Every prose assertion below runs against this:
 * markdown hard-wraps at 80 columns, so a sentence a reader sees whole is
 * split by newlines in the file, and a phrase match against the raw bytes
 * fails on where the wrap happened rather than on what the sentence says.
 */
const flat = (text: string): string => text.replace(/\s+/g, " ");

/** Every fenced block in a markdown document, fences included. */
const fencedBlocks = (text: string): string[] =>
  [...text.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]);

/**
 * `ksor migrate --write` demotes every `approved` document to `draft` unless
 * `--approve-by` names the human doing the approving (migrate/rules.ts
 * STATUS_MAP + the `--approve-by` escape), and a draft reaches NO machine
 * surface. So a runbook that shows `migrate --write` without the flag, followed
 * by `ksor build`, empties the record's llms.txt, its markdown twins and its
 * MCP door — at exit 0, with nothing red.
 *
 * The demotion was disclosed in prose beside three of these blocks and in none
 * of the blocks themselves, which is the half a reader copies.
 */
describe("every runbook that migrates a record shows how to keep it published", () => {
  const RUNBOOKS = [
    ".changeset/okf-native.md",
    "README.md",
    "research/okf-native.md",
    "packages/ksor/README.md",
    "docs/status.md",
  ];

  it.each(RUNBOOKS)("%s — no `migrate --write` block omits --approve-by", (file) => {
    // Structure, not presence: this scans EVERY fenced block, so once a
    // changeset is folded into the changelog it would scan the whole published
    // history and assert today's rule against prose written before it existed.
    // Skipped there rather than run against the wrong text — which is how the
    // first version of this fix turned the case vacuous instead of red.
    if (!isPending(file)) return;
    const offenders = fencedBlocks(read(file))
      // `--write-site` alone only shows the change; nothing is demoted by reading.
      .filter((block) => /ksor migrate\b[^\n]*--write(?![-\w])/.test(block))
      .filter((block) => !block.includes("--approve-by"));
    expect(
      offenders,
      `${file}: a copy-pasteable \`ksor migrate --write\` without \`--approve-by\` ` +
        `demotes every approved document to draft, and the next \`ksor build\` admits ` +
        `nothing to any machine surface. Show the flag in the block, not only in the prose.`,
    ).toEqual([]);
  });

  it("the demotion is stated as a consequence, not only as a mapping", () => {
    // The changeset is the release note an upgrading adopter reads first.
    const text = read(".changeset/okf-native.md");
    expect(text).toContain("--approve-by");
    expect(
      /reaches no machine surface|0 admitted to a machine surface|publishes nothing/i.test(
        flat(text),
      ),
      ".changeset/okf-native.md: says `approved` becomes `draft` but never says what that " +
        "costs — the record's machine surfaces go empty until a human approves.",
    ).toBe(true);
  });
});

/**
 * The starter PUBLISHES on the first build (decision 27 revision 2026-08-25):
 * all five samples ship `status: stable` with a `ksor.approval` naming the
 * producer that generated them, and the emitted policy authorises that actor.
 * It replaces the all-draft starter, whose first build reported `0 admitted to
 * a machine surface` and left the adopter with an empty `llms.txt`.
 *
 * The exchange has a cost and the emitted documents have to carry it: a
 * PRODUCER now appears in the adopter's own `.ksor/governance.yaml`, and an
 * adopter who never reads the samples publishes five documents they did not
 * write. So what these clauses demand is that the two documents the adopter and
 * their coding agent actually read say what shipped approved and how to stop
 * approving it.
 *
 * The premise is ASSERTED rather than used as a guard: a starter that goes back
 * to drafts must fail here, naming the documents to rewrite, instead of quietly
 * making these clauses vacuous.
 */
describe("the emitted scaffold says what its published starter publishes", () => {
  const starterFrontmatter = (): { path: string; status: string; approver: string | null }[] => {
    const dir = path.join(repoRoot, SCAFFOLD, "knowledge");
    const walk = (d: string): { path: string; status: string; approver: string | null }[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(d, e.name);
        if (e.isDirectory()) return walk(full);
        if (!e.name.endsWith(".md") || e.name === "index.md" || e.name.endsWith(".summary.md")) {
          return [];
        }
        const text = readFileSync(full, "utf8");
        const status = /^status:\s*(\S+)\s*$/m.exec(text)?.[1];
        if (status === undefined) return [];
        return [
          {
            path: path.relative(path.join(repoRoot, SCAFFOLD), full),
            status,
            approver: /^ {2}approval: \{ by: "([^"]+)"/m.exec(text)?.[1] ?? null,
          },
        ];
      });
    return walk(dir).sort((a, b) => (a.path < b.path ? -1 : 1));
  };

  it("every starter document ships approved by the starter producer", () => {
    const docs = starterFrontmatter();
    expect(docs.length, "the starter ships no document to judge").toBeGreaterThan(0);
    // One readable line per document, so a failure names the file that moved
    // rather than printing a truncated array of arrays.
    expect(
      docs.map((d) => `${d.path} status=${d.status} approver=${d.approver ?? "none"}`),
      "the starter no longer publishes on the first build — the emitted README, " +
        "AGENTS.md and intake-interview skill describe a record that publishes, and " +
        "every clause below is written against that",
    ).toEqual(docs.map((d) => `${d.path} status=stable approver=ksor-starter/KSOR-STAMP-VERSION`));
  });

  it("the emitted policy authorises the producer, and says to delete it", () => {
    const policy = read(`${SCAFFOLD}/.ksor/governance.yaml`);
    expect(
      policy,
      `${SCAFFOLD}/.ksor/governance.yaml: the samples are approved by ` +
        `ksor-starter/KSOR-STAMP-VERSION, so a policy that does not name it refuses the ` +
        `first build with ksor-approver-unauthorised`,
    ).toContain("ksor-starter/KSOR-STAMP-VERSION");
    expect(
      /delete/i.test(policy),
      `${SCAFFOLD}/.ksor/governance.yaml: a tool holding approval authority in the ` +
        `adopter's own policy is the cost of publishing on day one. Say, in the file, ` +
        `that it goes once the samples do.`,
    ).toBe(true);
  });

  it.each([
    [`${SCAFFOLD}/README.md`, "the human's first read"],
    [`${SCAFFOLD}/AGENTS.md`, "the coding agent's first read"],
  ])("%s says the starter publishes, and who approved it", (file, why) => {
    const text = flat(read(file));
    expect(
      /ksor-starter/.test(text),
      `${file} (${why}): five documents publish on the first build under an approval ` +
        `the adopter did not make. Name the actor that made it where the reader meets it.`,
    ).toBe(true);
    expect(
      /replace|delete/i.test(text) && /approv/i.test(text),
      `${file} (${why}): say what the first act on this record is — replacing the ` +
        `samples — and that the producer leaves the policy with them.`,
    ).toBe(true);
  });
});

/**
 * What `ksor init` emits is decided by the template directory, so the README's
 * list of it is checkable against that directory rather than against memory.
 *
 * The README claimed the takedown ledger was emitted "beside" the policy while
 * its own tree diagram, eight lines below, showed `.ksor/` holding only
 * `governance.yaml` — and the spec states the absence deliberately: an empty
 * ledger would assert an act nobody performed.
 */
describe("the README's list of what `ksor init` emits matches the template", () => {
  const emitted = (rel: string): boolean =>
    readdirSync(path.join(repoRoot, SCAFFOLD, path.dirname(rel))).includes(path.basename(rel));

  it("`.ksor/governance.yaml` IS emitted", () => {
    expect(emitted(".ksor/governance.yaml")).toBe(true);
  });

  it("no README claims init emits a ledger the template does not hold", () => {
    if (emitted(".ksor/takedowns.yaml")) return;
    for (const file of ["README.md", `${SCAFFOLD}/README.md`, "packages/ksor/README.md"]) {
      const claim = /`ksor init` emits[^.]*takedown ledger/.exec(read(file));
      expect(
        claim,
        `${file}: the scaffold template holds no .ksor/takedowns.yaml, so init emits none — ` +
          `the ledger appears at the first \`ksor takedown\`. Offending sentence: ${claim?.[0] ?? ""}`,
      ).toBeNull();
    }
  });
});

/**
 * The emitted AGENTS.md is resident in every agent session of every project,
 * and it had grown to 61,000 characters: Claude Code warns at 40,000 (issue
 * #268). It holds what applies to every task and routes to the packaged docs
 * for the rest, so what is asserted is the size and that no route is dead.
 */
describe("the scaffold's AGENTS.md is short, and routes to pages that ship", () => {
  const agents = (): string => read(`${SCAFFOLD}/AGENTS.md`);

  it("stays under 18,000 characters", () => {
    expect(
      agents().length,
      `${SCAFFOLD}/AGENTS.md is read at the start of every session. Put a how-to in ` +
        "packages/ksor/docs/ and name it in the table at the top, rather than raising this.",
    ).toBeLessThan(18_000);
  });

  it("names every packaged page an agent might need, and only pages that exist", () => {
    const shipped = readdirSync(path.join(repoRoot, "packages/ksor/docs"));
    const table = agents()
      .slice(0, agents().indexOf("\n## "))
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .join("\n");
    const named = [...table.matchAll(/`([a-z-]+\.md)`/g)].map((m) => m[1] as string);
    // `building.md` is `ksor build` for a program; `index.md` is the list itself.
    const unlisted = ["building.md", "index.md"];
    // A page may have a row for each of its sections.
    expect([...new Set(named)].sort()).toEqual(shipped.filter((f) => !unlisted.includes(f)).sort());
  });

  /**
   * An agent read 4,284 words to withdraw one document and 5,749 to go online
   * (2026-12-23), so both runbooks now name the SECTION. A renamed heading would
   * send them back to reading the page.
   */
  it.each(["AGENTS.md", "README.md"])("%s names sections that exist", (file) => {
    const named = [
      ...flat(read(`${SCAFFOLD}/${file}`)).matchAll(
        /`(?:docs\/)?([a-z-]+\.md)`(?:\]\[[a-z-]+\])?(?: →|,)((?: "[^"]+",?)+)/g,
      ),
    ].flatMap(([, page, titles]) =>
      [...titles!.matchAll(/"([^"]+)"/g)].map((title) => ({ page: page!, title: title[1]! })),
    );
    expect(named.length, `${file} names no section at all`).toBeGreaterThan(5);
    const missing = named.filter(
      ({ page, title }) =>
        ![...read(`packages/ksor/docs/${page}`).matchAll(/^#{2,3} (.+)$/gm)].some(
          (heading) => heading[1]!.replace(/`/g, "") === title,
        ),
    );
    expect(missing).toEqual([]);
  });

  // An AI agent in a new owner's part looked for a `docs/` folder and found none (2026-12-23).
  it("links every `docs/` page the starter README names to the page of its own version", () => {
    const readme = read(`${SCAFFOLD}/README.md`);
    const pages = [...readme.matchAll(/`docs\/([a-z-]+)\.md`(\]\[[a-z-]+\])?/g)];
    expect(pages.length).toBeGreaterThan(5);
    const unlinked = pages.filter(([, page, link]) => link !== `][${page!}]`);
    expect(unlinked.map(([text]) => text)).toEqual([]);
    const shipped = readdirSync(path.join(repoRoot, "packages/ksor/docs"));
    for (const page of new Set(pages.map((m) => m[1]!))) {
      expect(shipped).toContain(`${page}.md`);
      expect(readme).toContain(
        `\n[${page}]: https://github.com/panaversity/ksor/blob/@panaversity/ksor@KSOR-STAMP-VERSION/packages/ksor/docs/${page}.md\n`,
      );
    }
  });

  it("names every key `instance.md` may hold, because it says any other is refused", () => {
    const list = /const INSTANCE_KEYS = \[([^\]]*)\]/.exec(
      read("packages/content/src/record/instance.ts"),
    );
    if (list === null) throw new Error("instance.ts: no INSTANCE_KEYS list");
    const keys = [...(list[1] as string).matchAll(/"(\w+)"/g)].map((m) => m[1] as string);
    const told =
      /carries a closed key set:.*?refuses any other key/.exec(flat(agents()))?.[0] ?? "";
    const missing = keys.filter((key) => key !== "format" && !told.includes(`\`${key}\``));
    expect(missing, `${SCAFFOLD}/AGENTS.md tells an agent these keys are refused`).toEqual([]);
  });
});

/**
 * The `## Skills` list is the index a coding agent reads to find out what it
 * can be asked to do, and it had lost a sentence: a later commit inserted the
 * `make-summary` bullet BETWEEN the two lines of the `make-slides` bullet, so
 * one item ended mid-sentence on the word "document" and the other rendered as
 * "…attach it and attach it, so it renders on that document's page."
 *
 * Structure catches this where prose review did not: every list item is one
 * sentence, so every item ends in a full stop, and no directory ships without
 * a line naming it.
 */
describe("the scaffold's Skills list is whole", () => {
  const section = (): string => {
    const text = read(`${SCAFFOLD}/AGENTS.md`);
    const m = /\n## Skills\n([\s\S]*?)\n## /.exec(text);
    if (m === null) throw new Error(`${SCAFFOLD}/AGENTS.md: no "## Skills" section`);
    return m[1] as string;
  };

  /** One entry per bullet, its lazy continuation lines folded in. */
  const items = (): string[] =>
    section()
      .split(/\n(?=- )/)
      .map(flat)
      .map((s) => s.trim())
      .filter((s) => s.startsWith("- "));

  it("names every skill the scaffold ships", () => {
    const shipped = readdirSync(path.join(repoRoot, SCAFFOLD, ".agents", "skills")).sort();
    const missing = shipped.filter((s) => !items().some((i) => i.includes(`skills/${s}/`)));
    expect(
      missing,
      `${SCAFFOLD}/AGENTS.md "## Skills" does not name: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("every bullet is a finished sentence", () => {
    const unfinished = items().filter((i) => !i.endsWith("."));
    expect(
      unfinished,
      `${SCAFFOLD}/AGENTS.md "## Skills": a bullet ends mid-sentence — ${unfinished.join(" | ")}`,
    ).toEqual([]);
  });

  it("no bullet repeats itself", () => {
    for (const item of items()) {
      const words = item.split(" ");
      const repeats = words
        .map((_, i) => words.slice(i, i + 3).join(" "))
        .filter(
          (tri, i) =>
            tri.split(" ").length === 3 &&
            words
              .slice(i + 3)
              .join(" ")
              .startsWith(tri),
        );
      expect(repeats, `${SCAFFOLD}/AGENTS.md "## Skills": duplicated phrase in — ${item}`).toEqual(
        [],
      );
    }
  });
});

/**
 * `env.example` is the ONE emitted file that is copied byte-for-byte rather
 * than prose-translated: `materialize.ts`'s `isTextFile` keys on an extension
 * list plus two hardcoded basenames, and `.example` is in neither. So an npm
 * or bun adopter was told to set three variables "before `pnpm build`" in a
 * project that ships no pnpm files and whose own build script is `npm run` or
 * `bun run`. The conformance guard that forbids a foreign manager's token
 * scans by the same extension list, so it never read this file either.
 *
 * The fix is to name no manager at all in a file no manager's emit can rewrite.
 */
describe("the verbatim-copied scaffold files name no package manager", () => {
  it.each(["env.example"])("%s", (file) => {
    const offenders = flat(read(`${SCAFFOLD}/${file}`))
      .split(" ")
      .filter((w) => /^`?(pnpm|bun|npx)$/.test(w) || w === "npm");
    expect(
      offenders,
      `${SCAFFOLD}/${file} is copied byte-for-byte into the npm and bun scaffolds — ` +
        `naming a manager there is wrong for two of the three. Say "the site build", ` +
        `not "\`pnpm build\`". Found: ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});

/**
 * `--revoke` takes a LEDGER ENTRY id, and the docs pointed at `ksor takedown
 * --ledger` as the way to obtain one — which on a record with no `database:`
 * (the rung `ksor init` emits) refused with exit 1, leaving no tool path to the
 * id at all. The read-only modes are being taught to read the committed ledger,
 * but the durable fact is the one asserted here: the denial that WRITES an
 * entry prints its id, so the id is reachable from the act itself and no
 * document should present `--ledger` as the only route to it.
 */
describe("the way to a takedown entry id does not depend on a database", () => {
  it("the denial echoes the id it just wrote", () => {
    const src = read("packages/content/src/commands.ts");
    expect(
      /recorded as[^\n]*\.ksor\/takedowns\.yaml/.test(flat(src)),
      "packages/content/src/commands.ts no longer echoes the ledger entry id when it " +
        "writes one — the scaffold AGENTS.md and packages/ksor/docs/ingesting.md both " +
        "tell the adopter it does, and it is the only route to the id that never needs " +
        "a database.",
    ).toBe(true);
  });

  it.each([
    [`${SCAFFOLD}/AGENTS.md`, "the agent operating the record"],
    ["packages/ksor/docs/ingesting.md", "the operator following the ingest runbook"],
  ])("%s does not present --ledger as the only route", (file, who) => {
    expect(
      /which\s+`?--ledger`? lists|which\s+`ksor takedown --ledger` lists/.test(flat(read(file))),
      `${file} (${who}): says the entry id is "which --ledger lists", full stop. Name the ` +
        `denial's own echo and the committed ledger too, so a record with no database has a route.`,
    ).toBe(false);
  });
});

/**
 * `ksor.owner` is declared `z.string().min(1).optional()` — the ONE actor-named
 * slot in the profile that is never parsed. Every other one (`generated.by`,
 * `verified[].by`, `ksor.approval.by`, `ksor.deprecated.by`) is built from the
 * `actor` codec and refuses anything malformed.
 *
 * The spec said the convention holds "everywhere" and listed `ksor-actor-form`
 * among the refusals with `ksor.owner` named as the slot `team:<id>` is allowed
 * IN — permission language that reads as a check. It is not one, and `ksor
 * migrate` manufactures the shape it appeared to forbid: a pre-profile
 * `owner: Product` is carried through verbatim and the tree passes `ksor build`.
 * Where spec and code disagree the code wins (AGENTS.md authority rule 1).
 *
 * This asserts the disagreement cannot come back silently: while the schema
 * leaves owner unparsed, the documents must say so; if owner is ever given the
 * actor codec, this fails and asks for the sentences back.
 */
describe("the actor convention is documented as far as it is enforced", () => {
  const ownerIsUnchecked = (): boolean => {
    const src = read("packages/content/src/record/profile.ts");
    const block = /const ksorBlock = z\.object\(\{([\s\S]*?)\n\}\);/.exec(src);
    if (block === null) throw new Error("profile.ts: no ksorBlock literal to read");
    const owner = /^\s*owner:\s*(.+?),\s*$/m.exec(block[1] as string);
    if (owner === null) throw new Error("profile.ts: ksorBlock declares no owner key");
    return !(owner[1] as string).includes("actor");
  };

  /**
   * The VALUE, not the type. `expect(typeof … ).toBe("boolean")` is the
   * assertion this same file post-mortems 50 lines below as one that cannot
   * fail — and it was guarding the fact the two `if (!ownerIsUnchecked())
   * return;` cases below depend on, so giving `owner` the actor codec would
   * have turned all three green while leaving two documents false.
   */
  it("the owner declaration IS unchecked today, and this is where that is pinned", () => {
    expect(
      ownerIsUnchecked(),
      "profile.ts now parses `ksor.owner` with the actor codec — delete the " +
        '"NOT form-checked" sentence from specs/ksor/record/spec.md and the scaffold\'s ' +
        "AGENTS.md, and flip this pin to false. `check.ts` also stops needing the " +
        "reason it records for not falling back to `concept.owner`.",
    ).toBe(true);
  });

  it.each([
    ["specs/ksor/record/spec.md", "the contract"],
    [`${SCAFFOLD}/AGENTS.md`, "what an author is told"],
  ])("%s says `ksor.owner` is not form-checked", (file, why) => {
    if (!ownerIsUnchecked()) return;
    const text = flat(read(file));
    expect(
      /`ksor.owner` is free text and is NOT form-checked|`ksor.owner` is not checked for its shape/.test(
        text,
      ),
      `${file} (${why}): profile.ts declares \`owner\` as a bare string, so no actor form is ` +
        `enforced on it and \`ksor migrate\` carries a pre-profile bare word through. Say that, ` +
        `rather than describing a check that does not run.`,
    ).toBe(true);
  });

  it("no document claims the actor form applies everywhere", () => {
    if (!ownerIsUnchecked()) return;
    for (const file of ["specs/ksor/record/spec.md", `${SCAFFOLD}/AGENTS.md`]) {
      expect(
        /<producer>\/<version>` everywhere/.test(flat(read(file))),
        `${file}: "everywhere" is false while \`ksor.owner\` is unparsed.`,
      ).toBe(false);
    }
  });
});

/**
 * The FIRST line of the published upgrade path was bare `ksor migrate`,
 * annotated "prints the diff, writes nothing". A pre-profile record has no
 * `.ksor/governance.yaml` by definition, and migrate refuses without `--actor`
 * when it must write one — so the preview step exited 1 on every record the
 * runbook is for, before anything downstream could be reached.
 *
 * `--actor` on the preview line is right in BOTH worlds, which is why the
 * assertion below is unconditional. When the refusal covers the dry run, the
 * flag is what makes the step run at all. When it does not — which is where
 * migrate stands today, the guard having gained `&& parsed.write` — the
 * preview still SUBSTITUTES a placeholder actor into the policy it renders in
 * the diff, so a runbook that omits the flag shows the owner a diff naming
 * somebody who does not exist and leaves them to notice.
 *
 * Nothing here is gated on reading the precondition, and that is deliberate:
 * the premise used to be a bare regex over migrate's SOURCE TEXT, every
 * assertion early-returned when it missed, and the only thing guarding it was
 * `expect(typeof … ).toBe("boolean")` — an assertion that cannot fail. Renaming
 * one local (`hadPolicy`) disarmed the whole block silently; and the regex was
 * already reporting a precondition the code had outgrown. The premise is still
 * read, because a change to it changes what a reader must be told, but it is
 * PINNED in a test of its own and it THROWS rather than reporting `false` when
 * it cannot find what it came for.
 */
describe("the migrate preview step runs on the records the runbook is for", () => {
  /**
   * True when migrate refuses a DRY RUN that names no actor — i.e. when the
   * flag is a precondition of the preview rather than a courtesy.
   *
   * Throws when the guard cannot be found at all, because "the rule moved" and
   * "the rule does not apply" are different answers and a bare `.test()`
   * returns the second for both.
   */
  const previewNeedsActor = (): boolean => {
    const src = read("packages/ksor/src/migrate/index.ts");
    const guard = /\n\s*if \(([^)]*parsed\.actor === null[^)]*)\) \{\s*\n\s*return badArgs\(/.exec(
      src,
    );
    if (guard === null) {
      throw new Error(
        "migrate/index.ts: no `parsed.actor === null` guard returning badArgs — the " +
          "precondition this block reads has moved, and its absence is not evidence that " +
          "the preview runs without --actor",
      );
    }
    // `parsed.write` among the operands scopes the refusal to the writing run.
    return !/parsed\.write/.test(guard[1] as string);
  };

  it("the preview does NOT need --actor today, and this is where that is pinned", () => {
    expect(
      previewNeedsActor(),
      "migrate now refuses a dry run with no --actor. That is a stricter contract than the one " +
        "recorded here: say so in this block's comment, and check that every runbook's preview " +
        "line carries the flag (they do — the assertion below is unconditional).",
    ).toBe(false);
  });

  /**
   * A fenced block naming EVERY verb the binary has is the CLI's vocabulary
   * listing — a list of words, not instructions to run in order. That is the
   * only block a `ksor migrate` line may sit in unflagged, and it is exempted
   * by what it IS rather than by what it lacks: the previous filter kept only
   * blocks containing `--`, so a single-line `ksor migrate` fence — the exact
   * defect this block exists for — was dropped before it could be judged.
   */
  const isVerbVocabulary = (block: string): boolean =>
    verbs.every((verb) => new RegExp(`^\\s*ksor ${verb}\\b`, "m").test(block));

  it.each([".changeset/okf-native.md", "README.md", "research/okf-native.md"])(
    "%s — every runnable `ksor migrate` line carries --actor",
    (file) => {
      const bare = fencedBlocks(read(file))
        .filter((block) => !isVerbVocabulary(block))
        .flatMap((block) => block.split("\n"))
        .filter((line) => /^\s*ksor migrate\b/.test(line))
        .filter((line) => !line.includes("--actor"));
      expect(
        bare,
        `${file}: a copy-pasteable \`ksor migrate\` without \`--actor\`. On a pre-profile ` +
          `record there is no .ksor/governance.yaml, so migrate has to write one — and it will ` +
          `not guess who is performing the act (decision 21). Without the flag the write run ` +
          `exits 1 with \`error: bad-args\`, and the preview renders a policy naming a ` +
          `placeholder. Show the flag in the block, not only in the prose.`,
      ).toEqual([]);
    },
  );
});

/**
 * `verified` is the one governance input a document declares about ITSELF and
 * nothing checks against the policy. Record spec §2.3 says so outright — the
 * Governance Policy has no verification family, so `verified[].by` is checked
 * for its actor FORM and for nothing else, and any well-formed `human:` actor
 * promotes the trust tier to `human-reviewed`. That is asymmetric with
 * `ksor.approval.by`, which `resolveApprovers` refuses outright when no rule
 * matches: `ksor.approval.by: human:mallory` is refused by name, and
 * `verified: [{ by: human:mallory }]` is accepted from anyone.
 *
 * The mechanism is a recorded, owner-gated design (closing it means adding a
 * `verification_authorities` family, which widens a public surface), so it
 * stands. What did NOT stand is that the surfaces an adopter and an agent
 * actually read contradicted it, and one of them inverted it: at
 * `KSOR_MIN_TRUST_TIER=human-reviewed` the only document served out of a
 * record was the self-asserting one, carrying the sentence "This sentence was
 * never read by a human being" (found 2026-08-25).
 *
 * So every surface that mentions the tier has to say whose claim it is. These
 * assert against the SERVED bytes and the EMITTED template, not against the
 * prose in this repo, because those are what an agent and an operator get.
 */
describe("every surface says who the trust tier is a claim by", () => {
  /**
   * The premise, read from the policy schema rather than asserted: the closed
   * root key set of `.ksor/governance.yaml` names no verification family, so
   * nothing in the policy can gate `verified`. THROWS when it cannot find what
   * it came for, rather than quietly disarming the block below.
   */
  const policyGatesVerification = (): boolean => {
    const src = read("packages/content/src/record/policy.ts");
    const root = /"\(root\)":\s*\[([^\]]*)\]/.exec(src);
    if (root === null) throw new Error("policy.ts: no `(root)` key list in POLICY_KEYS");
    return /verif/i.test(root[1] as string);
  };

  /** The BYTES an agent receives, from the committed capture of `tools/list`. */
  const servedTool = (name: string): string => {
    const tools = JSON.parse(
      read("packages/ksor/src/__fixtures__/served-surface.golden.json"),
    ) as ReadonlyArray<{ name: string; description?: string }>;
    const tool = tools.find((t) => t.name === name);
    if (tool?.description === undefined) throw new Error(`served surface has no ${name} tool`);
    return flat(tool.description);
  };

  it("reads the policy's key set, and finds no verification family", () => {
    expect(policyGatesVerification()).toBe(false);
  });

  it("the search floor scopes `trust_tier` the way it already scopes `approval`", () => {
    if (policyGatesVerification()) return;
    const search = servedTool("search");
    // The shape the approval sentence already has, applied to the other signal.
    expect(
      search,
      "search's floor tells an agent `approval.checked` is only `policy` and says nothing " +
        "at all about where `trust_tier` comes from — so `human-reviewed` reads as a check " +
        "this record performed. It is the document's own declaration (record spec §2.3).",
    ).toContain("the document's own claim that a human read it");
  });

  it("the read floor does not present the whole governance block as checked", () => {
    if (policyGatesVerification()) return;
    const readTool = servedTool("read");
    expect(
      readTool,
      'read\'s floor says "governance" is what the record "checked and stored". Its ' +
        "`trust_tier` was neither: it was derived from what the document declares about " +
        "itself. Say which fields were checked against what.",
    ).not.toMatch(/carries, checked and stored/);
    expect(readTool).toMatch(/trust_tier/);
  });

  it("the emitted .env.example does not promise the trust floor serves only reviewed work", () => {
    if (policyGatesVerification()) return;
    const whole = read(`${SCAFFOLD}/env.example`);
    // THIS variable's own block. `.ksor/governance.yaml` is named elsewhere in
    // the file, so a whole-file match would pass on a paragraph about audiences.
    const start = whole.indexOf("# The LOWEST trust tier");
    const end = whole.indexOf("KSOR_MIN_TRUST_TIER=", start);
    if (start === -1 || end === -1) throw new Error("env.example: no KSOR_MIN_TRUST_TIER block");
    const block = flat(whole.slice(start, end));
    expect(
      block,
      "`.env.example` tells the operator that `human-reviewed` on a record with no reviews " +
        "serves nothing at all — true only until one document declares its own review, which " +
        "nothing checks. That is the state in which the floor served the self-asserting " +
        "document and no other.",
    ).not.toMatch(/with no reviews serves nothing at all/);
    expect(
      block,
      "the operator raising this floor has to be told, HERE, that the entries under it are " +
        "declared by the document and gated by review of the change — not by the policy",
    ).toMatch(/governance\.yaml/);
  });

  it("the emitted AGENTS.md marks the asymmetry beside the approval it sits next to", () => {
    if (policyGatesVerification()) return;
    const agents = flat(read(`${SCAFFOLD}/AGENTS.md`));
    expect(
      agents,
      "AGENTS.md describes `ksor.approval` as `by an actor the policy authorises` and " +
        "`verified` as simply setting the tier, two lines apart — an author reads them as " +
        "the same kind of act. The policy gates one and not the other.",
    ).toMatch(/verified[\s\S]{0,400}?the policy does not gate WHO may appear here/);
  });
});

/**
 * The emitted AGENTS.md told an adopter, unconditionally, that a document
 * "whose `stale_after` has passed" is not an `llms.txt` entry "at all, so an
 * agent is never handed a withdrawn document as plain prose". It is false about
 * the artefact `ksor build` had just written: admission is decided ONCE, at the
 * build's `as_of`, and static output cannot re-decide itself — so the moment
 * that instant passes, `llms.txt` and the markdown twins keep publishing what
 * `ksor serve`, which evaluates per request, already refuses (record spec §2.5
 * specifies the divergence; the sentence denied it).
 *
 * Nothing in the emitted repo carried the obligation that follows: the shipped
 * workflows had no `schedule`, `vercel.json` has no cron, and the README
 * did not contain the word "stale" once. The whole statement of it was a code
 * comment in this repository (found 2026-08-25).
 */
describe("the emitted docs are true about the artefact they ship with", () => {
  /** Read from the rule, not asserted: only these two keys turn on the clock. */
  const clockDecidesAdmission = (): boolean => {
    const rule = read("packages/content/src/lib/lifecycle-rule.ts");
    return rule.includes("doc.staleAfter !== null") && rule.includes("doc.effectiveFrom !== null");
  };

  it("reads the lifecycle rule, and finds admission decided at an instant", () => {
    expect(clockDecidesAdmission()).toBe(true);
  });

  it("AGENTS.md does not claim a stale document is excluded whenever it goes stale", () => {
    if (!clockDecidesAdmission()) return;
    const agents = flat(read(`${SCAFFOLD}/AGENTS.md`));
    expect(
      agents,
      "`llms.txt` excludes what was stale WHEN THE BUILD RAN. Stated unconditionally, this " +
        "tells an adopter the static half re-decides itself, which is the one thing it " +
        "cannot do — build/lifecycle-notice.ts and record spec §2.5.",
    ).not.toMatch(/one whose `stale_after` has passed are not entries at all/);
  });

  it.each([
    [`${SCAFFOLD}/AGENTS.md`, "the working rules an agent reads"],
    [`${SCAFFOLD}/README.md`, "the operator's own front door"],
  ])("%s names the rebuild obligation the snapshot creates", (file, why) => {
    if (!clockDecidesAdmission()) return;
    const text = flat(read(file));
    expect(
      /stale_after/.test(text),
      `${file} (${why}): nothing in the emitted repo says a build's admissions expire and ` +
        `only a rebuild moves the line. publish.yml asks for one daily, but only once the ` +
        `adopter adds a deploy hook, so if this is unwritten it is nowhere.`,
    ).toBe(true);
    expect(
      /rebuild/i.test(text),
      `${file} (${why}): says stale_after exists but not that a rebuild is what applies it.`,
    ).toBe(true);
  });
});

/**
 * No document may claim the door decides audience PER REQUEST.
 *
 * It does not. `content-gateway/src/compose.ts` reads `KSOR_AUDIENCE` from the
 * environment once at boot into a per-process viewer; the request path never
 * touches it, so every caller holding a valid token for a door gets a
 * byte-identical view of the record. `docs/authorization.md` says exactly that
 * ("Any caller holding a valid token gets the whole record"), and
 * `specs/ksor/serve/spec.md` names per-request visibility filtering as out of
 * scope — and one shipped page said the opposite anyway, under the heading of
 * the requirement it fails.
 *
 * That is the most expensive kind of documentation defect this product can
 * have: it would walk an adopter with genuinely restricted documents into
 * pointing every reader at one door and serving them the internal half. The
 * earlier guards check that a named command EXISTS; this checks the CLAIM,
 * which is the half that was wrong (the same shape as the scaffold's "no
 * document claims that serving publishes").
 */
describe("no document claims the door scopes audience per request", () => {
  /** Shapes that assert it, in any phrasing a rewrite is likely to reach for. */
  const CLAIMS: readonly RegExp[] = [
    /audience scope\s+(?:\*\*)?per[- ]request/i,
    /per[- ]request\s+(?:\*\*)?audience/i,
    /scopes?\s+the\s+audience\s+per\s+request/i,
    /applies\s+the\s+audience[^.]{0,40}per\s+request/i,
  ];

  const pages = readdirSync(path.join(repoRoot, "packages/ksor/docs"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => `packages/ksor/docs/${name}`)
    .concat([`${SCAFFOLD}/README.md`, `${SCAFFOLD}/AGENTS.md`, "README.md"]);

  it.each(pages)("%s", (rel) => {
    const text = read(rel);
    for (const shape of CLAIMS) {
      const hit = shape.exec(text);
      expect(
        hit,
        `${rel} says the door scopes audience per request: ${JSON.stringify(hit?.[0] ?? "")}. ` +
          "It does not — compose.ts resolves the viewer once at boot. A reader who believes " +
          "this points every caller at one door and serves them the restricted half.",
      ).toBeNull();
    }
  });
});

/**
 * `docs/status.md` names the version an adopter can actually install.
 *
 * Authority rule 3 makes that file "the only authority on what is actually
 * built", and it is the first thing a serious evaluator's coding agent reads.
 * It went ELEVEN releases stale before anyone noticed — the failure mode of a
 * fact kept in prose and nowhere else, in a repository shipping several
 * releases a day.
 *
 * Anchored on the PUBLISHED-PACKAGE sentence, not on the version appearing
 * anywhere in the file: the release summary below it names every version ever
 * shipped, so a bare `toContain` passes while the line an evaluator actually
 * reads is eleven releases stale. Found by mutation — the first version of this
 * assertion did not fail on the state it was written for.
 */
describe("docs/status.md names the version that is actually published", () => {
  it("matches packages/ksor/package.json", () => {
    const version = (JSON.parse(read("packages/ksor/package.json")) as { version: string }).version;
    const published = /`@panaversity\/ksor`\s+\*\*([0-9]+\.[0-9]+\.[0-9]+)\*\*\s+on npm/.exec(
      read("docs/status.md"),
    );
    expect(published, "docs/status.md must name the published package version").not.toBeNull();
    expect(
      published?.[1],
      `docs/status.md says the published package is ${published?.[1]}; package.json says ` +
        `${version}. It is the authority on what is built, and the first thing an ` +
        "evaluator's agent reads.",
    ).toBe(version);
  });
});

/**
 * A printed `build_id` is version-scoped, and any document showing one has to
 * say so.
 *
 * `buildIdOf` hashes `ksor_version` along with the record, deliberately — "what
 * produced this" is part of what a publication is. So a captured id is correct
 * for exactly one release, and a tutorial that prints one and tells the reader
 * "your `build_id` will not differ" is false for everyone on a later version.
 * That sentence shipped in 0.0.54's tutorial fix and was already false when
 * 0.0.55 published it, which is how this assertion came to exist: found by
 * walking the published package rather than by reading the diff.
 *
 * The rule is the general one, not the sentence: never show an id without
 * saying what moves it.
 */
describe("documents that print a build_id say what moves one", () => {
  const DOCS = [
    "docs/tutorials/01-hello-world.md",
    "docs/tutorials/02-make-it-yours.md",
    "docs/tutorials/03-governance-in-practice.md",
    "docs/tutorials/04-serve-it.md",
    "packages/ksor/docs/building.md",
    "packages/ksor/README.md",
    "README.md",
  ] as const;

  for (const doc of DOCS) {
    it(`${doc}`, () => {
      let text: string;
      try {
        text = read(doc);
      } catch {
        return; // the document does not exist in this tree; nothing to hold
      }
      // PROXIMITY, not presence. The first version of this assertion asked
      // whether the word "toolchain" appeared anywhere in the file, and the
      // file already used it once for an unrelated reason — so removing the
      // caveat next to the id left it green. Caught by mutation.
      const WINDOW = 700;
      for (const m of text.matchAll(/build_id\s+sha256:[0-9a-f]{8}/g)) {
        const after = text.slice(m.index, m.index + WINDOW);
        expect(
          /toolchain/i.test(after),
          `${doc} prints a concrete build_id at offset ${m.index} and the next ${WINDOW} ` +
            "characters never say the id hashes the TOOLCHAIN as well as the record — so a " +
            "reader on any other ksor version is shown a hash that will not match theirs, " +
            "with nothing nearby explaining why",
        ).toBe(true);
      }
    });
  }
});

/**
 * Every link into `docs/tutorials/` resolves to a file that exists.
 *
 * The tutorials were renumbered into reading order on 2026-09-02, and three
 * documents pointed at the old name — the root README, the package README
 * that ships on npm, and the tutorials index. A stale link there is the first
 * thing an evaluator (or their agent) follows and the last thing anyone
 * re-checks. Relative links and GitHub blob URLs alike are held; the pointer
 * stub left for one release counts as existing, which is the point of it.
 */
describe("every link into docs/tutorials resolves", () => {
  const READMES = ["README.md", "packages/ksor/README.md", "docs/tutorials/README.md"] as const;
  const GH = "https://github.com/panaversity/ksor/blob/main/docs/tutorials/";

  it.each(READMES)("%s", (file) => {
    const text = read(file);
    const targets = new Set<string>();
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1] as string;
      if (href.startsWith(GH)) targets.add(`docs/tutorials/${href.slice(GH.length)}`);
      else if (href.includes("docs/tutorials/"))
        targets.add(href.replace(/^.*?(docs\/tutorials\/)/, "$1"));
      else if (file === "docs/tutorials/README.md" && href.startsWith("./"))
        targets.add(`docs/tutorials/${href.slice(2)}`);
    }
    const missing = [...targets].filter(
      (t) => !existsSync(path.join(repoRoot, t.split("#")[0] as string)),
    );
    expect(
      missing,
      `${file} links to tutorial file(s) that do not exist: ${missing.join(", ")}`,
    ).toEqual([]);
    expect(targets.size, `${file} links into docs/tutorials at all`).toBeGreaterThan(0);
  });
});

/**
 * "Nothing is downloaded at build time, and nothing phones home" (README.md's
 * quick start, repeated by the introduction) is a claim about the ARTIFACT,
 * and Next.js ships with anonymous usage telemetry switched ON: `next build`
 * and `next dev` each post to telemetry.nextjs.org unless
 * `NEXT_TELEMETRY_DISABLED` is set. The scaffold set it nowhere, so every
 * emitted site phoned home on its first build while the README said otherwise.
 *
 * The switch is the process ENVIRONMENT, not `next.config.mjs`. Read in
 * 16.3.3's source: `next build` constructs its `Telemetry` after loading the
 * config (build/index.js:552), but the `next dev` PARENT (cli/next-dev.js:126)
 * never loads the config and still constructs one on exit to record the
 * session — an assignment in the config would have left exactly that event in
 * place, with nothing red. And it is a WRAPPER (`next-no-telemetry.mjs`), not
 * a `VAR=1 next` prefix in the script: the prefix is POSIX syntax that cmd.exe
 * refuses under pnpm and npm on Windows, a platform CI walks `ksor init` on,
 * so it would have traded a quiet leak for a loud break. The wrapper sits
 * behind the site's own scripts, which is where every manager's root script
 * (`pnpm -C system/site build`, `npm --prefix system/site run build`,
 * `cd system/site && bun run build`) and the deploy's `pnpm build` all end
 * up. The emitted-tree half is held in init.integration.test.ts; this half
 * ties the sentence to the bytes.
 */
describe("the scaffold makes 'nothing phones home' true", () => {
  // README.md is the product pitch and its only home, so it is where the claim
  // lives and what this block exists to keep true. It is pinned so the
  // assertions below cannot go vacuous: a README that stops making the claim
  // fails here and asks whether the switch still matters.
  //
  // The introduction tutorial was pinned here too until 2026-09-03, when its
  // §10 mini-walkthrough — which carried the sentence — was replaced by a
  // pointer to hello world. That is the guard working as its own message says:
  // the document stopped making the claim, so the question was asked, and the
  // answer is that the claim belongs to the README, not to a tutorial that no
  // longer walks a build.
  it("README.md makes the claim", () => {
    expect(
      flat(read("README.md")),
      "README.md no longer says nothing phones home — if that was dropped on purpose, " +
        "retire this block with it rather than leaving a guard for a claim nobody makes",
    ).toMatch(/nothing phones home/);
  });

  it("the wrapper hands next an environment with telemetry off", () => {
    expect(
      read(`${SCAFFOLD}/system/site/next-no-telemetry.mjs`),
      `${SCAFFOLD}/system/site/next-no-telemetry.mjs: the child's environment must carry ` +
        "NEXT_TELEMETRY_DISABLED — it is the only switch the `next dev` parent honours",
    ).toMatch(/NEXT_TELEMETRY_DISABLED: "1"/);
  });

  it("every site script that runs next runs it through the wrapper", () => {
    const { scripts } = JSON.parse(read(`${SCAFFOLD}/system/site/package.json`)) as {
      scripts: Record<string, string>;
    };
    const runsNext = Object.entries(scripts).filter(([, body]) => /\bnext\b/.test(body));
    expect(
      runsNext.map(([name]) => name),
      "the site's build and dev scripts run next",
    ).toEqual(expect.arrayContaining(["build", "dev"]));
    for (const [name, body] of runsNext) {
      expect(
        body,
        `${SCAFFOLD}/system/site/package.json script "${name}" runs next with Next.js ` +
          "telemetry ON, and README.md says nothing phones home. Run it as " +
          "`node next-no-telemetry.mjs …` — a `VAR=1 next` prefix breaks under cmd.exe.",
      ).toMatch(/^node next-no-telemetry\.mjs (build|dev|start|typegen)\b/);
    }
  });

  it("the emitted .env.example says where the switch lives", () => {
    expect(
      read(`${SCAFFOLD}/env.example`),
      `${SCAFFOLD}/env.example: an adopter looking for the telemetry switch looks here ` +
        "first — say that it is already set, and where",
    ).toContain("NEXT_TELEMETRY_DISABLED");
  });
});

/**
 * Sentences a 2026-09-02 review of the root README found describing a product
 * that does not ship, each held against the thing that decides it: the
 * scaffold's manifest, the CI workflow, the record checker, the tutorial.
 * Every assertion here was red before its sentence was rewritten.
 */
describe("the README describes the scaffold that ships", () => {
  /** The prose under one heading, up to the next `##`/`###`, flattened. */
  const section = (file: string, heading: string): string => {
    const text = read(file);
    const start = text.indexOf(`\n${heading}\n`);
    if (start === -1) throw new Error(`${file}: no heading ${JSON.stringify(heading)}`);
    const rest = text.slice(start + heading.length + 2);
    const end = rest.search(/\n#{2,3} /);
    return flat(end === -1 ? rest : rest.slice(0, end));
  };

  it("`pnpm serve` serves; `pnpm refresh` publishes", () => {
    // The premise, from the manifest: serve is ONE process that publishes
    // nothing, and the build-ingest-collect chain is a separate script.
    const { scripts } = JSON.parse(read(`${SCAFFOLD}/package.json`)) as {
      scripts: Record<string, string>;
    };
    expect(scripts["serve"]).toBe("ksor serve");
    expect(scripts["refresh"]).toMatch(/^ksor build && .*ingest.* && .*gc$/);
    const served = section("README.md", "### Serve to AI Agents");
    expect(
      served,
      "README.md `### Serve to AI Agents`: `pnpm serve` runs `ksor serve` and nothing " +
        "else — it neither provisions nor ingests, so it is not 'the only command this " +
        "rung needs'. The first-run and re-run story belongs to `pnpm provision` and " +
        "`pnpm refresh`.",
    ).not.toMatch(/`pnpm serve` is the only command this rung needs/);
    // The skip needs BOTH halves — `sameCorpus`, the set of (id, content,
    // governance, toolchain) tuples, AND `sameCommit`, the run's recorded
    // source commit (ingest/build.ts: "a new commit over identical bytes is
    // still a new build fact") — so the sentence has to name the commit.
    const build = read("packages/content/src/ingest/build.ts");
    expect(build).toMatch(/async function sameCorpus\(/);
    expect(build).toMatch(/async function sameCommit\(/);
    expect(served, "README.md: the re-run command is `pnpm refresh`").toMatch(
      /`pnpm refresh`[^.]*unchanged/,
    );
    expect(
      served,
      "README.md: ingest reports `unchanged` only when the source commit matches too — " +
        "a sentence that names documents, governance and toolchain and not the commit " +
        "promises a skip the code refuses",
    ).toMatch(/commit[^.]*unchanged|unchanged[^.]*commit/);
  });

  it("the gate paragraph names what CI runs — no more, no less", () => {
    const jobs = [...read(".github/workflows/ci.yml").matchAll(/^    name: (.+)$/gm)].map(
      (m) => m[1] as string,
    );
    expect(jobs.length, "ci.yml declares named jobs").toBeGreaterThan(5);
    const text = read("README.md");
    const start = text.indexOf("The development gate is defined in");
    if (start === -1) throw new Error("README.md: no gate paragraph");
    const paragraph = flat(text.slice(start, text.indexOf("\n\n", start)));
    expect(
      paragraph,
      "README.md: browser and deployment acceptance have run in ci.yml for weeks — " +
        "say what the gate runs instead of promising it",
    ).not.toMatch(/will join it when a site surface exists/);
    // TWO-WAY: a suite the paragraph names must exist, and a suite CI runs
    // must be named — so removing a job or overclaiming one both go red.
    const PAIRS: ReadonlyArray<readonly [RegExp, RegExp, string]> = [
      [/browser/i, /^Scaffold walkthrough \(browser\)/, "the browser walkthrough (KSOR_E2E)"],
      [/Postgres/, /^Kernel acceptance \(Postgres\)/, "the kernel's Postgres tier"],
      [/Windows/, /^Init acceptance \(Windows\)/, "init on Windows"],
      [/npm and bun/, /^Manager acceptance/, "the npm and bun scaffolds"],
      [/Docker/, /^Container acceptance/, "the emitted Dockerfile on plain Docker"],
    ];
    for (const [keyword, job, what] of PAIRS) {
      const claimed = keyword.test(paragraph);
      const runs = jobs.some((name) => job.test(name));
      expect(
        claimed,
        `README.md's gate paragraph ${claimed ? "names" : "omits"} ${what} while ci.yml ` +
          `${runs ? "runs it" : "has no such job"} — the two must agree. Paragraph: ${paragraph}`,
      ).toBe(runs);
    }
  });

  it("`log.md` is refused and `index.md` is generated — nobody 'manages' either", () => {
    // The premise, from the checker: an authored log.md is refused by name, and
    // a committed index that differs from the generated one is refused too.
    const check = read("packages/content/src/record/check.ts");
    expect(check).toMatch(/slug: "ksor-reserved-name"/);
    expect(check).toMatch(/slug: "ksor-index-stale"/);
    const structure = section("README.md", "## Project Structure");
    expect(
      structure,
      "README.md `## Project Structure`: publishers neither generate nor manage " +
        "`log.md` — the checker refuses an authored one (ksor-reserved-name) and ksor " +
        "never writes one; `index.md` is written by `ksor build` and drift-checked",
    ).not.toMatch(/Publishers generate or manage those files/);
    expect(structure, "README.md: say that an authored `log.md` is refused").toMatch(
      /`log\.md`[^.]*refus/,
    );
    expect(structure, "README.md: say that `index.md` is generated").toMatch(
      /`index\.md`[^.]*generat|generat[^.]*`index\.md`/,
    );
  });

  it.each(["README.md", "packages/ksor/README.md"])(
    "%s's hello-world row says what Part 2 needs",
    (file) => {
      // The premise, from the tutorial: Part 1 is Node only; Part 2 is not.
      const tutorial = read("docs/tutorials/01-hello-world.md");
      const part2 = tutorial.slice(tutorial.indexOf("## Part 2"));
      expect(part2, "the tutorial's Part 2 asks for a Postgres").toMatch(/Postgres/);
      expect(part2, "…and an embedding key").toMatch(/embedding API key/);
      const row = /^\|[^\n]*01 · Hello world[^\n]*$/m.exec(read(file))?.[0];
      if (row === undefined) throw new Error(`${file}: no hello-world row in the tutorials table`);
      expect(
        row,
        `${file}: hello world is "Node only, nothing else" for Part 1 alone — Part 2 needs a ` +
          "Postgres and an embedding key, both free. The row is what a reader picks by.",
      ).not.toMatch(/Node only, nothing else/);
      expect(row, `${file}: the row names the Postgres Part 2 needs`).toMatch(/Postgres/);
      expect(row, `${file}: the row names the key Part 2 needs`).toMatch(/key/);
    },
  );
});

/**
 * The README's project-structure tree is presented as what `ksor init` emits,
 * and nothing held it to the emitted tree — a renamed sample or a moved policy
 * file would have left it wrong with nothing red. So it is parsed and every
 * path it names is looked for in a scaffold freshly emitted by the BUILT CLI,
 * the way the acceptance suite emits one. The tree is a picture, not an
 * inventory: it must say so when it leaves files out, and it does.
 */
describe("the README's project-structure tree names paths `ksor init` emits", () => {
  const distCli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
  const FENCE = "```text\nmy-ksor/\n";

  const readTree = (): { intro: string; paths: string[]; abridged: boolean } => {
    const text = read("README.md");
    const at = text.indexOf(FENCE);
    if (at === -1) throw new Error("README.md: no project-structure tree (```text / my-ksor/)");
    const before = text.slice(0, at).trimEnd();
    const intro = flat(before.slice(before.lastIndexOf("\n\n") + 2));
    const body = text.slice(at + FENCE.length, text.indexOf("\n```", at));
    const stack: string[] = [];
    const paths: string[] = [];
    let abridged = false;
    for (const line of body.split("\n")) {
      // Four columns per level, then a connector; spacer lines and the
      // continuation of an annotation carry no connector and are skipped.
      const m = /^((?:│   |    )*)(?:├── |└── )(.*)$/.exec(line);
      if (m === null) continue;
      const depth = (m[1] as string).length / 4;
      const name = ((m[2] as string).split(/\s{2,}|\s*←/)[0] as string).trim();
      if (name === "...") {
        abridged = true;
        continue;
      }
      stack.length = depth;
      stack[depth] = name;
      paths.push(stack.join(""));
    }
    return { intro, paths, abridged };
  };

  /** Every file under a scaffold, as relative paths, .git excluded. */
  const filesUnder = (root: string): string[] => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        if (e.name === ".git") return [];
        const full = path.join(dir, e.name);
        return e.isDirectory() ? walk(full) : [path.relative(root, full)];
      });
    return walk(root);
  };

  it("every path exists in a freshly emitted scaffold, and the tree says it is abridged", () => {
    const { intro, paths, abridged } = readTree();
    expect(paths.length, `parsed the tree into: ${paths.join(", ")}`).toBeGreaterThan(5);
    const dir = mkdtempSync(path.join(tmpdir(), "ksor-readme-tree-"));
    try {
      const r = spawnSync(process.execPath, [distCli, "init", "my-ksor"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, npm_config_user_agent: "pnpm/11.22.0 npm/? node/v24" },
      });
      expect(r.status, r.stderr).toBe(0);
      const root = path.join(dir, "my-ksor");
      const missing = paths.filter((p) => {
        const full = path.join(root, p);
        if (!existsSync(full)) return true;
        return p.endsWith("/") !== statSync(full).isDirectory();
      });
      expect(
        missing,
        `README.md's project-structure tree names paths \`ksor init\` does not emit ` +
          `(a trailing slash means the tree shows a directory): ${missing.join(", ")}`,
      ).toEqual([]);
      // Abridgement is a FACT about the two trees, not a flag: whenever the
      // scaffold holds a file the picture omits, the picture must say so.
      const omitted = filesUnder(root).filter(
        (f) => !paths.includes(f) && !paths.some((p) => p.endsWith("/") && f.startsWith(p)),
      );
      if (omitted.length > 0 || abridged) {
        expect(
          intro,
          `README.md: the tree omits ${omitted.length} emitted file(s) (e.g. ` +
            `${omitted.slice(0, 3).join(", ")}) — the sentence introducing it must say ` +
            `it is abridged. Sentence: ${intro}`,
        ).toMatch(/abridged/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The agent tier authenticates through `claude`'s own login, never an API key
 * (owner decision, 2026-09-02). Two things would silently undo that: reading
 * ANTHROPIC_API_KEY, or passing `--bare` — which the official docs say does
 * not read CLAUDE_CODE_OAUTH_TOKEN, so a CI run would fall back to needing the
 * key it is not supposed to have. Held on the source, since the predicate is
 * module-level and the unarmed run only proves the skip.
 */
describe("the agent tier uses claude's own login, not an API key", () => {
  const src = read("packages/ksor/src/evals/skill-add-sources.agent.test.ts")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
  it("never reads ANTHROPIC_API_KEY", () => {
    expect(src.includes("ANTHROPIC_API_KEY")).toBe(false);
  });
  it("never passes --bare (bare mode does not read the OAuth token)", () => {
    expect(/"--bare"/.test(src)).toBe(false);
  });
  it("arms on CLAUDE_CODE_OAUTH_TOKEN in CI", () => {
    expect(src.includes('process.env["CLAUDE_CODE_OAUTH_TOKEN"]')).toBe(true);
  });
  it("the CI workflow passes the token and not a key", () => {
    const wf = read(".github/workflows/skill-evals.yml");
    expect(wf.includes("CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}")).toBe(
      true,
    );
    expect(wf.includes("ANTHROPIC_API_KEY")).toBe(false);
  });
});

/**
 * …and every tutorial is REACHED by one of those links.
 *
 * The rule above holds the links that exist; it says nothing about the tutorial
 * that has none. So a fourth tutorial landed while all three READMEs still read
 * "The three so far, in reading order" over a two-row table, and nothing went
 * red — on the surface an evaluator meets first, and in the package README that
 * ships in the npm tarball (critical rule 3). The direction that was missing is
 * this one: start from the FILES, and require each to be linked.
 *
 * A pointer stub is not a tutorial: it carries no `#` heading, only a line
 * redirecting to the file that replaced it, and it exists precisely so an old
 * link keeps resolving. The heading is what separates the two.
 */
describe("every tutorial is listed where readers look for the list", () => {
  const READMES = ["README.md", "packages/ksor/README.md", "docs/tutorials/README.md"] as const;

  const tutorials = readdirSync(path.join(repoRoot, "docs/tutorials"))
    .filter((f) => /^\d\d-.*\.md$/.test(f) && f !== "README.md")
    .filter((f) => read(`docs/tutorials/${f}`).trimStart().startsWith("# "))
    .sort();

  it("there are tutorials to find", () => {
    expect(tutorials.length, "docs/tutorials holds numbered tutorials").toBeGreaterThan(0);
  });

  it.each(READMES)("%s links every one of them", (file) => {
    const text = read(file);
    // The index links its siblings relatively; the two outer READMEs link the
    // path (relative from the root, absolute as a GitHub blob URL from npm).
    const missing = tutorials.filter(
      (f) => !text.includes(`docs/tutorials/${f}`) && !text.includes(`(./${f})`),
    );
    expect(
      missing,
      `${file} does not link: ${missing.join(", ")} — add a row, and count the list again`,
    ).toEqual([]);
  });

  /**
   * The count in the prose is part of the list. "The three so far" over four
   * rows is the same defect one sentence earlier, and it is what a reader
   * skims instead of counting.
   */
  it.each(READMES)("%s counts them correctly, if it counts them at all", (file) => {
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"] as const;
    const claim = /The (\w+) so far/.exec(read(file));
    if (claim === null) return;
    expect(claim[1], `${file}: "${claim[0]}" against ${tutorials.length} tutorials`).toBe(
      words[tutorials.length] ?? String(tutorials.length),
    );
  });
});

/**
 * `ksor schema --apply` and `ksor serve` refuse a pgvector older than the first
 * one that knows the settings search binds. A reader who is told only "a
 * Postgres with pgvector" meets that as a refusal after they have chosen a host.
 */
describe("a document that sends a reader to get pgvector says how new it must be", () => {
  const minimum = /PGVECTOR_MINIMUM = "([\d.]+)"/.exec(read("packages/content/src/schema.ts"))?.[1];
  const markdownIn = (dir: string): string[] =>
    readdirSync(path.join(repoRoot, dir))
      .filter((f) => f.endsWith(".md"))
      .map((f) => `${dir}/${f}`);
  const asks =
    /CREATE EXTENSION (?:IF NOT EXISTS )?vector|enable the pgvector extension|Postgres (?:\w+ )?(?:with \*{0,2}pgvector|store \(pgvector)/i;
  const askers = [
    "README.md",
    "CONTRIBUTING.md",
    `${SCAFFOLD}/README.md`,
    `${SCAFFOLD}/AGENTS.md`,
    `${SCAFFOLD}/env.example`,
    ...markdownIn("packages/ksor/docs"),
    ...markdownIn("docs/tutorials"),
  ].filter((file) => asks.test(flat(read(file))));

  it("there are such documents, and a minimum to hold them to", () => {
    expect(minimum).toBeDefined();
    expect(askers.length, askers.join(", ")).toBeGreaterThan(8);
  });

  it.each(askers)("%s", (file) => {
    expect(flat(read(file).replace(/^[#>]\s?/gm, ""))).toContain(`pgvector ${minimum} or newer`);
  });
});

/**
 * A person who followed the Worker page exactly got a door that answered 503 to
 * everything: the page set one secret and the door needs two (walked
 * 2026-12-23). So the page is held to what the shipped Worker host refuses
 * without, read from the code, and to the steps an operator needs after the
 * deploy: is it working, and how do I go back.
 */
describe("the Worker page sets everything the Worker refuses without", () => {
  const page = read("packages/ksor/docs/deploying-workers.md");
  const secretsSet = [...page.matchAll(/wrangler secret put ([A-Z_]+)/g)].map((m) => m[1]);

  it("puts the default provider's key and the snapshot keys as secrets", () => {
    const key = /^ {2}gemini: \{[\s\S]*?keyEnv: "([A-Z_]+)"/m.exec(
      read("packages/content/src/lib/providers/registry.ts"),
    )?.[1];
    expect(key, "the default provider's key variable, from registry.ts").toBeDefined();
    expect(secretsSet).toEqual(expect.arrayContaining(["KSOR_SNAPSHOT_KEYS", key]));
  });

  it("creates the Hyperdrive configuration with its cache off", () => {
    const create = fencedBlocks(page).find((block) => block.includes("hyperdrive create"));
    expect(create, "a command that creates the Hyperdrive configuration").toBeDefined();
    expect(create, "a cached read would outlive a takedown").toContain("--caching-disabled");
  });

  it.each(["wrangler dev", "/ready", "wrangler rollback"])("shows how to use `%s`", (step) => {
    expect(page).toContain(step);
  });

  /**
   * `pnpm add -D wrangler` is refused in every project `ksor init` writes, because it
   * is a workspace. With `-w`, pnpm then stopped until somebody decided about
   * `workerd`'s install script (both on 2026-12-23).
   */
  it("installs wrangler in a pnpm project, where the install script is already decided", () => {
    expect([...page.matchAll(/pnpm add ([^`\n]*)wrangler/g)].map((m) => m[1])).toEqual(["-w -D "]);
    const { allowBuilds } = parseYaml(read(`${SCAFFOLD}/pnpm-workspace.yaml`)) as {
      allowBuilds: Record<string, unknown>;
    };
    expect(allowBuilds).toHaveProperty("workerd", false);
  });
});

/** The address GitHub and npm give a heading. */
const anchorOf = (heading: string): string =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

const withoutFences = (text: string): string => text.replace(/^ *```[\s\S]*?^ *```/gm, "");

/**
 * `check:corpus` proves the FILE a link names exists. The pages now send a reader
 * to a section, because reading a whole page before each job was what stopped
 * people (2026-12-23), and a renamed heading breaks that with nothing red.
 */
describe("a link to a section lands on a section", () => {
  const DOCS = "packages/ksor/docs";
  const pages = readdirSync(path.join(repoRoot, DOCS))
    .filter((file) => file.endsWith(".md"))
    .map((file) => `${DOCS}/${file}`);
  const files = [...pages, "packages/ksor/README.md", `${SCAFFOLD}/README.md`];

  it.each(files)("%s", (file) => {
    // A link shown as an example, in code, opens nothing.
    const text = withoutFences(read(file)).replace(/`[^`\n]*`/g, "");
    const broken = [...text.matchAll(/\]\(([^)\s]*)#([^)\s]+)\)/g)]
      .filter(([, target]) => !/^https?:/.test(target!))
      .filter(([, target, anchor]) => {
        const page = target === "" ? file : path.join(path.dirname(file), target!);
        const headings = [...withoutFences(read(page)).matchAll(/^#{1,6} (.+)$/gm)];
        return !headings.some((heading) => anchorOf(heading[1]!) === anchor);
      })
      .map(([link]) => link);
    expect(broken, "links whose section does not exist").toEqual([]);
  });
});

/**
 * A person putting a record online read about 20,000 words over five pages and
 * still built the image before measuring the floor, so the floor they measured
 * never reached the server: the image holds its own copy of `instance.md`
 * (2026-12-23). One list, in the order that works.
 */
describe("deploying.md opens with the whole order, zero to live", () => {
  const page = read("packages/ksor/docs/deploying.md");
  const list = /## Zero to live\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";
  const step = (command: string): number =>
    list.split(/^(?=\d+\. )/m).findIndex((text) => text.includes(command));

  it("is the first section", () => {
    expect(/^## (.+)$/m.exec(page)?.[1]).toBe("Zero to live");
  });

  it("puts the steps in an order that works", () => {
    const order = [
      "ksor@latest init",
      "ksor approve",
      "KSOR_DB_URL",
      "pnpm provision",
      "ksor calibrate",
      "git push",
      "docker build",
      "/ready",
      "secrets",
    ];
    const at = order.map(step);
    expect(at, `each of ${order.join(" · ")} is in a numbered step`).not.toContain(-1);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
  });

  /** The first command is `pnpm dlx`, and a reader with only npm could not get past it. */
  it("gives the npm spelling of every kind of pnpm command it uses", () => {
    const [intro, rest] = [page.slice(0, page.indexOf("\n## ")), page.slice(page.indexOf("\n## "))];
    const kinds = [...new Set([...rest.matchAll(/pnpm (dlx|exec|-C)\b/g)].map((m) => m[0]))];
    expect(kinds).toContain("pnpm dlx");
    for (const kind of kinds) expect(intro).toContain(kind);
  });

  /**
   * A new project's policy knows one approver, `human:you`, so the approve command
   * was refused for everybody who typed their own name (walked 2026-12-23).
   */
  it("says where to name the approver before the command that needs one", () => {
    const text = list.split(/^(?=\d+\. )/m)[step("ksor approve")]!;
    const policy = text.indexOf(".ksor/governance.yaml");
    expect(policy, "the step names the policy file").toBeGreaterThan(-1);
    expect(policy).toBeLessThan(text.indexOf("ksor approve"));
  });

  /**
   * Vercel fetches ten commits, and `ksor build` refuses a history that short. The
   * page said so, and its own way out of a failed import still ran `pnpm build`.
   */
  it("gives no host a build command that a short history stops", () => {
    const commands = [...page.matchAll(/^ *"buildCommand": "(.+)"/gm)].map((m) => m[1]);
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toContain("--allow-unverifiable-ledger");
  });

  /**
   * Followed on a test server (2026-12-23): the ssh line for "another terminal" used a
   * name set in the first one, and the file with the database password was open to every
   * account on the machine.
   */
  it("gives commands for a server of your own that work in a new terminal", () => {
    const own = /## Your own server\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";
    const staff = /### A staff site behind a password\n([\s\S]*?)\n### /.exec(page)?.[1] ?? "";
    const using = fencedBlocks(own + staff).filter((block) => block.includes("$S"));
    expect(using.length).toBeGreaterThan(2);
    for (const block of using) expect(block).toMatch(/^\s*S=you@records\.example\.com$/m);
  });

  it("closes every settings file on that server to other accounts", () => {
    const own = /## Your own server\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";
    const files = [...own.matchAll(/env_file: (\S+)/g)].map((m) => m[1]!);
    expect(files).toEqual(["agent.env", "db.env"]);
    for (const file of files) expect(own).toContain(`chmod 600 my-record/${file}`);
  });

  /**
   * The agent server answers in events, so a reader saw `event: message` and JSON
   * inside JSON, and `jq` stopped at the first word of it (2026-12-23).
   */
  it("prints a search reply that a reader can read", () => {
    const check = fencedBlocks(page).find((block) => block.includes("tools/call"))!;
    const reader = /node -p '(.+)'\n/.exec(check)![1]!;
    const strip = /sed -n '(.+)'/.exec(check)![1]!;
    const shown = (reply: unknown): string => {
      const sent = `event: message\ndata: ${JSON.stringify(reply)}\n\n`;
      const data = spawnSync("sed", ["-n", strip], { input: sent, encoding: "utf8" }).stdout;
      return spawnSync(process.execPath, ["-p", reader], { input: data, encoding: "utf8" }).stdout;
    };
    const hits = [{ provenance: { stable_id: "knowledge/leave" } }];
    const reply = shown({ id: 1, result: { structuredContent: { ok: true, hits } } });
    expect(reply).toContain('"ok": true');
    expect(reply).toContain('"stable_id": "knowledge/leave"');
    // A refusal has no `structuredContent`, and it is the one a reader must see.
    const text = "Error: ksor-uncalibrated";
    expect(shown({ id: 1, result: { isError: true, content: [{ text }] } })).toContain(text);
  });

  it("names every setting the Vercel import needs", () => {
    const vercel = /## Vercel: both from one import\n([\s\S]*?)\n## /.exec(page)?.[1] ?? "";
    for (const name of ["KSOR_DB_URL", "GEMINI_API_KEY", "KSOR_SNAPSHOT_KEYS", "KSOR_AUTH"])
      expect(vercel).toContain(`\`${name}`);
  });
});

/**
 * An approval covers more than the text (decision 49), and it stops at the page:
 * nobody is asked about the quiz beside it.
 */
describe("a page that promises a refusal for a changed document says what the approval covers", () => {
  for (const page of [
    "packages/ksor/README.md",
    `${SCAFFOLD}/README.md`,
    `${SCAFFOLD}/AGENTS.md`,
  ]) {
    it(page, () => {
      const text = read(page).replace(/\s+/g, " ");
      expect(text).toMatch(/title,? (or )?(the )?description/);
      expect(text).toMatch(/more (people|readers)/);
      expect(text).not.toMatch(/not refused, so look/);
    });
  }

  for (const page of [`${SCAFFOLD}/README.md`, "packages/ksor/docs/writing.md"]) {
    it(`${page} says that the files beside a page are not covered`, () => {
      const text = read(page).replace(/[\s*]+/g, " ");
      expect(text).toMatch(/does not cover the summary, flashcards, quiz and slides beside/i);
    });
  }
});

/**
 * An owner said "undo that" after a withdrawal, and neither page an agent reads first
 * had the command (2026-12-23).
 */
describe("a page that says how to withdraw a document says how to undo it", () => {
  it.each(["AGENTS.md", "README.md"])("%s", (file) => {
    const text = read(`${SCAFFOLD}/${file}`).replace(/\s+/g, " ");
    const undo = /`pnpm exec ksor takedown [^`]*--revoke <id> --actor human:[^`]+`/.exec(text);
    expect(undo?.index).toBeGreaterThan(text.indexOf("ksor takedown"));
    expect(text.slice(undo!.index, undo!.index + 250)).toContain(".ksor/takedowns.yaml");
  });
});

it("the README and serving.md say the same of a trial without a key", () => {
  const readme = read(`${SCAFFOLD}/README.md`);
  const trial = /\*\*Only want to see it work\?\*\*([\s\S]*?)\n\n/.exec(readme)![1]!;
  const serving = read("packages/ksor/docs/serving.md");
  const page = /\n## Try it without a key\n([\s\S]*?)\n## /.exec(serving)![1]!;
  for (const text of [trial, page].map((part) => part.replace(/\s+/g, " "))) {
    expect(text).toContain("answers every question");
    expect(text).toMatch(/questions/);
  }
  expect(trial).toContain('"Try it without a key"');
});

/** Examples a reader copies whole, held to the file they copy over. */
describe("an example that stands for a whole file is that file", () => {
  it("serving.md's `.mcp.json` is the emitted one, plus the reader's record", () => {
    const block = fencedBlocks(read("packages/ksor/docs/serving.md")).find((text) =>
      text.includes('"mcpServers"'),
    );
    const shown = JSON.parse(block!.replace(/^```json\n|```$/g, "")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(Object.keys(shown.mcpServers)).toContain("my-record");
    delete shown.mcpServers["my-record"];
    expect(shown).toEqual(JSON.parse(read(`${SCAFFOLD}/mcp.json`)));
  });
});

/** `ksor approve` dates the text and approves it, so two hand edits are not the fix. */
it("ingesting.md answers a stale `generated.at` with the command that fixes it", () => {
  const section = /^## When ingest says generated\.at is stale\n([\s\S]*?)\n## /m.exec(
    read("packages/ksor/docs/ingesting.md"),
  )?.[1];
  expect(section).toContain("ksor approve");
});

/** Two builders each wrote `## Pictures`, and a link to it could open only one (2026-12-23). */
it.each(readdirSync(path.join(repoRoot, "packages/ksor/docs")).filter((f) => f.endsWith(".md")))(
  "%s has one section for each name",
  (file) => {
    const names = [
      ...read(`packages/ksor/docs/${file}`)
        .replace(/^```[\s\S]*?^```/gm, "")
        .matchAll(/^#{2,} (.+)$/gm),
    ].map((m) => m[1]);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  },
);

/** An agent told to expect a line the build no longer prints takes a working build for a broken one. */
it("the emitted AGENTS.md quotes what a build of drafts prints", () => {
  const printed = countLine([[]], ["public"]).split(", ")[1]!;
  expect(printed).toMatch(/^0 /);
  expect(read(`${SCAFFOLD}/AGENTS.md`)).toContain(`\`${printed}\``);
});

/** A new owner's first hour, walked from the packed 0.0.78 (2026-12-23). */
describe("the emitted README, in the first hour", () => {
  const page = read(`${SCAFFOLD}/README.md`);

  it("says how to open the preview from another device", () => {
    expect(page).toContain("KSOR_DEV_HOST=0.0.0.0 pnpm dev");
  });

  /** Five samples are six files: without its page, the summary refuses the build. */
  it("names every file that stays behind when the samples are deleted", () => {
    const attached = readdirSync(path.join(repoRoot, SCAFFOLD, "knowledge"), {
      recursive: true,
      encoding: "utf8",
    }).filter((f) => /\.(summary\.md|yaml)$/.test(f));
    expect(attached.length).toBeGreaterThan(0);
    for (const file of attached) expect(page).toContain(path.basename(file));
  });

  /** `init` always declares a database, so a website alone was refused `ksor-takedown-dsn-missing`. */
  it("says how to withdraw a page with no agent server", () => {
    const step = /^- \*\*A document must go\.\*\*[\s\S]*?(?=^- )/m.exec(page)?.[0];
    expect(step).toContain("--file-only");
    const section = /^## Withdrawing a document\n([\s\S]*?)\n\| to…/m.exec(
      read("packages/ksor/docs/ingesting.md"),
    )?.[1];
    expect(section).toContain("--file-only");
  });
});
