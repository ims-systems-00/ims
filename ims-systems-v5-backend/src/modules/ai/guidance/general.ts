/**
 * UK duties that apply to every organisation, ISO clause guides for risk
 * and incident handling, and method notes (investigation, controls).
 * Great Britain rules unless stated; Northern Ireland has equivalent
 * regulations enforced by HSENI.
 */
import type { ReportingDuty, SectorPack, StandardGuide } from "./types";

export const GENERAL_PACK: SectorPack = {
  id: "general",
  name: "General (all UK organisations)",
  summary:
    "UK employer duties apply: risk assessment (recorded with 5+ employees), RIDDOR reporting, fire safety, first aid and UK GDPR breach reporting.",
  hazards: [
    { hazard: "Slips, trips and falls", riskType: "Premise", controls: ["Good housekeeping and spill procedure", "Suitable flooring and matting at entrances", "Lighting and clear walkways"] },
    { hazard: "Fire", riskType: "Premise", controls: ["Fire risk assessment reviewed regularly", "Alarm and emergency lighting tests", "Fire drills and trained fire marshals"] },
    { hazard: "Manual handling", riskType: "People", controls: ["Avoid lifting where possible", "Lifting aids", "Manual handling assessment and training"] },
    { hazard: "Display screen equipment use", riskType: "People", controls: ["DSE workstation assessments", "Eye tests on request", "Breaks and task variety"] },
    { hazard: "Work-related stress", riskType: "People", controls: ["HSE Management Standards assessment", "Workload monitoring", "Employee assistance programme"] },
    { hazard: "Personal data breach", riskType: "Software", controls: ["Access control and MFA", "Encryption of laptops and removable media", "Staff awareness training"] },
  ],
  typicalIncidents: ["Near miss", "Minor injury", "Security", "Property damage"],
  regulators: [
    { name: "HSE (Health and Safety Executive)", covers: "Workplace health and safety in Great Britain (local authorities for offices, shops, hospitality)" },
    { name: "HSENI", covers: "Health and safety in Northern Ireland" },
    { name: "Fire and rescue authority", covers: "Fire safety enforcement" },
    { name: "ICO (Information Commissioner's Office)", covers: "UK GDPR, Data Protection Act 2018, PECR" },
  ],
  laws: [
    { name: "Health and Safety at Work etc. Act 1974", covers: "General duties to employees and others" },
    { name: "Management of Health and Safety at Work Regulations 1999", covers: "Suitable and sufficient risk assessment (reg. 3), recorded with 5+ employees; competent assistance; review when no longer valid" },
    { name: "RIDDOR 2013", covers: "Reporting deaths, specified injuries, over-7-day injuries, occupational diseases and dangerous occurrences" },
    { name: "Regulatory Reform (Fire Safety) Order 2005", covers: "Fire risk assessment (England and Wales; Fire (Scotland) Act 2005 in Scotland)" },
    { name: "Health and Safety (First-Aid) Regulations 1981", covers: "First aid provision and needs assessment" },
    { name: "Workplace (Health, Safety and Welfare) Regulations 1992", covers: "Floors, traffic routes, lighting, welfare" },
    { name: "Manual Handling Operations Regulations 1992", covers: "Avoid, assess and reduce manual handling risk" },
    { name: "Health and Safety (Display Screen Equipment) Regulations 1992", covers: "DSE assessments, eye tests" },
    { name: "UK GDPR and Data Protection Act 2018", covers: "Personal data security and breach reporting" },
  ],
  reporting: [
    { duty: "RIDDOR: death or specified injury to a worker", when: "Without delay (phone for fatal and specified injuries), and a report within 10 days", to: "HSE (online or Incident Contact Centre)", notes: "Specified injuries include fractures other than to fingers, thumbs and toes; amputations; loss or reduction of sight; crush injuries to head or torso; serious burns (over 10% of body, or damaging eyes, respiratory system or vital organs); scalpings needing hospital treatment; loss of consciousness from head injury or asphyxia; enclosed-space injuries causing hypothermia or heat illness, or needing resuscitation or over 24h in hospital." },
    { duty: "RIDDOR: over-7-day incapacitation of a worker", when: "Within 15 days of the accident", to: "HSE", notes: "Count days off normal work, not including the day of the accident but including weekends and rest days. Over-3-day injuries must be recorded (e.g. accident book) but not reported." },
    { duty: "RIDDOR: non-worker taken directly to hospital for treatment", when: "Without delay, report within 10 days", to: "HSE", notes: "Only where the injury arose out of or in connection with the work activity." },
    { duty: "RIDDOR: dangerous occurrence", when: "Without delay, report within 10 days", to: "HSE", notes: "Listed near misses, e.g. collapse, overturning or failure of load-bearing parts of lifting equipment; plant contacting overhead power lines; unintended collapse of a building or structure; explosions or fires stopping work for over 24h." },
    { duty: "RIDDOR: occupational disease", when: "Without delay once a doctor's written diagnosis is received", to: "HSE", notes: "E.g. carpal tunnel syndrome, severe cramp of hand or forearm, occupational dermatitis, hand-arm vibration syndrome, occupational asthma, tendonitis, occupational cancer, diseases from biological agents - where linked to the work activity." },
    { duty: "RIDDOR records", when: "Keep for at least 3 years", to: "Internal records", notes: "Record every reportable incident and every over-3-day injury." },
    { duty: "UK GDPR personal data breach", when: "Within 72 hours of becoming aware, unless unlikely to result in a risk to individuals", to: "ICO", notes: "Tell affected people without undue delay if high risk. Record every breach internally, reported or not (Art. 33(5))." },
  ],
  standards: ["ISO 45001", "ISO 9001", "ISO 14001", "ISO 27001"],
  auditFindings: [
    "Risk register not reviewed at the planned interval, or scores not re-evaluated after controls were added",
    "Residual risk accepted without a named decision maker or recorded authority",
    "Incidents closed without root cause or a check that corrective action worked",
    "No trend analysis of incidents and near misses",
    "Low near-miss reporting compared with injuries (under-reporting culture)",
    "Corrective actions overdue with no follow-up",
    "Legal requirements not linked to the risks they control",
    "Lessons learned not shared with the people who do the work",
  ],
};

export const STANDARD_GUIDES: StandardGuide[] = [
  {
    id: "iso45001",
    name: "ISO 45001:2018 Occupational health and safety",
    clauses: [
      { clause: "5.4", title: "Consultation and participation of workers", auditorLooksFor: ["Workers involved in hazard identification and incident investigation", "Evidence of consultation, e.g. safety committee minutes"] },
      { clause: "6.1.2", title: "Hazard identification and assessment of risks and opportunities", auditorLooksFor: ["Ongoing, proactive hazard identification including non-routine work, contractors and visitors", "Risk assessment method applied consistently", "Register kept up to date when things change"] },
      { clause: "6.1.3", title: "Determination of legal requirements", auditorLooksFor: ["Legal register linked to the hazards it controls", "Evaluation of compliance"] },
      { clause: "8.1.2", title: "Eliminating hazards and reducing OH&S risks", auditorLooksFor: ["Hierarchy of controls applied (eliminate, substitute, engineering, administrative, PPE)", "Controls recorded against each significant risk"] },
      { clause: "8.2", title: "Emergency preparedness and response", auditorLooksFor: ["Plans tested by drills", "Lessons from drills acted on"] },
      { clause: "9.1", title: "Monitoring, measurement, analysis and performance evaluation", auditorLooksFor: ["Incident and near-miss trends analysed", "Inspection results and statutory examinations (e.g. LOLER, PSSR) tracked"] },
      { clause: "10.2", title: "Incident, nonconformity and corrective action", auditorLooksFor: ["Incidents reported and investigated in a timely way, with workers involved", "Root cause determined", "Corrective actions completed and checked for effectiveness", "Risk assessments reviewed after incidents", "Documented information kept"] },
    ],
  },
  {
    id: "iso9001",
    name: "ISO 9001:2015 Quality management",
    clauses: [
      { clause: "6.1", title: "Actions to address risks and opportunities", auditorLooksFor: ["Risks to product and service conformity identified", "Actions proportionate to impact, and their effectiveness evaluated"] },
      { clause: "9.1.3", title: "Analysis and evaluation", auditorLooksFor: ["Effectiveness of actions on risks analysed"] },
      { clause: "9.3", title: "Management review", auditorLooksFor: ["Risk and opportunity actions reviewed by top management"] },
      { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Cause determined", "Check whether similar nonconformities exist or could occur", "Corrective action effectiveness reviewed", "Risks updated if needed"] },
    ],
  },
  {
    id: "iso14001",
    name: "ISO 14001:2015 Environmental management",
    clauses: [
      { clause: "6.1.2", title: "Environmental aspects", auditorLooksFor: ["Aspects and impacts identified, including abnormal and emergency conditions", "Significance criteria applied"] },
      { clause: "6.1.3", title: "Compliance obligations", auditorLooksFor: ["Permits and legal obligations identified and linked to aspects"] },
      { clause: "8.2", title: "Emergency preparedness and response", auditorLooksFor: ["Spill and pollution response tested", "Spill kits and drain protection in place"] },
      { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Environmental incidents investigated and corrected", "Consequences mitigated"] },
    ],
  },
  {
    id: "iso27001",
    name: "ISO/IEC 27001:2022 Information security",
    clauses: [
      { clause: "6.1.2", title: "Information security risk assessment", auditorLooksFor: ["Defined risk criteria including acceptance criteria", "Risk owners identified", "Consistent, repeatable results"] },
      { clause: "6.1.3", title: "Information security risk treatment", auditorLooksFor: ["Treatment plan and Statement of Applicability", "Risk owners approve the plan and accept residual risk"] },
      { clause: "8.2", title: "Information security risk assessment (operation)", auditorLooksFor: ["Assessments at planned intervals and after significant change"] },
      { clause: "A.5.24", title: "Incident management planning and preparation", auditorLooksFor: ["Roles, procedures and communication defined"] },
      { clause: "A.5.25", title: "Assessment and decision on information security events", auditorLooksFor: ["Events triaged into incidents with criteria"] },
      { clause: "A.5.26", title: "Response to information security incidents", auditorLooksFor: ["Response follows the documented procedure"] },
      { clause: "A.5.27", title: "Learning from information security incidents", auditorLooksFor: ["Lessons learned used to strengthen controls"] },
      { clause: "A.5.28", title: "Collection of evidence", auditorLooksFor: ["Evidence handled so it stays usable"] },
      { clause: "10.2", title: "Nonconformity and corrective action", auditorLooksFor: ["Root cause and corrective action recorded"] },
    ],
  },
  {
    id: "iso22301",
    name: "ISO 22301:2019 Business continuity",
    clauses: [
      { clause: "8.2.2", title: "Business impact analysis", auditorLooksFor: ["Prioritised activities with recovery time objectives"] },
      { clause: "8.2.3", title: "Risk assessment", auditorLooksFor: ["Risks of disruption to prioritised activities identified and treated"] },
      { clause: "8.5", title: "Exercise programme", auditorLooksFor: ["Plans exercised and improvements made"] },
    ],
  },
];

export const INVESTIGATION_GUIDE = {
  source: "Based on HSE HSG245 'Investigating accidents and incidents'",
  steps: [
    "Make the area safe; preserve evidence; decide the level of investigation by actual and potential severity",
    "Gather information: what happened, where, when, who; photos; statements from those involved and witnesses; records (training, maintenance, permits)",
    "Analyse: immediate causes (unsafe act or condition), underlying causes (supervision, training, design, procedures), root causes (management system failures). Use '5 whys' or a fishbone diagram",
    "Identify risk control measures using the hierarchy of controls; prefer measures that do not rely on people remembering",
    "Action plan: owners and due dates; update the risk assessment; share lessons learned; check the actions worked",
  ],
  pitfalls: [
    "Stopping at 'human error' or 'operator not careful' (that is a symptom, not a root cause)",
    "Closing the incident before corrective actions are done",
    "Not involving the workers who do the job",
  ],
};

export const CONTROLS_GUIDE = {
  hierarchy: [
    "Eliminate the hazard",
    "Substitute with something less hazardous",
    "Engineering controls (guards, interlocks, extraction, segregation barriers)",
    "Administrative controls (procedures, permits, signage, training, supervision, job rotation)",
    "Personal protective equipment (last resort)",
  ],
  note: "ISO 45001 8.1.2 expects this order. Re-score the risk after controls are in place, and record who agreed the residual risk.",
};

export const PRIORITY_DEFINITIONS: Record<"P1" | "P2" | "P3" | "P4", string> = {
  P1: "serious injury or dangerous occurrence (RIDDOR)",
  P2: "injury needing treatment, or a major near miss",
  P3: "minor injury or near miss",
  P4: "no injury, observation",
};

export const SCORING_GUIDE = {
  matrix: "5×5: score = likelihood (1-5) × consequence (1-5). Initial score when raised; current score after controls.",
  bands: "1-10 low, 11-15 medium, 16-25 high.",
  unscored: "1×1 is the placeholder for a risk not yet scored.",
  priorities: PRIORITY_DEFINITIONS,
};

export type { ReportingDuty };
