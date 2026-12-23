/**
 * The sentences `ksor init` writes into instance.md. They describe ksor itself,
 * so a project that still carries one describes the wrong thing everywhere.
 * Whichever is left counts: an owner may rewrite the scope and leave the title
 * line, or the other way round. Held to the template by
 * `starter-text.integration.test.ts`.
 */
const STARTER_SENTENCES: readonly string[] = [
  "What a Knowledge System of Record is, how a project climbs the governance ladder, and which surfaces publish the same governed knowledge.",
  "This record is authoritative for what a Knowledge System of Record is, how a project climbs the governance ladder, and which surfaces the same governed knowledge is published through.",
  "## This is a starter, and it is yours to replace",
];

/** Does instance.md, or its body alone, still carry text the scaffold wrote? */
export function carriesStarterText(instanceText: string): boolean {
  const flat = instanceText.replace(/\s+/g, " ");
  return STARTER_SENTENCES.some((sentence) => flat.includes(sentence));
}
