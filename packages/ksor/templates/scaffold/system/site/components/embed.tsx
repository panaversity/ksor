"use client";

import { ExternalLink, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { Button } from "@/components/ui/button";
import { SITE_LANGUAGE } from "@/lib/site-language";
import type { Language } from "@/record/language";

/**
 * An interactive page the document points at.
 *
 * Authored as an ordinary link (see lib/embed-rule.ts); rendered here as a
 * frame the reader loads by asking. The click is not politeness — the
 * scaffold's browser test asserts ZERO external requests on a built page, and
 * that guarantee is what makes this record work offline, behind a firewall,
 * and without telling a third party which document someone is reading. An
 * always-on frame would break it on every page carrying one.
 *
 * Two things the panel says out loud, because they are the reason for the
 * click. It NAMES the host, so a reader consents to a party rather than to a
 * button. And it says the page is not part of the record: an embed carries no
 * provenance claim, cannot be cited, and can change under the document without
 * anyone reviewing it. The link out is always there and costs nothing, because
 * a plain `<a>` is not a request.
 */

/**
 * A framed page may not scroll the document that hosts it.
 *
 * `scrollIntoView` scrolls EVERY ancestor scrolling box, and a frame's
 * ancestors include the host page — so a page that auto-scrolls its own log
 * throws the reader somewhere else entirely. Six of the seven sims this was
 * built for do exactly that, and clicking one moved the page 5,807px (found
 * live).
 *
 * The call still does its real job inside the frame; only the part that moved
 * the host is undone, in the same task, so nothing is painted in between.
 *
 * Reaches a page of this site only. One the record carries runs apart from the
 * site and keeps its own scrolling to itself (lib/sim-page.ts); one on another
 * host is out of reach, and some browsers do let it move this page.
 */
function containScrolling(doc: Document | null): void {
  const view = doc?.defaultView;
  if (!view) return;
  const proto = view.Element.prototype as Element & {
    scrollIntoView: (...args: unknown[]) => void;
    __ksorContained?: boolean;
  };
  if (proto.__ksorContained) return;
  const native = proto.scrollIntoView;
  proto.scrollIntoView = function contained(this: Element, ...args: unknown[]): void {
    const { scrollX, scrollY } = window;
    native.apply(this, args);
    if (window.scrollX !== scrollX || window.scrollY !== scrollY) {
      window.scrollTo(scrollX, scrollY);
    }
  };
  proto.__ksorContained = true;
}

/**
 * Close the gutter a framed page leaves around itself.
 *
 * A page that does not reset `body { margin }` keeps the user agent's 8px, and
 * that band shows whatever is behind the frame — so a sim painted near-black
 * sat inside a ring of near-white. Matching the colour instead was tried and
 * does not work: these pages paint below the body, so `html`, `body` and even
 * the wrapper all compute to transparent (measured on the one that has the
 * gutter), and chasing the colour down the tree would be guesswork.
 *
 * Zeroing it is the honest fix, and it is what six of the seven sims already
 * do in their own stylesheet — this only makes the seventh agree. Presentation
 * of the frame is the host's to decide; the page's content is untouched.
 */
function closeGutter(doc: Document | null): void {
  const body = doc?.body;
  if (!body) return;
  body.style.margin = "0";
}

export function Embed({
  url,
  host,
  label,
  owned,
  language,
}: {
  readonly url: string;
  readonly host: string;
  readonly label: string;
  /** "true" when the page is carried IN the record and served from here. */
  readonly owned?: string;
  /** The author's language, for the label; the rest is the site's own words. */
  readonly language?: Language | undefined;
}): ReactElement {
  const [loaded, setLoaded] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const isOwned = owned === "true";

  /**
   * Fit the frame to the page it holds, so nothing scrolls in a box and no
   * band of dead space sits under it.
   *
   * Measure the body's CHILDREN, never `documentElement.scrollHeight`. These
   * pages set `min-height: 100vh`, and inside a frame the viewport IS the
   * frame — so the document's scroll height is just the frame's own height
   * echoed back, and a frame sized from it grows without bound. Watched that
   * run away before the CSS explained it (2026-08-24). The children do not
   * depend on the frame: measured across all seven sims of the record this was
   * built for, each returned the same height at a 300px frame and a 1400px
   * one.
   *
   * What is measured is this site's own page around a carried one, which is
   * made as tall as the page inside says it is (lib/sim-page.ts). A frame on
   * another host refuses `contentDocument`, so it keeps the ratio box and this
   * returns without touching anything.
   */
  const fit = useCallback((): void => {
    let doc: Document | null = null;
    try {
      doc = frame.current?.contentDocument ?? null;
    } catch {
      return; // cross-origin: not ours to measure
    }
    const body = doc?.body;
    if (!body) return;
    // NOT `instanceof HTMLElement`. The elements inside a frame belong to the
    // frame's realm, so they are instances of ITS HTMLElement and never of this
    // one — the filter matched nothing, and the frame kept the ratio box while
    // looking as though measuring had simply not helped (found live).
    const blocks = [...body.children].filter(
      (el): el is HTMLElement => typeof (el as HTMLElement).offsetHeight === "number",
    );
    if (blocks.length === 0) return;
    const bottom = Math.max(...blocks.map((el) => el.offsetTop + el.offsetHeight));
    // The body's own bottom edge, padding AND margin. A page that does not
    // reset `body { margin }` keeps the user agent's 8px, and leaving the
    // margin out left exactly that much overflowing — one scrollbar, on the
    // one sim of seven whose stylesheet omits the reset (found live).
    // `offsetTop` already carries the top margin.
    const style = getComputedStyle(body);
    const edge =
      (Number.parseFloat(style.paddingBottom) || 0) + (Number.parseFloat(style.marginBottom) || 0);
    const measured = Math.ceil(bottom + edge);
    // GROW-ONLY. A running page changes height every beat — measured
    // oscillating 504 to 562 on one sim — and following it exactly would
    // shift everything below the frame while someone is reading. The high
    // water mark costs a little slack after a shrink and never a scrollbar.
    if (measured > 0)
      setHeight((current) => (current === null ? measured : Math.max(current, measured)));
  }, []);

  const watcher = useRef<ResizeObserver | null>(null);

  /**
   * Measure on load, then keep watching — these pages animate, and some add a
   * row per beat.
   *
   * Set up HERE rather than in an effect on `loaded`: that effect runs the
   * moment the click flips the state, which is before the frame's document
   * exists, so it observed an empty `about:blank` and never fired again (found
   * live — the frame fitted once and then ignored everything).
   *
   * Watch the CHILDREN, not the body. The body's own box is pinned by the
   * page's `min-height: 100vh` to exactly the frame, so it never reports a
   * change.
   */
  const handleLoad = useCallback((): void => {
    fit();
    let doc: Document | null = null;
    try {
      doc = frame.current?.contentDocument ?? null;
    } catch {
      return;
    }
    containScrolling(doc);
    closeGutter(doc);
    const body = doc?.body;
    if (!body || typeof ResizeObserver === "undefined") return;
    watcher.current?.disconnect();
    const observer = new ResizeObserver(fit);
    for (const child of body.children) observer.observe(child);
    watcher.current = observer;
  }, [fit]);

  useEffect(() => () => watcher.current?.disconnect(), []);

  return (
    <figure
      // The measure, like every other figure in the document. Wider was tried
      // twice — 64rem, then 56rem — and both read as a block that had stopped
      // belonging to the text around it (owner, seen live). These pages are
      // responsive and lay themselves out at whatever width they are given, so
      // the measure costs them nothing.
      className="not-prose my-8 w-full"
      {...(language && SITE_LANGUAGE)}
    >
      <div
        // A ratio rather than a fixed height, so the frame scales with the
        // measure. The floor is there because these pages are usually taller
        // than they are wide, and a narrow window would otherwise letterbox
        // an interactive thing down to a strip.
        className={
          // Before the click this is a card, and it should read as one. After
          // it, the page inside brings its own surface — and the box's does
          // not match it: a sim painted near-black arrived ringed in
          // near-white, on every side the page did not fill.
          //
          // Fitting the WIDTH to the page was tried and cannot work: these
          // pages are responsive, so narrowing the frame made them reflow
          // narrower still, which left a fresh gap and, on one, a scrollbar
          // (measured). A page that does not fill the width now simply sits on
          // the page, which is the honest arrangement — it is the record's own
          // figure, not a screenshot in a mount.
          loaded
            ? "relative w-full overflow-hidden rounded-lg"
            : "relative w-full overflow-hidden rounded-lg border border-fd-border bg-fd-muted"
        }
        // The invitation is a card. Once the page is measured the height goes
        // on the FRAME instead and this box wraps it: put on the box, the
        // border is inside that height, so the frame came out two pixels short
        // and every single embed carried a scrollbar (found live — content 862
        // in a frame of 860). Until it is measured, and always for a frame we
        // may not measure, a ratio with a floor.
        style={
          !loaded
            ? { height: "14rem" }
            : height === null
              ? { aspectRatio: "16 / 10", minHeight: "26rem" }
              : undefined
        }
      >
        {loaded ? (
          <iframe
            ref={frame}
            onLoad={handleLoad}
            src={url}
            title={label}
            allowFullScreen
            // The host learns that its page was opened, not which document of
            // this record opened it.
            referrerPolicy="no-referrer"
            // Scripts, because the point of the page is that it runs. Not
            // top-navigation, and not forms: a framed page may not steer the
            // reader out of the record or collect anything from inside it. A
            // tab it opens is an ordinary one, or the site there would not work.
            //
            // `allow-same-origin` gives a carried page nothing: what is framed
            // is this site's page around it, which sets it apart.
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            loading="lazy"
            // Absolute only while the box owns the height, which is the ratio
            // case. With a measured height the frame owns it and lays out in
            // flow, so the box is exactly as tall as the page plus its border.
            className={height === null ? "absolute inset-0 size-full" : "block w-full"}
            style={height === null ? undefined : { height }}
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <Play aria-hidden className="size-8 text-fd-muted-foreground" />
            <Button {...language} onClick={() => setLoaded(true)}>
              {label}
            </Button>
            <p className="max-w-sm text-xs text-fd-muted-foreground">
              {isOwned
                ? "Part of this record, served from this site."
                : `Runs on ${host}, and is not part of this record. Nothing is requested from there until you load it.`}
            </p>
          </div>
        )}
      </div>

      <figcaption className="mt-2 flex items-center justify-between gap-3 text-xs text-fd-muted-foreground">
        <span {...language}>{label}</span>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 hover:text-fd-foreground"
        >
          {isOwned ? "Open on its own" : `Open on ${host}`}
          <ExternalLink aria-hidden className="size-3" />
        </a>
      </figcaption>
    </figure>
  );
}
