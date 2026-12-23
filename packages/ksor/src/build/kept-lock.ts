/**
 * When a build may leave `build.lock.json` as it is.
 *
 * Rewriting it for the time alone left git showing a change after every build
 * that changed nothing. Leaving it is only right while each reader of the file
 * gets the same answer from the older instant. Ingest, the site's check that
 * the lock is current, the rollback hold and the takedown baseline read every
 * field BUT the instant; the site reads the instant too, for the badge a date
 * puts on a page, so those are compared at both.
 */
import { lifecycleBadge, type LifecycleDoc, type Lock } from "@panaversity/ksor-content/record";

export const lockText = (lock: Lock): string => `${JSON.stringify(lock, null, 2)}\n`;

/** The lock on disk, when `next` says nothing new; else null, and `next` is written. */
export function keptLock(
  onDisk: string | null,
  next: Lock,
  docs: readonly LifecycleDoc[],
): Lock | null {
  if (onDisk === null) return null;
  const as_of = (JSON.parse(onDisk) as { as_of?: unknown }).as_of;
  if (typeof as_of !== "string") return null;
  const kept: Lock = { ...next, as_of };
  // By bytes: every other field, its order and its formatting.
  if (lockText(kept) !== onDisk) return null;
  const [then, now] = [Date.parse(as_of), Date.parse(next.as_of)];
  // Written this way round so that an instant nothing can read is not kept.
  if (!(then <= now)) return null;
  return docs.every((d) => lifecycleBadge(d, then) === lifecycleBadge(d, now)) ? kept : null;
}
