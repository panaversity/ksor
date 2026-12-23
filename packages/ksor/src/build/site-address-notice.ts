/**
 * The website reads its own address from `site.url`. Without one its
 * sitemap.xml holds no page, and nothing else says so.
 */
export function siteAddressNotice(site: Readonly<Record<string, unknown>> | null): string {
  const url = site?.["url"];
  // As the website reads it (`siteUrl` in its lib/shared.ts).
  if (typeof url === "string" && /^https?:$/.test(URL.parse(url.trim())?.protocol ?? "")) return "";
  return "  site.url: instance.md does not give the website's address (https://...), so sitemap.xml is published empty\n";
}
