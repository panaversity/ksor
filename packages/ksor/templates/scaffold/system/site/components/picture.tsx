import defaultMdxComponents from "fumadocs-ui/mdx";
import type { ComponentProps, ReactElement } from "react";

const Image = defaultMdxComponents.img;

/** A picture as Next's build describes it: where it is published, and its size. */
interface Published {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

/**
 * A picture in the record: its light copy where the build made one
 * (lib/picture-rule.ts), and the author's own file for a browser that cannot
 * read the copy. The copy's own size goes with it, because a photo stored on
 * its side is upright in the copy.
 */
export function Picture({ src, ...props }: ComponentProps<typeof Image>): ReactElement {
  // Typed as an address, but a picture of the record's arrives as the build's description of it.
  const picture = src as unknown as
    | string
    | (Published & { readonly copy?: Published })
    | undefined;
  // On another website, and nothing says its size: Next's own stops the preview over that.
  if (typeof picture === "string" && props.width === undefined) {
    const { alt, title } = props;
    return <img src={picture} alt={alt} title={title} loading="lazy" className="rounded-lg" />;
  }
  if (typeof picture !== "object" || picture.copy === undefined) {
    return <Image src={src} {...props} />;
  }
  const { copy, ...original } = picture;
  return (
    <picture>
      <source type="image/webp" srcSet={copy.src} width={copy.width} height={copy.height} />
      <Image src={original as unknown as string} {...props} />
    </picture>
  );
}
