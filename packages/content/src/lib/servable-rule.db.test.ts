/**
 * The cheap form of the servable rule and the plain one select the same rows.
 *
 * `GATE_PREDICATE_DIGEST` names the PLAIN form, so an adopter's calibrated
 * floor survives a speed-up — which is only true while the two agree. Asked of
 * Postgres, because `\s` and `left()` are Postgres's to define, and over the
 * strings where a prefix could mislead: text that starts late, text that sits
 * exactly on the threshold, and whitespace that is not ASCII.
 */
import pg from "pg";
import { describe, expect, it } from "vitest";

import { MIN_CONTENT_CHARS } from "../config.js";
import { HYBRID_SQL, servableSql } from "./search.js";

const adminDsn = process.env["KSOR_DB_URL"] ?? "";
const N = MIN_CONTENT_CHARS;
const CASES: readonly string[] = [
  "",
  " ".repeat(500),
  "x".repeat(N - 1),
  "x".repeat(N),
  "x ".repeat(N - 1),
  "x ".repeat(N),
  // Enough text, none of it in the prefix.
  " ".repeat(300) + "x".repeat(N),
  " ".repeat(300) + "x".repeat(N - 1),
  // Split across the prefix's edge.
  " ".repeat(64 - N + 1) + "x".repeat(N),
  " ".repeat(64 - N + 1) + "x".repeat(N - 1),
  "\n\t\r\n".repeat(40) + "words that do count here",
  "\u00a0\u2003\u3000".repeat(30) + "x".repeat(N - 1),
  "\u00a0\u2003\u3000".repeat(30) + "x".repeat(N),
  "払い戻しは購入から三十日以内に限り受け付けます。",
  "👩‍💻".repeat(N),
  "e\u0301 ".repeat(N),
];

describe.runIf(adminDsn !== "")("the servable rule, cheap and plain", () => {
  it("agree on every string, and the served statement uses the cheap one", async () => {
    const client = new pg.Client({ connectionString: adminDsn });
    await client.connect();
    try {
      const { rows } = await client.query<{ content: string; plain: boolean; cheap: boolean }>(
        `SELECT content, length(regexp_replace(content, '\\s', '', 'g')) >= ${N} AS plain,
                ${servableSql("content")} AS cheap
           FROM unnest($1::text[]) AS t(content)`,
        [CASES],
      );
      expect(rows).toHaveLength(CASES.length);
      expect(rows.filter((r) => r.plain !== r.cheap)).toEqual([]);
      // Both answers occur, or agreement would prove nothing.
      expect(new Set(rows.map((r) => r.plain))).toEqual(new Set([true, false]));
    } finally {
      await client.end();
    }
    expect(HYBRID_SQL).toContain(servableSql("c.content"));
  });
});
