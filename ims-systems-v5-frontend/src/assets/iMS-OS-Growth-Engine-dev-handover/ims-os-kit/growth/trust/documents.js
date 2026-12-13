// Trust Centre: the documents a business needs to win tenders, kept current in one place. Insurance, certificates,
// policies, company records and proof of capability. The same records feed Opportunities matching, Tender answers,
// buyer questionnaires and the public trust page, so a document is uploaded once and used everywhere.
const T = (key, label, group, o = {}) => ({ key, label, group, expires: false, amount: false, pack: null, share: true, ...o });
export const GROUPS = { insurance: 'Insurance', certification: 'Certifications and schemes', policy: 'Policies and statements', company: 'Company and finance', capability: 'Capability and track record' };
export const TYPES = [
  T('publicLiability', 'Public liability insurance', 'insurance', { expires: true, amount: true, pack: 'core', typicalMin: 5e6, hint: 'Most public contracts ask for £5m–£10m' }),
  T('employersLiability', "Employers' liability insurance", 'insurance', { expires: true, amount: true, pack: 'core', typicalMin: 5e6, hint: 'A legal requirement if you employ staff; £5m minimum by law' }),
  T('professionalIndemnity', 'Professional indemnity insurance', 'insurance', { expires: true, amount: true, pack: 'recommended', typicalMin: 1e6 }),
  T('productLiability', 'Product liability insurance', 'insurance', { expires: true, amount: true, pack: 'recommended' }),
  T('iso9001', 'ISO 9001 certificate', 'certification', { expires: true, pack: 'recommended', issuer: true }), T('iso14001', 'ISO 14001 certificate', 'certification', { expires: true, pack: 'recommended', issuer: true }),
  T('iso45001', 'ISO 45001 certificate', 'certification', { expires: true, pack: 'recommended', issuer: true }), T('iso27001', 'ISO 27001 certificate', 'certification', { expires: true, pack: 'recommended', issuer: true }),
  T('cyberEssentials', 'Cyber Essentials certificate', 'certification', { expires: true, pack: 'recommended', issuer: true }), T('cyberEssentialsPlus', 'Cyber Essentials Plus certificate', 'certification', { expires: true, issuer: true }),
  T('ssip', 'SSIP accreditation (CHAS, Constructionline, SafeContractor, SMAS)', 'certification', { expires: true, pack: 'recommended', issuer: true }),
  T('gasSafe', 'Gas Safe registration', 'certification', { expires: true, issuer: true }), T('niceic', 'NICEIC or NAPIT registration', 'certification', { expires: true, issuer: true }),
  T('healthSafetyPolicy', 'Health and safety policy', 'policy', { review: 12, pack: 'core' }), T('qualityPolicy', 'Quality policy', 'policy', { review: 12, pack: 'recommended' }),
  T('environmentalPolicy', 'Environmental policy', 'policy', { review: 12, pack: 'recommended' }), T('carbonReductionPlan', 'Carbon reduction plan (PPN 06/21)', 'policy', { review: 12, pack: 'core' }),
  T('modernSlavery', 'Modern slavery statement', 'policy', { review: 12, pack: 'core' }), T('equalityPolicy', 'Equality, diversity and inclusion policy', 'policy', { review: 12, pack: 'core' }),
  T('gdpr', 'Data protection (GDPR) policy', 'policy', { review: 12, pack: 'core' }), T('antiBribery', 'Anti-bribery and corruption policy', 'policy', { review: 12, pack: 'recommended' }),
  T('safeguarding', 'Safeguarding policy', 'policy', { review: 12 }), T('businessContinuity', 'Business continuity plan', 'policy', { review: 12, pack: 'recommended' }),
  T('socialValue', 'Social value statement', 'policy', { review: 12, pack: 'recommended' }), T('dbs', 'DBS checks policy', 'policy', { review: 12 }),
  T('incorporation', 'Certificate of incorporation', 'company', { pack: 'core' }), T('accounts', 'Financial accounts (last 2 years)', 'company', { review: 12, pack: 'core', share: false }),
  T('vat', 'VAT registration', 'company'), T('bankReference', 'Bank reference', 'company', { share: false }),
  T('references', 'Client references and case studies', 'capability', { pack: 'core' }), T('loler', 'LOLER inspection records', 'capability', { review: 6 }),
  T('methodStatements', 'Method statements', 'capability'), T('orgChart', 'Organisation chart', 'capability'),
];
export const TYPE = Object.fromEntries(TYPES.map(t => [t.key, t]));

// From the file name (and text when available) guess the type, so most uploads need one click
const GUESS = [[/public[\s_-]*liab|\bPL\b/i, 'publicLiability'], [/employers?'?[\s_-]*liab|\bEL\b/i, 'employersLiability'], [/professional[\s_-]*indem|\bPI\b/i, 'professionalIndemnity'], [/product[\s_-]*liab/i, 'productLiability'],
  [/9001/, 'iso9001'], [/14001/, 'iso14001'], [/45001|18001/, 'iso45001'], [/27001/, 'iso27001'], [/cyber[\s_-]*essentials[\s_-]*(plus|\+)|CE\+/i, 'cyberEssentialsPlus'], [/cyber[\s_-]*essentials/i, 'cyberEssentials'],
  [/\bchas\b|constructionline|safecontractor|\bsmas\b|ssip/i, 'ssip'], [/gas[\s_-]*safe/i, 'gasSafe'], [/niceic|napit/i, 'niceic'], [/carbon|net[\s_-]*zero|ppn[\s_-]*0?6/i, 'carbonReductionPlan'],
  [/modern[\s_-]*slavery/i, 'modernSlavery'], [/health[\s_-]*(and|&)?[\s_-]*safety|h&s|\bhs[\s_-]policy/i, 'healthSafetyPolicy'], [/quality[\s_-]*policy/i, 'qualityPolicy'], [/environment/i, 'environmentalPolicy'],
  [/equality|diversity|\bedi\b/i, 'equalityPolicy'], [/gdpr|data[\s_-]*protection|privacy/i, 'gdpr'], [/bribery|corruption/i, 'antiBribery'], [/safeguard/i, 'safeguarding'], [/continuity|\bbcp\b/i, 'businessContinuity'],
  [/social[\s_-]*value/i, 'socialValue'], [/\bdbs\b/i, 'dbs'], [/incorporat/i, 'incorporation'], [/accounts|financial[\s_-]*statement/i, 'accounts'], [/\bvat\b/i, 'vat'], [/bank[\s_-]*ref/i, 'bankReference'],
  [/reference|case[\s_-]*stud/i, 'references'], [/loler|thorough[\s_-]*exam/i, 'loler'], [/method[\s_-]*statement|\brams\b/i, 'methodStatements'], [/org(anisation|anization)?[\s_-]*chart/i, 'orgChart']];
export function suggestType(filename = '', text = '') {
  const s = `${filename} ${String(text).slice(0, 2000)}`;
  for (const [re, key] of GUESS) if (re.test(filename)) return { key, confidence: 'high' };
  for (const [re, key] of GUESS) if (re.test(s)) return { key, confidence: 'medium' };
  return { key: null, confidence: 'none' };
}

const day = 864e5;
const addMonths = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
export function validate(doc = {}) {
  const t = TYPE[doc.type]; const e = {};
  if (!t) e.type = 'Choose what this document is';
  if (!doc.fileId && !doc.sourceModule) e.file = 'Upload the document';
  if (t?.expires && !doc.validTo) e.validTo = 'Add the expiry date so we can remind you before it runs out';
  if (t?.amount && !(+doc.amount > 0)) e.amount = 'Add the level of cover, e.g. 10000000 for £10m';
  if (t?.issuer && !doc.issuer) e.issuer = 'Add who issued it (certification body or scheme)';
  if (doc.validFrom && doc.validTo && new Date(doc.validTo) < new Date(doc.validFrom)) e.validTo = 'Expiry is before the start date';
  return e;
}
// valid | expiring (60 days) | expired | review-due (policies past their review) | archived
export function status(doc, now = new Date()) {
  if (doc.archived) return 'archived';
  const t = TYPE[doc.type] || {};
  const end = doc.validTo ? new Date(doc.validTo) : t.review && (doc.reviewedAt || doc.uploadedAt) ? addMonths(doc.reviewedAt || doc.uploadedAt, t.review) : null;
  if (!end) return 'valid';
  const d = (end - now) / day;
  if (d < 0) return t.expires ? 'expired' : 'review-due';
  if (d <= 60) return t.expires ? 'expiring' : 'review-soon';
  return 'valid';
}
const current = (docs, now) => { const m = new Map(); for (const d of docs) { if (d.archived) continue; const s = status(d, now); const p = m.get(d.type); const rank = x => ({ valid: 4, 'review-soon': 3, expiring: 3, 'review-due': 2, expired: 1 }[x] || 0);
  if (!p || rank(s) > rank(p.s) || (rank(s) === rank(p.s) && String(d.validTo || '') > String(p.d.validTo || ''))) m.set(d.type, { d, s }); } return m; };

// Tender-ready pack: core documents count double. Missing items say why buyers ask for them.
export function readiness(docs = [], now = new Date()) {
  const cur = current(docs, now); let got = 0, max = 0; const have = [], missing = [], attention = [];
  for (const t of TYPES.filter(t => t.pack)) {
    const w = t.pack === 'core' ? 2 : 1; max += w; const c = cur.get(t.key);
    if (c && ['valid', 'review-soon', 'expiring'].includes(c.s)) { got += w; have.push(t.key); if (c.s !== 'valid') attention.push({ key: t.key, label: t.label, status: c.s, docId: c.d.id }); }
    else if (c) { got += w * 0.25; attention.push({ key: t.key, label: t.label, status: c.s, docId: c.d.id }); }
    else missing.push({ key: t.key, label: t.label, pack: t.pack, hint: t.hint || null });
  }
  missing.sort((a, b) => (a.pack === 'core' ? 0 : 1) - (b.pack === 'core' ? 0 : 1));
  return { score: Math.round(got / max * 100), have, missing, attention };
}
// What matching and Tender answers can rely on: key -> { status, amount, validTo, docId, issuer }
export function toEvidence(docs = [], now = new Date(), fromModules = {}) {
  const ev = {}; for (const [k, { d, s }] of current(docs, now)) ev[k] = { status: s, amount: +d.amount || null, validTo: d.validTo || null, docId: d.id, issuer: d.issuer || null };
  if (ev.cyberEssentialsPlus && !ev.cyberEssentials) ev.cyberEssentials = { ...ev.cyberEssentialsPlus, via: 'cyberEssentialsPlus' };
  for (const [k, v] of Object.entries(fromModules)) if (!ev[k] || ev[k].status !== 'valid') ev[k] = { ...v, source: 'module' };   // e.g. LOLER from Inventory, DBS from Training
  return ev;
}
// Public trust page: only shared types, no policy numbers or files unless allowed; insurance shown as "£10m"
const money = v => (v >= 1e6 ? `£${+(v / 1e6).toFixed(1)}m` : `£${Math.round(v / 1e3)}k`);
export function publicView(org, docs = [], settings = {}, now = new Date()) {
  const cur = current(docs, now); const items = [];
  for (const [k, { d, s }] of cur) {
    const t = TYPE[k]; const share = settings.share?.[k] ?? t.share; if (!share || !['valid', 'review-soon', 'expiring'].includes(s)) continue;
    items.push({ type: k, label: t.label, group: GROUPS[t.group], issuer: d.issuer || null, validTo: d.validTo || null, cover: t.amount && d.amount ? money(+d.amount) : null,
      verified: !!d.verifiedAt, verifiedBy: d.verifiedBy || null, downloadable: !!settings.downloads?.[k], status: s === 'valid' ? 'valid' : 'renewal due' });
  }
  items.sort((a, b) => Object.keys(GROUPS).indexOf(Object.keys(GROUPS).find(g => GROUPS[g] === a.group)) - Object.keys(GROUPS).indexOf(Object.keys(GROUPS).find(g => GROUPS[g] === b.group)));
  return { name: org.name, slug: org.slug, rating: settings.showRating === false ? null : org.rating ?? null, updatedAt: now.toISOString(), items, requestAccess: settings.requestAccess !== false };
}
// Reminder dates before expiry (60, 30, 7 days) for the owner and the brief
export function reminders(docs = [], now = new Date()) {
  const out = []; for (const d of docs) { if (d.archived || !d.validTo) continue; for (const n of [60, 30, 7]) { const at = new Date(+new Date(d.validTo) - n * day); if (at >= now) out.push({ docId: d.id, type: d.type, at: at.toISOString().slice(0, 10), daysBefore: n }); } }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
