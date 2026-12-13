// Reference backend for GET /api/v1/tender/v2/snapshot. Node 18+, no dependencies.
// Reads each iMS OS module ONCE per request (server-side, with the caller's tenant context), maps it to evidence
// records, and returns one snapshot. Read only: this file makes GET calls and nothing else.
//
// Wire it into the existing API:
//   app.get('/api/v1/tender/v2/snapshot', auth, async (req, res) => res.json(await buildSnapshot({ get: internalGet(req), now: new Date() })));
// where internalGet(req) calls your existing internal services/repositories for req.tenant (never another tenant).
// Cache per tenant for 15 minutes; bust on any document/certificate/training change event.
import { SOURCES } from '../sources.js';
import { sha256 } from '../../fixes/documents.js';

// Mappers: one per source. Each returns evidence records { id, kind, source, module, label, statement, tags, validTo?, reviewDate?, status?, verified, version?, amount?, insType?, standard? }.
// Field names marked CONFIRM are best guesses from the live UI; check them against the real responses and adjust here only.
export const MAPPERS = {
  certificates: (rows = []) => rows.map(n => ({ id: 'doc:' + n.id, kind: 'certificate', label: n.name, standard: (n.name.match(/ISO\s?\d{4,5}/i) || [n.documentData?.standard])[0] || null,
    validTo: n.documentData?.expiryDate /* CONFIRM */, verified: !!n.documentData?.verified, version: String(n.currentVersion ?? ''), status: n.status,
    statement: `We hold ${n.name}${n.documentData?.certificateNumber ? ` (certificate ${n.documentData.certificateNumber})` : ''}${n.documentData?.expiryDate ? `, valid to ${n.documentData.expiryDate.slice(0, 10)}` : ''}.`, tags: tagsFor(n.name) })),
  policies: (rows = []) => rows.filter(n => /approved|published/i.test(n.status || '')).map(n => ({ id: 'doc:' + n.id, kind: 'policy', label: `${n.name} ${n.reference || ''} v${n.currentVersion ?? ''}`.trim(),
    reviewDate: n.reviewDate || null, status: n.status, version: String(n.currentVersion ?? ''), verified: true,
    statement: n.documentData?.summary ? n.documentData.summary : `Our ${n.name} (${n.reference || 'version ' + n.currentVersion}) is approved and in date.`, tags: tagsFor(n.name) })),
  insurances: (rows = []) => rows.map(n => ({ id: 'doc:' + n.id, kind: 'insurance', insType: String(n.documentData?.insuranceType || n.name).toLowerCase().replace(/employer'?s/, 'employers').match(/public liability|employers liability|professional indemnity|product liability/)?.[0] || 'other',
    amount: Number(n.documentData?.limit) || null /* CONFIRM */, validTo: n.documentData?.expiryDate, verified: !!n.documentData?.verified, label: n.name, tags: ['insurance'] })),
  training: (o = {}) => o.roles ? [{ id: 'training', kind: 'metric', label: `Org Matrix: ${o.headcount} staff, ${o.roles} roles, ${o.compliantPct}% competent`, verified: true, tags: ['people', 'health_safety'],
    statement: `Our Org Matrix maps all ${o.headcount} employees to ${o.roles} defined roles; ${o.compliantPct}% hold every competency their role requires.` }] : [], // 0 roles = no claim (see fix D-training)
  audits: (o = {}) => o.auditsLast12m != null ? [{ id: 'audits', kind: 'metric', label: `Audits: ${o.auditsLast12m} in last 12 months`, verified: true, tags: ['improvement', 'quality'],
    statement: `In the last 12 months we completed ${o.auditsLast12m} audits and raised ${o.ncRaised} non-conformities; ${o.ncClosed} are closed with corrective actions.` }] : [],
  incidents: (o = {}) => o.afr != null ? [{ id: 'incidents', kind: 'metric', label: `Incidents: AFR ${o.afr}`, verified: true, tags: ['health_safety'],
    statement: `Our accident frequency rate is ${o.afr} per 100,000 hours worked, with ${o.riddorLast3y} RIDDOR-reportable incidents in the last 3 years.` }] : [],
  risks: (o = {}) => o.total ? [{ id: 'risks', kind: 'metric', label: `Risk register: ${o.total} risks`, verified: true, tags: ['health_safety'], statement: `${o.reviewedInDate} of our ${o.total} risks are reviewed in date.` }] : [],
  suppliers: (o = {}) => o.approvedCount ? [{ id: 'suppliers', kind: 'metric', label: `Suppliers: ${o.approvedCount} approved`, verified: true, tags: ['supply_chain'], statement: `We hold ${o.approvedCount} approved suppliers, each checked against their certificates and insurances.` }] : [],
  inventory: (o = {}) => o.assets ? [{ id: 'inventory', kind: 'metric', label: `Plant: ${o.assets} assets`, verified: true, tags: ['resources', 'health_safety'], statement: `${o.inspectedInDate} of our ${o.assets} assets are inspected in date.` }] : [],
  score: (o = {}) => o.score ? [{ id: 'score', kind: 'metric', label: `iMS Score ${o.score} (band ${o.band}), ${Math.round((o.verifiedRatio || 0) * 100)}% verified`, verified: true, tags: ['assurance'], statement: `Our live iMS Score is ${o.score} (band ${o.band}).` }] : [],
  carbon: (o = {}) => o.reductionPlan ? [{ id: 'carbon', kind: 'record', label: 'Carbon reduction plan (Carbon Passport)', verified: true, tags: ['carbon'], statement: o.reductionPlan.summary }] : [],
  guardian: (o = {}) => o.plan ? [{ id: 'guardian', kind: 'record', label: `Martyn's Law: ${o.tier} tier plan`, verified: true, tags: ['martyns_law'], statement: `We hold a Martyn's Law ${o.tier} tier plan, with ${o.trainedStaff} staff trained.` }] : [],
  library: (rows = []) => rows.filter(a => a.kind === 'case').map(a => ({ id: 'case:' + a.id, kind: 'case', label: a.question, verified: true, tags: ['experience'], statement: a.answer })),
  clauses: () => [], facts: () => [],
};
function tagsFor(name = '') {
  const n = name.toLowerCase(); const t = [];
  if (/9001|quality/.test(n)) t.push('quality'); if (/14001|environment/.test(n)) t.push('environment'); if (/45001|health|safety/.test(n)) t.push('health_safety');
  if (/27001|information security|cyber/.test(n)) t.push('infosec'); if (/data protection|gdpr|privacy/.test(n)) t.push('data_protection'); if (/modern slavery/.test(n)) t.push('modern_slavery');
  if (/equality|diversity/.test(n)) t.push('edi'); if (/continuity|22301/.test(n)) t.push('continuity'); if (/social value/.test(n)) t.push('social_value');
  return t.length ? t : ['policies'];
}

// get(path) -> Promise<json>, already scoped to the caller's tenant. A source that fails is skipped and reported, never fatal.
export async function buildSnapshot({ get, now = new Date() }) {
  const records = []; const missing = []; let facts = {};
  await Promise.all(SOURCES.map(async s => {
    try {
      const data = await get(s.endpoint);
      if (s.id === 'facts') { facts = data || {}; return; }
      for (const r of (MAPPERS[s.id] || (() => []))(Array.isArray(data) ? data : data?.data ?? data)) records.push({ source: s.id, module: s.module, ...r, hash: sha256(JSON.stringify(r)) });
    } catch (e) { missing.push({ source: s.id, module: s.module, error: String(e.status || e.message) }); }
  }));
  return { takenAt: now.toISOString(), facts, records: records.sort((a, b) => a.id.localeCompare(b.id)), missing };
}
