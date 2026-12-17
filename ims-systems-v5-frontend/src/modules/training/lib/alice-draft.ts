/**
 * Helpers for ALICE's training drafts (frontend side): the ring on the
 * button the user presses, and safe reads of the draft's API-shaped fields.
 * ALICE never saves; the hub's own forms and buttons do.
 */
export { ALICE_DRAFT_RING } from "@/modules/ai/lib/draft-ring";

export const draftString = (f: Record<string, unknown>, k: string): string | undefined =>
  typeof f[k] === "string" ? (f[k] as string) : undefined;

export const draftNumber = (f: Record<string, unknown>, k: string): number | undefined =>
  typeof f[k] === "number" ? (f[k] as number) : undefined;

export const draftIds = (f: Record<string, unknown>, k: string): string[] | undefined =>
  Array.isArray(f[k]) ? (f[k] as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
