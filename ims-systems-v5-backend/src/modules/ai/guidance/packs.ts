/**
 * UK sector packs. Each adds to GENERAL_PACK (never replaces it).
 * Draft content: to be reviewed by a competent person before release.
 */
import type { SectorPack } from "./types";

const ICO_72H = {
  duty: "UK GDPR personal data breach",
  when: "Within 72 hours of becoming aware, unless unlikely to result in a risk",
  to: "ICO",
};

export const SECTOR_PACKS: SectorPack[] = [
  {
    id: "manufacturing",
    name: "Manufacturing, engineering and chemicals",
    summary:
      "Machinery, lifting, workplace transport, noise, vibration, hazardous substances and dust explosions dominate. Statutory examinations (LOLER, PSSR) and RIDDOR fractures and dangerous occurrences are common audit topics.",
    hazards: [
      { hazard: "Contact with moving machinery", riskType: "Hardware", controls: ["Fixed or interlocked guards (PUWER reg. 11)", "Daily pre-use checks", "Isolation and lock-out for maintenance"] },
      { hazard: "Workplace transport (forklifts, vehicles, pedestrians)", riskType: "Premise", controls: ["Segregated pedestrian routes and barriers", "Reversing aids and banksmen", "Trained, authorised operators"] },
      { hazard: "Lifting operations", riskType: "Hardware", controls: ["LOLER thorough examination: 6-monthly for accessories and people-lifting equipment, otherwise 12-monthly or per written scheme", "Planned lifts by a competent person"] },
      { hazard: "Hazardous substances (cutting fluids, solvents, fumes, dust)", riskType: "People", controls: ["COSHH assessments", "Local exhaust ventilation with 14-monthly thorough examination", "Health surveillance (skin, lungs) where needed"] },
      { hazard: "Combustible dust and flammable atmospheres", riskType: "Premise", controls: ["DSEAR risk assessment and zoning", "Housekeeping to stop dust build-up", "Explosion relief and ignition control"] },
      { hazard: "Noise", riskType: "People", controls: ["Noise assessment: action at 80 and 85 dB(A), limit 87 dB(A)", "Engineering noise reduction", "Hearing protection zones and health surveillance"] },
      { hazard: "Hand-arm vibration", riskType: "People", controls: ["Exposure action value 2.5 m/s² A(8), limit 5 m/s²", "Low-vibration tools and trigger-time limits", "HAVS health surveillance"] },
      { hazard: "Pressure systems (compressors, receivers)", riskType: "Hardware", controls: ["Written scheme of examination (PSSR 2000)", "Examinations by a competent person"] },
    ],
    typicalIncidents: ["Major injury", "Minor injury", "Dangerous occurrence", "Near miss", "Ill health", "Environmental"],
    regulators: [
      { name: "HSE", covers: "Factories, workshops and chemical sites" },
      { name: "Environment Agency / SEPA / NRW / NIEA", covers: "Environmental permits, discharges and waste" },
      { name: "COMAH competent authority (HSE + EA)", covers: "Sites holding dangerous substances above COMAH thresholds" },
    ],
    laws: [
      { name: "PUWER 1998", covers: "Safe, maintained, guarded work equipment" },
      { name: "LOLER 1998", covers: "Lifting equipment and thorough examination" },
      { name: "COSHH 2002 (as amended)", covers: "Hazardous substances, LEV, health surveillance" },
      { name: "DSEAR 2002", covers: "Fire and explosion from dangerous substances and dust" },
      { name: "Control of Noise at Work Regulations 2005", covers: "Noise exposure" },
      { name: "Control of Vibration at Work Regulations 2005", covers: "Hand-arm and whole-body vibration" },
      { name: "Pressure Systems Safety Regulations 2000", covers: "Written scheme of examination" },
      { name: "Supply of Machinery (Safety) Regulations 2008", covers: "UKCA/CE marking of machinery supplied" },
      { name: "COMAH 2015", covers: "Major accident hazards (chemicals sites)" },
      { name: "UK REACH and GB CLP", covers: "Chemical registration and labelling" },
    ],
    reporting: [
      { duty: "RIDDOR dangerous occurrence: failure of load-bearing parts of lifting equipment", when: "Without delay, report within 10 days", to: "HSE" },
      { duty: "COMAH major accident", when: "Immediately", to: "COMAH competent authority", notes: "Only for COMAH sites." },
      { duty: "Pollution incident", when: "Immediately", to: "Environment Agency hotline 0800 80 70 60 (England); SEPA, NRW or NIEA elsewhere" },
    ],
    standards: ["ISO 45001", "ISO 9001", "ISO 14001"],
    auditFindings: [
      "LOLER or PSSR examinations overdue, or defects from reports not closed",
      "Machine guarding defeated or interlocks bypassed",
      "LEV not examined within 14 months",
      "Noise or HAV assessments out of date; no health surveillance",
      "Forklift and pedestrian routes not segregated",
    ],
  },
  {
    id: "construction",
    name: "Construction and civil engineering",
    summary:
      "CDM 2015 duties, work at height, lifting, excavations, asbestos and contractor control dominate. Falls from height and struck-by incidents are the leading causes of fatal injury.",
    hazards: [
      { hazard: "Work at height", riskType: "People", controls: ["Avoid, then prevent falls (edge protection, MEWPs), then mitigate (nets, harnesses)", "Scaffold inspection every 7 days and after changes"] },
      { hazard: "Excavations and collapse", riskType: "Premise", controls: ["Shoring or battering", "Daily inspection by a competent person", "Service location before digging (CAT and genny)"] },
      { hazard: "Asbestos", riskType: "People", controls: ["Refurbishment and demolition survey before work", "Licensed contractor for licensable work"] },
      { hazard: "Plant and vehicle movements", riskType: "Hardware", controls: ["Traffic management plan", "Exclusion zones and banksmen"] },
      { hazard: "Silica and wood dust", riskType: "People", controls: ["On-tool extraction or water suppression", "RPE with face-fit testing"] },
    ],
    typicalIncidents: ["Major injury", "Dangerous occurrence", "Near miss", "Minor injury", "Ill health"],
    regulators: [{ name: "HSE", covers: "Construction sites" }, { name: "Building Safety Regulator (within HSE)", covers: "Higher-risk buildings" }],
    laws: [
      { name: "Construction (Design and Management) Regulations 2015", covers: "Client, principal designer and principal contractor duties; construction phase plan" },
      { name: "Work at Height Regulations 2005", covers: "Planning and equipment for work at height" },
      { name: "Control of Asbestos Regulations 2012", covers: "Asbestos work and licensing" },
      { name: "LOLER 1998 and PUWER 1998", covers: "Cranes, hoists, plant" },
      { name: "Building Safety Act 2022", covers: "Higher-risk buildings and dutyholder competence" },
    ],
    reporting: [
      { duty: "CDM F10 notification", when: "Before work starts", to: "HSE", notes: "Projects lasting over 30 working days with over 20 workers at once, or over 500 person-days." },
      { duty: "RIDDOR dangerous occurrence: collapse of scaffold over 5 m, structural collapse, contact with overhead power lines", when: "Without delay, report within 10 days", to: "HSE" },
    ],
    standards: ["ISO 45001", "ISO 9001", "ISO 14001"],
    auditFindings: ["Scaffold inspections not recorded", "Permits to dig or for hot work missing", "Subcontractor competence not checked", "Construction phase plan not updated"],
  },
  {
    id: "healthcare",
    name: "Healthcare and social care",
    summary:
      "Patient and service-user safety, safeguarding, moving and handling, infection control, violence and aggression. CQC notifications and the duty of candour apply alongside RIDDOR for staff.",
    hazards: [
      { hazard: "Patient falls", riskType: "Clinical", controls: ["Falls risk assessment on admission", "Bed rails assessment", "Post-fall review"] },
      { hazard: "Medication errors", riskType: "Clinical", controls: ["Double checks for high-risk medicines", "eMAR and reconciliation", "Incident learning reviews"] },
      { hazard: "Moving and handling people", riskType: "People", controls: ["Individual handling plans", "Hoists and slide sheets with LOLER examination", "Training"] },
      { hazard: "Infection", riskType: "Clinical", controls: ["IPC policy and audits", "Sharps safety (Sharps Regulations 2013)", "Vaccination of staff"] },
      { hazard: "Violence and aggression to staff", riskType: "People", controls: ["Risk assessment and care plans", "Lone-worker devices", "De-escalation training"] },
      { hazard: "Safeguarding", riskType: "Clinical", controls: ["Safeguarding lead and referral process", "DBS checks", "Training at the right level"] },
    ],
    typicalIncidents: ["Minor injury", "Major injury", "Ill health", "Near miss", "Security", "Other"],
    regulators: [
      { name: "CQC (England)", covers: "Registered health and adult social care providers" },
      { name: "Care Inspectorate (Scotland), CIW (Wales), RQIA (Northern Ireland)", covers: "Care regulation outside England" },
      { name: "MHRA", covers: "Medicines and medical device incidents (Yellow Card)" },
      { name: "HSE / local authority", covers: "Staff health and safety, RIDDOR" },
    ],
    laws: [
      { name: "Health and Social Care Act 2008 (Regulated Activities) Regulations 2014", covers: "Fundamental standards, incl. reg. 12 safe care, reg. 20 duty of candour" },
      { name: "Care Quality Commission (Registration) Regulations 2009", covers: "Statutory notifications (reg. 16 deaths, reg. 18 other incidents)" },
      { name: "Health and Safety (Sharp Instruments in Healthcare) Regulations 2013", covers: "Sharps injuries" },
    ],
    reporting: [
      { duty: "CQC statutory notification (death of a person using the service, serious injury, abuse or allegation of abuse, police incidents)", when: "Without delay", to: "CQC" },
      { duty: "Duty of candour (notifiable safety incident)", when: "As soon as reasonably practicable, followed by a written account", to: "The person affected or their representative" },
      { duty: "Patient safety incidents (NHS)", when: "Per local policy", to: "LFPSE; response under PSIRF", notes: "PSIRF replaced the Serious Incident Framework in England." },
      { duty: "Safeguarding concern", when: "Immediately", to: "Local authority safeguarding team" },
      { duty: "Medicine or device adverse incident", when: "As soon as possible", to: "MHRA Yellow Card" },
      ICO_72H,
    ],
    standards: ["ISO 9001", "ISO 45001", "ISO 27001"],
    auditFindings: ["Notifiable incidents not sent to CQC", "Duty of candour letters missing", "Falls not reviewed for learning", "Hoist slings past LOLER examination"],
  },
  {
    id: "food",
    name: "Food and drink",
    summary:
      "Food safety (HACCP), allergens, contamination and recall, plus machinery, slips, cold stores and manual handling. Unsafe food on the market must be reported and withdrawn.",
    hazards: [
      { hazard: "Allergen cross-contact or mislabelling", riskType: "Organisational", controls: ["Allergen matrix and segregation", "Label checks at changeover", "Natasha's Law PPDS labelling"] },
      { hazard: "Microbiological contamination", riskType: "Organisational", controls: ["HACCP critical control points", "Temperature monitoring", "Cleaning verification"] },
      { hazard: "Foreign body contamination", riskType: "Hardware", controls: ["Metal detection with tested rejects", "Glass and hard plastics policy"] },
      { hazard: "Slips on wet floors", riskType: "Premise", controls: ["Anti-slip flooring and footwear", "Clean-as-you-go"] },
      { hazard: "Cold stores and freezers", riskType: "Premise", controls: ["Door release from inside", "Lone-working checks"] },
    ],
    typicalIncidents: ["Minor injury", "Near miss", "Other", "Environmental"],
    regulators: [
      { name: "Food Standards Agency (England, Wales, NI) / Food Standards Scotland", covers: "Food law" },
      { name: "Local authority environmental health", covers: "Food hygiene inspections and many H&S inspections" },
      { name: "HSE", covers: "Food factories" },
    ],
    laws: [
      { name: "Food Safety Act 1990", covers: "Food safety offences" },
      { name: "Retained Regulation 852/2004 and Food Hygiene Regulations", covers: "HACCP-based procedures" },
      { name: "Retained Regulation 178/2002 Art. 19", covers: "Withdrawal, recall and notification of unsafe food" },
      { name: "Food Information Regulations 2014 (incl. Natasha's Law)", covers: "Allergen information" },
    ],
    reporting: [{ duty: "Unsafe food placed on the market", when: "Immediately", to: "FSA (or FSS) and the local authority; withdraw or recall" }],
    standards: ["ISO 22000 / FSSC 22000 / BRCGS", "ISO 9001", "ISO 45001"],
    auditFindings: ["CCP records incomplete", "Allergen changeover not verified", "Corrective actions on deviations not recorded", "Pest control findings not closed"],
  },
  {
    id: "logistics",
    name: "Logistics, warehousing and transport",
    summary:
      "Workplace transport, forklifts, racking, loading bays, manual handling and driving for work dominate. Slips at loading bays and pedestrian-vehicle near misses are typical repeat incidents.",
    hazards: [
      { hazard: "Forklift and pedestrian interaction", riskType: "Premise", controls: ["Segregated routes, barriers and crossing points", "Speed limits and blue-spot lights", "Operator training (HSE L117) and authorisation"] },
      { hazard: "Racking collapse", riskType: "Premise", controls: ["Racking inspection by a competent person at least every 12 months", "Weekly visual checks and damage reporting", "Load notices"] },
      { hazard: "Loading bays (vehicle creep, falls from edges)", riskType: "Premise", controls: ["Vehicle restraints or key control", "Dock levellers and edge protection", "Drivers' waiting area"] },
      { hazard: "Manual handling", riskType: "People", controls: ["Mechanical aids", "Team lifts", "Assessments for heavy or awkward loads"] },
      { hazard: "Driving for work", riskType: "People", controls: ["Licence checks", "Driver hours and fatigue management", "Vehicle checks"] },
    ],
    typicalIncidents: ["Minor injury", "Near miss", "Property damage", "Dangerous occurrence"],
    regulators: [
      { name: "HSE", covers: "Warehouses and depots" },
      { name: "DVSA and Traffic Commissioners", covers: "Goods vehicle operator licences, roadworthiness, drivers' hours" },
    ],
    laws: [
      { name: "Workplace (Health, Safety and Welfare) Regulations 1992", covers: "Traffic routes" },
      { name: "PUWER 1998 and LOLER 1998", covers: "Lift trucks; LOLER examination 12-monthly, 6-monthly with lifting attachments or people" },
      { name: "Goods Vehicles (Licensing of Operators) Act 1995", covers: "Operator licence duties" },
      { name: "Carriage of Dangerous Goods Regulations 2009 (ADR)", covers: "Dangerous goods by road" },
    ],
    reporting: [{ duty: "Road traffic collision while driving for work", when: "Per RIDDOR only in limited cases (e.g. loading or unloading)", to: "Police for the collision; HSE only if RIDDOR applies" }],
    standards: ["ISO 45001", "ISO 9001", "ISO 14001"],
    auditFindings: ["Racking damage not reported or offloaded", "No traffic management plan", "Forklift LOLER examinations overdue", "Repeat slips at the same location without a lasting fix"],
  },
  {
    id: "it",
    name: "IT, software and data services",
    summary:
      "Information security, availability, supplier and cloud risk, and personal data dominate. Breach reporting to the ICO within 72 hours and NIS duties for some digital services apply.",
    hazards: [
      { hazard: "Phishing and account compromise", riskType: "Software", controls: ["MFA everywhere", "Phishing simulation and awareness", "Conditional access"] },
      { hazard: "Ransomware", riskType: "Software", controls: ["Offline or immutable backups tested", "Patching SLAs", "EDR"] },
      { hazard: "Cloud or supplier outage", riskType: "Organisational", controls: ["Supplier risk assessments", "Multi-region or failover", "Exit plans"] },
      { hazard: "Data leakage", riskType: "Software", controls: ["Least privilege and access reviews", "DLP and encryption", "Secure development"] },
      { hazard: "DSE and work-related stress", riskType: "People", controls: ["DSE assessments for home and office", "On-call rota limits"] },
    ],
    typicalIncidents: ["Security", "Other", "Near miss"],
    regulators: [
      { name: "ICO", covers: "UK GDPR, DPA 2018, PECR, NIS for relevant digital service providers" },
      { name: "NCSC", covers: "Cyber incident support (reporting voluntary unless required by sector rules)" },
    ],
    laws: [
      { name: "UK GDPR and Data Protection Act 2018", covers: "Personal data" },
      { name: "Network and Information Systems Regulations 2018", covers: "Operators of essential services and relevant digital service providers" },
      { name: "Computer Misuse Act 1990", covers: "Unauthorised access offences" },
      { name: "PECR", covers: "Electronic marketing, cookies, comms breaches" },
    ],
    reporting: [
      ICO_72H,
      { duty: "NIS incident with substantial impact (relevant digital service providers)", when: "Without undue delay, no later than 72 hours", to: "ICO (or the sector competent authority)" },
    ],
    standards: ["ISO 27001", "ISO 9001", "ISO 22301", "Cyber Essentials"],
    auditFindings: ["Risk owners not approving treatment or accepting residual risk", "SoA not matching risk treatment", "Incidents closed without lessons learned (A.5.27)", "Access reviews not done"],
  },
  {
    id: "office",
    name: "Office, professional and financial services",
    summary:
      "Low physical risk: DSE, stress, fire, lone and remote working, plus data protection and conduct regulation (FCA, SRA) for regulated firms.",
    hazards: [
      { hazard: "DSE and posture", riskType: "People", controls: ["Assessments for office and home", "Equipment provision"] },
      { hazard: "Stress and workload", riskType: "People", controls: ["HSE Management Standards", "Absence and workload monitoring"] },
      { hazard: "Lone and remote working", riskType: "People", controls: ["Check-in procedures", "Home working assessments"] },
      { hazard: "Data breach", riskType: "Software", controls: ["Encryption", "Clear desk", "Awareness training"] },
      { hazard: "Operational disruption", riskType: "Organisational", controls: ["Business continuity plan", "Important business services mapped (FCA firms)"] },
    ],
    typicalIncidents: ["Security", "Minor injury", "Near miss", "Other"],
    regulators: [
      { name: "Local authority environmental health", covers: "Office health and safety" },
      { name: "ICO", covers: "Data protection" },
      { name: "FCA / PRA", covers: "Financial services conduct and operational resilience" },
      { name: "SRA", covers: "Solicitors and law firms" },
    ],
    laws: [
      { name: "DSE Regulations 1992", covers: "Workstations" },
      { name: "FCA SYSC and operational resilience rules (PS21/3)", covers: "Important business services and impact tolerances" },
      { name: "Money Laundering Regulations 2017", covers: "AML risk assessment" },
    ],
    reporting: [
      ICO_72H,
      { duty: "FCA Principle 11 notification", when: "Promptly", to: "FCA", notes: "Anything the FCA would reasonably expect notice of, e.g. significant operational incidents." },
      { duty: "SRA serious breach report", when: "Promptly", to: "SRA", notes: "Law firms only." },
    ],
    standards: ["ISO 27001", "ISO 9001", "ISO 22301"],
    auditFindings: ["DSE assessments missing for home workers", "Fire risk assessment out of date", "BCP not tested"],
  },
  {
    id: "education",
    name: "Education",
    summary:
      "Pupil and student safety, safeguarding, site security, science and DT practical work, and visits. RIDDOR applies to pupils taken to hospital because of the work activity.",
    hazards: [
      { hazard: "Safeguarding", riskType: "People", controls: ["Designated safeguarding lead", "Safer recruitment and DBS", "KCSIE training"] },
      { hazard: "Educational visits", riskType: "People", controls: ["Visit risk assessments", "Leader competence", "Approval process"] },
      { hazard: "Science and DT practical work", riskType: "People", controls: ["CLEAPSS guidance", "COSHH and machine guarding"] },
      { hazard: "Site security and lockdown", riskType: "Premise", controls: ["Lockdown procedure and drills", "Visitor control"] },
    ],
    typicalIncidents: ["Minor injury", "Near miss", "Security", "Other"],
    regulators: [
      { name: "Ofsted (England), Estyn (Wales), Education Scotland, ETI (NI)", covers: "Inspection" },
      { name: "HSE / local authority", covers: "Health and safety" },
    ],
    laws: [
      { name: "Keeping Children Safe in Education (statutory guidance, England)", covers: "Safeguarding" },
      { name: "Health and Safety at Work etc. Act 1974", covers: "Duties to staff and pupils" },
    ],
    reporting: [
      { duty: "RIDDOR: pupil or visitor taken to hospital from an accident arising from the work activity", when: "Without delay, report within 10 days", to: "HSE", notes: "Playground accidents from normal play are usually not reportable." },
      { duty: "Safeguarding allegation against staff", when: "Within one working day", to: "Local Authority Designated Officer (LADO)" },
      ICO_72H,
    ],
    standards: ["ISO 9001", "ISO 45001"],
    auditFindings: ["Visit risk assessments generic", "Accident records lack follow-up", "Fire drills not recorded"],
  },
  {
    id: "hospitality",
    name: "Hospitality, retail and leisure",
    summary:
      "Public safety, slips, food safety, gas, legionella, crowd and security risks, violence to staff. Members of the public taken to hospital may be RIDDOR-reportable.",
    hazards: [
      { hazard: "Slips and trips (staff and public)", riskType: "Premise", controls: ["Cleaning regimes and signage", "Entrance matting"] },
      { hazard: "Legionella in water systems", riskType: "Premise", controls: ["Legionella risk assessment (ACOP L8)", "Temperature monitoring and flushing"] },
      { hazard: "Gas appliances", riskType: "Hardware", controls: ["Gas Safe engineer servicing", "Interlocked ventilation in kitchens"] },
      { hazard: "Violence and abuse to staff", riskType: "People", controls: ["Training and lone-working limits", "CCTV and body cameras"] },
      { hazard: "Crowds and terrorism", riskType: "Organisational", controls: ["Crowd management plans", "Protective security measures (Martyn's Law duties once in force)"] },
    ],
    typicalIncidents: ["Minor injury", "Security", "Near miss", "Other"],
    regulators: [
      { name: "Local authority environmental health", covers: "Most H&S and food hygiene" },
      { name: "Licensing authority", covers: "Premises licences" },
      { name: "SIA", covers: "Licensed door supervisors" },
    ],
    laws: [
      { name: "Gas Safety (Installation and Use) Regulations 1998", covers: "Gas appliances" },
      { name: "Licensing Act 2003", covers: "Licensed premises" },
      { name: "Terrorism (Protection of Premises) Act 2025 ('Martyn's Law')", covers: "Duties for qualifying premises and events once commenced; check current dates" },
    ],
    reporting: [
      { duty: "RIDDOR: member of the public taken to hospital for treatment from an accident connected with the work", when: "Without delay, report within 10 days", to: "HSE / local authority via HSE online" },
      { duty: "Food safety incident", when: "Immediately", to: "Local authority / FSA" },
    ],
    standards: ["ISO 45001", "ISO 9001", "ISO 22000"],
    auditFindings: ["Legionella records incomplete", "Public accidents not investigated", "Gas safety certificates out of date"],
  },
  {
    id: "energy",
    name: "Energy, utilities and environmental services",
    summary:
      "Major hazards, electricity, confined spaces, gas, water quality and pollution. Sector regulators require fast incident notifications alongside HSE and the environment agencies.",
    hazards: [
      { hazard: "Electrical work", riskType: "Hardware", controls: ["Safe isolation and permits", "Competent persons (Electricity at Work Regulations 1989)"] },
      { hazard: "Confined spaces", riskType: "Premise", controls: ["Avoid entry", "Safe system of work with gas monitoring", "Rescue arrangements"] },
      { hazard: "Pollution from spills or discharges", riskType: "Premise", controls: ["Bunding and drain protection", "Spill response drills", "Permit compliance monitoring"] },
      { hazard: "Waste handling", riskType: "People", controls: ["Duty of care transfer notes", "Sharps and needle-stick procedures"] },
    ],
    typicalIncidents: ["Environmental", "Dangerous occurrence", "Major injury", "Near miss"],
    regulators: [
      { name: "HSE", covers: "Energy and utility workplaces, gas and pipelines" },
      { name: "Environment Agency / SEPA / NRW / NIEA", covers: "Permits, waste and pollution" },
      { name: "Ofgem, Ofwat, Drinking Water Inspectorate", covers: "Sector regulation and event notification" },
    ],
    laws: [
      { name: "Environmental Permitting (England and Wales) Regulations 2016", covers: "Permitted activities and waste" },
      { name: "Environmental Protection Act 1990 s.34", covers: "Waste duty of care" },
      { name: "Confined Spaces Regulations 1997", covers: "Confined space entry" },
      { name: "Electricity at Work Regulations 1989", covers: "Electrical safety" },
      { name: "Gas Safety (Management) Regulations 1996 and Pipelines Safety Regulations 1996", covers: "Gas networks and pipelines" },
      { name: "COMAH 2015", covers: "Major accident hazard sites" },
    ],
    reporting: [
      { duty: "Pollution incident", when: "Immediately", to: "Environment Agency hotline 0800 80 70 60 (England); SEPA, NRW or NIEA elsewhere" },
      { duty: "Drinking water quality event", when: "Immediately", to: "Drinking Water Inspectorate", notes: "Water companies only." },
    ],
    standards: ["ISO 45001", "ISO 14001", "ISO 9001", "ISO 55001"],
    auditFindings: ["Permit breaches not investigated", "Confined space rescue plans untested", "Waste transfer notes missing"],
  },
  {
    id: "facilities",
    name: "Facilities management and maintenance",
    summary:
      "Contractor control, permits to work, asbestos, legionella, work at height, electrical and gas safety across client sites. Lone working is common.",
    hazards: [
      { hazard: "Asbestos in buildings", riskType: "Premise", controls: ["Asbestos register and management plan (CAR 2012 reg. 4)", "Check register before any intrusive work"] },
      { hazard: "Legionella", riskType: "Premise", controls: ["ACOP L8 risk assessment and monitoring"] },
      { hazard: "Work at height and roof access", riskType: "People", controls: ["Permits", "Edge protection and fragile roof controls"] },
      { hazard: "Electrical installations", riskType: "Hardware", controls: ["Periodic inspection (EICR)", "Safe isolation"] },
      { hazard: "Contractors and permits", riskType: "Organisational", controls: ["Competence checks", "Permit to work for hot work, confined space, electrical"] },
      { hazard: "Lone working", riskType: "People", controls: ["Check-in system", "Lone-worker devices"] },
    ],
    typicalIncidents: ["Minor injury", "Near miss", "Property damage", "Dangerous occurrence"],
    regulators: [{ name: "HSE / local authority", covers: "Depends on the client site" }],
    laws: [
      { name: "Control of Asbestos Regulations 2012", covers: "Duty to manage asbestos" },
      { name: "Legionnaires' disease ACOP L8", covers: "Water systems" },
      { name: "Electricity at Work Regulations 1989", covers: "Electrical safety" },
      { name: "Work at Height Regulations 2005", covers: "Access" },
    ],
    reporting: [{ duty: "RIDDOR for injuries to own staff on client sites", when: "As for RIDDOR", to: "HSE", notes: "The employer of the injured person usually reports." }],
    standards: ["ISO 45001", "ISO 9001", "ISO 14001", "ISO 41001"],
    auditFindings: ["Asbestos register not checked before work", "Permits closed without sign-off", "Legionella monitoring gaps"],
  },
];
