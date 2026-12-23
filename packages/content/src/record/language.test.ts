import { describe, expect, it } from "vitest";

import { checkLanguage, languageOf } from "./language.js";

describe("languageOf: the attributes a page puts on its author's text", () => {
  it.each([
    ["rtl", "ur ar fa he ps sd ug yi dv ckb arz nqo ur-PK"],
    ["rtl", "pa-Arab pa-PK uz-Arab-AF az-IR ku-IQ ur-Aran"],
    ["ltr", "en zh zh-Hant zh-Hant-TW ku az pa hi es-419 fil"],
    ["ltr", "ur-Latn sd-IN sd-Deva ar-Latn-EG"],
  ])("reads %s: %s", (dir, tags) => {
    const read = tags.split(" ").map((tag) => [tag, languageOf(tag)?.dir]);
    expect(read).toEqual(tags.split(" ").map((tag) => [tag, dir]));
  });

  it("writes the tag the way the web does, whatever its capitals", () => {
    expect(languageOf("UR-arab-pk")).toEqual({ lang: "ur-Arab-PK", dir: "rtl" });
  });

  it("says nothing for a document that says nothing", () => {
    expect(languageOf(undefined)).toBeUndefined();
  });
});

describe("checkLanguage", () => {
  const fixOf = (value: unknown): string | undefined => checkLanguage(value, "a.md")?.fix;

  it("passes what languageOf reads", () => {
    for (const tag of ["en", "ur", "zh-Hant-TW", "ckb"])
      expect(checkLanguage(tag, "a.md")).toBe(null);
  });

  it("refuses the rest by name, and says what to write", () => {
    for (const value of ["english", "urdu", "Urdu", "xx", "en_US", "urd", "ur-", "", "en, ur"]) {
      const refusal = checkLanguage(value, "a.md");
      expect(refusal?.slug, value).toBe("ksor-language-unknown");
      expect(refusal?.why, value).toContain(value);
      expect(languageOf(value), value).toBeUndefined();
    }
    for (const value of [null, 42, ["en", "ur"], { en: true }])
      expect(checkLanguage(value, "a.md")?.slug).toBe("ksor-language-unknown");
    expect(fixOf("en_US")).toContain("`en-US`");
    expect(fixOf("urd")).toContain("`ur`");
    expect(fixOf("urdu")).toContain("`ur` for Urdu");
    // A record may already use the key for something else.
    expect(fixOf("urdu")).toContain("rename");
  });
});
