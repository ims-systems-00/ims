/**
 * Equipment inspection guidance (UK): what interval the law or standard
 * expects, who counts as competent, the records an inspector or auditor asks
 * for, and what to do when equipment fails. ALICE cites it as iMS guidance,
 * never as the organisation's data, and says the organisation's configured
 * interval is what drives the app's due dates.
 *
 * Great Britain rules unless stated; Northern Ireland has equivalent
 * regulations enforced by HSENI. Must be reviewed by a competent person
 * before release (docs/development/alice-inventory.md).
 */
import { CATEGORIES } from "../../inventory/lib/inventory-rules";

export type EquipmentGuide = {
  id: string;
  name: string;
  /** Inventory category names this applies to. */
  appliesTo: string[];
  /** Extra words that should find this guide (focus). */
  keywords: string[];
  law: string[];
  /** What the law or standard expects. */
  interval: string;
  competentPerson: string;
  /** What an inspector or auditor asks to see. */
  records: string[];
  onFailure: string[];
  /** Where the app's default interval differs from the guidance. */
  appDifference?: string;
};

export const EQUIPMENT_GUIDES: EquipmentGuide[] = [
  {
    id: "loler",
    name: "Lifting equipment (LOLER 1998)",
    appliesTo: ["Lifting equipment"],
    keywords: ["loler", "lifting", "hoist", "crane", "sling", "shackle", "chain", "forklift", "fork lift", "flt", "mewp", "passenger lift", "thorough examination", "accessories", "pallet truck"],
    law: [
      "Lifting Operations and Lifting Equipment Regulations 1998 (LOLER), reg 9 thorough examination, reg 10 reports, reg 11 records",
      "ACOP and guidance L113",
      "PUWER 1998 also applies to lifting equipment as work equipment",
    ],
    interval:
      "Thorough examination before first use (unless it comes with a declaration of conformity and is not assembled on site), after installation at a new site, then at least every 6 months for equipment that lifts people and for lifting accessories (slings, shackles, chains), and at least every 12 months for other lifting equipment. A competent person can instead set intervals in a written examination scheme. Also examine after anything that could affect safety: damage, failure, long periods out of use, major alteration.",
    competentPerson:
      "Someone with the practical and theoretical knowledge and experience of the equipment to find defects and judge how serious they are, and independent and impartial enough to report honestly (L113). Usually an insurer's engineer-surveyor or a specialist examination body. A forklift operator's licence is operating competence, not examiner competence.",
    records: [
      "Report of each thorough examination with the Schedule 1 content (who, what, safe working load, defects, date of next examination)",
      "Declaration of conformity, kept while the equipment is in use",
      "Examination scheme, if intervals are set by one",
      "Records of inspections between examinations where the risk assessment calls for them",
      "Evidence that defects were put right by the date the report gave",
    ],
    onFailure: [
      "Do not use it until the defect is put right; take it out of service and label it",
      "The competent person must tell the employer at once; where there is existing or imminent risk of serious injury they also send a copy of the report to the enforcing authority (HSE or local authority)",
      "Collapse, overturning or failure of a load-bearing part of lifting equipment is a RIDDOR dangerous occurrence",
    ],
    appDifference:
      "The app's default is 6 months for all lifting equipment. LOLER allows 12 months for equipment that does not lift people and is not an accessory, so the app's default is stricter for those; the organisation can change it in Settings.",
  },
  {
    id: "puwer",
    name: "Work equipment and machinery (PUWER 1998)",
    appliesTo: ["Production machinery", "General equipment"],
    keywords: ["puwer", "machinery", "machine", "guard", "guarding", "maintenance", "work equipment", "press", "power press", "lathe", "saw"],
    law: [
      "Provision and Use of Work Equipment Regulations 1998 (PUWER): reg 5 maintenance, reg 6 inspection, reg 11 dangerous parts of machinery (guarding)",
      "ACOP and guidance L22",
      "Power presses: PUWER Part IV, thorough examination and daily checks of guards and protection devices",
    ],
    interval:
      "No single fixed interval. Maintain equipment in efficient working order, following the manufacturer's instructions and the risk. Inspect it where safety depends on how it is installed, or where conditions cause deterioration that could lead to danger, at intervals that catch it in time. Power presses: thorough examination at least every 12 months where only fixed guards are used, otherwise at least every 6 months, plus a check of guards at the start of each shift.",
    competentPerson:
      "Someone with the knowledge and experience of the equipment to know what to look for and to spot defects. This can be an employee; complex equipment may need a specialist or the manufacturer.",
    records: [
      "Maintenance log, kept up to date where one exists",
      "Results of inspections, kept until the next inspection is recorded",
      "Risk assessment showing the inspection interval chosen",
      "Guard checks and repairs",
    ],
    onFailure: [
      "Stop using it if the defect affects safety; isolate and label it",
      "Repair, then check it before returning it to use",
      "Review whether the maintenance or inspection interval was right",
    ],
  },
  {
    id: "pssr",
    name: "Pressure systems (PSSR 2000)",
    appliesTo: ["Pressure systems"],
    keywords: ["pssr", "pressure", "air receiver", "compressor", "boiler", "steam", "autoclave", "written scheme", "pressure vessel"],
    law: [
      "Pressure Systems Safety Regulations 2000 (PSSR): reg 8 written scheme of examination, reg 9 examination, reg 14 records",
      "ACOP and guidance L122",
    ],
    interval:
      "There is no single legal interval. Before the system is used, a competent person draws up or certifies a written scheme of examination, and the scheme sets the interval for each part. Examine at those intervals.",
    competentPerson:
      "For the written scheme and the examinations: a person or organisation with the knowledge, experience and independence for the type of system, often an insurer's engineering inspection body.",
    records: [
      "The written scheme of examination, and evidence it was drawn up or certified by a competent person",
      "The last report of examination, and earlier reports that are still relevant to safety",
      "Safe operating limits and evidence of maintenance",
    ],
    onFailure: [
      "If the competent person finds imminent danger they must report it in writing to the user at once and to the enforcing authority within 14 days; the system must not be used until it is repaired or changed",
      "Do not operate it beyond the safe operating limits the report gives",
      "Review the written scheme if the defect shows it is not adequate",
    ],
    appDifference:
      "The app's default is 12 months. The legal interval is whatever the written scheme says; set the app's interval to match the scheme.",
  },
  {
    id: "electrical",
    name: "Portable electrical equipment (EAWR 1989, PAT)",
    appliesTo: ["Electrical appliances"],
    keywords: ["pat", "portable appliance", "electrical", "eawr", "iet", "plug", "extension lead", "kettle", "power tool", "appliance"],
    law: [
      "Electricity at Work Regulations 1989, reg 4(2): maintain electrical systems so far as reasonably practicable to prevent danger",
      "IET Code of Practice for In-service Inspection and Testing of Electrical Equipment",
      "HSE INDG236 (maintaining portable electrical equipment) and HSG107",
    ],
    interval:
      "The law sets no fixed PAT interval. Frequency should follow the risk: the type of equipment, how it is used and the environment. User checks and formal visual inspections find most faults; combined inspection and testing is needed less often in low-risk places such as offices, and more often for construction or workshop tools.",
    competentPerson:
      "User checks: trained users. Formal visual inspection: someone trained to know what to look for. Combined inspection and testing: someone with the electrical knowledge, the right test instrument and the training to interpret results.",
    records: [
      "Not a legal requirement, but an equipment register with inspection and test results shows how risk is controlled and helps set intervals",
      "The risk-based reasons for the intervals chosen",
    ],
    onFailure: [
      "Take it out of use and label it",
      "Repair by a competent person and retest, or dispose of it",
      "Look for a pattern: repeated failures suggest the interval or the use is wrong",
    ],
    appDifference:
      "The app's default is 12 months for every appliance. The IET code is risk-based, so the organisation may set longer or shorter intervals in Settings (for example 24 months for low-risk office equipment).",
  },
  {
    id: "fire",
    name: "Fire extinguishers and fire safety equipment (RRFSO 2005, BS 5306-3)",
    appliesTo: ["Fire & safety"],
    keywords: ["fire", "extinguisher", "bs 5306", "rrfso", "fire alarm", "emergency lighting", "hose reel", "fire blanket", "sprinkler"],
    law: [
      "Regulatory Reform (Fire Safety) Order 2005, art 17: keep fire-fighting equipment in efficient working order and good repair (Fire (Scotland) Act 2005 in Scotland)",
      "BS 5306-3 (extinguisher maintenance), BS 5839-1 (fire alarms), BS 5266-1 (emergency lighting)",
    ],
    interval:
      "Extinguishers: a basic service every year by a competent service technician; an extended service (discharge test) every 5 years for water, foam and powder; CO2 extinguishers overhauled every 10 years; a monthly visual check by the responsible person that each one is in place, undamaged and charged. Fire alarms: weekly test and a service every 6 months. Emergency lighting: monthly function test and an annual full-duration test.",
    competentPerson:
      "Servicing: a trained and certificated technician (for example through a BAFE-registered company). Monthly visual checks: a trained member of staff.",
    records: [
      "Service labels on each extinguisher and the service report",
      "Fire log book with weekly, monthly and annual checks",
      "Fire risk assessment that the equipment supports",
    ],
    onFailure: [
      "Replace or repair a damaged, discharged or missing extinguisher straight away",
      "Record the fault and the fix in the fire log book",
      "Review the fire risk assessment if cover was missing",
    ],
  },
  {
    id: "rpe",
    name: "Respiratory protective equipment and PPE (COSHH reg 7 and 9, HSG53)",
    appliesTo: ["PPE & RPE"],
    keywords: ["rpe", "ppe", "respirator", "face-fit", "face fit", "fit test", "mask", "breathing apparatus", "hsg53", "coshh", "harness"],
    law: [
      "COSHH 2002, reg 7 (RPE where exposure cannot be controlled otherwise) and reg 9 (examination and test of RPE, records kept at least 5 years)",
      "HSG53 (respiratory protective equipment at work), INDG479 (fit testing)",
      "Personal Protective Equipment at Work Regulations 1992 (as amended 2022): maintained, replaced, stored",
    ],
    interval:
      "Reusable RPE: thorough examination and, where needed, test at least once a month (more often in severe conditions; occasionally-used half masks against low-toxicity dust may go up to 3 months). Emergency-escape RPE also monthly. Face-fit testing of tight-fitting masks before first use, and again when anything that affects the fit changes (weight, dental work, facial hair, a different model), with a planned repeat programme.",
    competentPerson:
      "Monthly examination: a trained person who knows the equipment. Face-fit testing: a competent fit tester; Fit2Fit accreditation is the recognised way to show it.",
    records: [
      "Record of each thorough examination and test, kept at least 5 years",
      "Face-fit test certificates per wearer and per mask model",
      "RPE selection and training records",
    ],
    onFailure: [
      "Withdraw it and issue a replacement before work continues",
      "A failed face-fit means that wearer must not use that mask model; try another model and retest",
    ],
    appDifference:
      "The app's PPE \"Thorough examination\" is monthly and not gated by the competent-persons list. Face-fit defaults to 24 months; the guidance links repeat testing to changes and a planned programme rather than a fixed legal interval.",
  },
  {
    id: "lev",
    name: "Local exhaust ventilation (COSHH reg 9, HSG258)",
    appliesTo: ["Environmental plant", "Production machinery", "General equipment"],
    keywords: ["lev", "extraction", "fume", "dust extraction", "hsg258", "ventilation", "extractor"],
    law: ["COSHH 2002, reg 9 and Schedule 4: thorough examination and test of LEV", "HSG258 (controlling airborne contaminants at work)"],
    interval:
      "Thorough examination and test at least every 14 months; more often for some processes listed in COSHH Schedule 4. Regular checks between tests (for example airflow indicators) as the user manual sets out.",
    competentPerson: "A competent LEV examiner, for example someone holding a BOHS P601 qualification.",
    records: [
      "Examination and test report, kept at least 5 years",
      "The LEV user manual and logbook",
      "Commissioning report showing the design performance",
    ],
    onFailure: ["Stop the process or use other controls until the LEV works", "Repair and retest, then record it"],
    appDifference:
      "The app has no LEV category of its own. Organisations usually record LEV under Environmental plant or Production machinery with a custom interval of no more than 14 months.",
  },
  {
    id: "calibration",
    name: "Measuring and test equipment (ISO 9001 7.1.5)",
    appliesTo: ["Measuring & test equipment"],
    keywords: ["calibration", "calibrate", "calibrated", "measuring", "gauge", "micrometer", "caliper", "torque", "ukas", "17025", "traceable", "7.1.5", "verification"],
    law: [
      "ISO 9001:2015 clause 7.1.5 (monitoring and measuring resources); 7.1.5.2 measurement traceability",
      "UKAS accreditation to ISO/IEC 17025 shows a lab's calibration is traceable to national standards",
      "Some sectors add their own rules (e.g. legal metrology for trade weighing, AS9100, IATF 16949)",
    ],
    interval:
      "The standard sets no interval: calibrate or verify at specified intervals, or before use, against standards traceable to national or international standards. The organisation sets the interval from the manufacturer's advice, how much the equipment is used, and its calibration history.",
    competentPerson:
      "A calibration lab whose accreditation covers that measurement (UKAS schedule in date and covering the range), or an in-house person trained to calibrate against traceable reference standards.",
    records: [
      "Calibration certificates showing traceability, results and uncertainty",
      "Calibration status on each item (label or register)",
      "Evidence the lab is competent: its UKAS schedule, in date",
      "The record of what was done about earlier results after a failed calibration (7.1.5.2)",
    ],
    onFailure: [
      "Identify it as unfit and stop using it (quarantine)",
      "ISO 9001 7.1.5.2: decide whether results measured since the last good calibration are affected, and act (recall, re-inspect, tell the customer if needed). Record this review",
      "Adjust or repair, recalibrate, then return to service",
    ],
    appDifference:
      "The app's default is 12 months. It is gated: if the competent-persons list is in use, only a listed person or lab can sign a calibration.",
  },
  {
    id: "vehicles",
    name: "Vehicles (Road Traffic Act 1988, DVSA)",
    appliesTo: ["Vehicles"],
    keywords: ["vehicle", "van", "car", "lorry", "hgv", "mot", "walk-round", "walkround", "dvsa", "fleet", "o-licence", "pmi"],
    law: [
      "Road Traffic Act 1988: MOT test every year once a car or light van is 3 years old (HGVs: annual test from the first year)",
      "DVSA Guide to Maintaining Roadworthiness (operator licence holders)",
      "Driving for work: HSE INDG382 (managing work-related road risk)",
    ],
    interval:
      "MOT yearly as above. Daily walk-round check by the driver before use. Operators with an O-licence set safety inspection intervals in their maintenance plan, typically every 6 to 13 weeks for HGVs. Servicing per the manufacturer.",
    competentPerson: "MOT: an authorised testing station. Safety inspections: a qualified technician. Walk-round checks: the trained driver.",
    records: ["MOT certificates", "Defect reports from walk-round checks and how they were fixed", "Safety inspection and service records (O-licence: keep 15 months)"],
    onFailure: ["A vehicle with a dangerous defect must not be driven", "Record the defect, the repair and who signed it off"],
  },
  {
    id: "information_assets",
    name: "Information assets and disposal (ISO 27001 A.5.9, A.7.14)",
    appliesTo: ["IT & information systems"],
    keywords: ["27001", "information asset", "laptop", "server", "disposal", "wipe", "data", "a.5.9", "a.7.14", "custodian", "owner", "media"],
    law: [
      "ISO/IEC 27001:2022 Annex A 5.9 (inventory of information and other associated assets, with owners), A.5.11 (return of assets), A.7.14 (secure disposal or re-use of equipment)",
      "UK GDPR Art. 32 (security of processing) and WEEE Regulations 2013 for disposal",
    ],
    interval:
      "No fixed interval: keep the inventory accurate and current, and review it at planned intervals (yearly is common). Review access rights at planned intervals (A.5.18).",
    competentPerson: "The asset owner keeps the record current. Disposal: a vetted disposal company that certifies data destruction.",
    records: [
      "Asset inventory with an owner (custodian) for every information asset",
      "Data wipe or destruction certificates for every disposed device holding data",
      "Records of assets returned by leavers",
    ],
    onFailure: [
      "A device lost or disposed of without a wipe certificate may be a personal data breach: assess it, and report to the ICO within 72 hours if there is a risk to people",
      "Trace the asset and get the certificate from the disposal company",
    ],
  },
  {
    id: "environmental",
    name: "Environmental plant (ISO 14001 8.1, F-gas)",
    appliesTo: ["Environmental plant"],
    keywords: ["14001", "environmental", "interceptor", "bund", "f-gas", "fgas", "refrigerant", "air conditioning", "chiller", "spill", "abatement"],
    law: [
      "ISO 14001:2015 clause 8.1 operational control (maintain controls for significant aspects)",
      "Fluorinated Greenhouse Gases Regulations (GB): leak checks by certified technicians, at least every 12 months for 5 to under 50 tonnes CO2e, every 6 months for 50 to under 500, and every 3 months for 500 or more; a working leak detection system doubles these intervals. Keep records at least 5 years",
      "Environmental permit conditions, where the site has a permit",
    ],
    interval:
      "Set by the permit, the regulation (F-gas) or the manufacturer; otherwise by the organisation's operational controls.",
    competentPerson: "F-gas work: an F-gas certified technician. Permit plant: as the permit requires.",
    records: ["Maintenance and check records for each item of plant", "F-gas leak-check records (5 years)", "Spill and abatement equipment checks"],
    onFailure: ["Contain any release and record it", "Some releases must be reported to the Environment Agency (or SEPA / NRW / NIEA)", "Review the operational control"],
  },
];

/** The app's default checks for the categories a guide covers. */
export function appDefaultsFor(guide: EquipmentGuide): string[] {
  return CATEGORIES.filter((c) => guide.appliesTo.includes(c.name)).flatMap((c) =>
    c.checks.map(
      (k) =>
        `${c.name}: ${k.name} ${k.intervalMonths === 0 ? "each use" : `every ${k.intervalMonths} month${k.intervalMonths === 1 ? "" : "s"}`}${k.requiresCompetence ? " (gated: competent-persons list)" : ""}`
    )
  );
}

export const EQUIPMENT_APP_NOTE =
  "In the app, each check's interval comes from the category default or the organisation's override in Inventory Settings, and that configured interval is what drives due dates. " +
  "Where the guidance expects something different, quote the guidance as guidance and suggest a competent person reviews the interval. " +
  "Gated checks (Calibration, LOLER Thorough examination, PSSR Written scheme examination) can only be signed by a name on the competent-persons list, when the list is in use.";

/** Guides matching the focus words (all when no focus). */
export function equipmentGuides(focus?: string): EquipmentGuide[] {
  const words = (focus ?? "")
    .toLowerCase()
    .split(/[^a-z0-9.&-]+/)
    .filter((w) => w.length > 1);
  if (!words.length) return EQUIPMENT_GUIDES;
  const text = (g: EquipmentGuide) => [g.id, g.name, ...g.appliesTo, ...g.keywords].join(" ").toLowerCase();
  const hits = EQUIPMENT_GUIDES.filter((g) => {
    const t = text(g);
    return words.some((w) => (w.length <= 3 ? new RegExp(`(^|[^a-z0-9])${w.replace(/[.]/g, "\\.")}([^a-z0-9]|$)`).test(t) : t.includes(w)));
  });
  return hits.length ? hits : EQUIPMENT_GUIDES;
}
