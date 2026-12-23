import { describe, expect, it } from "vitest";

import { activePartOf } from "./svg.js";

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const svg = (body: string, attributes = ""): string => `<svg ${NS} ${attributes}>${body}</svg>`;
const of = (text: string): string | null => activePartOf(new TextEncoder().encode(text));

/** UTF-16 as an old editor saves it; the byte order mark is optional in XML. */
function utf16(text: string, littleEndian: boolean, mark: boolean): Uint8Array {
  const units = [...(mark ? "\uFEFF" : ""), ...text].map((c) => c.charCodeAt(0));
  return Uint8Array.from(
    units.flatMap((u) => (littleEndian ? [u & 255, u >> 8] : [u >> 8, u & 255])),
  );
}

describe("activePartOf — a picture that is only a picture", () => {
  it.each([
    [
      "a plain drawing",
      svg('<a xlink:href="https://example.org/x?a=1&amp;b=2"><path d="M0 0"/></a>'),
    ],
    ["a stylesheet", svg("<style>.a &gt; .b{fill:red}</style>")],
    ["words about scripts", svg("<text>&lt;script&gt; onload=&quot;x&quot; javascript:</text>")],
    ["a script named in a comment", svg('<!-- <script>1</script> " --><path d="M0 0"/>')],
    ["a script shown as character data", svg("<text><![CDATA[<script>1</script>]]></text>")],
    ["an embedded picture", svg('<image href="data:image/png;base64,iVBORw0KGgo="/>')],
    ["a label that starts with a language's name", svg('<g aria-label="JavaScript: 40%"/>')],
    ["words that only start like a handler", svg('<g inkscape:onx="1" one-off="a" data-on="b"/>')],
    [
      "an old Illustrator export",
      `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 12.0 -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
	<!ENTITY ns_svg "http://www.w3.org/2000/svg">
	<!ENTITY ns_xlink "http://www.w3.org/1999/xlink">
	<!ATTLIST svg xmlns:a3 CDATA #IMPLIED a3:scriptImplementation CDATA #IMPLIED>
]>
<svg xmlns:x="&ns_extend;" xmlns="&ns_svg;" xmlns:xlink="&ns_xlink;"><path d="M0 0"/></svg>`,
    ],
    ["a file cut short", "<svg"],
    ["an empty file", ""],
  ])("%s", (_name, text) => {
    expect(of(text)).toBeNull();
  });
});

describe("activePartOf — a picture that can run code", () => {
  it.each([
    ["a script", svg("<script>1</script>"), "`<script>`"],
    ["a script under another prefix", svg('<s:script href="x.js"/>'), "`<s:script>`"],
    [
      "web page content",
      svg("<switch><foreignObject><p/></foreignObject></switch>"),
      "`<foreignObject>`",
    ],
    ["a handler", svg("<path/>", 'onload = "x()"'), "`onload`"],
    ["a handler in single quotes, across lines", svg("<path\n\tonclick='x()'/>"), "`onclick`"],
    ["a handler after a value holding >", svg('<path id="a>b" onclick="x()"/>'), "`onclick`"],
    ["a whole page in an attribute", svg('<h:iframe srcdoc="x"/>'), "`srcdoc`"],
    ["a script link", svg('<a href="javascript:x()"/>'), "`href`"],
    [
      "the old link form, spaced and in capitals",
      svg('<a xlink:href=" JavaScript:x()"/>'),
      "`xlink:href`",
    ],
    [
      "a link written in character codes",
      svg('<a href="&#106;ava&#x0A;script&#58;x()"/>'),
      "`href`",
    ],
    ["a link an animation sets", svg('<set attributeName="href" to="javascript:x()"/>'), "`to`"],
    ["a link an animation reaches", svg('<animate values="#a;javascript:x()"/>'), "`values`"],
    [
      "a link spelled through an entity",
      `<!DOCTYPE svg [<!ENTITY j "java">]>${svg('<a href="&j;script:x()"/>')}`,
      "`href`",
    ],
    [
      "an entity that holds markup",
      `<!DOCTYPE svg [<!ENTITY e "<script>1</script>">]>${svg("&e;")}`,
      "`<!ENTITY>`",
    ],
    [
      "the same, in character codes",
      `<!DOCTYPE svg [<!ENTITY e '&#60;script>1&#x3C;/script>'>]>${svg("&e;")}`,
      "`<!ENTITY>`",
    ],
    [
      "an entity made of others",
      `<!DOCTYPE svg [<!ENTITY a "&b;script:"><!ENTITY b "java">]>${svg('<a href="&a;x()"/>')}`,
      "`<!ENTITY>`",
    ],
    [
      "an entity kept in another file",
      `<!DOCTYPE svg [<!ENTITY e SYSTEM "/md/notes.md">]>${svg("&e;")}`,
      "`<!ENTITY>`",
    ],
    [
      "a handler given to every element of a kind",
      `<!DOCTYPE svg [<!ATTLIST svg onload CDATA "x()">]>${svg("<path/>")}`,
      "`<!ATTLIST>`",
    ],
    [
      "a link given to every element of a kind, by a list of choices",
      `<!DOCTYPE svg [<!ATTLIST a href ( javascript:x ) "javascript:x">]>${svg("<a/>")}`,
      "`<!ATTLIST>`",
    ],
    [
      "a transform",
      `<?xml-stylesheet type="text/xsl" href="other.svg"?>${svg("<path/>")}`,
      "`<?xml-stylesheet?>`",
    ],
    ["a comment that ends early", svg("<!-- a --><script>1</script><!-- b -->"), "`<script>`"],
  ])("%s", (_name, text, part) => {
    expect(of(text)).toBe(part);
  });

  it.each([
    ["little-endian, marked", true, true],
    ["big-endian, marked", false, true],
    ["little-endian, unmarked", true, false],
    ["big-endian, unmarked", false, false],
  ])("reads UTF-16: %s", (_name, little, mark) => {
    const text = '<?xml version="1.0" encoding="UTF-16"?><svg><script/></svg>';
    expect(activePartOf(utf16(text, little, mark))).toBe("`<script>`");
  });

  it("does not pass text it cannot read", () => {
    // ISO-2022-JP drops these bytes, which joins what they separate.
    expect(of("<svg><scr\x1b(Bipt>1</scr\x1b(Bipt></svg>")).toBe(
      "text in an encoding nobody can check",
    );
  });
});
