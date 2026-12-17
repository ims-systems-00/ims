// Saved searches and alerts. A saved search belongs to one user in one organisation:
//   { id, orgId, userId, name, cpv: ['45', '50532'], regions: ['UKG', 'UKM', 'IE'], keywords: ['lifting'], excludeKeywords: [],
//     valueMin, valueMax, sources: ['fts','pcs'], stages: ['pipeline','tender'], buyers: [], minDaysLeft: 7,
//     frequency: 'instant' | 'daily', active: true }
// Run on every insert or update from the pipeline. Alerts are idempotent: one per search, notice and kind of change.
const lc = s => String(s || '').toLowerCase();
// The Growth profile in the live app lists regions by name; matching works on ITL/NUTS code prefixes.
export const REGION_CODES = { 'North East': 'UKC', 'North West': 'UKD', 'Yorkshire and the Humber': 'UKE', 'East Midlands': 'UKF', 'West Midlands': 'UKG', 'East of England': 'UKH',
  London: 'UKI', 'South East': 'UKJ', 'South West': 'UKK', Wales: 'UKL', Scotland: 'UKM', 'Northern Ireland': 'UKN', Ireland: 'IE', 'European Union': 'EU', 'United States': 'US' };
export const regionCodes = names => [...new Set((names || []).map(n => REGION_CODES[n] || String(n).toUpperCase()))];
const ALERTABLE = { new: 'New notice', 'stage:tender': 'Now open for bids', deadline: 'Deadline changed', cancelled: 'Cancelled', award: 'Awarded', value: 'Value changed' };

export function validateSearch(s = {}) {
  const errors = [];
  const arr = k => (s[k] == null ? [] : Array.isArray(s[k]) ? s[k].map(String).map(x => x.trim()).filter(Boolean) : null);
  const out = { name: String(s.name || '').trim().slice(0, 80) || 'Saved search' };
  for (const k of ['cpv', 'regions', 'keywords', 'excludeKeywords', 'sources', 'stages', 'buyers']) { const v = arr(k); if (v === null) errors.push(`${k} must be a list`); else out[k] = v.slice(0, 50); }
  if (out.cpv?.some(c => !/^\d{2,8}$/.test(c))) errors.push('cpv codes are 2 to 8 digits');
  if (out.stages?.some(x => !['pipeline', 'tender', 'award'].includes(x))) errors.push('stages are pipeline, tender or award');
  for (const k of ['valueMin', 'valueMax', 'minDaysLeft']) if (s[k] != null && s[k] !== '') { const n = +s[k]; if (Number.isNaN(n) || n < 0) errors.push(`${k} must be a positive number`); else out[k] = n; }
  if (out.valueMin != null && out.valueMax != null && out.valueMin > out.valueMax) errors.push('valueMin is above valueMax');
  out.frequency = s.frequency === 'daily' ? 'daily' : 'instant';
  out.active = s.active !== false;
  if (!out.cpv.length && !out.keywords.length && !out.buyers.length) errors.push('add at least one CPV code, keyword or buyer');
  return { ok: !errors.length, errors, search: out };
}

// Does a notice meet a saved search? Returns { hit, why[] } with plain reasons for the alert.
export function matchSaved(s, o, now = new Date()) {
  if (!s?.active) return { hit: false, why: [] };
  const why = [];
  if (s.sources?.length && !s.sources.includes(String(o.source).split(':')[0])) return { hit: false, why };
  const stages = s.stages?.length ? s.stages : ['pipeline', 'tender'];
  if (!stages.includes(o.stage)) return { hit: false, why };
  const text = lc(`${o.title} ${o.description} ${o.buyer?.name}`);
  if ((s.excludeKeywords || []).some(k => text.includes(lc(k)))) return { hit: false, why };
  if ((s.buyers || []).some(b => lc(o.buyer?.name).includes(lc(b)))) why.push(`Buyer: ${o.buyer.name}`);
  const cpv = (s.cpv || []).find(p => (o.cpv || []).some(c => String(c).startsWith(p)));
  if (cpv) why.push(`Category ${cpv}`);
  const kws = (s.keywords || []).filter(k => text.includes(lc(k)));
  if (kws.length) why.push(`Mentions ${kws.slice(0, 3).join(', ')}`);
  if (!why.length) return { hit: false, why };
  if (s.regions?.length) {
    const regs = [...(o.regions || []), o.buyer?.region].filter(Boolean).map(r => String(r).toUpperCase());
    const r = s.regions.find(x => regs.some(y => y.startsWith(String(x).toUpperCase())));
    if (!r) return { hit: false, why: [] }; why.push(`Region ${r}`);
  }
  const v = o.value?.amount;
  if (v != null && ((s.valueMin != null && v < s.valueMin) || (s.valueMax != null && v > s.valueMax))) return { hit: false, why: [] };
  if (o.stage === 'tender' && o.deadline) {
    const days = Math.ceil((new Date(o.deadline) - now) / 864e5);
    if (days < 0 || (s.minDaysLeft != null && days < s.minDaysLeft)) return { hit: false, why: [] };
  }
  return { hit: true, why };
}

// One record changed: which alerts to raise. changes come from mergeOpportunity().
export function alertsFor(searches, record, changes, now = new Date()) {
  const kinds = changes.filter(c => ALERTABLE[c]); if (!kinds.length) return [];
  const out = [];
  for (const s of searches) {
    // An award or cancellation is worth telling someone who was watching it, even though awards are not in their stages
    const probe = ['cancelled', 'award'].some(k => kinds.includes(k)) ? { ...s, stages: [...new Set([...(s.stages?.length ? s.stages : ['pipeline', 'tender']), 'award', 'cancelled'])] } : s;
    const m = matchSaved(probe, record, now); if (!m.hit) continue;
    for (const kind of kinds) {
      if (kind === 'award' && !(s.stages || []).includes('award') && !changes.includes('stage:award')) continue;
      out.push({ key: `${s.id}:${record.id}:${kind}:${kind === 'deadline' ? record.deadline : ''}`, searchId: s.id, orgId: s.orgId, userId: s.userId, frequency: s.frequency || 'instant',
        oppId: record.id, kind, headline: `${ALERTABLE[kind]}: ${record.title}`, buyer: record.buyer?.name, deadline: record.deadline || null, source: record.sourceName, why: m.why, at: now.toISOString() });
    }
  }
  return out;
}
