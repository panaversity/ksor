/**
 * Run independent checks TOGETHER and report them as if they had run in turn.
 *
 * `Promise.all` would do the first half and get the second wrong: it rejects
 * with whichever task fails FIRST IN TIME, so two failing checks would report
 * a different one from boot to boot. The boot checks are refusals an operator
 * reads and acts on, and the order they are listed in is the order of
 * precedence — a too-old schema explains every failure behind it, so it must
 * be the one reported. Here every task is started at once, every task is
 * waited for, and the earliest-LISTED failure is the one thrown.
 *
 * Waiting for all of them is deliberate too: none is left running behind a
 * throw, holding a connection the caller is about to retry on.
 */
export async function settledInOrder<const Tasks extends readonly (() => unknown)[]>(
  tasks: Tasks,
): Promise<{ -readonly [Index in keyof Tasks]: Awaited<ReturnType<Tasks[Index]>> }> {
  const settled = await Promise.allSettled(
    tasks.map(async (task) => {
      // `async` so a task that THROWS is a rejection in its own slot rather
      // than an exception that skips starting the tasks after it.
      return await task();
    }),
  );
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason;
  }
  return settled.map((result) => (result as PromiseFulfilledResult<unknown>).value) as {
    -readonly [Index in keyof Tasks]: Awaited<ReturnType<Tasks[Index]>>;
  };
}
