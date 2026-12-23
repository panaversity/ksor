/**
 * The signed-in reader, for a server route of your own.
 *
 *   import { currentReader } from "@/lib/server/reader";
 *
 *   export const dynamic = "force-dynamic";
 *
 *   export async function GET() {
 *     const reader = await currentReader();
 *     if (reader === null) return new Response(null, { status: 401 });
 *     return fetch(service, { headers: { authorization: `Bearer ${reader.accessToken}` } });
 *   }
 *
 * Call it in a route handler or a server action, before the answer starts: a
 * renewed sign-in has to be written to the browser, and a page cannot do that.
 */
import { cookies, headers } from "next/headers";

import { currentSettings, fromOwnPage, resolve } from "./handlers";
import { setCookieOptions } from "./session";

export interface Reader {
  /** The provider's own identifier. Key on this: a name or an email can change hands. */
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  /**
   * For your provider's own services, and fresh. Null unless
   * KSOR_SITE_KEEP_TOKENS is on, and null while the provider cannot be reached.
   * Keep it on the server.
   */
  readonly accessToken: string | null;
}

/** Null when nobody is signed in, or when another site's page sent the request. */
export async function currentReader(): Promise<Reader | null> {
  const settings = currentSettings();
  if (settings === null) return null;
  if (!fromOwnPage(settings, await headers())) return null;
  const jar = await cookies();
  const sent = new Map(jar.getAll().map(({ name, value }) => [name, value]));
  const { session, accessToken, writes } = await resolve(settings, sent);
  for (const cookie of writes) {
    jar.set(cookie.name, cookie.value, setCookieOptions(settings, cookie));
  }
  return session === null
    ? null
    : { id: session.id, name: session.name, email: session.email, accessToken };
}
