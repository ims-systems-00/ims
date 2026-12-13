/** Plain names for the rating scope (sector, size, what the work involves). */

export const FAMILY_OPTIONS = [
  ["construction", "Construction"],
  ["engineering", "Engineering & manufacturing"],
  ["transport", "Transport & logistics"],
  ["facilities", "Facilities & cleaning"],
  ["care", "Health & care"],
  ["food", "Food & drink"],
  ["hospitality", "Hospitality"],
  ["professional", "Professional & technology"],
  ["security", "Security"],
  ["education", "Education"],
  ["charity", "Charity & non-profit"],
  ["other", "Other"],
] as const;

export const SIZE_OPTIONS = [
  ["1-10", "1–10 people"],
  ["11-50", "11–50 people"],
  ["51-250", "51–250 people"],
  ["251+", "251+ people"],
  ["unknown", "Not known"],
] as const;

/** What the organisation's work involves; each one changes what evidence is required. */
export const ATTR_OPTIONS = [
  ["employs", "Employs staff"],
  ["premises", "Has its own premises"],
  ["sites", "Works on client or construction sites"],
  ["contractor", "Works as a contractor"],
  ["vehicles", "Runs vehicles"],
  ["lifting", "Uses lifting equipment"],
  ["food", "Handles food"],
  ["regulated", "Is regulated (e.g. CQC, Ofsted)"],
  ["data", "Handles personal or client data"],
] as const;

export function familyLabel(family: string): string {
  return FAMILY_OPTIONS.find(([id]) => id === family)?.[1] ?? family;
}

export function sizeBandLabel(sizeBand: string): string {
  return SIZE_OPTIONS.find(([id]) => id === sizeBand)?.[1] ?? sizeBand;
}

export function attrLabel(attr: string): string {
  return ATTR_OPTIONS.find(([id]) => id === attr)?.[1] ?? attr;
}
