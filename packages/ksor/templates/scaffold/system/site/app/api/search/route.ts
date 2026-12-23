import { searchManifest } from "@/lib/search-files";

// The small file the search dialog reads first: where the search files are and
// which word each one starts at. The files are written by app/search-index.
export const revalidate = false;

export function GET(): Response {
  return Response.json(searchManifest());
}
