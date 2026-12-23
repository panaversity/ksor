import { createHash } from "node:crypto";

import { splitIndex, type SearchFiles, type SearchManifest } from "./search-rule";
import { appName } from "./shared";
import { basePath, folderHeading, getSortedPages } from "./source";

/**
 * This site's search files, cut from the pages the site shows
 * (lib/search-rule.ts says how). The two routes that write them out,
 * `app/api/search` and `app/search-index`, both read them from here.
 */

interface SearchExport {
  readonly manifest: SearchManifest;
  readonly version: string;
  readonly files: SearchFiles;
}

let built: SearchExport | null = null;

function searchExport(): SearchExport {
  if (built !== null) return built;
  const files = splitIndex(
    getSortedPages().map((page) => {
      const folders = page.path.replaceAll("\\", "/").split("/").slice(0, -1);
      return {
        url: page.url,
        title: page.data.title,
        description: page.data.description?.trim() || null,
        crumbs: [
          appName,
          ...folders.map((_, i) => folderHeading(folders.slice(0, i + 1).join("/"))),
        ],
        headings: page.data.structuredData.headings,
        contents: page.data.structuredData.contents,
      };
    }),
  );
  // The address changes with the content, so a host may cache these files for
  // ever and a page left open can tell that the site was published again.
  const version = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
  built = {
    manifest: {
      files: `${basePath}/search-index/${version}`,
      pages: files.pages.length,
      starts: files.starts,
    },
    version,
    files,
  };
  return built;
}

export function searchManifest(): SearchManifest {
  return searchExport().manifest;
}

/** Every file's own part of its address: `["<version>", "words", "0.json"]`. */
export function searchPartNames(): string[][] {
  const { version, files } = searchExport();
  return (["words", "pages"] as const).flatMap((kind) =>
    files[kind].map((_, i) => [version, kind, `${i}.json`]),
  );
}

export function searchPart(name: readonly string[]): string | null {
  const { version, files } = searchExport();
  const [asked, kind, file] = name;
  if (asked !== version || (kind !== "words" && kind !== "pages") || file === undefined)
    return null;
  return files[kind][Number(file.replace(/\.json$/, ""))] ?? null;
}
