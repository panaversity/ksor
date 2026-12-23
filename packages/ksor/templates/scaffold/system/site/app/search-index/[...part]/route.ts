import { notFound } from "next/navigation";

import { searchPart, searchPartNames } from "@/lib/search-files";

// The files a search fetches a few of (lib/search-files.ts).
export const revalidate = false;
// Only what was published when the site was built: a server makes no other.
export const dynamicParams = false;

export function generateStaticParams(): { part: string[] }[] {
  return searchPartNames().map((part) => ({ part }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ part: string[] }> },
): Promise<Response> {
  const text = searchPart((await params).part);
  if (text === null) notFound();
  return new Response(text, { headers: { "content-type": "application/json; charset=utf-8" } });
}
