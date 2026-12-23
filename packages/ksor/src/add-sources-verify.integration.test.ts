/**
 * The shipped `verify.mjs` — the floor under model-driven conversion.
 *
 * Issue #31 names the hazard it exists for: a model converting a document is
 * highest-fidelity for layout and LOWEST for exact values, and add-sources'
 * own rule is "copy load-bearing values exactly". Before this script that
 * rule was prose the model was asked to follow. Now it is a check the agent
 * runs, and this file is what the check is held to.
 *
 * Run as the skill runs it — a subprocess over real files — because the
 * script ships into the adopter's repo as plain Node and is invoked from a
 * shell, never imported. Every case here was chosen from a real false positive
 * or false negative seen while walking a conversion (2026-09-02): case in
 * headings, PDF line-wrap, footnote ids, the agent's own frontmatter.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const VERIFY = path.resolve(
  here,
  "..",
  "templates",
  "scaffold",
  ".agents",
  "skills",
  "add-sources",
  "verify.mjs",
);

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ksor-verify-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Result {
  readonly status: number | null;
  /** The values it named, sorted: the order it prints them in is asserted on its own. */
  readonly missing: readonly string[];
  readonly said: string;
}

let n = 0;
function verify(extraction: string, document: string): Result {
  n += 1;
  const ex = path.join(dir, `ex-${n}.txt`);
  const doc = path.join(dir, `doc-${n}.md`);
  writeFileSync(ex, extraction);
  writeFileSync(doc, document);
  const r = spawnSync(process.execPath, [VERIFY, ex, doc], { encoding: "utf8" });
  return {
    status: r.status,
    missing: [...r.stdout.matchAll(/^ {2}line [\d, ]+: (.+)$/gm)].map((m) => m[1] ?? "").sort(),
    said: r.stdout,
  };
}

const SOURCE = `REFUNDS POLICY
Finance policy manual §4.2, 2025 edition

A customer may return an item within 30 days of delivery with proof of
purchase. Refunds are issued within 5 working days. A purchase above
10,000 needs a director's signature. Approved by Jane Doe, Head of
Operations, on 2025-03-01.
`;

const DOC = `---
type: Policy
title: Refund policy (rev 7)
description: Written up by Agent Smith from the 2025 manual.
status: draft
sources:
  - id: fin-2025
    title: Finance policy manual §4.2, 2025 edition
    resource: https://intranet.example.com/finance/manual.pdf
ksor:
  owner: team:finance
  audience: [public]
---

## Returns

A customer may return an item within **30 days** of delivery with proof of
purchase.[^fin-2025] Refunds are issued within 5 working days. A purchase
above 10,000 needs a director's signature.

Approved by Jane Doe, Head of Operations, on 2025-03-01.

[^fin-2025]: Finance policy manual §4.2, 2025 edition.
`;

describe("a faithful conversion passes", () => {
  it("every number, date and name in the body is in the extraction", () => {
    const r = verify(SOURCE, DOC);
    expect(r.missing, "nothing should be reported").toEqual([]);
    expect(r.status).toBe(0);
  });

  it("frontmatter is exempt — the title, description and source id are the agent's words", () => {
    // `rev 7`, `Agent Smith`, `fin-2025` and the URL appear nowhere in the
    // source, by design. A check that flagged them would train the agent to
    // stop writing descriptions.
    const r = verify(SOURCE, DOC);
    expect(r.missing).not.toContain("7");
    expect(r.missing).not.toContain("Agent Smith");
  });

  it("footnote labels and definition prefixes are exempt — they are ids", () => {
    // `[^fin-2025]` carries 2025, which happens to be in this source; make
    // the id something that is NOT, and it must still pass.
    const doc = DOC.replaceAll("fin-2025", "src-9999");
    const r = verify(SOURCE, doc);
    expect(r.missing, "an id is not a claim about the source").toEqual([]);
  });

  it("matches case-folded — an extraction shouts its headings", () => {
    const r = verify(
      "REFUNDS POLICY\nApproved by JANE DOE.",
      "---\ntitle: x\n---\nRefunds Policy, approved by Jane Doe.",
    );
    expect(r.missing).toEqual([]);
  });

  it("a heading above a capitalised paragraph is not a name (found live on 0.0.59)", () => {
    // `\s+` crossed the blank line, so `## Meals` followed by a paragraph
    // opening `On travel…` was extracted as the name "Meals On" and reported
    // as invented — a false positive on ordinary markdown, hit on the first
    // document an agent produces.
    const r = verify(
      "Meals cost 75 per day while travelling.",
      "---\ntitle: x\n---\n\n## Meals\n\nOn travel, 75 per day.\n",
    );
    expect(r.missing, "a heading and the next paragraph are not one name").toEqual([]);
    expect(r.status).toBe(0);
  });

  it("still catches a name the source never mentions, in that same shape", () => {
    const r = verify(
      "Meals cost 75 per day while travelling.",
      "---\ntitle: x\n---\n\n## Meals\n\nOn travel, 75 per day. Approved by John Roe.\n",
    );
    expect(r.missing).toEqual(["John Roe"]);
  });

  it("matches with whitespace collapsed — an extraction wraps its lines", () => {
    const r = verify(
      "approved by Jane\nDoe, Head of\nOperations",
      "---\ntitle: x\n---\nApproved by Jane Doe, Head of Operations.",
    );
    expect(r.missing).toEqual([]);
  });
});

describe("a changed or invented value fails, and is named", () => {
  it("a number the agent rounded", () => {
    const r = verify(SOURCE, DOC.replace("30 days", "45 days"));
    expect(r.status).toBe(1);
    expect(r.missing).toEqual(["45"]);
  });

  it("a date the agent moved", () => {
    const r = verify(SOURCE, DOC.replace("2025-03-01", "2025-04-01"));
    expect(r.status).toBe(1);
    expect(r.missing).toEqual(["2025-04-01"]);
  });

  it("a name the source never mentions", () => {
    const r = verify(SOURCE, DOC.replace("Jane Doe", "John Roe"));
    expect(r.status).toBe(1);
    expect(r.missing).toEqual(["John Roe"]);
  });

  it("a separator is a claim about the source — 10000 is not what the manual says", () => {
    // The point of copying exactly is that the reader can find the value in
    // the original. Normalising separators would hide a real difference.
    const r = verify(SOURCE, DOC.replace("10,000", "10000"));
    expect(r.status).toBe(1);
    expect(r.missing).toEqual(["10000"]);
  });

  it("reports every miss, one per line — the agent works the list", () => {
    const r = verify(SOURCE, DOC.replace("30 days", "45 days").replace("Jane Doe", "John Roe"));
    expect(r.missing).toEqual(["45", "John Roe"]);
  });
});

// It printed bare values and nothing at all when it was content, so what the
// list meant stood only in the skill, and a run that passed looked like one
// that had not run (found by an AI agent in a trial of 0.0.76, 2026-12-23).
describe("what it says can be read without the skill", () => {
  it("says what the list is, and on which lines of the document each value stands", () => {
    const document =
      "---\ntitle: x\n---\n\n1. Pay 45 on\n   time.\n\n\n2. Ask [John Roe](./roe.md) for 45.\n";
    const r = verify("Pay on time. Ask Jane.", document);
    expect(r.said).toBe(
      `not in the source, by line of ${path.join(dir, `doc-${n}.md`)}:\n` +
        "  line 5, 9: 45\n" +
        "  line 9: John Roe\n",
    );
    expect(r.status).toBe(1);
  });

  it("says so in one line when every value is there", () => {
    expect(verify(SOURCE, DOC).said).toBe("ok: every number, date and name is in the source\n");
  });
});

/**
 * Reported by an agent that used the skill on 0.0.74 (2026-12-23): it changed
 * every figure in a leave policy and the check passed all of them, because each
 * wrong figure was a piece of a longer right one. 20 is in 2026, 2 is in 12,
 * 9:30 is in 09:30.
 */
describe("a value is compared whole, never as a piece of a longer one", () => {
  const LEAVE = `LEAVE POLICY 2026
Full-time staff get 24 working days of paid leave a year. Up to 5 unused
days may be carried into the next year. Sick leave is 12 days a year.
Parental leave is 16 weeks. Unpaid leave of up to 30 days needs a
director's approval. Requests are answered by 09:30 the next working day.
`;
  const doc = (body: string): string => `---\ntitle: x\n---\n\n${body}\n`;

  it("reports every wrong figure of the reported example, and none of the right ones", () => {
    const wrong = verify(
      LEAVE,
      doc(
        "Staff get 26 days and carry 3. Sick leave is 2 days, parental leave 20 " +
          "weeks, unpaid leave 0 days. Answers come by 9:30.",
      ),
    );
    expect(wrong.missing).toEqual(["0", "2", "20", "26", "3", "9:30"]);
    expect(wrong.status).toBe(1);

    const right = verify(
      LEAVE,
      doc(
        "Staff get 24 days and carry 5. Sick leave is 12 days, parental leave 16 " +
          "weeks, unpaid leave 30 days. Answers come by 09:30.",
      ),
    );
    expect(right.missing).toEqual([]);
    expect(right.status).toBe(0);
  });

  it("a piece of a date is not a value the source gave, but its year is", () => {
    const source = "Approved on 2025-03-01, replaced on 14/06/2026.";
    expect(verify(source, doc("In force from 2025 to 2026.")).missing).toEqual([]);
    expect(verify(source, doc("Valid for 14 days, or 03 weeks.")).missing).toEqual(["03", "14"]);
  });

  it("both ends of a range are values the source gave, whatever dash it printed", () => {
    const source = "Allow 10\u201320 working days, between 09:00-17:30.";
    expect(verify(source, doc("From 10 to 20 days (10-20), from 09:00 to 17:30.")).missing).toEqual(
      [],
    );
    expect(verify(source, doc("Within 1 day, or 30.")).missing).toEqual(["1", "30"]);
  });

  it("the number that opens a list item is a position, not a value", () => {
    const source = "Ask your manager. Then tell the office.";
    expect(verify(source, doc("1. Ask your manager.\n2. Tell the office.")).missing).toEqual([]);
  });

  // The commonest way a policy states a date, and the check read only its
  // figures: 1 January copied as 1 July passed.
  it("a date written with its month's name is one value", () => {
    const source = "In force from 1 January 2026 until March 2027. Reviewed on June 5th, 2026.";
    expect(
      verify(source, doc("In force from 1 January 2026 until March 2027, reviewed June 5th."))
        .missing,
    ).toEqual([]);
    expect(
      verify(source, doc("In force from 1 July 2026 until May 2027, reviewed June 15th.")).missing,
    ).toEqual(["1 July", "15", "June 15th", "May 2027"]);
    // A piece of a longer one, again: "1 June" is in "11 June".
    expect(verify("Due on 11 June, or 1 day later.", doc("Due on 1 June.")).missing).toEqual([
      "1 June",
    ]);
    // A paragraph wraps inside a date, and "may" is a verb too.
    expect(verify("Due on 1 June.", doc("Due on 1\nJuly.")).missing).toEqual(["1 July"]);
    expect(verify("Level 3 can approve.", doc("Level 3 may approve.")).missing).toEqual([]);
  });

  it("a code is one value, letters and figure together", () => {
    const source = "Send form HR-14 for grade A2.";
    expect(verify(source, doc("Form HR-14, grade A2.")).missing).toEqual([]);
    expect(verify(source, doc("Form FIN-14, grade B2.")).missing).toEqual(["B2", "FIN-14"]);
    // A PDF sets the hyphen of a code as another character.
    expect(verify("Send form HR\u201114.", doc("Form HR-14.")).missing).toEqual([]);
  });

  it("the file a relative link or picture names is not a value", () => {
    const text = "Pay as shown.\n\n![The steps](./steps-7.png) and [the rest](../pay/part-9.md)";
    expect(verify("Pay as shown. The steps and the rest.", doc(text)).missing).toEqual([]);
    expect(verify("Read it online.", doc("[Read it](https://example.com/v3).")).missing).toEqual([
      "3",
    ]);
  });

  it("frontmatter stays exempt in a file with Windows line endings", () => {
    expect(
      verify(
        "Pay within 5 days.",
        doc("Pay within 5 days.").replaceAll("\n", "\r\n").replace("title: x", "title: 2026"),
      ).missing,
    ).toEqual([]);
  });

  it("a name is whole too: Ann Lee is not in Joann Leeson", () => {
    expect(verify("Signed by Joann Leeson.", doc("Signed by Ann Lee.")).missing).toEqual([
      "Ann Lee",
    ]);
  });

  it("reads names and digits that are not plain English letters and figures", () => {
    // The second spelling of é is e and an accent, as many PDFs store it.
    const source = "Approved by Jose\u0301 Garci\u0301a. \u06F3\u06F0 days.";
    expect(verify(source, doc("Approved by José García. \u06F3\u06F0 days.")).missing).toEqual([]);
    expect(verify(source, doc("Approved by José Núñez. \u06F4\u06F0 days.")).missing).toEqual([
      "José Núñez",
      "\u06F4\u06F0",
    ]);
  });
});

describe("what it does not claim", () => {
  it("cannot see a value that was DROPPED — a shorter document passes", () => {
    // Stated in the script's header. A check that passes says every value
    // present came from the source; it says nothing about completeness. That
    // is the owner's read-back on the site, not this script.
    const r = verify(SOURCE, "---\ntitle: x\n---\nA customer may return an item within 30 days.");
    expect(r.status).toBe(0);
  });

  it("names a file it cannot read in one sentence, exit 1", () => {
    const real = path.join(dir, "real.txt");
    writeFileSync(real, SOURCE);
    const run = (...files: string[]) =>
      spawnSync(process.execPath, [VERIFY, ...files], { encoding: "utf8", cwd: dir });
    for (const files of [
      ["reel.txt", real],
      [real, "reel.txt"],
    ]) {
      const r = run(...files);
      expect({ code: r.status, err: r.stderr }).toEqual({
        code: 1,
        err: "there is no file reel.txt: check the name, and the folder you are in\n",
      });
    }
    const folder = run(dir, real);
    expect(folder.status).toBe(1);
    expect(folder.stderr.trimEnd().split("\n"), folder.stderr).toHaveLength(1);
  });

  it("refuses to run without both paths, exit 2", () => {
    const r = spawnSync(process.execPath, [VERIFY], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("usage");
  });
});
