"use client";

import type { TOCItemType } from "fumadocs-core/toc";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "fumadocs-ui/components/ui/collapsible";
import { useTreePath } from "fumadocs-ui/contexts/tree";
import { useDocsLayout } from "fumadocs-ui/layouts/docs";
import { ChevronDown } from "lucide-react";
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";

/**
 * The document's headings, handed down from the page.
 *
 * A slot is a component TYPE, not an element, so the page cannot close over its
 * own `toc` when it names one — a function cannot cross the server/client
 * boundary. Reading the items from the shell's observer context instead would
 * cost the server render: that context is filled in an effect, so the exported
 * HTML would ship an empty rail where it currently ships every anchor. A
 * context of our own, given serializable items by the server, keeps both.
 */
const TocItemsContext = createContext<readonly TOCItemType[]>([]);

export function TocItems({
  items,
  children,
}: {
  items: readonly TOCItemType[];
  children: ReactNode;
}): ReactElement {
  return <TocItemsContext value={items}>{children}</TocItemsContext>;
}

/**
 * "On this page", tracking where the reader actually is.
 *
 * The shell's own rail marks a heading active when 90% of it is visible
 * ANYWHERE in the viewport (`AnchorProvider` watches with `{ threshold: 0.9 }`
 * and no `rootMargin`), and then highlights whichever became active most
 * recently. On a long page that reads fine. On a governed record it does not:
 * these documents are short-sectioned, so several headings sit on screen at
 * once and the one entering from the BOTTOM wins — the marker ran two to four
 * headings ahead of the reader (measured 2026-08-22: reading "owner" while the
 * rail marked "description").
 *
 * The observer options are not configurable and the observer itself is not
 * exported, so the selection cannot be corrected from outside — only replaced.
 * This is the supported seam for that: `DocsPage`'s `slots.toc`. The shell's
 * provider is kept as it is; the rail's choice of "here" is ours, and so is the
 * small-screen bar's (`RecordTocPopover`, below), by the same rule.
 *
 * The rule: the active heading is the LAST one whose top has passed the reading
 * line — which is what a person means by "the section I am in". Nothing below
 * the line can be it, however visible it is.
 */
export function RecordToc(): ReactElement | null {
  const items = use(TocItemsContext);
  const reached = useReachedHeading(items);
  // Before the first heading passes the line the reader is in the lead
  // paragraphs, which belong to the first section — highlighting nothing
  // there reads as broken rather than as honest.
  const activeId = reached === undefined ? null : (reached ?? items[0]?.url.slice(1) ?? null);

  if (items.length === 0) return null;

  return (
    // The container is the shell's own, copied verbatim: it carries the grid
    // area, the rail width and the `max-xl:hidden` that hands small screens to
    // the popover. Replacing a slot means supplying what the slot supplied —
    // a first version rendered only the list and the rail escaped its column,
    // laying 1156px wide across the page (found live, 2026-08-22).
    <nav
      id="nd-toc"
      aria-label="On this page"
      className="sticky top-(--fd-docs-row-1) flex h-[calc(var(--fd-docs-height)-var(--fd-docs-row-1))] w-(--fd-toc-width) flex-col [grid-area:toc] pt-12 pe-4 pb-2 max-xl:hidden xl:layout:[--fd-toc-width:268px]"
    >
      <p className="mb-3 ps-4 font-mono text-[0.6875rem] tracking-[0.16em] text-fd-muted-foreground uppercase">
        On this page
      </p>
      <div className="flex flex-col overflow-y-auto text-sm">
        <TocRows items={items} activeId={activeId} />
      </div>
    </nav>
  );
}

/** The headings as rows — the same three states on the rail and in the open bar. */
function TocRows({
  items,
  activeId,
  onPick,
}: {
  items: readonly TOCItemType[];
  activeId: string | null;
  onPick?: () => void;
}): ReactElement {
  // The shallowest heading in THIS document is the left edge, so a document
  // whose sections start at h3 does not render its whole rail indented.
  const top = Math.min(...items.map((item) => item.depth));

  // The section the reader is IN, as well as the subsection they are AT.
  // Marking only the exact heading meant that scrolling down into a
  // subsection put the light on a minor entry and left the section it belongs
  // to dark — the rail stopped answering "where am I" the moment it mattered
  // most. Walk back from the active item, taking each heading shallower than
  // the last: the parent, then its parent.
  const ancestors = new Set<string>();
  const activeIndex = items.findIndex((item) => item.url.slice(1) === activeId);
  if (activeIndex > 0) {
    let depth = items[activeIndex]?.depth ?? top;
    for (let index = activeIndex - 1; index >= 0 && depth > top; index -= 1) {
      const candidate = items[index];
      if (candidate === undefined || candidate.depth >= depth) continue;
      ancestors.add(candidate.url);
      depth = candidate.depth;
    }
  }

  return (
    <>
      {items.map((item) => {
        const id = item.url.slice(1);
        const here = id === activeId;
        const within = ancestors.has(item.url);
        return (
          <a
            key={item.url}
            href={item.url}
            onClick={onPick}
            // The bar IS the border, so it cannot drift from the row it
            // marks — the shell drew it as a separately positioned track.
            // Three states, not two: AT this heading, INSIDE its section, or
            // neither. The section keeps the reader's place without competing
            // with the line they are actually on — full ink and a dimmed bar
            // against the accent and a solid one.
            className={`border-s-2 py-1.5 pe-2 transition-colors ${
              here
                ? "border-fd-primary text-fd-primary"
                : within
                  ? "border-fd-primary/40 text-fd-foreground"
                  : "border-fd-border text-fd-muted-foreground hover:text-fd-foreground"
            }`}
            style={{ paddingInlineStart: `${(item.depth - top) * 0.75 + 1}rem` }}
            aria-current={here ? "location" : undefined}
          >
            {item.title}
          </a>
        );
      })}
    </>
  );
}

/**
 * The heading the reader has reached, by the rule above: the id of the last
 * one whose top has passed the reading line; `null` above the first heading;
 * `undefined` until the page has been measured, so the server's page and the
 * first render agree.
 *
 * `toTheFoot`: once the page is scrolled to its foot, every heading on screen
 * has been reached. A last section shorter than the screen can never pass the
 * line, so a reader who picked it from the small-screen list saw the bar name
 * the section before it. The rail keeps the line alone.
 */
function useReachedHeading(
  items: readonly TOCItemType[],
  toTheFoot = false,
): string | null | undefined {
  const [reached, setReached] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (items.length === 0) return;
    const ids = items.map((item) => item.url.slice(1));

    // Scroll position, not intersection: a heading is "here" once it has passed
    // the reading line, and stays here until the next one does. An observer
    // answers "is it visible", which is a different question and the reason the
    // shell's rail runs ahead.
    const READING_LINE = 140;
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      const root = document.documentElement;
      const atFoot =
        toTheFoot &&
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= root.scrollHeight - 2;
      const line = atFoot ? window.innerHeight : READING_LINE;
      let current: string | null = null;
      for (const id of ids) {
        const element = document.getElementById(id);
        // A heading in a hidden tab panel has no box, and its top reads 0.
        if (element === null || element.getClientRects().length === 0) continue;
        if (element.getBoundingClientRect().top <= line) current = id;
      }
      setReached(current);
    };
    const onScroll = (): void => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [items, toTheFoot]);

  return reached;
}

/**
 * "On this page" below 1280px: the bar under the top bar, naming the section
 * the reader has REACHED, by the rail's rule.
 *
 * The shell's bar names whatever its observer sees, so on a phone it named the
 * first section before the reader had scrolled at all — on one starter page a
 * heading 1,033px down, below the bottom of the screen (reported from a live
 * project, 2026-12-22). Above the first heading this names the page.
 *
 * The frame is the shell's `TOCPopover`, every class kept so it looks and sits
 * the same, but a `nav` where the shell has a second page `header`; the list
 * inside is the rail's own rows. Compare it with fumadocs-ui
 * `dist/layouts/docs/page/slots/toc.js` when fumadocs is upgraded.
 */
export function RecordTocPopover(): ReactElement | null {
  const items = use(TocItemsContext);
  const reached = useReachedHeading(items, true) ?? null;
  const here = items.findIndex((item) => item.url.slice(1) === reached);
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const { isNavTransparent } = useDocsLayout();
  const page = useTreePath().at(-1);

  // A tap outside the open bar closes it, as the shell's does.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent): void => {
      if (event.target instanceof Node && ref.current?.contains(event.target) === false) {
        setOpen(false);
      }
    };
    window.addEventListener("click", onClick);
    return () => window.removeEventListener("click", onClick);
  }, [open]);

  if (items.length === 0) return null;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-toc-popover=""
      className="sticky top-(--fd-docs-row-2) z-10 h-(--fd-toc-popover-height) [grid-area:toc-popover] xl:hidden max-xl:layout:[--fd-toc-popover-height:--spacing(10)]"
    >
      <nav
        ref={ref}
        aria-label="On this page"
        className={cn(
          "border-b backdrop-blur-sm transition-colors",
          (!isNavTransparent || open) && "bg-fd-background/80",
          open && "shadow-lg",
        )}
      >
        <CollapsibleTrigger
          data-toc-popover-trigger=""
          className="flex h-10 w-full items-center gap-2.5 px-4 py-2.5 text-start text-sm text-fd-muted-foreground focus-visible:outline-none md:px-6 [&_svg]:size-4"
        >
          <span className={cn("flex-1 truncate", open && "text-fd-foreground")}>
            {here !== -1 && !open ? items[here]?.title : (page?.name ?? "On this page")}
          </span>
          <ChevronDown
            aria-hidden
            className={cn("mx-0.5 shrink-0 transition-transform", open && "rotate-180")}
          />
        </CollapsibleTrigger>
        <CollapsibleContent data-toc-popover-content="">
          <div className="flex max-h-[50vh] flex-col overflow-y-auto px-4 pb-3 text-sm md:px-6">
            <TocRows items={items} activeId={reached} onPick={() => setOpen(false)} />
          </div>
        </CollapsibleContent>
      </nav>
    </Collapsible>
  );
}
