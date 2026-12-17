/**
 * iMS guidance packs: curated UK guidance ALICE cites as guidance, never as
 * the organisation's own data. Content must be reviewed by a competent
 * person before release (see docs/development/alice-risks-incidents.md).
 */

export const GUIDANCE_VERSION = "2026.12-draft";
export const GUIDANCE_UPDATED = "2026-12-14";

export type GuidanceHazard = {
  hazard: string;
  /** Closest app risk type. */
  riskType: "Hardware" | "Software" | "People" | "Premise" | "Organisational" | "Clinical";
  controls: string[];
};

export type ReportingDuty = {
  duty: string;
  /** When it must be made. */
  when: string;
  to: string;
  notes?: string;
};

export type SectorPack = {
  id: string;
  name: string;
  /** Two or three lines for the system prompt. */
  summary: string;
  hazards: GuidanceHazard[];
  /** Incidents typical for the sector (maps to app incident types). */
  typicalIncidents: string[];
  regulators: Array<{ name: string; covers: string }>;
  laws: Array<{ name: string; covers: string }>;
  reporting: ReportingDuty[];
  /** Standards auditors in this sector usually expect. */
  standards: string[];
  auditFindings: string[];
};

export type StandardGuide = {
  id: string;
  name: string;
  clauses: Array<{ clause: string; title: string; auditorLooksFor: string[] }>;
};

export const GUIDANCE_TOPICS = [
  "overview",
  "hazards",
  "regulations",
  "reporting",
  "audit",
  "standard",
  "investigation",
  "controls",
  "scoring",
  "certification",
  "equipment",
] as const;
export type GuidanceTopic = (typeof GUIDANCE_TOPICS)[number];
