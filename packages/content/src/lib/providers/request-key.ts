/**
 * Whether these headers can be sent at all.
 *
 * A key holding a line break is refused by the HTTP layer, and the message it
 * raises QUOTES the key — into a terminal, and into `chunks.embed_error`. Asked
 * before the request, so the transport can say "rejected" without the value.
 */
export function canSend(headers: Readonly<Record<string, string>>): boolean {
  try {
    new Headers(headers);
    return true;
  } catch {
    return false;
  }
}

export const UNSENDABLE_KEY: string =
  "the key holds a line break or another character that cannot be sent";
