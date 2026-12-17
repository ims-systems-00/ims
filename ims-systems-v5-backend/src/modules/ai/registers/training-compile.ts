/**
 * The base filters every ALICE training read goes through, and the word
 * matchers for typed arguments.
 *
 * Training has no business units: the boundary is the organisation plus the
 * `training` read permission (checked by the service before any read). The
 * module has no soft delete today, but every filter still carries
 * `deletedAt: null` (it matches a missing field), so a soft delete added later
 * is respected. Archived courses, Leavers and Cancelled sessions are hidden
 * in the answers unless asked for; they are still read, because the app's
 * rules need them (readiness counts leavers; requirements skip archived
 * courses).
 *
 * The model's words are never sent to Mongo: the organisation's training data
 * is read whole (capped) and matched in memory.
 */
type Filter = Record<string, unknown>;

export function trainingBase(organizationId: string): Filter {
  return { organizationId, deletedAt: null };
}

/** Lowercase, punctuation to spaces, single spaces. */
export function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when every word of `needle` starts a word of `haystack` ("first aid"
 * matches "First aid at work"; "sam" matches "Sam Okafor" and "Samira
 * Haddad"; "press" does not match "Express").
 */
export function wordsMatch(haystack: string, needle: string): boolean {
  const words = normalise(needle).split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = normalise(haystack).split(" ");
  return words.every((w) => hay.some((h) => h.startsWith(w)));
}

/** Substring match, ignoring case and punctuation. */
export function contains(haystack: string, needle: string): boolean {
  const n = normalise(needle);
  return !n || normalise(haystack).includes(n);
}

export const isObjectId = (s: string) => /^[a-f0-9]{24}$/i.test(s);
