/**
 * Industry-tailored UK guidance for ALICE: a short sector summary for the
 * system prompt, and get_guidance for detail. Always labelled as iMS
 * guidance (never the organisation's own data).
 */
import {
  CONTROLS_GUIDE,
  GENERAL_PACK,
  INVESTIGATION_GUIDE,
  SCORING_GUIDE,
  STANDARD_GUIDES as BASE_STANDARD_GUIDES,
} from "./general";
import { CERTIFICATION_GUIDE, KEY_RECORDS, mergeClauseGuide } from "./certification";
import { appDefaultsFor, EQUIPMENT_APP_NOTE, EQUIPMENT_GUIDES, equipmentGuides } from "./equipment";
import { sectorPackIdForIndustry } from "./industry-map";
import { SECTOR_PACKS } from "./packs";
import { GUIDANCE_UPDATED, GUIDANCE_VERSION, type GuidanceTopic, type SectorPack } from "./types";

export { GUIDANCE_TOPICS, GUIDANCE_VERSION } from "./types";
export type { GuidanceTopic, SectorPack } from "./types";
export { sectorPackIdForIndustry } from "./industry-map";
export { EQUIPMENT_GUIDES, equipmentGuides } from "./equipment";
export { CERTIFICATION_GUIDE, KEY_RECORDS, CURATED_STANDARD_IDS } from "./certification";

/** Curated guides with clauses 4–10 merged in (certification.ts). */
export const STANDARD_GUIDES = BASE_STANDARD_GUIDES.map(mergeClauseGuide);

export function sectorPackForIndustry(industry: string | null | undefined): SectorPack | null {
  const id = sectorPackIdForIndustry(industry);
  return id ? (SECTOR_PACKS.find((p) => p.id === id) ?? null) : null;
}

export const GUIDANCE_LABEL = `iMS guidance (UK), ${GUIDANCE_VERSION}, ${GUIDANCE_UPDATED}`;

/** Lines for the system prompt's organisation block. */
export function sectorPromptLines(industry: string | null | undefined): string[] {
  const pack = sectorPackForIndustry(industry);
  return [
    `Jurisdiction: United Kingdom (GB law; Northern Ireland has equivalent rules enforced by HSENI).`,
    pack
      ? `Sector guidance pack: ${pack.name}. ${pack.summary}`
      : `Sector guidance pack: none matched the industry; use the general UK pack.`,
    `Risk scoring: ${SCORING_GUIDE.matrix} Bands ${SCORING_GUIDE.bands} ${SCORING_GUIDE.unscored}`,
    `Incident priorities: ${Object.entries(SCORING_GUIDE.priorities)
      .map(([p, d]) => `${p} ${d}`)
      .join("; ")}.`,
  ];
}

export function standardGuide(standard: string | undefined) {
  if (!standard) return null;
  const digits = standard.match(/\d{4,5}/)?.[0];
  return STANDARD_GUIDES.find((s) => (digits ? s.id.includes(digits) : s.name.toLowerCase().includes(standard.toLowerCase()))) ?? null;
}

/**
 * The guidance section for a topic. Sector content is added to the general
 * UK content, so a sector never loses the baseline duties.
 */
export function getGuidance(input: {
  industry: string | null | undefined;
  topic: GuidanceTopic;
  standard?: string;
  /** Narrow hazards / incidents to words (e.g. "forklift"). */
  focus?: string;
}): Record<string, unknown> {
  const pack = sectorPackForIndustry(input.industry);
  const packs = pack ? [pack, GENERAL_PACK] : [GENERAL_PACK];
  const focus = input.focus?.trim().toLowerCase();
  const matches = (s: string) => !focus || focus.split(/\s+/).some((w) => w.length > 2 && s.toLowerCase().includes(w));
  const base = {
    label: GUIDANCE_LABEL,
    sector: pack?.name ?? "General (no sector match)",
    industry: input.industry ?? null,
    note: "Guidance, not the organisation's data or legal advice. Ask a competent person to confirm duties that apply.",
  };

  switch (input.topic) {
    case "overview":
      return {
        ...base,
        summary: pack?.summary ?? GENERAL_PACK.summary,
        topHazards: packs.flatMap((p) => p.hazards.map((h) => h.hazard)).slice(0, 10),
        regulators: packs.flatMap((p) => p.regulators),
        standards: [...new Set(packs.flatMap((p) => p.standards))],
      };
    case "hazards": {
      const hazards = packs.flatMap((p) => p.hazards.filter((h) => matches(`${h.hazard} ${h.controls.join(" ")}`)));
      return {
        ...base,
        hazards: hazards.length ? hazards : packs.flatMap((p) => p.hazards),
        typicalIncidents: [...new Set(packs.flatMap((p) => p.typicalIncidents))],
      };
    }
    case "regulations":
      return {
        ...base,
        regulators: packs.flatMap((p) => p.regulators),
        laws: packs.flatMap((p) => p.laws.filter((l) => matches(`${l.name} ${l.covers}`))),
      };
    case "reporting": {
      const duties = packs.flatMap((p) => p.reporting);
      const focused = duties.filter((d) => matches(`${d.duty} ${d.notes ?? ""} ${d.to}`));
      return { ...base, reportingDuties: focused.length ? focused : duties };
    }
    case "audit":
      return {
        ...base,
        commonFindings: packs.flatMap((p) => p.auditFindings),
        standards: [...new Set(packs.flatMap((p) => p.standards))],
        ...(standardGuide(input.standard) ? { standard: standardGuide(input.standard) } : {}),
      };
    case "standard": {
      const guide = standardGuide(input.standard);
      return guide
        ? { ...base, standard: guide }
        : {
            ...base,
            status: "not_found",
            ...(input.standard ? { standard: input.standard, curated: false } : {}),
            available: STANDARD_GUIDES.map((s) => s.name),
          };
    }
    case "investigation":
      return { ...base, investigation: INVESTIGATION_GUIDE, clause: standardGuide("45001")?.clauses.find((c) => c.clause === "10.2") };
    case "controls":
      return {
        ...base,
        controls: CONTROLS_GUIDE,
        sectorControls: packs.flatMap((p) => p.hazards.filter((h) => matches(h.hazard)).map((h) => ({ hazard: h.hazard, controls: h.controls }))),
      };
    case "scoring":
      return { ...base, scoring: SCORING_GUIDE };
    case "certification": {
      const guide = standardGuide(input.standard);
      return {
        ...base,
        certification: CERTIFICATION_GUIDE,
        ...(guide
          ? {
              standard: guide.name,
              keyRecords: KEY_RECORDS[guide.id] ?? [],
              clauses: guide.clauses.map((c) => `${c.clause} ${c.title}`),
            }
          : input.standard
            ? { standard: input.standard, curated: false }
            : {}),
      };
    }
    case "equipment": {
      const guides = equipmentGuides(input.focus);
      return {
        ...base,
        about: "Inspection guidance by type of equipment: the interval the law or standard expects, who counts as competent, the records an inspector asks for and what to do on a failure.",
        appNote: EQUIPMENT_APP_NOTE,
        ...(input.focus && guides.length === EQUIPMENT_GUIDES.length ? { focusNote: `Nothing specific matched "${input.focus}", so every equipment guide is given.` } : {}),
        guides: guides.map((g) => ({
          name: g.name,
          appliesTo: g.appliesTo,
          law: g.law,
          interval: g.interval,
          competentPerson: g.competentPerson,
          records: g.records,
          onFailure: g.onFailure,
          appDefaults: appDefaultsFor(g),
          ...(g.appDifference ? { appDifference: g.appDifference } : {}),
        })),
      };
    }
  }
}
