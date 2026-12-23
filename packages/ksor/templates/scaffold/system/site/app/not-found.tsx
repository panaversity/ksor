import type { Metadata } from "next";
import Link from "next/link";
import type { ReactElement } from "react";

export const metadata: Metadata = { title: "Page not found" };

/**
 * An address the record does not have.
 *
 * Next draws a page for this by itself: two lines of text, with no main region
 * and no way on. This is that page with both.
 */
export default function NotFound(): ReactElement {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6">
      <h1 className="flex items-center gap-5 text-sm">
        <span className="border-e border-fd-border py-2 pe-6 text-2xl font-medium">404</span>
        This page could not be found.
      </h1>
      <Link
        href="/"
        className="text-sm underline underline-offset-4 transition-colors hover:text-fd-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
      >
        Back to the record
      </Link>
    </main>
  );
}
