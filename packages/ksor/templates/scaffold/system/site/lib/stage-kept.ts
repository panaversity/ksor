/**
 * Whether a build still has the stage it made.
 *
 * `pnpm dev`, the type check and every build put their pages in one directory,
 * each what ITS readers may see, and a build reads it from its first page to its
 * last. So each writing of the stage has a mark of its own
 * (lib/stage-knowledge.ts): a build that finds another one there has read
 * somebody else's choice of pages, even where the right ones are back by now.
 */
import { readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";

/** Given what the stage on disk says of itself, or null when it says nothing. */
export function stageRefusal(manifest: { readonly mark?: unknown } | null): string | null {
  const mine = process.env.KSOR_SITE_STAGED?.split(" ")[0];
  if (mine !== undefined && manifest?.mark === mine) return null;
  return (
    "ksor-stage-changed: something else wrote to system/site/.staged-knowledge while this build was reading it\n" +
    "  why: a preview, a type check or another build puts there what its own readers may see, so this site could hold pages that its readers must not see. It was not published\n" +
    "  fix: close the preview, let nothing else of this project run, and build again"
  );
}

/**
 * Asked once more as the build ends, because its last page is read just before.
 * What it wrote goes: a site that is not there cannot be uploaded by mistake.
 *
 * Staging itself calls this, in the build's own first process, which is the last
 * to end. So no file an owner may have changed has to.
 */
export function refuseAChangedStage(site: string, manifestFile: string): void {
  const began = Date.now();
  process.once("exit", (code) => {
    let manifest: { readonly mark?: unknown } | null = null;
    try {
      manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    } catch {
      // Being written at this moment, or gone: not the one this build made.
    }
    const refusal = stageRefusal(manifest);
    if (refusal === null) return;
    // Without the second, `start` says that there is no built site.
    for (const made of ["out", path.join(".next", "required-server-files.json")]) {
      const at = path.join(site, made);
      // One that failed or was stopped may not have come so far, and then an
      // earlier build's site is still there.
      const earlier = (statSync(at, { throwIfNoEntry: false })?.mtimeMs ?? 0) < began;
      if (code === 0 || !earlier) rmSync(at, { recursive: true, force: true });
    }
    if (code !== 0) return;
    process.exitCode = 1;
    console.error(`error: ${refusal}`);
  });
}
