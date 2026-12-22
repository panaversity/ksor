import type { CSSProperties, ReactElement } from "react";

/**
 * A diagram drawn at build time from a `mermaid` fence (lib/mermaid-rule.ts).
 *
 * Drawn once per theme, in mermaid's own matched palettes, and the stylesheet
 * shows the one that fits: the page switches theme without a script and
 * without drawing anything. An svg is only a picture to a screen reader, so
 * the author's source goes beside it.
 */
export function Diagram({
  light,
  dark,
  source,
}: {
  light: string;
  dark: string;
  source: string;
}): ReactElement {
  // The drawing's natural width, which mermaid writes as the svg's max-width.
  const width = /max-width:\s*([\d.]+px)/.exec(light)?.[1] ?? "100%";
  return (
    // Scrolls sideways when it is wider than the column, so it has to be
    // reachable by keyboard.
    <figure
      className="ksor-diagram not-prose"
      style={{ "--diagram-width": width } as CSSProperties}
      tabIndex={0}
      role="group"
      aria-label="Diagram"
    >
      <div aria-hidden="true" className="dark:hidden" dangerouslySetInnerHTML={{ __html: light }} />
      <div
        aria-hidden="true"
        className="hidden dark:block"
        dangerouslySetInnerHTML={{ __html: dark }}
      />
      <figcaption className="sr-only">{source}</figcaption>
    </figure>
  );
}
