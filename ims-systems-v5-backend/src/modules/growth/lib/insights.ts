import type { GrowthBidSummary } from "../ports";
import type { GrowthSettings, Notice, Opportunity } from "../types";
import { cpvPrefix } from "./match";

export type GrowthKpis = {
  pipeline: number;
  inProgress: number;
  withoutValue: number;
  won: number;
  lost: number;
  winRate: number | null;
};

/** Pipeline counts bids with no outcome; in progress excludes submitted. */
export function kpis(bids: GrowthBidSummary[], now: Date): GrowthKpis {
  const tenders = bids.filter((b) => b.kind === "tender");
  const live = tenders.filter((b) => !b.outcome);
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  const day = since.toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const decided = (r: string) =>
    tenders.filter(
      (b) =>
        b.outcome?.result === r &&
        b.outcome.date >= day &&
        b.outcome.date <= today
    ).length;
  const won = decided("won");
  const lost = decided("lost");
  return {
    pipeline: live.reduce((s, b) => s + (b.contractValue ?? 0), 0),
    withoutValue: live.filter((b) => !b.contractValue).length,
    inProgress: live.filter((b) => b.status !== "submitted").length,
    won,
    lost,
    winRate: won + lost ? Math.round((100 * won) / (won + lost)) : null,
  };
}

export type ProfileSuggestion = {
  id: string;
  text: string;
  patch: Partial<Pick<GrowthSettings, "minValue" | "maxValue" | "cpv">>;
};

/** After three like dismissals, suggest a change. A person accepts it. */
export function suggestions(
  opportunities: Opportunity[],
  notices: Map<string, Notice>,
  settings: GrowthSettings
): ProfileSuggestion[] {
  const passed = (reason: string) =>
    opportunities.flatMap((o) => {
      const n = notices.get(o.noticeId);
      return o.status === "passed" && o.pass?.reason === reason && n ? [n] : [];
    });
  const out: ProfileSuggestion[] = [];
  const gbp = (n: number) => `£${Math.round(n).toLocaleString("en-GB")}`;
  const values = (reason: string) =>
    passed(reason).flatMap((n) => (n.value === null ? [] : [n.value]));

  const small = values("too-small");
  const floor = Math.max(...small) + 1;
  if (
    small.length >= 3 &&
    floor > (settings.minValue ?? 0) &&
    floor <= (settings.maxValue ?? Infinity)
  )
    out.push({
      id: "min-value",
      text: `You passed on ${small.length} tenders as too small. Hide tenders under ${gbp(floor)}?`,
      patch: { minValue: floor },
    });
  const large = values("too-large");
  const ceiling = Math.min(...large) - 1;
  if (
    large.length >= 3 &&
    ceiling < (settings.maxValue ?? Infinity) &&
    ceiling >= (settings.minValue ?? 0)
  )
    out.push({
      id: "max-value",
      text: `You passed on ${large.length} tenders as too large. Hide tenders over ${gbp(ceiling)}?`,
      patch: { maxValue: ceiling },
    });
  const wrong = passed("not-our-work");
  for (const code of settings.cpv) {
    const n = wrong.filter((w) =>
      w.cpv.some((c) => c.id.startsWith(cpvPrefix(code)))
    ).length;
    if (n >= 3 && settings.cpv.length + settings.keywords.length > 1)
      out.push({
        id: `cpv-${code}`,
        text: `You passed on ${n} tenders under CPV ${code} as not your work. Stop watching this code?`,
        patch: { cpv: settings.cpv.filter((c) => c !== code) },
      });
  }
  return out;
}
