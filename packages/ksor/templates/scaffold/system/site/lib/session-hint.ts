/**
 * The one fact about a session a page may read: that there is one.
 *
 * No imports, so the page and the server can both read it without either
 * pulling in the other. A cookie name written twice agrees until one of them
 * is renamed, and then every signed-in reader looks signed out with no error.
 */

/**
 * What makes a cookie's name this site's own. Two records can share a host
 * under different sub-paths, and a cookie that is safe to pin to its host
 * (`__Host-`) is sent to all of them, so the name has to tell them apart.
 */
export function siteSuffix(basePath: string): string {
  return basePath.replace(
    /[^A-Za-z0-9]/g,
    (c) => `_${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export const HINT_VALUE = "1";

/** Readable by the page. It holds no data: a page without it asks the server nothing. */
export function hintCookie(basePath: string): string {
  return `ksor_signed_in${siteSuffix(basePath)}`;
}
