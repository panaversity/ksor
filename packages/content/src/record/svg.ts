/**
 * The part of an SVG that could run code, or null when it is only a picture.
 *
 * An `<img>` never runs one, but the site also serves the file at an address of
 * its own, and there an SVG is a document of the site: a script in it could act
 * as the reader. A picture needs none of this, so the record does not hold it.
 *
 * Read as XML reads it, because that is what the browser will do: character
 * codes and entities are resolved before a value is judged, and text, comments
 * and character data are passed over. An entity DECLARATION is fine — old
 * Illustrator exports carry several — as long as it stands for plain text, and
 * not for markup or another file.
 */

/** Skipped whole, a declaration, or a start tag with its attributes. */
const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?([\s\S]*?)\?>|<!([A-Z]+)((?:[^"'<>[]|"[^"]*"|'[^']*')*)|<([^\s"'<>/!?=]+)((?:[^"'<>]|"[^"]*"|'[^']*')*)/g;
const ATTRIBUTE = /([^\s"'=/]+)\s*=\s*("[^"]*"|'[^']*')/g;
/** A handler, or a page written inside an attribute. */
const HANDLER = /^(?:on[a-z]+|srcdoc)$/i;
/** What a browser follows as a link, and what an animation can set one to. Any other value is text. */
const LINK = /^(?:[^:]*:)?(?:href|src|action|formaction|data|to|from|by|values)$/i;
const REFERENCE = /&(?:#(\d+)|#x([\da-f]+)|([^\s&;#]+));/gi;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function activePartOf(bytes: Uint8Array): string | null {
  const text = textOf(bytes);
  if (text.includes("\x1b")) return "text in an encoding nobody can check";
  const entities = new Map(Object.entries(NAMED));

  for (const [, instruction, declaration, declared = "", name, attributes = ""] of text.matchAll(
    TOKEN,
  )) {
    // A transform can write any element into the page, a script included.
    if (instruction !== undefined && /^xml-stylesheet\s/.test(instruction)) {
      if (/xsl|xml/i.test(resolve(instruction.slice("xml-stylesheet".length), entities))) {
        return "`<?xml-stylesheet?>`";
      }
    } else if (declaration === "ENTITY") {
      const [, entity = "", quoted] = /^\s+(?:%\s+)?(\S+)\s+("[^"]*"|'[^']*')/.exec(declared) ?? [];
      if (quoted === undefined) return "`<!ENTITY>`";
      // Character codes resolve where the entity is declared, the rest where it is used.
      const value = quoted.slice(1, -1).replace(/&#[^;]*;/g, (code) => resolve(code, entities));
      if (/<|&(?!(?:amp|lt|gt|quot|apos);)/.test(value)) return "`<!ENTITY>`";
      if (!entities.has(entity)) entities.set(entity, resolve(value, entities));
    } else if (declaration === "ATTLIST") {
      for (const [, attribute = "", value = ""] of declared.matchAll(
        /([^\s"']+)\s+[^\s"']+\s+(?:#FIXED\s+)?("[^"]*"|'[^']*')/g,
      )) {
        const given = resolve(value.slice(1, -1), entities);
        if (HANDLER.test(attribute) || isScript(given)) return "`<!ATTLIST>`";
      }
    } else if (name !== undefined) {
      if (/^(?:script|foreignobject)$/i.test(name.slice(name.indexOf(":") + 1))) {
        return `\`<${name}>\``;
      }
      for (const [, attribute = "", value = ""] of attributes.matchAll(ATTRIBUTE)) {
        const linked = LINK.test(attribute) && isScript(resolve(value.slice(1, -1), entities));
        if (HANDLER.test(attribute) || linked) return `\`${attribute}\``;
      }
    }
  }
  return null;
}

/** A link that is a script. */
function isScript(value: string): boolean {
  // A browser drops these characters from a link before it reads the scheme;
  // `;` separates the values of an animation.
  // eslint-disable-next-line no-control-regex -- the point is the range
  return /(?:^|;)javascript:/i.test(value.replace(/[\x00-\x20]/g, ""));
}

function resolve(value: string, entities: ReadonlyMap<string, string>): string {
  return value.replace(REFERENCE, (_whole, decimal, hex, name) => {
    if (name !== undefined) return entities.get(name) ?? "";
    const code = decimal === undefined ? Number.parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Only the ASCII in it is judged, so every encoding but UTF-16 can be read as Latin-1. */
function textOf(bytes: Uint8Array): string {
  const [first, second] = bytes;
  const encoding =
    second === 0 || (first === 0xff && second === 0xfe)
      ? "utf-16le"
      : first === 0 || (first === 0xfe && second === 0xff)
        ? "utf-16be"
        : "latin1";
  return new TextDecoder(encoding).decode(bytes);
}
