/**
 * Certification audit guidance: the certification process (UKAS-accredited
 * bodies, ISO/IEC 17021-1), NC grading, the records auditors ask for first,
 * and clause 4–10 guides for the five core standards.
 *
 * Guidance only, labelled as such. Needs the same competent-person review as
 * the sector packs (GUIDANCE_VERSION). Clause numbers follow each standard's
 * own edition: ISO 9001:2015, ISO 14001:2015, ISO 45001:2018,
 * ISO/IEC 27001:2022, ISO 22301:2019. Clause 10 is numbered differently in
 * 27001:2022 and 22301:2019 (corrective action comes before / is 10.1).
 */
import type { StandardGuide } from "./types";

type Clause = StandardGuide["clauses"][number];

export const CERTIFICATION_GUIDE = {
  accreditation:
    "In the UK, use a certification body accredited by UKAS (or by another IAF MLA signatory) for the standard and scope. " +
    "Unaccredited certificates are often not accepted in tenders.",
  stages: [
    {
      stage: "Stage 1 (readiness review)",
      what:
        "The body reviews documented information, the scope, legal and other requirements, and whether internal audits and " +
        "management review are planned and being performed (ISO/IEC 17021-1). Concerns found at stage 1 can stop stage 2 going ahead.",
    },
    {
      stage: "Stage 2 (certification audit)",
      what:
        "On-site (or remote) evaluation that the system is implemented and effective: interviews, records and observation across " +
        "the scope. Most bodies expect at least one complete cycle of internal audits and a management review before stage 2.",
    },
    {
      stage: "Surveillance",
      what: "At least once a year after certification (the first within 12 months of the certification decision), sampling the system.",
    },
    {
      stage: "Recertification",
      what: "Every three years, before the certificate expires; reviews performance over the whole cycle.",
    },
  ],
  grading: [
    {
      grade: "Major nonconformity",
      meaning:
        "Affects the system's ability to achieve its intended results: a requirement not addressed at all, a process clearly not " +
        "under control, or several minor NCs against the same requirement that point to a systemic failure.",
      consequence:
        "Certification is not granted (or is suspended) until correction and corrective action are verified by the body, " +
        "usually within a time limit it sets (often 90 days or less).",
    },
    {
      grade: "Minor nonconformity",
      meaning: "A requirement not fully met in a way that does not affect the system's ability to achieve its results.",
      consequence:
        "The body accepts a correction and corrective action plan; implementation is checked at the next visit. " +
        "An unresolved minor can be raised to a major.",
    },
    {
      grade: "Observation / opportunity for improvement",
      meaning: "Not a nonconformity; a weakness or a risk of a future NC.",
      consequence: "No formal response required, but auditors look for it at the next visit.",
    },
  ],
  firstThingsAsked: [
    "Scope and how it was decided",
    "Policy and objectives, with how progress is measured",
    "Internal audit programme covering every clause and process, with results",
    "Latest management review with all required inputs and outputs",
    "Nonconformities and corrective actions, with root cause and evidence they worked",
    "Competence records for people doing work that affects the system",
  ],
  note: "Exact rules (time limits, sampling, remote audits) are set by each certification body; confirm with yours.",
};

/** Records an auditor asks for first, per standard (documented information). */
export const KEY_RECORDS: Record<string, string[]> = {
  iso9001: [
    "4.3 Scope", "5.2 Quality policy", "6.2 Quality objectives", "7.1.5 Calibration / fitness of measuring equipment",
    "7.2 Competence evidence", "8.4.1 Evaluation of external providers", "8.7.2 Nonconforming outputs",
    "9.1 Monitoring and measurement results", "9.2.2 Audit programme and results", "9.3.3 Management review results",
    "10.2.2 Nonconformities and corrective actions",
  ],
  iso14001: [
    "4.3 Scope", "5.2 Environmental policy", "6.1.2 Aspects, impacts and significance criteria", "6.1.3 Compliance obligations",
    "6.2 Objectives", "7.2 Competence evidence", "8.1 Operational control", "8.2 Emergency preparedness and tests",
    "9.1.2 Evaluation of compliance", "9.2.2 Audit programme and results", "9.3 Management review results",
    "10.2 Nonconformities and corrective actions",
  ],
  iso45001: [
    "4.3 Scope", "5.2 OH&S policy", "5.4 Worker consultation and participation", "6.1.2 Hazard identification and risk assessment",
    "6.1.3 Legal and other requirements", "6.2 Objectives", "7.2 Competence evidence", "8.2 Emergency preparedness and drills",
    "9.1.2 Evaluation of compliance", "9.2.2 Audit programme and results", "9.3 Management review results",
    "10.2 Incidents, nonconformities and corrective actions",
  ],
  iso27001: [
    "4.3 Scope", "5.2 Information security policy", "6.1.2 Risk assessment process", "6.1.3 Risk treatment and Statement of Applicability",
    "6.2 Objectives", "7.2 Competence evidence", "8.2 Risk assessment results", "8.3 Risk treatment results",
    "9.1 Monitoring and measurement results", "9.2 Audit programme and results", "9.3 Management review results",
    "10.2 Nonconformities and corrective actions",
  ],
  iso22301: [
    "4.3 Scope and exclusions", "5.2 Business continuity policy", "6.2 Objectives", "7.2 Competence evidence",
    "8.2 Business impact analysis and risk assessment", "8.3 Strategies and solutions", "8.4 Plans and procedures",
    "8.5 Exercise results", "9.2 Audit programme and results", "9.3 Management review results",
    "10.1 Nonconformities and corrective actions",
  ],
};

/** Clauses 4–9 shared by the harmonised structure. */
const CORE: Clause[] = [
  { clause: "4.1", title: "Understanding the organization and its context", auditorLooksFor: ["Internal and external issues identified and reviewed", "Issues feed into risks and opportunities"] },
  { clause: "4.2", title: "Needs and expectations of interested parties", auditorLooksFor: ["Relevant interested parties and their requirements listed", "Which requirements become obligations"] },
  { clause: "4.3", title: "Scope of the management system", auditorLooksFor: ["Documented scope with boundaries, sites and activities", "Justified exclusions where allowed"] },
  { clause: "4.4", title: "Management system and its processes", auditorLooksFor: ["Processes, their sequence and interactions defined", "Owners, inputs, outputs and measures"] },
  { clause: "5.1", title: "Leadership and commitment", auditorLooksFor: ["Top management can explain the system and its results", "Resources provided; system part of business processes"] },
  { clause: "5.2", title: "Policy", auditorLooksFor: ["Policy appropriate to the organisation, with commitments", "Communicated and understood"] },
  { clause: "5.3", title: "Roles, responsibilities and authorities", auditorLooksFor: ["Responsibilities assigned and communicated", "Someone reports on system performance to top management"] },
  { clause: "6.1", title: "Actions to address risks and opportunities", auditorLooksFor: ["Risks and opportunities determined from context and interested parties", "Actions planned and their effectiveness evaluated"] },
  { clause: "6.2", title: "Objectives and planning to achieve them", auditorLooksFor: ["Measurable objectives at relevant levels", "Plans with owners, resources, dates and how results are evaluated"] },
  { clause: "7.1", title: "Resources", auditorLooksFor: ["People, infrastructure and environment needed are provided"] },
  { clause: "7.2", title: "Competence", auditorLooksFor: ["Competence requirements defined", "Training or other actions and records of competence"] },
  { clause: "7.3", title: "Awareness", auditorLooksFor: ["People know the policy, their contribution and the effects of not conforming"] },
  { clause: "7.4", title: "Communication", auditorLooksFor: ["What, when, with whom and how to communicate is decided"] },
  { clause: "7.5", title: "Documented information", auditorLooksFor: ["Documents controlled: approval, versions, access, retention", "Obsolete copies withdrawn; external documents controlled"] },
  { clause: "8.1", title: "Operational planning and control", auditorLooksFor: ["Criteria for processes and control in line with them", "Planned changes controlled; outsourced processes controlled"] },
  { clause: "9.1", title: "Monitoring, measurement, analysis and evaluation", auditorLooksFor: ["What is measured, how and when, and who analyses it", "Results used to evaluate performance"] },
  { clause: "9.2", title: "Internal audit", auditorLooksFor: ["Programme covering every clause and process, based on importance and past results", "Objective, impartial auditors (not auditing their own work)", "Results reported and acted on"] },
  { clause: "9.3", title: "Management review", auditorLooksFor: ["Held at planned intervals (at least yearly in practice)", "All required inputs covered (audit results, NCs, objectives, risks, previous actions)", "Decisions and actions recorded"] },
];

/** Standard-specific clauses, including each standard's own clause 10. */
const SPECIFIC: Record<string, Clause[]> = {
  iso9001: [
    { clause: "5.1.2", title: "Customer focus", auditorLooksFor: ["Customer requirements and satisfaction kept in focus"] },
    { clause: "6.3", title: "Planning of changes", auditorLooksFor: ["Changes to the system planned and controlled"] },
    { clause: "7.1.5", title: "Monitoring and measuring resources", auditorLooksFor: ["Measuring equipment calibrated or verified, identified and safeguarded", "Action when equipment is found out of calibration"] },
    { clause: "8.2", title: "Requirements for products and services", auditorLooksFor: ["Requirements reviewed before committing to the customer"] },
    { clause: "8.3", title: "Design and development", auditorLooksFor: ["Design stages, reviews, verification and validation (or justified exclusion)"] },
    { clause: "8.4", title: "Control of externally provided processes, products and services", auditorLooksFor: ["Suppliers evaluated, selected and monitored with criteria"] },
    { clause: "8.5", title: "Production and service provision", auditorLooksFor: ["Controlled conditions, identification and traceability, release checks"] },
    { clause: "8.6", title: "Release of products and services", auditorLooksFor: ["Evidence of conformity and who authorised release"] },
    { clause: "8.7", title: "Control of nonconforming outputs", auditorLooksFor: ["Nonconforming outputs identified and controlled", "Records of the nonconformity and action taken"] },
    { clause: "9.1.2", title: "Customer satisfaction", auditorLooksFor: ["Customer perception monitored"] },
    { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Cause determined", "Check whether similar nonconformities exist or could occur", "Corrective action effectiveness reviewed", "Risks updated if needed"] },
    { clause: "10.3", title: "Continual improvement", auditorLooksFor: ["Analysis and review results used to improve"] },
  ],
  iso14001: [
    { clause: "6.1.2", title: "Environmental aspects", auditorLooksFor: ["Aspects and impacts identified, including abnormal and emergency conditions", "Significance criteria applied"] },
    { clause: "6.1.3", title: "Compliance obligations", auditorLooksFor: ["Permits and legal obligations identified and linked to aspects"] },
    { clause: "6.1.4", title: "Planning action", auditorLooksFor: ["Actions for significant aspects, obligations and risks planned"] },
    { clause: "8.2", title: "Emergency preparedness and response", auditorLooksFor: ["Spill and pollution response tested", "Spill kits and drain protection in place"] },
    { clause: "9.1.2", title: "Evaluation of compliance", auditorLooksFor: ["Compliance with obligations evaluated at a set frequency, with records"] },
    { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Environmental incidents investigated and corrected", "Consequences mitigated"] },
    { clause: "10.3", title: "Continual improvement", auditorLooksFor: ["Environmental performance improving"] },
  ],
  iso45001: [
    { clause: "5.4", title: "Consultation and participation of workers", auditorLooksFor: ["Workers involved in hazard identification and incident investigation", "Evidence of consultation, e.g. safety committee minutes"] },
    { clause: "6.1.2", title: "Hazard identification and assessment of risks and opportunities", auditorLooksFor: ["Ongoing, proactive hazard identification including non-routine work, contractors and visitors", "Risk assessment method applied consistently", "Register kept up to date when things change"] },
    { clause: "6.1.3", title: "Determination of legal requirements", auditorLooksFor: ["Legal register linked to the hazards it controls", "Evaluation of compliance"] },
    { clause: "8.1.2", title: "Eliminating hazards and reducing OH&S risks", auditorLooksFor: ["Hierarchy of controls applied (eliminate, substitute, engineering, administrative, PPE)", "Controls recorded against each significant risk"] },
    { clause: "8.1.3", title: "Management of change", auditorLooksFor: ["OH&S effects of changes assessed before they are made"] },
    { clause: "8.1.4", title: "Procurement (including contractors)", auditorLooksFor: ["Contractors selected and controlled for OH&S"] },
    { clause: "8.2", title: "Emergency preparedness and response", auditorLooksFor: ["Plans tested by drills", "Lessons from drills acted on"] },
    { clause: "9.1.2", title: "Evaluation of compliance", auditorLooksFor: ["Legal compliance evaluated with records"] },
    { clause: "10.2", title: "Incident, nonconformity and corrective action", auditorLooksFor: ["Incidents reported and investigated in a timely way, with workers involved", "Root cause determined", "Corrective actions completed and checked for effectiveness", "Risk assessments reviewed after incidents", "Documented information kept"] },
    { clause: "10.3", title: "Continual improvement", auditorLooksFor: ["OH&S performance improving; workers involved in improvement"] },
  ],
  iso27001: [
    { clause: "6.1.2", title: "Information security risk assessment", auditorLooksFor: ["Defined risk criteria including acceptance criteria", "Risk owners identified", "Consistent, repeatable results"] },
    { clause: "6.1.3", title: "Information security risk treatment", auditorLooksFor: ["Treatment plan and Statement of Applicability", "Risk owners approve the plan and accept residual risk"] },
    { clause: "6.3", title: "Planning of changes", auditorLooksFor: ["Changes to the ISMS planned"] },
    { clause: "8.2", title: "Information security risk assessment (operation)", auditorLooksFor: ["Assessments at planned intervals and after significant change"] },
    { clause: "8.3", title: "Information security risk treatment (operation)", auditorLooksFor: ["Treatment plan implemented, results recorded"] },
    { clause: "10.1", title: "Continual improvement", auditorLooksFor: ["Suitability and effectiveness of the ISMS improved"] },
    { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Root cause and corrective action recorded"] },
  ],
  iso22301: [
    { clause: "8.2.2", title: "Business impact analysis", auditorLooksFor: ["Prioritised activities with recovery time objectives"] },
    { clause: "8.2.3", title: "Risk assessment", auditorLooksFor: ["Risks of disruption to prioritised activities identified and treated"] },
    { clause: "8.3", title: "Business continuity strategies and solutions", auditorLooksFor: ["Strategies meet recovery objectives; resources identified"] },
    { clause: "8.4", title: "Business continuity plans and procedures", auditorLooksFor: ["Response structure, warning and communication, recovery plans"] },
    { clause: "8.5", title: "Exercise programme", auditorLooksFor: ["Plans exercised and improvements made"] },
    { clause: "8.6", title: "Evaluation of business continuity documentation and capabilities", auditorLooksFor: ["Capabilities evaluated, including after incidents and exercises"] },
    { clause: "10.1", title: "Nonconformity and corrective action", auditorLooksFor: ["Cause determined and corrective action effective"] },
    { clause: "10.2", title: "Continual improvement", auditorLooksFor: ["BCMS suitability and effectiveness improved"] },
  ],
};

const byClause = (a: Clause, b: Clause) => {
  const annex = (c: string) => (/^[A-Z]/i.test(c) ? 1 : 0);
  return annex(a.clause) - annex(b.clause) || a.clause.localeCompare(b.clause, undefined, { numeric: true });
};

/**
 * The full clause 4–10 guide: core clauses, standard-specific clauses and
 * any existing (risk/incident) entries, merged by clause number.
 */
export function mergeClauseGuide(guide: StandardGuide): StandardGuide {
  const merged = new Map<string, Clause>();
  for (const c of [...CORE, ...(SPECIFIC[guide.id] ?? []), ...guide.clauses]) {
    const prev = merged.get(c.clause);
    merged.set(
      c.clause,
      prev
        ? { clause: c.clause, title: prev.title, auditorLooksFor: [...new Set([...prev.auditorLooksFor, ...c.auditorLooksFor])] }
        : { ...c, auditorLooksFor: [...c.auditorLooksFor] }
    );
  }
  return { ...guide, clauses: [...merged.values()].sort(byClause) };
}

/** Standards with curated guides (toolkit ids). */
export const CURATED_STANDARD_IDS = Object.keys(SPECIFIC);
