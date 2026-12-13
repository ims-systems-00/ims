/** UK regions (NUTS / ITL level 1). Sources mix codes, names and "UK". */
export const UK_REGIONS = {
  UKC: "North East",
  UKD: "North West",
  UKE: "Yorkshire and the Humber",
  UKF: "East Midlands",
  UKG: "West Midlands",
  UKH: "East of England",
  UKI: "London",
  UKJ: "South East",
  UKK: "South West",
  UKL: "Wales",
  UKM: "Scotland",
  UKN: "Northern Ireland",
} as const;
export type UkRegion = keyof typeof UK_REGIONS;

const ENGLAND = Object.keys(UK_REGIONS).slice(0, 9);
const BY_NAME = new Map(
  Object.entries(UK_REGIONS).map(([code, name]) => [name.toLowerCase(), code])
);

/** Region codes for one published value. Empty: UK-wide, abroad or unknown. */
export function regionCodes(value: string | null | undefined): string[] {
  const v = (value ?? "").trim();
  const code = v.toUpperCase().match(/^(?:UK|TL)([C-N])/)?.[1];
  if (code && /^(UK|TL)[C-N][0-9A-Z]{0,2}$/i.test(v)) return [`UK${code}`];
  const name = v.toLowerCase();
  if (name === "england") return ENGLAND;
  const hit = BY_NAME.get(name);
  return hit ? [hit] : [];
}
