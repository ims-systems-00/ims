// Activity log: one tamper-evident audit trail of everything anyone (or ALICE, or the system) does in iMS OS.
// Pure ES module, no dependencies; shared by the server (writing and verifying) and the browser (showing, filtering).
import { sha256 } from './documents.js';

export const MODULES = {
  dashboard: { label: 'Live Dashboard', colour: '#2b59c3' }, organisation: { label: 'Organisation', colour: '#4a5578' }, partnership: { label: 'Partnership', colour: '#6b4fd8' },
  documents: { label: 'Documents', colour: '#2563eb' }, compliance: { label: 'Compliance', colour: '#7c3aed' }, tender: { label: 'Tender', colour: '#4f39f6' },
  inventory: { label: 'Inventory', colour: '#0f766e' }, training: { label: 'Training', colour: '#b45309' }, risks: { label: 'Risks', colour: '#c2410c' },
  incidents: { label: 'Incidents', colour: '#be123c' }, audits: { label: 'Audits', colour: '#1d4ed8' }, reviews: { label: 'Reviews', colour: '#0369a1' },
  ofi: { label: 'OFI', colour: '#15803d' }, suppliers: { label: 'Suppliers', colour: '#9333ea' }, tasks: { label: 'Tasks', colour: '#0e7490' },
  calendar: { label: 'Calendar', colour: '#475569' }, users: { label: 'Users & access', colour: '#334155' }, system: { label: 'System', colour: '#64748b' },
};
export const ACTIONS = {
  created: 'created', raised: 'raised', updated: 'updated', deleted: 'deleted', restored: 'restored', completed: 'completed', recorded: 'recorded',
  scheduled: 'scheduled', booked: 'booked', assigned: 'assigned', accepted: 'accepted', approved: 'approved', rejected: 'rejected', signed: 'signed',
  published: 'published', uploaded: 'uploaded', downloaded: 'downloaded', exported: 'exported', evaluated: 'evaluated', escalated: 'escalated',
  resolved: 'resolved', investigated: 'started an investigation into', commented: 'commented on', verified: 'verified', snoozed: 'snoozed',
  signed_in: 'signed in', signed_out: 'signed out', settings: 'changed settings for', permission: 'changed access for', evaluated_clause: 're-checked',
};

// "Nuraz Zamal recorded Visual check (Pass) on NE-0401 CO2 extinguisher"
export function describe(e) {
  const who = e.actor?.name || (e.source === 'system' ? 'iMS OS' : e.source === 'alice' ? 'ALICE' : 'Someone');
  const verb = ACTIONS[e.action] || e.action;
  if (e.action === 'signed_in' || e.action === 'signed_out') return `${who} ${verb}`;
  const rec = [e.record?.ref, e.record?.title].filter(Boolean).join(' ');
  const what = e.detail ? `${e.detail}${rec ? ' on ' + rec : ''}` : rec || MODULES[e.module]?.label || '';
  return `${who} ${verb} ${what}`.replace(/\s+/g, ' ').trim();
}

// ---------- tamper-evident chain (per organisation) ----------
const body = e => JSON.stringify({ id: e.id, seq: e.seq, at: e.at, actor: e.actor ? { id: e.actor.id, name: e.actor.name } : null, source: e.source, module: e.module, action: e.action,
  record: e.record || null, detail: e.detail || null, changes: e.changes || [], prevHash: e.prevHash ?? null });
export function chain(prev, e) {
  const seq = (prev?.seq || 0) + 1; const x = { ...e, seq, prevHash: prev ? prev.hash : null };
  return { ...x, hash: sha256(body(x)) };
}
export function verifyLog(events = []) {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i], p = sorted[i - 1];
    if (e.seq !== (p ? p.seq + 1 : sorted[0].seq)) return { ok: false, at: e.seq, reason: 'A record is missing from the sequence' };
    if (p && e.prevHash !== p.hash) return { ok: false, at: e.seq, reason: 'The link to the previous record is broken' };
    if (sha256(body(e)) !== e.hash) return { ok: false, at: e.seq, reason: 'This record was changed after it was written' };
  }
  return { ok: true, count: sorted.length, first: sorted[0]?.seq, last: sorted[sorted.length - 1]?.seq };
}

// ---------- filtering, grouping, summary ----------
export function filterEvents(events = [], { module, actor, action, q, from, to } = {}) {
  const needle = (q || '').toLowerCase().trim();
  return events.filter(e => (!module || e.module === module) && (!actor || e.actor?.id === actor || (actor === 'system' && !e.actor)) && (!action || e.action === action)
    && (!from || e.at >= from) && (!to || e.at <= to)
    && (!needle || [describe(e), e.record?.ref, e.record?.title, ...(e.changes || []).flatMap(c => [c.field, c.from, c.to])].join(' ').toLowerCase().includes(needle)));
}
export function groupByDay(events = [], now = new Date()) {
  const day = d => new Date(d).toISOString().slice(0, 10); const today = day(now), yest = day(new Date(now.getTime() - 864e5));
  const groups = []; for (const e of [...events].sort((a, b) => (a.at < b.at ? 1 : -1))) { const k = day(e.at); let g = groups[groups.length - 1]; if (!g || g.key !== k) groups.push(g = { key: k, label: k === today ? 'Today' : k === yest ? 'Yesterday' : new Date(k).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), items: [] }); g.items.push(e); }
  return groups;
}
export function summary(events = [], now = new Date()) {
  const today = now.toISOString().slice(0, 10); const t = events.filter(e => e.at.slice(0, 10) === today);
  return { today: t.length, people: new Set(t.filter(e => e.actor).map(e => e.actor.id)).size, records: new Set(t.filter(e => e.record?.id).map(e => e.module + ':' + e.record.id)).size,
    automated: t.filter(e => e.source === 'system' || e.source === 'alice').length, byModule: Object.entries(t.reduce((m, e) => (m[e.module] = (m[e.module] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]) };
}
// Same record saved twice within 30 s: shown as a warning in the log (found: MOT recorded 3 times on 4 Dec)
export function duplicates(events = [], windowMs = 30000) {
  const out = new Set(); const s = [...events].sort((a, b) => (a.at < b.at ? -1 : 1));
  for (let i = 1; i < s.length; i++) for (let j = i - 1; j >= 0 && new Date(s[i].at) - new Date(s[j].at) <= windowMs; j--)
    if (s[i].record?.id && s[i].record.id === s[j].record?.id && s[i].action === s[j].action && s[i].detail === s[j].detail && s[i].actor?.id === s[j].actor?.id) out.add(s[i].id);
  return out;
}
export function toCsv(events = []) {
  const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['Time (UTC)', 'Who', 'Source', 'Module', 'Action', 'Record', 'What happened', 'Changes', 'Sequence', 'Hash']];
  for (const e of events) rows.push([e.at, e.actor?.name || '', e.source, MODULES[e.module]?.label || e.module, e.action, [e.record?.ref, e.record?.title].filter(Boolean).join(' '), describe(e),
    (e.changes || []).map(c => `${c.field}: ${c.from ?? '—'} → ${c.to ?? '—'}`).join('; '), e.seq, e.hash]);
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}

// ---------- backfill: turn the history each module already keeps into log entries (shapes seen in the live API) ----------
// users: { id -> name }, emails: { email -> {id,name} }
export function fromModuleHistory({ module, record, users = {}, emails = {} }) {
  const who = by => { if (!by) return null; if (users[by]) return { id: by, name: users[by] }; if (emails[by]) return emails[by]; return { id: by, name: /@/.test(by) ? by.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : by }; };
  const rec = { type: module, id: record.id, ref: record.reference || record.tag || null, title: record.title || record.name || null };
  const list = record.activity || record.history || record.trail || record.hist || [];
  return list.map((h, i) => {
    const at = h.at || h.t; const actor = who(h.actorId || h.by); const text = h.message || h.what || '';
    const action = h.type === 'raised' ? 'raised' : h.type === 'owner_assigned' ? 'assigned' : /^Booked/.test(text) ? 'booked' : /Evaluation recorded/.test(text) ? 'evaluated' : /: (Pass|Fail)/.test(text) ? 'recorded'
      : /quarantin/i.test(text) ? 'updated' : /Approved/.test(text) ? 'approved' : /seed|Commissioned|added/i.test(text) ? 'created' : 'updated';
    return { id: `${module}:${record.id}:${i}`, at: new Date(String(at).length === 16 ? at + ':00Z' : at).toISOString(), actor: /seed/i.test(h.by || '') ? null : actor, source: /seed/i.test(h.by || '') ? 'system' : 'web',
      module, action, record: rec, detail: text, changes: [], backfilled: true };
  });
}
