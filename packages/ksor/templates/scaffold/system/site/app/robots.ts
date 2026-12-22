import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/shared";
import { basePath } from "@/lib/source";
import { readStageManifest } from "@/lib/stage-manifest";

export const revalidate = false;
export const dynamic = "force-static";

/**
 * /robots.txt: a crawler may read everything this build published. It names
 * the sitemap once instance.md declares `site.url` — except in a build that
 * shows drafts, which is a preview whose pages already say not to index them.
 *
 * It restricts nobody: a document that must not be read is one this build does
 * not publish (`ksor.audience`), never one a file asks politely about.
 */
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  const preview = readStageManifest().drafts === "shown";
  return {
    rules: { userAgent: "*", allow: `${basePath}/` },
    ...(site === null || preview
      ? {}
      : { sitemap: new URL(`${basePath}/sitemap.xml`, site).toString() }),
  };
}
