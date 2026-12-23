"use client";

import { createContentHighlighter, type SortedResult } from "fumadocs-core/search";
import { useDocsSearch, type SearchClient } from "fumadocs-core/search/client";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogListItem,
  SearchDialogOverlay,
  type SharedProps,
} from "fumadocs-ui/components/dialog/search";
import { useCallback, useMemo, type ReactNode } from "react";

import { recordSearch, searchable } from "@/lib/search-rule";

/**
 * The search dialog, with a caveat status on the rows that have one.
 *
 * Search was the last place a withdrawn document and its replacement looked
 * identical — and worse than the others, because the result SNIPPET quotes the
 * withdrawn figure, so a reader can take the wrong number out of the results
 * without ever opening the page (research/site-design.md F3).
 *
 * Composed from the shell's own exported primitives rather than rebuilt. The
 * status is NOT written into the search files — that would put a label inside
 * the record's own titles, which the site does not author. It travels as a map
 * of route → status, built on the server, and is applied at render time.
 */
export interface KsorSearchDialogProps extends SharedProps {
  /** Where the search manifest is served from. */
  api?: string;
}

/** The record's own search (lib/search-rule.ts), in the shape the shell's hook asks for. */
function recordClient(api: string): SearchClient {
  const search = recordSearch(api);
  return {
    deps: [api],
    async search(query): Promise<SortedResult[]> {
      if (!searchable(query)) return [];
      const { rows, mark } = await search(query);
      const { highlightMarkdown } = createContentHighlighter(mark);
      return rows.map(({ type, url, text, crumbs }, i) => ({
        id: String(i),
        type,
        url,
        // Taken apart for the marking, so that "zoe" marks "Zoë", and put back.
        content: highlightMarkdown(text.normalize("NFD")).normalize("NFC"),
        ...(crumbs === undefined ? {} : { breadcrumbs: [...crumbs] }),
      }));
    },
  };
}

const unavailable = (): ReactNode => (
  <p className="py-12 text-center text-sm text-fd-muted-foreground">
    Search is not available right now. Try again in a moment.
  </p>
);

/**
 * Route → caveat status, read from the JSON the document carries (see
 * app/layout.tsx). It arrives that way rather than as a prop because
 * RootProvider types its `options` against the SHIPPED dialog's props, and
 * casting that away would hide a real break the day those props move.
 */
function readStatuses(): Record<string, string> {
  if (typeof document === "undefined") return {};
  const el = document.getElementById("ksor-statuses");
  if (el === null) return {};
  try {
    const parsed: unknown = JSON.parse(el.textContent ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, string>) : {};
  } catch {
    // A record with no caveats, or a document that never carried the map:
    // every row then renders exactly as the shipped dialog renders it.
    return {};
  }
}

const trimSlash = (url: string): string =>
  url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url;

export default function KsorSearchDialog({
  api = "/api/search",
  onOpenChange,
  ...props
}: KsorSearchDialogProps) {
  const client = useMemo(() => recordClient(api), [api]);
  const { search, setSearch, query } = useDocsSearch({ client });
  const failed = query.error !== undefined;
  // Until there is enough to look for, the list stays closed: "no results" for
  // a first letter would be untrue.
  const found =
    searchable(search) && query.data !== "empty" && query.data !== undefined ? query.data : null;
  const items = failed ? [] : found;

  // Closing the dialog clears the query. `useDocsSearch` keeps the term in
  // component state and the dialog stays MOUNTED when it closes, so without
  // this the next Cmd-K reopened onto the last search and its results — a
  // reader coming back to look for something else had to clear the field
  // first, and a stale result list is a worse first impression than an empty
  // one (found live 2026-08-22).
  const handleOpenChange = useCallback(
    (open: boolean): void => {
      if (!open) setSearch("");
      onOpenChange(open);
    },
    [onOpenChange, setSearch],
  );
  const byUrl = useMemo(() => {
    const map = new Map<string, string>();
    for (const [url, status] of Object.entries(readStatuses())) map.set(trimSlash(url), status);
    return map;
  }, []);

  return (
    <SearchDialog
      search={search}
      onSearchChange={setSearch}
      isLoading={query.isLoading}
      onOpenChange={handleOpenChange}
      {...props}
    >
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          {/* Named by the word it shows, so that saying "ESC" presses it. */}
          <SearchDialogClose aria-label="ESC, close search" />
        </SearchDialogHeader>
        <SearchDialogList
          items={items}
          {...(items !== null && items.length > 0
            ? { role: "listbox", "aria-label": "Search results" }
            : { role: "status" })}
          {...(failed ? { Empty: unavailable } : {})}
          Item={(itemProps) => {
            // Only a page row carries a document's status; a heading or a text
            // fragment is part of one, and marking every fragment would be the
            // noise the page's own chip rule exists to avoid.
            const status =
              itemProps.item.type === "page" ? byUrl.get(trimSlash(itemProps.item.url)) : undefined;
            // The chip rides a data attribute rather than replacing the row's
            // children: the shell renders result text through its own markdown
            // renderer to turn the search highlights into <mark>, and children
            // passed here REPLACE that — which published the literal string
            // "Purchase approval <mark>thresholds</mark> (2019)" into the
            // dialog (seen in Chromium, 2026-08-21). CSS appends the label in
            // app/global.css.
            return (
              <SearchDialogListItem
                {...itemProps}
                role="option"
                className="ksor-result"
                {...(status === undefined ? {} : { "data-ksor-status": status })}
              />
            );
          }}
        />
      </SearchDialogContent>
    </SearchDialog>
  );
}
