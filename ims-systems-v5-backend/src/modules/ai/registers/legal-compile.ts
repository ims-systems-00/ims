/**
 * The base filter every ALICE legal register read goes through, and the word
 * matchers for typed arguments.
 *
 * The legal register has no business units or sites: the boundary is the
 * organisation, `deletedAt: null` (a removed duty is soft-deleted) and the
 * `compliance` read permission, which the legal register service checks
 * (checked by legal-service.ts before any read).
 *
 * The model's words are never sent to Mongo: the organisation's duties are
 * read whole (capped) and matched in memory.
 */
import { normalise, wordsMatch } from "./training-compile";

export { isObjectId, normalise, wordsMatch } from "./training-compile";

export function legalBase(organizationId: string): Record<string, unknown> {
  return { organizationId, deletedAt: null };
}

/**
 * Short names people use for UK legislation, and words that appear in the
 * register's own text for it. Only for matching what the register holds:
 * never a list of what applies to anyone.
 */
const LEGISLATION_ALIASES: Array<{ keys: string[]; phrases: string[] }> = [
  { keys: ["coshh"], phrases: ["control of substances hazardous to health", "coshh"] },
  { keys: ["puwer"], phrases: ["provision and use of work equipment", "puwer"] },
  { keys: ["loler"], phrases: ["lifting operations and lifting equipment", "loler"] },
  { keys: ["riddor"], phrases: ["reporting of injuries diseases and dangerous occurrences", "riddor"] },
  { keys: ["mhswr", "management regulations", "management regs"], phrases: ["management of health and safety at work", "mhswr"] },
  { keys: ["rrfso", "fire safety order", "fso"], phrases: ["regulatory reform fire safety", "rrfso"] },
  { keys: ["epa"], phrases: ["environmental protection act", "epa 1990"] },
  { keys: ["eawr"], phrases: ["electricity at work", "eawr"] },
  { keys: ["wahr", "work at height", "working at height"], phrases: ["work at height", "wahr"] },
  { keys: ["mhor", "manual handling"], phrases: ["manual handling operations", "mhor"] },
  { keys: ["dse"], phrases: ["display screen equipment", "dse"] },
  { keys: ["hswa", "hasawa", "health and safety at work act"], phrases: ["health and safety at work etc act", "health and safety at work act", "hswa", "hasawa"] },
  { keys: ["cdm"], phrases: ["construction design and management", "cdm"] },
  { keys: ["dsear"], phrases: ["dangerous substances and explosive atmospheres", "dsear"] },
  { keys: ["pssr", "pressure systems"], phrases: ["pressure systems safety", "pssr"] },
  { keys: ["gdpr", "uk gdpr", "data protection"], phrases: ["data protection act", "gdpr"] },
];

/** Normalised phrases an alias stands for, or [] when the words are not an alias. */
export function aliasPhrases(words: string): string[] {
  const n = normalise(words);
  const hit = LEGISLATION_ALIASES.find((a) => a.keys.some((k) => n === k));
  return hit ? hit.phrases : [];
}

/**
 * True when the words match the text: every word starts a word of the text
 * ("waste" matches "Waste duty of care"), or the words are a known short
 * name whose full title or acronym is in the text ("COSHH" matches "Control
 * of Substances Hazardous to Health Regulations 2002").
 */
export function legalWordsMatch(haystack: string, needle: string): boolean {
  if (wordsMatch(haystack, needle)) return true;
  const hay = ` ${normalise(haystack)} `;
  return aliasPhrases(needle).some((p) => hay.includes(` ${p} `));
}
