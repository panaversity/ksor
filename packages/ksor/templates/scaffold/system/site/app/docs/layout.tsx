import { RecordShell } from "@/components/record-shell";

export default function Layout({ children }: LayoutProps<"/docs">) {
  return (
    <>
      {/* The first Tab on a document, and unseen until then: the way past the
          sidebar, which is a press for every row in the record. */}
      <a
        href="#nd-page"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-fd-border focus:bg-fd-background focus:px-4 focus:py-2 focus:text-sm focus:outline-2 focus:outline-offset-2 focus:outline-fd-ring"
      >
        Skip to the document
      </a>
      <RecordShell>{children}</RecordShell>
    </>
  );
}
