/** Says at start-up what sign-in is missing, before a reader is the one to find out. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { currentSettings } = await import("./lib/server/handlers");
  currentSettings();
}
