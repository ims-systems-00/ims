/** Pre-filter: does this notice look like our work? Pure and deterministic. */
import type { GrowthSettings, MatchResult, Notice } from "../types";
import { UK_REGIONS, type UkRegion } from "./regions";

const DAY = 86_400_000;

export const daysLeft = (deadline: string, now: Date): number =>
  Math.floor((Date.parse(deadline) - now.getTime()) / DAY);

/** Whole-word match; a trailing "s" on either side is ignored. */
export function hasTerm(text: string, term: string): boolean {
  const esc = term
    .trim()
    .replace(/s$/i, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return (
    esc.length > 1 && new RegExp(`(?<!\\w)${esc}s?(?!\\w)`, "i").test(text)
  );
}

/** CPV codes are hierarchical: trailing zeros mean "everything below". */
export const cpvPrefix = (code: string): string =>
  code.replace(/\D/g, "").slice(0, 8).replace(/0+$/, "").padEnd(2, "0");

type Profile = Pick<
  GrowthSettings,
  | "cpv"
  | "keywords"
  | "regions"
  | "minValue"
  | "maxValue"
  | "minDays"
  | "excludeKeywords"
>;

export function matchNotice(
  notice: Pick<
    Notice,
    "title" | "description" | "cpv" | "regions" | "value" | "deadline" | "status"
  >,
  profile: Profile,
  now: Date
): MatchResult {
  const out = (excludedBy: string): MatchResult => ({
    pass: false,
    relevance: 0,
    reasons: [],
    excludedBy,
  });
  if (notice.status !== "open") return out("closed");
  if (!notice.deadline) return out("no deadline");
  const days = daysLeft(notice.deadline, now);
  if (days < profile.minDays) return out("too little time");
  if (notice.value !== null) {
    if (profile.minValue !== null && notice.value < profile.minValue)
      return out("too small");
    if (profile.maxValue !== null && notice.value > profile.maxValue)
      return out("too large");
  }
  const sharedRegions = notice.regions.filter((r) =>
    profile.regions.includes(r)
  );
  if (profile.regions.length && notice.regions.length && !sharedRegions.length)
    return out("region");
  const text = `${notice.title}\n${notice.description}`;
  const excluded = profile.excludeKeywords.find((k) => hasTerm(text, k));
  if (excluded) return out(`excluded word: ${excluded}`);

  const code = notice.cpv.find((c) =>
    profile.cpv.some((p) => c.id.startsWith(cpvPrefix(p)))
  );
  const inTitle = profile.keywords.filter((k) => hasTerm(notice.title, k));
  const inText = profile.keywords.filter(
    (k) => !inTitle.includes(k) && hasTerm(notice.description, k)
  );
  if (!code && !inTitle.length && !inText.length) return out("not our work");

  const reasons: string[] = [];
  let relevance = 0;
  if (code) {
    relevance += 40;
    reasons.push(`Work type: ${code.description || code.id}`);
  }
  if (inTitle.length) relevance += 30;
  else if (inText.length) relevance += 15;
  const words = [...inTitle, ...inText];
  if (words.length) reasons.push(`Mentions ${words.slice(0, 3).join(", ")}`);
  if (sharedRegions.length) {
    relevance += 15;
    reasons.push(
      `In your area: ${sharedRegions.map((r) => UK_REGIONS[r as UkRegion] ?? r).join(", ")}`
    );
  }
  if (notice.value !== null) {
    relevance += 10;
    if (profile.minValue !== null || profile.maxValue !== null)
      reasons.push("Value is in your range");
  }
  if (days >= 14) relevance += 5;
  return { pass: true, relevance, reasons, excludedBy: null };
}
