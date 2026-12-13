// iMS OS Tender module: where every answer comes from.
// One registry, used by three things: the evidence snapshot (what to fetch), the matcher (which source answers
// which kind of question) and the ALICE context builder (what ALICE is allowed to see).
//
// Rules
// - Every source is READ ONLY. The Tender module never writes to another module.
// - endpoint: the iMS OS REST path under /api/v1. `confirmed: true` = seen in the live system (Dec 2026).
//   `confirmed: false` = the module exists in iMS OS but developers must confirm the path and field names;
//   map it in provider.js (LIVE_PATHS) without touching the engine.
// - freshness: how the engine decides whether a record can be used. 'expiry' = must be valid on the tender
//   deadline AND on the contract start date; 'review' = review date not passed; 'period' = covers the last
//   12 months; 'current' = latest approved version only.
// - tags: the question types this source answers (see TAGS in engine.js).

export const SOURCES = [
  { id: 'certificates', module: 'Document Management', label: 'Certificates and accreditations', endpoint: '/document-repositories/{repo}/nodes?purpose=Certificate', confirmed: true,
    fields: ['name', 'standard', 'certificateNumber', 'issuer', 'scope', 'validFrom', 'validTo', 'verified'], freshness: 'expiry',
    tags: ['quality', 'environment', 'health_safety', 'infosec', 'continuity', 'accreditation'] },
  { id: 'policies', module: 'Document Management', label: 'Policies and procedures', endpoint: '/document-repositories/{repo}/nodes?purpose=Policy', confirmed: true,
    fields: ['name', 'reference', 'version', 'status', 'approvedBy', 'approvedAt', 'reviewDate', 'summary'], freshness: 'current',
    tags: ['quality', 'environment', 'health_safety', 'infosec', 'data_protection', 'modern_slavery', 'edi', 'continuity', 'policies', 'social_value'] },
  { id: 'insurances', module: 'Document Management', label: 'Insurance certificates', endpoint: '/document-repositories/{repo}/nodes?purpose=Insurance', confirmed: false,
    fields: ['type', 'insurer', 'limit', 'validTo', 'verified'], freshness: 'expiry', tags: ['insurance'] },
  { id: 'training', module: 'Training (Org Matrix)', label: 'Roles, competencies and training records', endpoint: '/training/overview', confirmed: true,
    fields: ['headcount', 'roles', 'competencies', 'compliantPct', 'expiringIn90', 'tickets'], freshness: 'expiry', tags: ['people', 'health_safety', 'martyns_law'] },
  { id: 'suppliers', module: 'Supplier Compliance', label: 'Approved suppliers and their evidence', endpoint: '/suppliers', confirmed: false,
    fields: ['approvedCount', 'withExpiredEvidence', 'auditedLast12m', 'criticalSuppliers'], freshness: 'period', tags: ['supply_chain', 'modern_slavery'] },
  { id: 'audits', module: 'Audits', label: 'Audits, non-conformities and corrective actions', endpoint: '/audits/stats', confirmed: true,
    fields: ['auditsLast12m', 'ncRaised', 'ncClosed', 'ncOpen', 'avgDaysToClose', 'lastManagementReview'], freshness: 'period', tags: ['improvement', 'quality'] },
  { id: 'incidents', module: 'Incidents', label: 'Incidents, near misses and accident rates', endpoint: '/incidents/stats', confirmed: false,
    fields: ['riddorLast3y', 'nearMissesLast12m', 'afr', 'enforcementNotices'], freshness: 'period', tags: ['health_safety', 'legal'] },
  { id: 'risks', module: 'Risk Register', label: 'Risk register and risk assessments', endpoint: '/risks/stats', confirmed: false,
    fields: ['total', 'reviewedInDate', 'high', 'methodStatements'], freshness: 'review', tags: ['health_safety', 'continuity', 'quality'] },
  { id: 'inventory', module: 'Inventory and Assets', label: 'Plant, equipment and calibration', endpoint: '/inventory/stats', confirmed: false,
    fields: ['assets', 'inspectedInDate', 'calibrationDue'], freshness: 'review', tags: ['resources', 'health_safety'] },
  { id: 'clauses', module: 'Live Compliance', label: 'Standards clauses and conformance', endpoint: '/live-compliance/clauses', confirmed: false,
    fields: ['standard', 'clause', 'status', 'evidenceCount'], freshness: 'current', tags: ['quality', 'environment', 'health_safety', 'infosec'] },
  { id: 'score', module: 'iMS Score (Relyable)', label: 'Live compliance score and verified evidence ratio', endpoint: '/relyable/dashboard', confirmed: true,
    fields: ['score', 'band', 'verifiedRatio', 'lastUpdated'], freshness: 'current', tags: ['assurance'] },
  { id: 'carbon', module: 'Carbon OS', label: 'Carbon Passport and carbon reduction plan', endpoint: '/carbon/passport', confirmed: false,
    fields: ['scope1', 'scope2', 'scope3', 'baselineYear', 'netZeroYear', 'reductionPlan', 'publishedAt'], freshness: 'period', tags: ['carbon', 'environment', 'social_value'] },
  { id: 'guardian', module: 'IMS Guardian', label: "Martyn's Law preparedness", endpoint: '/guardian/readiness', confirmed: false,
    fields: ['tier', 'plan', 'trainedStaff', 'lastExercise'], freshness: 'review', tags: ['martyns_law'] },
  { id: 'facts', module: 'Tender: Facts', label: 'Company facts (number, turnover, headcount, addresses)', endpoint: '/tender/facts', confirmed: false,
    fields: ['legalName', 'companyNumber', 'cdpSupplierId', 'turnover', 'turnoverYear', 'employees', 'founded', 'address', 'vatNumber', 'sicCodes'], freshness: 'review',
    tags: ['finance', 'company', 'legal'] },
  { id: 'library', module: 'Tender: Library', label: 'Approved past answers and case studies', endpoint: '/tender/library', confirmed: true,
    fields: ['question', 'answer', 'tag', 'approvedAt', 'reviewBy', 'outcomeScore', 'won'], freshness: 'review', tags: ['experience', 'social_value', '*'] },
];

// Outside iMS OS. Phase 2 (opportunity finder) and the company check. All public APIs; no customer data is sent.
export const EXTERNAL = [
  { id: 'fts', label: 'Find a Tender (Central Digital Platform)', use: 'Notices for covered procurements under the Procurement Act 2023; supplier core information is held here', api: 'OCDS release packages (developers to confirm the current endpoint and terms)' },
  { id: 'cf', label: 'Contracts Finder', use: 'Lower-value English opportunities and awards', api: 'Contracts Finder search API' },
  { id: 'pcs', label: 'Public Contracts Scotland', use: 'Scottish opportunities', api: 'Notices feed' },
  { id: 's2w', label: 'Sell2Wales', use: 'Welsh opportunities (devolved rules)', api: 'Notices feed' },
  { id: 'ch', label: 'Companies House', use: 'Check legal name, number, status, accounts filed, officers (connected persons)', api: 'Companies House public data API' },
  { id: 'tp', label: 'IMS Trading Platform', use: 'Local opportunities from councils and buyers on the platform', api: 'Internal' },
];

export const sourceById = Object.fromEntries(SOURCES.map(s => [s.id, s]));
export function sourcesForTag(tag) { return SOURCES.filter(s => s.tags.includes(tag) || s.tags.includes('*')); }
