// Match an opportunity to one organisation. Score 0–100 with plain reasons: what they hold (✓), what's missing or
// expired (✗), and why it's relevant. A missing mandatory item caps the score, so "close the gap" is never hidden.
import { extractRequirements } from './requirements.js';
import { TYPE } from '../trust/documents.js';

// profile: { cpv: ['45','50532'], keywords: ['lifting','crane'], regions: ['UKG'], minValue, maxValue, excludeBuyers: [] }
export function relevance(o, profile = {}) {
  const why = []; let s = 0;
  // Portals the organisation chose in its Growth profile (none chosen = all UK portals and the inbox)
  if (profile.sources?.length && o.source && o.source !== 'inbox' && !profile.sources.includes(String(o.source).split(':')[0])) return { score: 0, why: ['Portal not in your profile'] };
  const cpvHit = (profile.cpv || []).find(p => o.cpv.some(c => c.startsWith(String(p))));
  if (cpvHit) { s += 40; why.push(`Category ${cpvHit}`); }
  const text = `${o.title} ${o.description}`.toLowerCase(); const kws = (profile.keywords || []).filter(k => text.includes(String(k).toLowerCase()));
  if (kws.length) { s += Math.min(35, 15 + kws.length * 10); why.push(`Mentions ${kws.slice(0, 3).join(', ')}`); }
  const reg = (profile.regions || []).find(r => o.regions.some(x => x.startsWith(r)) || String(o.buyer.region || '').toUpperCase().startsWith(r));
  if (reg) { s += 15; why.push(`In your region (${reg})`); } else if (!o.regions.length) s += 5;
  const v = o.value?.amount; if (v != null) { if ((profile.minValue == null || v >= profile.minValue) && (profile.maxValue == null || v <= profile.maxValue)) { s += 10; why.push('Right size for you'); } else s -= 10; }
  if ((profile.excludeBuyers || []).includes(o.buyer.name)) s = 0;
  return { score: Math.max(0, Math.min(100, s)), why };
}
const fmt = v => (v >= 1e6 ? `£${+(v / 1e6).toFixed(1)}m` : `£${Math.round(v / 1e3)}k`);

// evidence: from toEvidence(); requirements: from the notice (rules, then ALICE)
export function readinessFor(requirements, evidence = {}) {
  const ok = [], gaps = [], warn = [];
  for (const r of requirements) {
    const e = evidence[r.key];
    if (!e) { gaps.push({ ...r, reason: `No ${r.label} on file` }); continue; }
    if (e.status === 'expired' || e.status === 'review-due') { gaps.push({ ...r, reason: `${r.label} ${e.status === 'expired' ? 'expired' : 'needs review'}` }); continue; }
    if (r.minAmount && e.amount && e.amount < r.minAmount) { gaps.push({ ...r, reason: `${r.label}: ${fmt(e.amount)} held, ${fmt(r.minAmount)} asked` }); continue; }
    if (r.minAmount && !e.amount) { warn.push({ ...r, reason: `Add the cover level to confirm ${fmt(r.minAmount)}` }); ok.push(r); continue; }
    if (e.status === 'expiring') warn.push({ ...r, reason: `${r.label} expires ${e.validTo}: renew before submitting` });
    ok.push(r);
  }
  const mandatoryGaps = gaps.filter(g => g.mandatory);
  const pct = requirements.length ? ok.length / requirements.length : 1;
  return { ok, gaps, warn, mandatoryGaps, pct };
}

export function match(o, org, now = new Date()) {
  const reqs = o.requirements || extractRequirements(o.text || `${o.title} ${o.description}`);
  const rel = relevance(o, org.profile);
  const ready = readinessFor(reqs, org.evidence);
  let score = Math.round(rel.score * 0.55 + ready.pct * 100 * 0.45);
  if (ready.mandatoryGaps.length) score = Math.min(score, 60);
  const closesInDays = o.deadline ? Math.ceil((new Date(o.deadline) - now) / 864e5) : null;
  if (closesInDays != null && closesInDays < 0) score = 0;
  const action = closesInDays != null && closesInDays < 0 ? 'closed' : o.stage === 'pipeline' ? 'prepare' : o.stage === 'award' ? 'track' : ready.mandatoryGaps.length ? 'close-gap' : 'bid';
  return {
    oppId: o.id, orgId: org.id, score, action, closesInDays,
    reasons: { relevant: rel.why, have: ready.ok.map(r => r.label), gaps: ready.gaps.map(g => ({ key: g.key, label: g.label, reason: g.reason, mandatory: !!g.mandatory, canUpload: !!TYPE[g.key] })), warnings: ready.warn.map(w => w.reason) },
    requirements: reqs,
  };
}
// Award notices -> re-tender watch: contracts ending in the next `months`, in this org's field
export function renewals(opps, org, now = new Date(), months = 12) {
  const until = new Date(now); until.setUTCMonth(until.getUTCMonth() + months);
  return opps.filter(o => o.stage === 'award' && o.award?.endDate && new Date(o.award.endDate) > now && new Date(o.award.endDate) <= until && relevance(o, org.profile).score >= 40)
    .map(o => ({ oppId: o.id, buyer: o.buyer.name, title: o.title, incumbent: o.award.suppliers.join(', ') || 'Unknown', value: o.award.value, endsOn: o.award.endDate }))
    .sort((a, b) => a.endsOn.localeCompare(b.endsOn));
}
// Morning digest: new matches above the org's threshold, best first
export function digest(matches, opps, { threshold = 60, max = 10 } = {}) {
  const byId = new Map(opps.map(o => [o.id, o]));
  return matches.filter(m => m.score >= threshold && ['bid', 'close-gap', 'prepare'].includes(m.action)).sort((a, b) => b.score - a.score).slice(0, max)
    .map(m => ({ ...m, title: byId.get(m.oppId)?.title, buyer: byId.get(m.oppId)?.buyer.name, value: byId.get(m.oppId)?.value?.amount ?? null, deadline: byId.get(m.oppId)?.deadline }));
}
