export function formatValue(n: number | null): string {
  if (n === null) return "Not stated";
  if (n >= 1e6) return `£${Number((n / 1e6).toFixed(2))}m`;
  if (n >= 1e4) return `£${Math.round(n / 1e3)}k`;
  return `£${Math.round(n).toLocaleString("en-GB")}`;
}

export function formatDay(iso: string | null): string {
  if (!iso) return "Not stated";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function daysLeft(iso: string | null, now = Date.now()): number | null {
  return iso ? Math.floor((Date.parse(iso) - now) / 86_400_000) : null;
}

export const plural = (n: number, word: string): string =>
  `${n.toLocaleString("en-GB")} ${word}${n === 1 ? "" : "s"}`;

/** One line of comma or newline separated words → list. */
export const toList = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
  ),
];

/** Links come from public notices: allow web addresses only. */
export const webUrl = (url: string): string | undefined =>
  /^https?:\/\//i.test(url) ? url : undefined;

const OUTSIDE_ENGLAND = ["Wales", "Scotland", "Northern Ireland"];

export function formatRegions(regions: string[]): string {
  if (!regions.length) return "UK-wide or not stated";
  const english = regions.filter((r) => !OUTSIDE_ENGLAND.includes(r));
  return english.length === 9
    ? ["England", ...regions.filter((r) => OUTSIDE_ENGLAND.includes(r))].join(", ")
    : regions.join(", ");
}
