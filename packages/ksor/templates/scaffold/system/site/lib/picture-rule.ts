/**
 * A picture in the record, sent as a light WebP copy with the author's own file
 * behind it. specs/ksor/pictures/spec.md
 *
 * A static export has no image server, so a 1.4 MB PNG used to reach every
 * phone whole. `preparePictures` makes the copies as source.config.ts loads;
 * `remarkPictures` then adds each to its page's import, and
 * components/picture.tsx offers it. Both read the STAGE, so a picture this
 * build's viewer may not have gets no copy in the site either, and neither
 * touches the Markdown an agent reads.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** The widest a copy is: about two pixels for each one of the page's 688px column. */
const MAX_WIDTH = 1344;
const QUALITY = 80;
/** Part of every copy's name, so a change to how copies are made makes them again. */
const RECIPE = `1: webp ${QUALITY}, at most ${MAX_WIDTH}px wide`;

/** Where copies are kept: `.next/cache`, which many hosts carry from one build to the next. */
const KEPT_DIR = path.join(".next", "cache", "picture-copies");
/**
 * Where pages import them from, because the preview's bundler reads nothing
 * under `.next`. It ignores ITSELF: a project made by an older ksor keeps the
 * .gitignore it has, and an upgrade refuses to run over files git does not know.
 */
const SERVED_DIR = ".picture-copies";
const AT_ONCE = 4;

const COPIED = /\.(?:png|jpe?g)$/i;

/** A copy would keep an animated PNG's first frame only, and sharp does not say it has others. */
export function isAnimatedPng(bytes: Buffer): boolean {
  if (bytes.toString("latin1", 1, 4) !== "PNG") return false;
  let at = 8;
  while (at + 8 <= bytes.length) {
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "acTL") return true;
    if (type === "IDAT") return false;
    at += 12 + bytes.readUInt32BE(at);
  }
  return false;
}

/** Named by the picture's own bytes, so a picture that changes gets a new copy. */
function copyName(picture: string, bytes: Buffer): string {
  const key = createHash("sha256").update(RECIPE).update(bytes).digest("hex").slice(0, 32);
  return path.join(key, `${path.parse(picture).name}.webp`);
}

export interface PictureCopy {
  readonly file: string;
  readonly exists: boolean;
}

/** Where a picture's copy is, or would be. Null for a kind that is never copied. */
function findCopy(picture: string): PictureCopy | null {
  if (!COPIED.test(picture) || !existsSync(picture)) return null;
  const file = path.resolve(SERVED_DIR, copyName(picture, readFileSync(picture)));
  return { file, exists: existsSync(file) };
}

/** Whole, then renamed into place: another process of this build may be reading. */
async function writeWhole(file: string, bytes: Buffer | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.${randomUUID()}.part`;
  try {
    await writeFile(part, bytes);
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
  }
}

type Encode = (picture: Buffer) => Promise<Buffer>;

async function loadEncoder(): Promise<Encode> {
  // @ts-ignore: without sharp this line fails the site's typecheck, and so the
  // build that is meant to survive it. With sharp there is no error to expect.
  const { default: sharp } = await import("sharp");
  return (picture) =>
    sharp(picture)
      // A phone stores a photo on its side with a flag, which a copy would lose.
      .autoOrient()
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: QUALITY, smartSubsample: true })
      .toBuffer();
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Every copy the stage's pictures call for, in place BEFORE a page compiles: a
 * copy made later is one the bundler has already looked for and not found.
 *
 * Nothing here stops a build. Without its copy a picture is heavier and still
 * right, so the build says so and publishes the author's file.
 */
export async function preparePictures(
  stageDir: string,
  say: (message: string) => void,
): Promise<void> {
  // This config is loaded again by the bundler and by its workers, which
  // inherit the mark: the first load has made every copy and said what it had to.
  if (process.env.KSOR_PICTURES_READY !== undefined) return;
  // A record with nothing approved yet stages nothing at all, and still builds.
  const files = existsSync(stageDir) ? await readdir(stageDir, { recursive: true }) : [];
  const pictures = files.filter((file) => COPIED.test(file));
  const total = pictures.length;
  let encoder: Promise<Encode | null> | null = null;

  // Asked for by the first copy that has to be made, so a build that has them all loads nothing.
  const encoderOnce = (): Promise<Encode | null> =>
    (encoder ??= loadEncoder().then(
      (encode) => {
        say(`[ksor] making light copies of pictures (${total} in this build), kept in .next/cache`);
        return encode;
      },
      (error: unknown) => {
        say(
          "[ksor] sharp could not be loaded, so no new light copies of pictures are made.\n" +
            `  fix: run pnpm install, then build again\n  ${reason(error)}`,
        );
        return null;
      },
    ));

  const prepare = async (picture: string): Promise<void> => {
    const bytes = await readFile(path.join(stageDir, picture));
    if (isAnimatedPng(bytes)) return;
    const name = copyName(picture, bytes);
    const served = path.resolve(SERVED_DIR, name);
    if (existsSync(served)) return;
    const kept = path.resolve(KEPT_DIR, name);
    let copy: Buffer | null = await readFile(kept).catch(() => null);
    if (copy === null) {
      const encode = await encoderOnce();
      if (encode === null) return;
      copy = await encode(bytes);
      await writeWhole(kept, copy);
    }
    if (copy.length < bytes.length) await writeWhole(served, copy);
  };

  const work = async (): Promise<void> => {
    for (let next = pictures.pop(); next !== undefined; next = pictures.pop()) {
      const picture = next;
      await prepare(picture).catch((error: unknown) =>
        say(
          `[ksor] no light copy of knowledge/${picture.split(path.sep).join("/")}, sent as it is\n  ${reason(error)}`,
        ),
      );
    }
  };
  if (total > 0) await writeWhole(path.resolve(SERVED_DIR, ".gitignore"), "*\n");
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  process.env.KSOR_PICTURES_READY = "1";
}

/** A node of the body, before any picture is resolved. Written structurally: see alert-rule.ts. */
interface BodyNode {
  readonly type: string;
  readonly identifier?: string;
  readonly url?: string;
  readonly title?: string | null;
  readonly children?: readonly BodyNode[];
}

const ON_ANOTHER_WEBSITE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * `![alt][ref]`, with its address on a `[ref]:` line elsewhere, as the picture
 * it stands for. Fumadocs' picture step reads only the form that carries its own
 * address, so this one reached the page as an address nothing was published at.
 * A picture on another website needs no such step, and Fumadocs' would fetch it.
 */
function resolvePictures(tree: BodyNode): void {
  const defined = new Map<string, BodyNode>();
  const references: BodyNode[] = [];
  const walk = (node: BodyNode): void => {
    const label = node.identifier ?? "";
    // The first of two with one label is the one that counts.
    if (node.type === "definition" && !defined.has(label)) defined.set(label, node);
    if (node.type === "imageReference") references.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  for (const node of references) {
    const definition = defined.get(node.identifier ?? "");
    if (definition?.url === undefined || ON_ANOTHER_WEBSITE.test(definition.url)) continue;
    const { url, title } = definition;
    Object.assign(node, { type: "image", url, title });
  }
}

/**
 * Hands the parser that rule, so it has run before any plugin does, wherever
 * this one stands among them: Fumadocs' picture step comes ahead of all of ours.
 */
export function remarkPictureReferences(this: { data(): object }): void {
  const data = this.data() as { fromMarkdownExtensions?: unknown[] };
  (data.fromMarkdownExtensions ??= []).push({ transforms: [resolvePictures] });
}

/** The slice of the page's syntax tree this touches, written structurally: see alert-rule.ts. */
interface Statement {
  readonly type: string;
  readonly source?: { readonly value?: unknown };
  readonly specifiers?: readonly { readonly local?: { readonly name: string } }[];
}
interface PageNode {
  readonly type: string;
  readonly data?: { estree?: { readonly body?: readonly Statement[] } };
}
interface PageFile {
  readonly dirname?: string;
  readonly data: object;
}

const identifier = (name: string) => ({ type: "Identifier", name });

/**
 * Next takes any picture a server file imports for something every reader's
 * browser needs, when its address ends in `.png` and the like
 * (next/dist/build/webpack/loaders/utils.js). The root layout reads the whole
 * record, so the address, size and preview of every picture in it sat in a
 * script each page loads. With this on the end the address does not match, and
 * the picture is still built and still belongs to its own page.
 */
const importOf = (name: string, from: string) => ({
  type: "ImportDeclaration",
  source: { type: "Literal", value: `${from}?picture` },
  specifiers: [{ type: "ImportDefaultSpecifier", local: identifier(name) }],
});

/** `const name = { ...original, copy };`, so what the page draws carries both. */
const pairOf = (name: string, original: string, copy: string) => ({
  type: "VariableDeclaration",
  kind: "const",
  declarations: [
    {
      type: "VariableDeclarator",
      id: identifier(name),
      init: {
        type: "ObjectExpression",
        properties: [
          { type: "SpreadElement", argument: identifier(original) },
          {
            type: "Property",
            kind: "init",
            method: false,
            shorthand: false,
            computed: false,
            key: identifier("copy"),
            value: identifier(copy),
          },
        ],
      },
    },
  ],
});

/** Runs after fumadocs' `remarkImage`, which has made each local picture `import __img0 from "./x.png"`. */
export function remarkPictures(
  find: (picture: string) => PictureCopy | null = findCopy,
): (tree: { readonly children: readonly PageNode[] }, file: PageFile) => void {
  return (tree, file) => {
    const { _compiler: compiler } = file.data as {
      _compiler?: { readonly addDependency?: (file: string) => void };
    };
    for (const node of tree.children) {
      const [statement] = node.data?.estree?.body ?? [];
      const name = statement?.specifiers?.[0]?.local?.name ?? "";
      const from = statement?.source?.value;
      if (node.type !== "mdxjsEsm" || node.data === undefined || file.dirname === undefined)
        continue;
      if (!/^__img\d+$/.test(name) || typeof from !== "string") continue;

      const picture = path.resolve(file.dirname, from);
      const copy = find(picture);
      if (copy !== null) {
        // The page is built again when the picture changes, or its copy comes or goes.
        compiler?.addDependency?.(picture);
        compiler?.addDependency?.(copy.file);
      }
      const at = copy?.exists
        ? path.relative(file.dirname, copy.file).split(path.sep).join("/")
        : null;
      node.data.estree = {
        ...node.data.estree,
        body:
          at === null
            ? [importOf(name, from)]
            : [
                importOf(`${name}_own`, from),
                importOf(`${name}_copy`, at),
                pairOf(name, `${name}_own`, `${name}_copy`),
              ],
      };
    }
  };
}
