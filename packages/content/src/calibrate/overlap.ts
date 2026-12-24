/**
 * WHICH probes held a calibration open, when it did not separate.
 *
 * A "NOT separable" verdict reads as "this corpus cannot be calibrated", and the
 * likeliest cause is something else: one probe in the out-of-corpus set that the
 * record actually answers. The report has every number needed to see that and
 * prints none of them — its remedy says "widen the probe set" when the fix is
 * sometimes to narrow it.
 *
 * Found on a real 81-document book. The set contained "which vector database
 * should I choose", against a record carrying a Postgres-and-AI chapter; it
 * scored 0.721 against a weakest in-corpus question of 0.680, the tool correctly
 * refused to paste a floor, and the conclusion drawn was that the record could
 * not support abstention at all. Removing that one probe separated it
 * immediately — `separable: max OOC 0.676 < min in-corpus 0.680` — and the floor
 * then held 10/10 against live questions.
 *
 * This lives beside `math.ts` rather than inside it because what that renders is
 * pinned byte-exact to the Python oracle's output (`fixtures/math.ts`, a
 * generated capture). The oracle governs the measurement; operator guidance is
 * ours to improve without regenerating it.
 */

import { MARGIN_BAND } from "./drift.js";
import { renderBlock, renderStatistics, type CalibrationReport, type ScoredQuery } from "./math.js";

/**
 * Out-of-corpus probes scoring at or above the weakest in-corpus question,
 * worst first — the ones that decided the verdict. Empty when the measurement
 * separated, because then nothing held it open.
 */
export function overlappingProbes(report: CalibrationReport): readonly ScoredQuery[] {
  if (report.separable) return [];
  const weakest = report.low_tail[0]?.score;
  if (weakest === undefined) return [];
  return report.detail
    .filter((d) => !d.in_corpus && d.score >= weakest)
    .toSorted((a, b) => b.score - a.score);
}

/**
 * The measurement reads as somebody who may open everything, so such a question
 * scores like one the record covers, and holds open a gap no reader meets.
 */
const LEAVE_OUT_RESTRICTED =
  "    Leave out one that is answered by a page only some readers may open: for\n" +
  "    everybody else that page is not there, with a floor or without one.\n";

/** What `ksor calibrate` prints: the answer and the block to paste, then the statistics behind them. */
export function calibrationText(
  report: CalibrationReport,
  viewer: readonly string[],
  predicateDigest: string,
): string {
  const advice = overlapAdvice(report);
  const restricted = viewer.some((audience) => audience !== "public");
  return (
    `${plainResult(report, viewer)}\n` +
    (advice === null ? "" : `${advice}${restricted ? LEAVE_OUT_RESTRICTED : ""}\n`) +
    `${renderBlock(report, predicateDigest)}\n` +
    `The measurement behind this:\n${renderStatistics(report)}`
  );
}

/**
 * The outcome in one sentence, above the statistics it comes from, and who the
 * measurement was made for: a floor is one number for every reader, so it is
 * measured over everything any of them may open, whatever `KSOR_AUDIENCE` says.
 *
 * The two reasons a floor can flatter the record are said here in plain words
 * as well as in full among the statistics, because the block to paste comes in
 * between.
 */
export function plainResult(report: CalibrationReport, viewer: readonly string[]): string {
  const over = overlappingProbes(report).length;
  const strongest = Math.max(...report.detail.filter((d) => !d.in_corpus).map((d) => d.score));
  const weakest = report.low_tail[0]?.score ?? 0;
  // Compared as printed, so the sentence never disagrees with its own numbers.
  const thin = Number((weakest - strongest).toFixed(3)) <= MARGIN_BAND;
  return (
    (report.separable
      ? `result: a floor was found${thin ? ", but the gap is very thin" : ""}. ` +
        `Questions your record covers scored ${weakest.toFixed(3)} or more, ` +
        `and other questions ${strongest.toFixed(3)} or less.` +
        (thin
          ? " With this floor the server will not answer some real questions: put more questions in both files, and measure again."
          : "") +
        "\n"
      : `result: NO usable floor. ${over} question${over === 1 ? "" : "s"} your record does not cover ` +
        "scored as high as one it does.\n") +
    `measured as a reader who may open everything (${viewer.join(", ")})\n` +
    (report.door === "synthesized"
      ? "note: the questions were made from your own pages, so they are easier than a reader's. Before you\n" +
        "  rely on this, measure with real ones: --queries-file <file>, one question on each line.\n"
      : "") +
    (report.ooc_source === "built-in"
      ? "note: the questions your record does not cover were ksor's own, and far from your subject. Measure\n" +
        "  with some that are near it: --ooc-file <file>, one question on each line.\n"
      : "")
  );
}

/**
 * The guidance itself, or null when there is nothing to say.
 *
 * Deliberately names BOTH readings. The overlapping probe is sometimes a
 * question the record covers — mislabelled, and the measurement is fine once it
 * moves — and sometimes a genuine near-miss the corpus simply cannot separate,
 * in which case the floor stays uncalibrated and that is the correct outcome.
 * Asserting either one alone would send half the readers the wrong way.
 */
export function overlapAdvice(report: CalibrationReport): string | null {
  const overlapping = overlappingProbes(report);
  if (overlapping.length === 0) return null;
  return (
    "these out-of-corpus probes scored at or above your weakest in-corpus question:\n" +
    overlapping.map((d) => `  ${d.score.toFixed(3)}  ${d.query}\n`).join("") +
    "  ^ look at these first. Either the record COVERS one — move it to the\n" +
    "    in-corpus side, because a probe the record answers is not out of corpus\n" +
    "    — or it genuinely does not separate, and the floor stays uncalibrated.\n"
  );
}
