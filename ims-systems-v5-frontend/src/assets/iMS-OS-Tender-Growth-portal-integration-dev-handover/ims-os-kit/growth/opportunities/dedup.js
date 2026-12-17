// Cross-portal deduplication and lifecycle upsert.
// 1. Same ocid → same procurement (Sell2Wales dual-publishes Procurement Act notices with the Find a Tender ocid).
// 2. No ocid match → SHA-256 of normalised buyer | normalised title | deadline date (the guide's fallback key).
//    Only used when there is a deadline: two notices from one buyer with one title and no deadline are often
//    different procurements (yearly PINs), so they are never merged on name alone.
// 3. Cross-links: a release whose own links point to another portal's notice (Find a Tender records point to
//    Public Contracts Scotland) carries that ocid in `relatedOcids`. Related processes are never used.
// The first portal to report a procurement keeps the record id (so matches and bids keep pointing at it); later
// portals are added to `alsoOn` and only fill gaps, except that the stage only moves forward.
import { createHash } from 'node:crypto';

const STOP = /\b(the|of|for|and|ltd|limited|plc|council|borough|city|county|district|metropolitan|nhs|trust|foundation)\b/g;
export const normName = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ').replace(STOP, ' ').replace(/\s+/g, ' ').trim();
export const normTitle = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
  .replace(/\b(lot|lots)\s*\d+\b/g, m => m.replace(/\s+/g, '')).replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
export const deadlineDate = d => { if (!d) return ''; const t = Date.parse(d); return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10); };

export function dedupHash(o) {
  const day = deadlineDate(o?.deadline); if (!day) return null;
  const b = normName(o?.buyer?.name), t = normTitle(o?.title); if (!b || !t) return null;
  return createHash('sha256').update(`${b}|${t}|${day}`).digest('hex');
}

// ocids in a notice's own links (e.g. a Find a Tender record whose canonical link is the Scottish notice). Never the
// free text: descriptions mention earlier contracts and parent frameworks, which are different procurements.
export function relatedOcids(o) {
  const hay = [o?.url, ...(o?.documents || []).map(d => d.url)].filter(Boolean).join(' ');
  return [...new Set([...(o?.relatedOcids || []), ...(hay.match(/ocds-[a-z0-9]{6}-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?/g) || [])].filter(x => x !== o?.ocid))];
}

// planning < tender < award < contract. 'cancelled' and 'other' are terminal / side states.
export const STAGE_ORDER = { pipeline: 0, tender: 1, award: 2, contract: 3 };
export const SOURCE_PRIORITY = ['fts', 'pcs', 's2w', 'cf', 'ted', 'sam', 'agg'];
const prio = s => { const i = SOURCE_PRIORITY.indexOf(String(s).split(':')[0]); return i < 0 ? 99 : i; };
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length);
const FIELDS = ['title', 'description', 'value', 'valueMin', 'valueMax', 'deadline', 'published', 'futureNoticeDate', 'category', 'award', 'status'];

// Pure merge: returns { record, changes } where changes lists what an alert might care about.
export function mergeOpportunity(existing, incoming, now = new Date()) {
  if (!existing) {
    const rec = { ...incoming, dedupHash: incoming.dedupHash ?? dedupHash(incoming), alsoOn: [{ source: incoming.source, id: incoming.id, url: incoming.url, releaseId: incoming.releaseId || null, seenAt: now.toISOString() }],
      stageHistory: [{ stage: incoming.stage, at: incoming.releaseDate || now.toISOString(), source: incoming.source }] };
    return { record: rec, changes: ['new'] };
  }
  const rec = structuredClone(existing); const changes = [];
  const sameSource = existing.source === incoming.source;
  const newer = String(incoming.releaseDate || '') >= String(existing.releaseDate || '');
  const preferIncoming = sameSource ? newer : prio(incoming.source) < prio(existing.source) && newer;
  // Lifecycle: stage moves forward (or to cancelled), never back
  const from = existing.stage, to = incoming.stage;
  if (to === 'cancelled' && from !== 'cancelled' && newer) { rec.stage = 'cancelled'; changes.push('cancelled'); }
  else if (from !== 'cancelled' && (STAGE_ORDER[to] ?? -1) > (STAGE_ORDER[from] ?? -1)) { rec.stage = to; changes.push(`stage:${to}`); }
  if (rec.stage !== from) rec.stageHistory = [...(existing.stageHistory || []), { stage: rec.stage, at: incoming.releaseDate || now.toISOString(), source: incoming.source }];
  for (const f of FIELDS) {
    const a = existing[f], b = incoming[f]; if (empty(b)) continue;
    // A cross-posted copy often carries a stub ("To register your interest … visit Public Contracts Scotland"):
    // from another portal, text only replaces text that is not much longer than it.
    if (!sameSource && ['title', 'description'].includes(f) && !empty(a) && String(b).length < String(a).length * 0.8) continue;
    if (empty(a) || (preferIncoming && JSON.stringify(a) !== JSON.stringify(b))) {
      rec[f] = b;
      if (!empty(a) && f === 'deadline' && deadlineDate(a) !== deadlineDate(b)) changes.push('deadline');
      if (!empty(a) && f === 'value' && a?.amount !== b?.amount) changes.push('value');
      if (empty(a) && f === 'award') changes.push('award');
    }
  }
  for (const k of ['cpv', 'regions', 'naics', 'psc']) if (incoming[k]?.length) rec[k] = [...new Set([...(existing[k] || []), ...incoming[k]])];
  if (incoming.documents?.length) { const urls = new Set((existing.documents || []).map(d => d.url)); rec.documents = [...(existing.documents || []), ...incoming.documents.filter(d => !urls.has(d.url))]; }
  if (empty(existing.ocid) && incoming.ocid) rec.ocid = incoming.ocid;
  if (preferIncoming || sameSource) { rec.releaseDate = incoming.releaseDate || existing.releaseDate; rec.releaseId = incoming.releaseId || existing.releaseId; }
  if (incoming.text && (sameSource ? preferIncoming : String(incoming.text).length >= String(existing.text || '').length) ) rec.text = incoming.text;
  const also = rec.alsoOn || [];
  const at = also.findIndex(x => x.id === incoming.id);
  const entry = { source: incoming.source, id: incoming.id, url: incoming.url, releaseId: incoming.releaseId || null, seenAt: now.toISOString() };
  if (at >= 0) also[at] = { ...also[at], ...entry }; else { also.push(entry); changes.push(`also:${incoming.source}`); }
  rec.alsoOn = also;
  rec.dedupHash = dedupHash(rec) || existing.dedupHash || null;
  rec.relatedOcids = [...new Set([...(existing.relatedOcids || []), ...(incoming.relatedOcids || [])])];
  return { record: rec, changes };
}

// Find the record an incoming notice belongs to. `find(query)` is the collection's findOne.
export async function findExisting(find, o) {
  if (o.ocid) { const r = await find({ ocid: o.ocid }); if (r) return { record: r, by: 'ocid' }; }
  for (const x of o.relatedOcids || []) { const r = await find({ ocid: x }); if (r) return { record: r, by: 'link' }; }
  const r0 = await find({ id: o.id }); if (r0) return { record: r0, by: 'id' };
  const h = o.dedupHash ?? dedupHash(o); if (h) { const r = await find({ dedupHash: h }); if (r) return { record: r, by: 'hash' }; }
  return null;
}
