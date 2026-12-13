// SAMPLE DATA for the demo and tests. Blue Manufacturing Ltd is the iMS OS demo organisation; every record below is
// illustrative and shaped exactly as provider.js returns live records. Replace with LiveProvider in production.

export const SAMPLE_SNAPSHOT = {
  takenAt: '2026-12-03T09:00:00Z',
  facts: {
    legalName: 'Blue Manufacturing Ltd', companyNumber: '08123456', cdpSupplierId: 'SAMPLE-PN-4471', vatNumber: 'GB 123 4567 89',
    address: 'Unit 4, Tame Valley Park, Birmingham B6 7JQ', turnover: 6400000, turnoverYear: '2025/26', employees: 64, founded: 2009,
    officers: ['A. Khan (Director)', 'R. Patel (Director)'], accountsFiled: '2026-09-30', exclusionsReviewedAt: null,
  },
  records: [
    { id: 'cert-9001', kind: 'certificate', source: 'certificates', module: 'Document Management', label: 'ISO 9001:2015 certificate', standard: 'ISO 9001', validTo: '2027-11-30', verified: true, version: '3', hash: 'a1', tags: ['quality'],
      statement: 'We are certified to ISO 9001:2015 by an accredited body (certificate QMS-55120, valid to 30 November 2027), covering the design, manufacture and maintenance of mechanical plant.' },
    { id: 'cert-14001', kind: 'certificate', source: 'certificates', module: 'Document Management', label: 'ISO 14001:2015 certificate', standard: 'ISO 14001', validTo: '2027-08-31', verified: true, version: '2', hash: 'a2', tags: ['environment'],
      statement: 'Our environmental management system is certified to ISO 14001:2015 (certificate EMS-30871, valid to 31 August 2027).' },
    { id: 'cert-45001', kind: 'certificate', source: 'certificates', module: 'Document Management', label: 'ISO 45001:2018 certificate', standard: 'ISO 45001', validTo: '2027-02-14', verified: true, version: '2', hash: 'a3', tags: ['health_safety'],
      statement: 'Our occupational health and safety management system is certified to ISO 45001:2018 (certificate OHS-22904).' },
    { id: 'ins-el', kind: 'insurance', insType: 'employers liability', amount: 10000000, source: 'insurances', module: 'Document Management', label: "Employer's liability insurance £10m", validTo: '2027-06-30', verified: true, hash: 'i1', tags: ['insurance'] },
    { id: 'ins-pl', kind: 'insurance', insType: 'public liability', amount: 5000000, source: 'insurances', module: 'Document Management', label: 'Public liability insurance £5m', validTo: '2027-06-30', verified: true, hash: 'i2', tags: ['insurance'] },
    { id: 'ins-pi', kind: 'insurance', insType: 'professional indemnity', amount: 2000000, source: 'insurances', module: 'Document Management', label: 'Professional indemnity insurance £2m', validTo: '2027-06-30', verified: true, hash: 'i3', tags: ['insurance'] },
    { id: 'pol-qual', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Quality Policy POL-02 v6', status: 'Approved', reviewDate: '2027-04-01', version: '6', hash: 'p1', tags: ['quality'],
      statement: 'Our Quality Policy (POL-02, version 6) is approved by the board and reviewed every year; it sets measurable objectives for right-first-time delivery and customer satisfaction.' },
    { id: 'pol-hs', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Health & Safety Policy POL-01 v9', status: 'Approved', reviewDate: '2027-02-01', version: '9', hash: 'p2', tags: ['health_safety'],
      statement: 'Our Health and Safety Policy (POL-01, version 9) is signed by the Managing Director and briefed to every new starter on day one.' },
    { id: 'pol-env', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Environmental Policy POL-03 v4', status: 'Approved', reviewDate: '2027-03-01', version: '4', hash: 'p3', tags: ['environment'],
      statement: 'Our Environmental Policy (POL-03, version 4) commits us to preventing pollution, reducing waste to landfill and meeting all legal requirements.' },
    { id: 'pol-dp', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Data Protection Policy POL-07 v3', status: 'Approved', reviewDate: '2027-05-01', version: '3', hash: 'p4', tags: ['data_protection'],
      statement: 'Personal data is handled under our Data Protection Policy (POL-07, version 3), with a named data protection lead and a breach log reviewed monthly.' },
    { id: 'pol-ms', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Modern Slavery Statement 2025', status: 'Approved', reviewDate: '2026-10-01', version: '2025', hash: 'p5', tags: ['modern_slavery'],
      statement: 'Our Modern Slavery Statement is published on our website and approved by the board.' },
    { id: 'trn', kind: 'metric', source: 'training', module: 'Training (Org Matrix)', label: 'Org Matrix: 64 staff, 41 roles, 96% competent', verified: true, hash: 't1', tags: ['people', 'health_safety'],
      statement: 'Our Org Matrix maps all 64 employees to 41 defined roles; 96% hold every competency their role requires, and the 3 tickets due to expire in the next 90 days are already booked for renewal.' },
    { id: 'aud', kind: 'metric', source: 'audits', module: 'Audits', label: 'Audits: 6 in last 12 months, 11 of 13 NCs closed', verified: true, hash: 'u1', tags: ['improvement', 'quality'],
      statement: 'In the last 12 months we completed 6 internal audits and raised 13 non-conformities; 11 are closed with corrective actions, in an average of 9 days.' },
    { id: 'inc', kind: 'metric', source: 'incidents', module: 'Incidents', label: 'Incidents: 0 RIDDOR in 3 years, AFR 0.18', verified: true, hash: 'n1', tags: ['health_safety'],
      statement: 'We have had no RIDDOR-reportable incidents in the last 3 years; our accident frequency rate is 0.18 per 100,000 hours worked, and 27 near misses were reported and closed this year.' },
    { id: 'rsk', kind: 'metric', source: 'risks', module: 'Risk Register', label: 'Risk register: 34 risks, all reviewed in date', verified: true, hash: 'r1', tags: ['health_safety'],
      statement: 'All 34 risks on our register are reviewed in date, and every site task has a current risk assessment and method statement.' },
    { id: 'sup', kind: 'metric', source: 'suppliers', module: 'Supplier Compliance', label: 'Suppliers: 18 approved, 2 with expired evidence', verified: true, hash: 's1', tags: ['supply_chain'],
      statement: 'We hold 18 approved suppliers in iMS OS; each is approved against their certificates, insurances and our code of conduct, and evidence is re-checked automatically before it expires.' },
    { id: 'inv', kind: 'metric', source: 'inventory', module: 'Inventory and Assets', label: 'Plant: 212 assets, 100% inspected in date', verified: true, hash: 'v1', tags: ['resources', 'health_safety'],
      statement: 'All 212 items of plant and test equipment are inspected and calibrated in date, tracked in our asset register.' },
    { id: 'score', kind: 'metric', source: 'score', module: 'iMS Score (Relyable)', label: 'iMS Score 742 (band B), 68% verified', verified: true, hash: 'sc', tags: ['assurance', 'quality'],
      statement: 'Our live iMS Score is 742 (band B), with 68% of our evidence independently verified.' },
    { id: 'case-svt', kind: 'case', source: 'library', module: 'Tender: Library', label: 'Case study: Severn Trent Water, 9-site plant maintenance', verified: true, hash: 'c1', tags: ['experience'],
      statement: 'For Severn Trent Water we maintained mechanical plant across 9 sites from 2022 to 2025 (contract value £860,000), achieving 99.2% planned maintenance compliance and zero lost-time injuries.' },
    { id: 'case-bcc', kind: 'case', source: 'library', module: 'Tender: Library', label: 'Case study: Birmingham school estate, HVAC', verified: true, hash: 'c2', tags: ['experience'],
      statement: 'For a Birmingham school estate we replaced and now maintain HVAC plant in 22 buildings, completing all works within school holidays.' },
    { id: 'sv-app', kind: 'record', source: 'library', module: 'Tender: Library', label: 'Social value: apprentices and local spend', verified: false, hash: 'v2', tags: ['social_value'],
      statement: 'We currently employ 5 apprentices and spend 61% of our supply chain budget with suppliers in the West Midlands.' },
  ],
};

export const SAMPLE_PACK_NAME = 'WMCA-ITT-2026-118 Planned Maintenance.pdf';
export const SAMPLE_PACK = `INVITATION TO TENDER: PLANNED AND REACTIVE MAINTENANCE OF MECHANICAL PLANT (14 SITES)
Reference: WMCA-ITT-2026-118
Estimated value: £1.2m over 3 years
Clarification deadline: 8 January 2027, 12:00
Submission deadline: 15 January 2027, 12:00
Contract start: 1 March 2027

SECTION A — SELECTION (PASS/FAIL)
A1 The supplier must be registered on the Central Digital Platform and share its core supplier information.
A2 The supplier must hold employer's liability insurance of not less than £10,000,000.
A3 The supplier must hold public liability insurance of not less than £10,000,000.
A4 The supplier must hold professional indemnity insurance of not less than £2,000,000.
A5 The supplier must hold ISO 9001 certification or equivalent.
A6 The supplier must hold ISO 45001 certification or equivalent.
A7 The supplier must have an annual turnover of at least £800,000.
A8 The supplier must publish a modern slavery statement.

SECTION B — QUALITY (60%)
B1 Describe your approach to quality management on this contract. (Max 500 words) (15%)
B2 Describe how you will manage health and safety, including risk assessments and incident reporting. (Max 750 words) (15%)
B3 Describe how you manage your environmental impact. (Max 400 words) (5%)
B4 Describe how you will make sure staff are competent and the contract is properly resourced. (Max 500 words) (10%)
B5 Describe how you manage your supply chain and subcontractors. (Max 300 words) (5%)
B6 Describe your approach to continuous improvement. (Max 300 words) (5%)
B7 Provide two case studies of similar contracts delivered in the last 3 years. (Max 1000 words) (10%)
B8 Describe the social value you will deliver, in line with PPN 002. (Max 750 words) (10%)
B9 Provide your carbon reduction plan and explain how you will reduce emissions on this contract. (Max 500 words) (5%)
B10 Describe your business continuity arrangements. (Max 300 words) (5%)
B11 Describe how you will protect personal data. (Max 300 words) (5%)

SECTION C — PRICE (40%)
C1 Complete the pricing schedule.
`;

export const SAMPLE_LIBRARY = [
  { id: 'lib-q1', tag: 'quality', question: 'Describe your quality management approach', answer: 'Each contract has a quality plan agreed with the client at mobilisation, with monthly KPI reporting and a named contract manager accountable for it.', approvedAt: '2026-06-01', won: true, outcomeScore: 0.8 },
  { id: 'lib-h1', tag: 'health_safety', question: 'How do you manage health and safety?', answer: 'Site teams complete a point-of-work risk assessment before every task, and any near miss is logged from a phone in under a minute.', approvedAt: '2026-05-10', won: true, outcomeScore: 0.9 },
  { id: 'lib-sv', tag: 'social_value', question: 'Social value', answer: 'On this contract we will offer two new apprenticeships and work experience placements for local schools.', approvedAt: '2026-03-02', won: false, outcomeScore: 0.6 },
];

export const SAMPLE_HISTORY = [
  { id: 't-101', title: 'Mechanical maintenance, 9 sites', buyer: 'Severn Trent Water', status: 'won', value: 860000, deadline: '2026-07-14T11:00:00Z', gaps: [{ status: 'closed' }, { status: 'closed' }] },
  { id: 't-102', title: 'HVAC servicing framework, Lot 2', buyer: 'Sandwell Council', status: 'lost', value: 420000, deadline: '2026-09-02T11:00:00Z', gaps: [{ status: 'closed' }] },
  { id: 't-103', title: 'Boiler replacement programme', buyer: 'Midland Heart', status: 'won', value: 310000, deadline: '2026-10-20T11:00:00Z', gaps: [] },
];

export const SAMPLE_LEGACY = { id: 5521, title: 'PQQ: Estates services', buyer: 'West Midlands Combined Authority', status: 'Draft', deadline: '2026-12-19T12:00:00Z',
  questions: [{ number: '1.1', question: 'Describe your quality management system', answer: 'We hold ISO 9001…', status: 'Accepted', confidence: 72 }, { number: '1.2', question: 'Health and safety approach', answer: '', status: 'Draft', confidence: 0 }] };
