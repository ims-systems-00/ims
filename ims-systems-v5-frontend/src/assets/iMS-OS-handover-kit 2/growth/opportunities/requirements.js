// What a notice asks for, read from its text: certifications, schemes, insurance levels, policies. Rules first
// (fast, explainable, free); ALICE can add or correct items afterwards with the same keys (enrich()).
// Every key matches a Trust Centre document type (growth/trust/documents.js), so matching is a lookup.
const R = (key, label, re, opts = {}) => ({ key, label, re, ...opts });
export const RULES = [
  R('iso9001', 'ISO 9001', /\bISO[\s-]?9001\b|quality management (system|accreditation)/i),
  R('iso14001', 'ISO 14001', /\bISO[\s-]?14001\b|environmental management system/i),
  R('iso45001', 'ISO 45001', /\bISO[\s-]?45001\b|OHSAS[\s-]?18001/i),
  R('iso27001', 'ISO 27001', /\bISO(\/IEC)?[\s-]?27001\b/i),
  R('cyberEssentialsPlus', 'Cyber Essentials Plus', /cyber essentials\s*plus|CE\+/i),
  R('cyberEssentials', 'Cyber Essentials', /cyber essentials(?!\s*plus)/i),
  R('ssip', 'SSIP accreditation', /\bSSIP\b|\bCHAS\b|constructionline|safecontractor|\bSMAS\b|acclaim accreditation/i),
  R('carbonReductionPlan', 'Carbon reduction plan', /carbon reduction plan|PPN\s?0?6\/21|net zero (plan|commitment)/i),
  R('modernSlavery', 'Modern slavery statement', /modern slavery/i),
  R('socialValue', 'Social value', /social value/i),
  R('gdpr', 'Data protection policy', /\bGDPR\b|data protection (policy|act)/i),
  R('safeguarding', 'Safeguarding policy', /safeguarding/i),
  R('dbs', 'DBS checks', /\bDBS\b|disclosure and barring/i),
  R('loler', 'LOLER inspections', /\bLOLER\b|lifting operations and lifting equipment/i),
  R('gasSafe', 'Gas Safe registration', /gas safe/i),
  R('niceic', 'NICEIC or NAPIT', /\bNICEIC\b|\bNAPIT\b/i),
  R('accounts', 'Financial accounts', /(audited|annual|statutory) accounts|financial (standing|statements)|turnover of at least/i),
];
// Insurance: "Public liability insurance of £10m", "£5,000,000 employers' liability", "PI cover of £2 million"
const INS = [['publicLiability', 'Public liability insurance', /public liability/i], ['employersLiability', "Employers' liability insurance", /employers'?\s*liability/i],
  ['professionalIndemnity', 'Professional indemnity insurance', /professional indemnity|\bPI\b(?= (cover|insurance))/i], ['productLiability', 'Product liability insurance', /product liability/i]];
const MONEY = /£\s?([\d,.]+)\s*(m|million|mn|k|thousand)?/i;
function amountNear(text, idx, len = 0) {
  // the amount usually follows ("public liability of £10m"); otherwise it comes just before ("£5m employers' liability")
  const after = text.slice(idx + len, idx + len + 140).split(/(?<=[.;])\s/)[0], before = text.slice(Math.max(0, idx - 40), idx);
  const m = after.match(MONEY) || before.match(new RegExp(MONEY.source + '[^£]*$', 'i')); if (!m) return null;
  let v = parseFloat(m[1].replace(/,/g, '')); const u = (m[2] || '').toLowerCase();
  if (u.startsWith('m')) v *= 1e6; else if (u.startsWith('k') || u.startsWith('t')) v *= 1e3; return v >= 1e5 ? v : null;   // ignore small sums (fees, rates)
}
const mandatoryNear = (text, idx) => /must|mandatory|required|minimum|essential|pass\/fail|shall/i.test(text.slice(Math.max(0, idx - 120), idx + 120));

export function extractRequirements(text = '') {
  const t = String(text); const out = new Map();
  for (const r of RULES) { const m = t.match(r.re); if (m) { if (r.key === 'cyberEssentials' && out.has('cyberEssentialsPlus')) continue; out.set(r.key, { key: r.key, label: r.label, mandatory: mandatoryNear(t, m.index), evidence: m[0] }); } }
  for (const [key, label, re] of INS) { const m = t.match(re); if (m) out.set(key, { key, label, mandatory: mandatoryNear(t, m.index), minAmount: amountNear(t, m.index, m[0].length), evidence: m[0] }); }
  return [...out.values()];
}
// ALICE's reading of the full documents adds to or overrides the rules, by key
export function enrich(fromRules, fromAlice = []) { const m = new Map(fromRules.map(x => [x.key, x])); for (const a of fromAlice) if (a?.key) m.set(a.key, { ...m.get(a.key), ...a, source: 'alice' }); return [...m.values()]; }
