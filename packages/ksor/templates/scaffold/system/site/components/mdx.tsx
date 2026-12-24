import defaultMdxComponents from "fumadocs-ui/mdx";

import { WrappableCodeBlock } from "@/components/code-block";
import { CodeBlockTab } from "fumadocs-ui/components/codeblock";
import { CodeBlockTabs, CodeBlockTabsList, CodeBlockTabsTrigger } from "@/components/code-tabs";
import { Diagram } from "@/components/diagram";
import { Embed } from "@/components/embed";
import { Picture } from "@/components/picture";
import { SITE_LANGUAGE } from "@/lib/site-language";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import type { MDXComponents } from "mdx/types";
import type * as React from "react";

/** A task-list box. Markdown gives it no name, so it says what it shows, in the site's language. */
function TaskBox(props: React.ComponentProps<"input">): React.ReactElement {
  return (
    <input lang={SITE_LANGUAGE.lang} aria-label={props.checked ? "done" : "not done"} {...props} />
  );
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    // The teaching-aid marker, rendering NOTHING unless a caller supplies a
    // deck. The rehype plugin inserts the marker into every document, and MDX
    // throws on a component it was not given — so the default has to exist
    // here or a document whose page forgot to pass one serves a 500 rather
    // than a page without an aid.
    TeachingAid: () => null,
    // A long line is the reader's to unwrap, per block — see
    // components/code-block.tsx. Replaces fumadocs' own `pre`.
    pre: WrappableCodeBlock,
    // `rehypeEmbeds` (source.config.ts) rewrites a link titled `embed` into
    // this; an unknown component fails the build, so it has to be in the map.
    Embed,
    // `rehypeMermaid` turns a `mermaid` fence into this.
    Diagram,
    // Offers the light copy `remarkPictures` found. Replaces fumadocs' own `img`.
    img: Picture,
    // `remarkCodeTab` (source.config.ts) rewrites consecutive fenced blocks
    // that declare `tab="…"` into these, for the same reason.
    Tabs,
    Tab,
    // The shell's code tabs, with what components/code-tabs.tsx says of each.
    CodeBlockTabs,
    CodeBlockTabsList,
    CodeBlockTabsTrigger,
    CodeBlockTab,
    input: TaskBox,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
