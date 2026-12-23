/**
 * What a merge without one conflict can still get wrong: you and ksor both
 * added the same thing, in two places, and both copies stay.
 *
 * `git merge-file` compares lines, so it sees two additions and nothing to ask
 * about. A real upgrade had `value={value}` twice on one element and two
 * functions named `siteUrl`, in files listed as merged, and the first word of
 * it was a failed build (2026-12-23). The type check is what finds every such
 * fault; this names the ones that can be read off the text, at once and in the
 * right file. TypeScript's own parser is not used: this project does not depend
 * on its compiler API.
 */

/** A name TypeScript allows once in a file, at the start of a line. */
const DECLARED =
  /^(?:export )?(?:default )?(?:declare )?(?:abstract )?(?:async )?(function\*?|const|let|var|class|enum|type|interface) ([\w$]+)/;
/** One property of an element or an object, on a line of its own, as every formatter writes it. */
const PROPERTY = /^( +)["']?([A-Za-z_$][\w$:-]*?)["']?(?:=(?=["{])|: )/;
const IMPORT = /^import\s+(type\s+)?([^"';]+?)\s+from\s/gm;

export function doubled(merged: string, yours: string, ours: string): string[] {
  const had = [namesIn(yours), namesIn(ours)];
  return [...namesIn(merged)]
    .filter(([key, times]) => times > 1 && had.every((names) => (names.get(key) ?? 0) <= 1))
    .map(([key]) => key.slice(key.lastIndexOf(" ") + 1));
}

/** How often each name is given, by what kind of name it is. */
function namesIn(text: string): Map<string, number> {
  const times = new Map<string, number>();
  const count = (key: string): void => void times.set(key, (times.get(key) ?? 0) + 1);

  // A type and a value may share a name; an import or a class is counted as a value.
  for (const line of text.split("\n")) {
    const [, kind, name] = DECLARED.exec(line) ?? [];
    if (name !== undefined)
      count(`${kind === "type" || kind === "interface" ? "type" : "value"} ${name}`);
  }
  for (const [, allTypes, names] of text.matchAll(IMPORT)) {
    for (const part of names!.split(/[{},]/)) {
      const name = /([\w$]+)$/.exec(part.trim())?.[1];
      if (name === undefined) continue;
      const isType = allTypes !== undefined || /^type\s/.test(part.trim());
      count(`${isType ? "type" : "value"} ${name}`);
    }
  }

  // One element or object at a time, and the most often any of them has it. It
  // ends where a line is indented less than its properties.
  let here = new Map<string, number>();
  let indent = "";
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const property = PROPERTY.exec(line);
    if (indent === "" || !line.startsWith(indent)) {
      here = new Map();
      indent = property?.[1] ?? "";
    }
    if (property === null || property[1] !== indent) continue;
    const key = `property ${property[2]}`;
    here.set(key, (here.get(key) ?? 0) + 1);
    times.set(key, Math.max(times.get(key) ?? 0, here.get(key)!));
  }
  return times;
}
