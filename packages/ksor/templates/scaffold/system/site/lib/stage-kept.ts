/**
 * Whether a build still has the stage it made.
 *
 * `pnpm dev` and every build put their pages in one directory, each what ITS
 * readers may see, and a build reads it from its first page to its last. So each
 * writing of the stage has a mark of its own (lib/stage-knowledge.ts): a build
 * that finds another one there has read somebody else's choice of pages, even
 * where the right ones are back by now.
 */
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

/** Given what the stage on disk says of itself, or null when it says nothing. */
export function stageRefusal(manifest: { readonly mark?: unknown } | null): string | null {
  const mine = process.env.KSOR_SITE_STAGED?.split(" ")[0];
  if (mine !== undefined && manifest?.mark === mine) return null;
  return (
    "ksor-stage-changed: something else wrote to system/site/.staged-knowledge while this build was reading it\n" +
    "  why: a preview or another build puts there what its own readers may see, so this site could hold pages that its readers must not see. It was not published\n" +
    "  fix: close the preview, and any other build of this project, then build again"
  );
}

/**
 * Asked once more as the build ends, because its last page is read just before.
 * What it wrote goes: a site that is not there cannot be uploaded by mistake.
 *
 * next.config.mjs calls this, and Node runs that file itself: nothing here may
 * import a neighbour, because Node wants an ending that the bundler refuses.
 */
export function refuseAChangedStage(site: string): void {
  process.once("exit", (code) => {
    if (code !== 0) return;
    let manifest: { readonly mark?: unknown } | null = null;
    try {
      manifest = JSON.parse(readFileSync(path.join(site, ".staged-knowledge.json"), "utf8"));
    } catch {
      // Being written at this moment, or gone: not the one this build made.
    }
    const refusal = stageRefusal(manifest);
    if (refusal === null) return;
    process.exitCode = 1;
    rmSync(path.join(site, "out"), { recursive: true, force: true });
    // Without it `start` says that there is no built site.
    rmSync(path.join(site, ".next", "required-server-files.json"), { force: true });
    console.error(`error: ${refusal}`);
  });
}
