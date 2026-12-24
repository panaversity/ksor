/**
 * A unified diff, so `ksor migrate` can SHOW before it writes — the whole
 * point of a migration verb an owner is meant to review rather than trust.
 * Pure, no dependency: the shapes it must print are files created, deleted
 * and rewritten, and nothing here needs to be a general-purpose diff engine.
 */

export interface FileChange {
  /** Record-relative path. */
  readonly path: string;
  /** null when the file is created. */
  readonly before: string | null;
  /** null when the file is deleted. */
  readonly after: string | null;
  /**
   * A file BUILT from ksor's rules that the adopter is told never to edit (the
   * emitted checker). It is replaced wholesale, and a 1,400-line hunk of a
   * bundle is not review — it is noise that buries the diffs that ARE review.
   */
  readonly generated?: boolean;
}

const CONTEXT = 3;
/**
 * Two files with more changed lines than this are two different files, and the
 * whole of each says so. It bounds the memory of the search below at 64 MB.
 */
const MAX_CHANGED = 4000;

/** Empty when the file is unchanged. */
export function unifiedDiff(change: FileChange): string {
  if (change.before === change.after) return "";
  const before = lines(change.before);
  const after = lines(change.after);
  const header =
    `--- ${change.before === null ? "/dev/null" : `a/${change.path}`}\n` +
    `+++ ${change.after === null ? "/dev/null" : `b/${change.path}`}\n`;
  if (change.generated === true) {
    return (
      header +
      (change.after === null
        ? `@@ generated @@ deleted: ${before.length} line(s). `
        : `@@ generated @@ replaced wholesale: ${before.length} line(s) become ${after.length}. `) +
      "This file is built from ksor's own rules and is never hand-edited.\n"
    );
  }
  return header + hunks(before, after);
}

/** Every change as one text, in path order, with a heading a reader can scan. */
export function renderDiff(changes: readonly FileChange[]): string {
  return [...changes]
    .filter((c) => c.before !== c.after)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((c) => unifiedDiff(c))
    .join("");
}

/** Split keeping no phantom trailing element, so a file ending in `\n` is not "one more line". */
function lines(text: string | null): string[] {
  if (text === null || text === "") return [];
  const out = text.split("\n");
  if (out[out.length - 1] === "") out.pop();
  return out;
}

type Op = readonly ["=" | "-" | "+", string];

function hunks(before: readonly string[], after: readonly string[]): string {
  const ops: Op[] = diffOps(before, after) ?? [
    ...before.map((l) => ["-", l] as Op),
    ...after.map((l) => ["+", l] as Op),
  ];

  const out: string[] = [];
  let i = 0;
  let beforeLine = 1;
  let afterLine = 1;
  while (i < ops.length) {
    if (ops[i]![0] === "=") {
      beforeLine += 1;
      afterLine += 1;
      i += 1;
      continue;
    }
    // Walk back over the leading context, then forward to the end of the run.
    let start = i;
    let lead = 0;
    while (start > 0 && ops[start - 1]![0] === "=" && lead < CONTEXT) {
      start -= 1;
      lead += 1;
    }
    let end = i;
    let quiet = 0;
    while (end < ops.length && quiet <= CONTEXT * 2) {
      quiet = ops[end]![0] === "=" ? quiet + 1 : 0;
      end += 1;
    }
    while (end > i && ops[end - 1]![0] === "=" && quiet > CONTEXT) {
      end -= 1;
      quiet -= 1;
    }
    const slice = ops.slice(start, end);
    const beforeCount = slice.filter((o) => o[0] !== "+").length;
    const afterCount = slice.filter((o) => o[0] !== "-").length;
    // The side of a file that is not there has no first line, and `patch` wants a 0.
    const from = beforeCount === 0 ? 0 : beforeLine - lead;
    const to = afterCount === 0 ? 0 : afterLine - lead;
    out.push(
      `@@ -${from},${beforeCount} +${to},${afterCount} @@\n` +
        slice.map(([kind, line]) => `${kind === "=" ? " " : kind}${line}\n`).join(""),
    );
    beforeLine += beforeCount - lead;
    afterLine += afterCount - lead;
    i = end;
  }
  return out.join("");
}

/**
 * The fewest removed and added lines that turn one file into the other (Myers,
 * 1986), or null when they are more than `MAX_CHANGED`. Its cost grows with
 * what changed and not with the length of the file: 325 lines added to a style
 * sheet of 7,615 were printed as 15,557 lines while the whole table was compared.
 */
function diffOps(before: readonly string[], after: readonly string[]): Op[] | null {
  const [n, m] = [before.length, after.length];
  const most = Math.min(n + m, MAX_CHANGED);
  /** How far into `before` each diagonal `a - b = k` gets, at the index `k + most + 1`. */
  const far = new Int32Array(2 * most + 3);
  const at = (k: number): number => k + most + 1;
  const steps: Int32Array[] = [];
  const down = (row: Int32Array, d: number, k: number, i: (k: number) => number): boolean =>
    k === -d || (k !== d && row[i(k - 1)]! < row[i(k + 1)]!);

  const reached = (d: number): boolean => {
    for (let k = -d; k <= d; k += 2) {
      let a = down(far, d, k, at) ? far[at(k + 1)]! : far[at(k - 1)]! + 1;
      while (a < n && a - k < m && before[a] === after[a - k]) a += 1;
      far[at(k)] = a;
      if (a >= n && a - k >= m) return true;
    }
    return false;
  };
  let changed = 0;
  for (; ; changed += 1) {
    if (changed > most) return null;
    // What this step starts from: the diagonals the one before it could reach.
    steps.push(far.slice(at(-changed) - 1, at(changed) + 2));
    if (reached(changed)) break;
  }

  // Back from the end, one change at a time.
  const ops: Op[] = [];
  let [a, b] = [n, m];
  for (let d = changed; d >= 0; d -= 1) {
    const row = steps[d]!;
    const i = (k: number): number => k + d + 1;
    const added = down(row, d, a - b, i);
    const from = d === 0 ? 0 : row[i(a - b + (added ? 1 : -1))]!;
    const fromB = d === 0 ? 0 : from - (a - b + (added ? 1 : -1));
    while (a > from && b > fromB && before[a - 1] === after[b - 1]) {
      ops.push(["=", before[a - 1]!]);
      a -= 1;
      b -= 1;
    }
    if (d === 0) break;
    if (added) ops.push(["+", after[(b -= 1)]!]);
    else ops.push(["-", before[(a -= 1)]!]);
  }
  return ops.reverse();
}
