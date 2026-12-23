import { describe, expect, it } from "vitest";

import { siteAddressNotice } from "./site-address-notice.js";

describe("siteAddressNotice", () => {
  it.each([
    ["no `site:` at all", null],
    ["a `site:` with no address", { governance: "full" }],
    ["an address the website cannot use", { url: "records.example.com" }],
  ])("says the sitemap is empty, in one line: %s", (_, site) => {
    const text = siteAddressNotice(site);
    expect(text.trim().split("\n")).toHaveLength(1);
    expect(text).toContain("site.url");
    expect(text).toContain("sitemap.xml");
    expect(text).toContain("instance.md");
  });

  it("says nothing when the address is there", () => {
    expect(siteAddressNotice({ url: " https://records.example.com " })).toBe("");
  });
});
