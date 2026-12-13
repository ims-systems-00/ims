/** Formatting shared by the Growth Engine screens (same rules as the prototype). */

export const fmtD = (d: string | Date | null | undefined) =>
  d
    ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : "";

/** £10m, £420k */
export const money = (v: number) => (v >= 1e6 ? `£${+(v / 1e6).toFixed(1)}m` : `£${Math.round(v / 1e3)}k`);

/** £1.84m, £420k: Business value and Won work totals. */
export const gbp = (v: number) => (v >= 995000 ? `£${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}m` : `£${Math.round(v / 1000)}k`);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Short labels for requirement keys on Won work. */
export const SHORT: Record<string, string> = {
  iso9001: "ISO 9001",
  iso14001: "ISO 14001",
  iso45001: "ISO 45001",
  iso27001: "ISO 27001",
  cyberEssentials: "Cyber Essentials",
  cyberEssentialsPlus: "Cyber Essentials Plus",
  ssip: "SSIP (CHAS etc.)",
  publicLiability: "Public liability",
  employersLiability: "Employers' liability",
  professionalIndemnity: "Professional indemnity",
  carbonReductionPlan: "Carbon reduction plan",
  modernSlavery: "Modern slavery",
  socialValue: "Social value",
  gdpr: "GDPR policy",
  loler: "LOLER",
  dbs: "DBS checks",
  gasSafe: "Gas Safe",
  niceic: "NICEIC/NAPIT",
};
export const REQ_CHIPS = Object.keys(SHORT);

export const fileExt = (name: string | null | undefined) =>
  (name?.match(/\.(\w+)$/)?.[1] ?? "pdf").toUpperCase().slice(0, 4);

export const absoluteLink = (path: string) => `${window.location.origin}${path}`;
