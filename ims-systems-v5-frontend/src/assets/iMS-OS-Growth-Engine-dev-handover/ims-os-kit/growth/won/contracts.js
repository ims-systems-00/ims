// Won work register: every contract the business has won, whether it came through iMS OS (a tender or questionnaire
// marked won) or was added by hand (work won before iMS OS, direct awards, frameworks, renewals).
// Each contract records what the buyer asked for (ISO standards, schemes, insurance, policies, anything else), so
// Won work can show which evidence won which revenue, and Business value can see which revenue rests on which evidence.
//
// Pure ES module. Requirement keys are the Trust Centre document types (growth/trust/documents.js) plus module records.

import { extractRequirements } from '../opportunities/requirements.js';
import { TYPE } from '../trust/documents.js';

const d = x => (x instanceof Date ? x : new Date(x)), DAY = 864e5;
const MODULE_KEYS = { training: 'Training and competence records', incidents: 'Incident and RIDDOR history', risks: 'Risk assessments', loler: 'LOLER inspection records' };
export const requirementLabel = k => TYPE[k]?.label || MODULE_KEYS[k] || k;
export const isRequirementKey = k => !!(TYPE[k] || MODULE_KEYS[k]);
export const HOW = { tender: 'Public tender', framework: 'Framework call-off', direct: 'Direct award', renewal: 'Renewal or extension', questionnaire: 'Supplier questionnaire', private: 'Private tender' };

// Paste the buyer's wording ("must hold ISO 9001 and ISO 45001, £10m public liability, CHAS") -> requirement keys
export function suggestRequirements(text = '') {
  return extractRequirements(text).map(r => ({ key: r.key, label: requirementLabel(r.key), minAmount: r.minAmount || null, mandatory: r.mandatory }));
}

// Validate and normalise one contract. value may be given as total (with dates) or annual.
export function normaliseContract(input = {}, { now = new Date(), id } = {}) {
  const e = {}; const s = v => String(v ?? '').trim();
  const buyer = s(input.buyer).slice(0, 160), title = s(input.title).slice(0, 200);
  if (!buyer) e.buyer = 'Who is the customer?'; if (!title) e.title = 'What is the contract for?';
  const start = s(input.start), end = s(input.end), wonOn = s(input.wonOn) || start;
  if (!start || isNaN(Date.parse(start))) e.start = 'Start date'; if (!end || isNaN(Date.parse(end))) e.end = 'End date';
  else if (start && d(end) < d(start)) e.end = 'The end date is before the start';
  const total = num(input.totalValue), annual = num(input.annualValue);
  if (total == null && annual == null) e.value = 'Enter the total or annual value';
  if (input.how && !HOW[input.how]) e.how = 'Choose how it was won';
  if (Object.keys(e).length) return { errors: e };
  const years = Math.max(Math.round((d(end) - d(start) + DAY) / (365.25 * DAY) * 12) / 12, 1 / 12);   // whole months
  const requires = [...new Set([].concat(input.requires || []).filter(isRequirementKey))].slice(0, 30);
  const other = [].concat(input.otherRequirements || []).map(x => s(x).slice(0, 120)).filter(Boolean).slice(0, 20);
  return { contract: {
    id: id || input.id || `c-${Math.random().toString(36).slice(2, 10)}`, buyer, title, how: input.how || 'tender', source: input.source === 'tender' ? 'tender' : 'manual',
    start, end, wonOn, totalValue: total ?? Math.round(annual * years), annualValue: annual ?? Math.round(total / years),
    requires, otherRequirements: other, sector: s(input.sector).slice(0, 80) || null, reference: s(input.reference).slice(0, 80) || null,
    evidenceFile: input.evidenceFile || null, tenderId: input.tenderId || null, addedAt: d(now).toISOString(),
  } };
}
const num = v => { if (v === '' || v == null) return null; const n = +String(v).replace(/[£,\s]/g, ''); return Number.isFinite(n) && n >= 0 && n < 1e11 ? n : null; };

// A Tender v2 tender marked won becomes a contract. Requirements come from its matrix: every requirement the bid
// answered from a record of a known type counts, so the evidence gets credit for the win.
export function fromTender(t = {}, { now = new Date(), recordKey = r => r } = {}) {
  const keys = new Set();
  for (const m of t.matrix || []) {
    for (const k of (m.requirementKeys || [])) keys.add(k);
    for (const l of m.match?.links || []) { const k = recordKey(l); if (k && isRequirementKey(k)) keys.add(k); }
  }
  for (const r of suggestRequirements((t.matrix || []).map(m => m.text).join('. '))) keys.add(r.key);
  return normaliseContract({ buyer: t.buyer, title: t.title, start: t.contractStart || t.outcome?.at || d(now).toISOString().slice(0, 10), end: t.contractEnd || new Date(+d(t.contractStart || now) + 3 * 365.25 * DAY).toISOString().slice(0, 10),
    totalValue: t.outcome?.value ?? t.value, how: 'tender', source: 'tender', requires: [...keys], tenderId: t.id, wonOn: t.outcome?.at }, { now, id: `t-${t.id}` });
}

// What Won work shows: the year's total, where the work came from, and which evidence won what.
export function wonSummary(contracts = [], { now = new Date(), from = null } = {}) {
  const since = from ? d(from) : new Date(Date.UTC(d(now).getUTCFullYear(), 0, 1));
  const live = contracts.filter(c => !c.archived);
  const thisYear = live.filter(c => d(c.wonOn || c.start) >= since && d(c.wonOn || c.start) <= d(now));
  const by = new Map();
  for (const c of live) for (const k of c.requires || []) { const x = by.get(k) || { key: k, label: requirementLabel(k), contracts: 0, totalValue: 0, annualValue: 0 }; x.contracts++; x.totalValue += c.totalValue; x.annualValue += c.annualValue; by.set(k, x); }
  const ending = live.filter(c => d(c.end) >= d(now) && d(c.end) <= new Date(+d(now) + 365 * DAY)).sort((a, b) => d(a.end) - d(b.end));
  return {
    thisYear: { count: thisYear.length, totalValue: sum(thisYear.map(c => c.totalValue)), viaIMS: thisYear.filter(c => c.source === 'tender').length, added: thisYear.filter(c => c.source === 'manual').length },
    live: { count: live.filter(c => d(c.end) >= d(now)).length, annualValue: sum(live.filter(c => d(c.end) >= d(now) && d(c.start) <= d(now)).map(c => c.annualValue)) },
    wonIt: [...by.values()].sort((a, b) => b.totalValue - a.totalValue),
    renewals: ending.map(c => ({ id: c.id, buyer: c.buyer, title: c.title, end: c.end, annualValue: c.annualValue, daysLeft: Math.ceil((d(c.end) - d(now)) / DAY) })),
    noRequirements: live.filter(c => !(c.requires || []).length && !(c.otherRequirements || []).length).map(c => c.id),
  };
}
const sum = a => a.reduce((s, x) => s + (+x || 0), 0);

// For Business value: contracts in the shape value.js expects (source 'growth' when won through iMS OS)
export const toValueContracts = contracts => contracts.filter(c => !c.archived).map(c => ({ id: c.id, buyer: c.buyer, title: c.title, annualValue: c.annualValue, start: c.start, end: c.end, requires: c.requires || [], source: c.source === 'tender' ? 'growth' : 'manual' }));
