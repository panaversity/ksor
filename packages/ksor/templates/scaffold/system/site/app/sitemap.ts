import type { MetadataRoute } from "next";

import { readGovernance } from "@/lib/governance";
import { siteUrl } from "@/lib/shared";
import { basePath, getMachinePages } from "@/lib/source";

export const revalidate = false;
export const dynamic = "force-static";

/**
 * /sitemap.xml: the front page and every page `llms.txt` lists — stable,
 * effective, unexpired — so a crawler is never pointed at a draft or a
 * withdrawn document, even in a build that shows drafts. Each is dated by its
 * approval, which moves whenever its text does. Addresses end in a slash
 * because the site serves them that way, so none is a redirect. Empty until
 * instance.md declares `site.url`, and in a build for more readers than the public.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  if (site === null) return [];
  const address = (route: string): string =>
    new URL(`${basePath}${route.replace(/\/?$/, "/")}`, site).toString();
  return [
    { url: address("/") },
    ...getMachinePages().map((page) => {
      const approved = readGovernance(page.data, page.path).approval?.at;
      return approved === undefined
        ? { url: address(page.url) }
        : { url: address(page.url), lastModified: approved };
    }),
  ];
}
