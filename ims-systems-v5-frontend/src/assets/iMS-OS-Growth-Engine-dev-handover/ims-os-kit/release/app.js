// iMS OS working reference build: every module the fixes touch, wired the way production should be.
// Every action goes through runAction (fixes/confirm.js): confirm when it matters -> save -> panel closes ->
// confirmation -> go to the analytics that moved and highlight them. Every write lands in the Activity Log.
// Data is a faithful copy of the Blue Manufacturing demo organisation as read from app.ims-os.com on 4 Dec 2026.
import { runAction, plan, parseChanged, RAISE_CSS, RAISE_ICON, animateRaise } from '../fixes/confirm.js';
import { applyHighlights, toggle, selectGroup, defaultSessionStart } from '../fixes/ui.js';
import { chain, verifyLog, MODULES } from '../fixes/activity.js';
import '../components/ims-activity-log.js';
import { DemoProvider } from '../tender/provider.js';
import '../tender/ims-tender.js';

// ---------- time ----------
const NOW = new Date('2026-12-04T13:00:00Z'), START = Date.now();
const clock = () => new Date(+NOW + (Date.now() - START));
const iso = d => new Date(d).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(+new Date(d) + n * 864e5);
const addMonths = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
const daysTo = d => Math.round((new Date(iso(d)) - new Date(iso(NOW))) / 864e5);
const fmt = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
const fmtDT = d => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = ms => new Promise(r => setTimeout(r, ms));
const uid = p => p + Math.random().toString(36).slice(2, 9);

// ---------- data ----------
const users = [
  { id: 'u1', name: 'Nuraz Zamal', role: 'Managing Director' }, { id: 'u2', name: 'Zain Mirza', role: 'Quality Manager' }, { id: 'u3', name: 'Zakary Ali', role: 'H&S Lead' },
  { id: 'u4', name: 'Litong Chen', role: 'IT Manager' }, { id: 'u5', name: 'Tahmina Begum', role: 'Paint Shop Operator' }, { id: 'u6', name: 'Chris Dyer', role: 'Forklift Driver' },
  { id: 'u7', name: 'Dan Brooks', role: 'CNC Machinist' }, { id: 'u8', name: 'Sara Ahmed', role: 'Goods-in Supervisor' }];
const me = users[0]; const U = id => users.find(u => u.id === id)?.name || 'Former user';
const S = {
  risks: [
    { id: 'r31', ref: 'RK-0031', title: 'Cyber attack takes production systems offline', owner: 'u4', l: 3, c: 4, status: 'Open', review: '2027-02-01', asset: null },
    { id: 'r32', ref: 'RK-0032', title: 'Fire in the paint store', owner: 'u3', l: 2, c: 4, status: 'Open', review: '2027-01-15', asset: 'a4' },
    { id: 'r33', ref: 'RK-0033', title: 'Forklift collision in goods-in', owner: 'u8', l: 3, c: 3, status: 'Open', review: '2026-11-20', asset: 'a5' },
    { id: 'r34', ref: 'RK-0034', title: 'Castings supplier becomes insolvent', owner: 'u2', l: 2, c: 3, status: 'Open', review: '2027-03-01', asset: null },
    { id: 'r35', ref: 'RK-0035', title: 'ISO 9001 certificate suspended after audit', owner: 'u2', l: 1, c: 4, status: 'Open', review: '2027-04-10', asset: null },
    { id: 'r36', ref: 'RK-0036', title: 'Manual handling injuries in despatch', owner: 'u3', l: 3, c: 2, status: 'Open', review: '2027-01-30', asset: null },
    { id: 'r30', ref: 'RK-0030', title: 'Legionella in the wash-down area', owner: 'u3', l: 1, c: 3, status: 'Closed', review: null, asset: null }],
  incidents: [
    { id: 'i18', ref: 'INC-0018', title: 'Overhead crane jib collapse in bay 2', when: '2024-11-14T10:20:00Z', priority: 'P1', status: 'Open', location: 'Bay 2' },
    { id: 'i22', ref: 'INC-0022', title: 'Near miss: pallet fell from racking', when: '2026-11-21T08:05:00Z', priority: 'P2', status: 'Investigating', location: 'Warehouse aisle 4', investigator: 'u3' },
    { id: 'i23', ref: 'INC-0023', title: 'Slip on oil spill by CNC 3', when: '2026-11-28T14:40:00Z', priority: 'P3', status: 'Open', location: 'Machine shop' },
    { id: 'i24', ref: 'INC-0024', title: 'Minor cut from swarf', when: '2026-12-02T11:15:00Z', priority: 'P4', status: 'Open', location: 'Machine shop' },
    { id: 'i21', ref: 'INC-0021', title: 'Fire alarm activation (burnt toast)', when: '2026-11-03T12:30:00Z', priority: 'P4', status: 'Closed', location: 'Canteen' }],
  assets: [
    { id: 'a1', tag: 'NE-0201', name: 'CNC machining centre', checks: [{ name: 'Guarding inspection', every: 30, last: '2026-01-27' }, { name: 'Planned maintenance', every: 90, last: '2026-12-04' }] },
    { id: 'a2', tag: 'NE-0301', name: 'Torque wrench 40–200 Nm', checks: [{ name: 'Calibration', every: 365, last: '2025-12-08' }] },
    { id: 'a3', tag: 'NE-0302', name: 'Pressure gauge 0–16 bar', quarantined: true, checks: [{ name: 'Calibration', every: 365, last: '2025-11-02' }] },
    { id: 'a4', tag: 'NE-0401', name: 'CO2 extinguisher, paint store', checks: [{ name: 'Visual check', every: 30, last: '2026-10-30' }, { name: 'Annual service', every: 365, last: '2026-03-12' }] },
    { id: 'a5', tag: 'NE-0601', name: 'Forklift FLT-2', checks: [{ name: 'Thorough examination (LOLER)', every: 182, last: '2026-06-20' }, { name: 'MOT', every: 365, last: '2026-12-04' }] },
    { id: 'a6', tag: 'NE-0702', name: 'Spray booth extraction (LEV)', checks: [{ name: 'LEV test', every: 425, last: '2025-12-20' }] }],
  courses: [{ id: 'c1', name: 'RPE face-fit test', months: 24 }, { id: 'c2', name: 'Forklift refresher', months: 36 }, { id: 'c3', name: 'Fire marshal', months: 36 }, { id: 'c4', name: 'First aid at work', months: 36 }, { id: 'c5', name: 'Manual handling', months: 24 }],
  req: { u3: ['c3', 'c4', 'c5'], u5: ['c1', 'c5'], u6: ['c2', 'c5'], u7: ['c5', 'c4'], u8: ['c2', 'c3', 'c5'], u2: ['c3'] },
  records: { u3: { c3: '2025-02-10', c4: '2024-06-01', c5: '2025-09-01' }, u5: { c1: '2024-10-26', c5: '2025-01-20' }, u6: { c2: '2023-11-30', c5: '2024-12-15' },
    u7: { c5: '2023-05-11', c4: '2025-03-03' }, u8: { c2: '2024-02-01', c3: '2025-06-01', c5: '2025-03-01' }, u2: { c3: '2024-12-20' } },
  sessions: [],
  audits: [{ id: 'au33', ref: 'AUD-33', title: 'ISO 9001 internal audit', type: 'Internal', date: '2024-10-10', completed: '2024-10-10', findings: 3 },
    { id: 'au58', ref: 'AUD-58', title: 'ISO 9001 surveillance (BSI)', type: 'External', date: '2027-03-09', completed: null }],
  suppliers: [{ id: 's1', name: 'Calderdale Calibration Ltd', status: 'Approved', evalDue: '2026-11-30', score: 4.1 }, { id: 's2', name: 'Northern Castings plc', status: 'Approved', evalDue: '2027-05-14', score: 3.6 },
    { id: 's3', name: 'Pennine Packaging', status: 'Approved', evalDue: '2026-12-20', score: 4.4 }, { id: 's4', name: 'Rapid Couriers', status: 'Conditional', evalDue: '2027-01-08', score: 2.9 }],
  tasks: [{ id: 't1', title: 'Update COSHH assessment for new thinners', assignees: ['u3'], due: '2026-07-18', status: 'Pending' }, { id: 't2', title: 'Replace damaged racking upright, aisle 4', assignees: ['u8'], due: '2026-12-08', status: 'In progress' },
    { id: 't3', title: 'Send training matrix to BSI auditor', assignees: ['u1', 'u2'], due: '2026-12-03', status: 'Pending' }, { id: 't4', title: 'Renew public liability certificate on file', assignees: ['u1'], due: '2026-12-10', status: 'Pending' },
    { id: 't5', title: 'Fit new spill kit by CNC 3', assignees: ['u7'], due: '2026-11-30', status: 'Completed' }],
  docs: [
    { id: 'd1', ref: 'DOC-19172', title: 'Example Organisational Document.pdf', owner: 'u2', review: '2026-11-12', versions: [{ v: 1, note: 'First issue', by: 'u2', at: '2026-09-30T09:00:00Z', sha: null, approvedBy: null }], sigs: [], trail: [] },
    { id: 'd2', ref: 'DOC-19001', title: 'Health and safety policy', owner: 'u1', review: '2027-04-01', versions: [{ v: 3, note: 'Annual review, new MD signature', by: 'u3', at: '2026-04-01T10:00:00Z', sha: 'a3f1c09e5d27b8146ce0f9a2b7d43e18c6a95f02e14b7d8c3a6f9e01b2c4d5e7', approvedBy: 'u1', approvedAt: '2026-04-02T09:12:00Z' }], sigs: [], trail: [] },
    { id: 'd3', ref: 'DOC-19044', title: 'Fire risk assessment, main site', owner: 'u3', review: '2026-12-15', versions: [{ v: 2, note: 'Paint store added', by: 'u3', at: '2026-12-01T15:30:00Z', sha: '5be20c7d19aa4e6f80c3d21b9e75f4a6c08d13e72b9f5a41d6c7e8f90a1b2c3d', approvedBy: null }], sigs: [{ user: 'u1', requested: '2026-12-02T09:00:00Z', signed: null }], trail: [] },
    { id: 'd4', ref: 'DOC-19090', title: 'Quality manual', owner: 'u2', review: '2027-06-30', versions: [{ v: 5, note: 'Clause 9.3 inputs updated', by: 'u2', at: '2026-06-30T08:00:00Z', sha: 'c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9', approvedBy: 'u1', approvedAt: '2026-07-01T11:00:00Z' }], sigs: [{ user: 'u7', requested: '2026-11-25T09:00:00Z', signed: null }, { user: 'u8', requested: '2026-11-25T09:00:00Z', signed: '2026-11-26T08:10:00Z' }], trail: [] }],
  clauses: [{ id: '4.4', name: 'Quality management system and its processes', status: 'Implemented', evidence: 'd4' }, { id: '5.2', name: 'Quality policy', status: 'Implemented', evidence: 'd2' },
    { id: '6.1', name: 'Actions to address risks and opportunities', status: 'Implemented', evidence: null }, { id: '7.1.5', name: 'Monitoring and measuring resources', status: 'Gap', evidence: null },
    { id: '7.2', name: 'Competence', status: 'Gap', evidence: null }, { id: '7.5', name: 'Documented information', status: 'Implemented', evidence: 'd4' },
    { id: '8.4', name: 'Control of externally provided processes', status: 'Gap', evidence: null }, { id: '9.2', name: 'Internal audit', status: 'Gap', evidence: null },
    { id: '9.3', name: 'Management review', status: 'Gap', evidence: null }, { id: '10.2', name: 'Nonconformity and corrective action', status: 'Implemented', evidence: null }],
  notifications: [{ id: 'n0', title: 'Fire risk assessment v2 is waiting for your approval', at: '2026-12-01T15:31:00Z', read: false, href: '/documents' }],
  log: [], tenderDue: { title: 'WMCA framework PQQ', due: '2026-12-04', status: 'draft' },
};
const seq = (list, prefix, pad = 4) => prefix + String(Math.max(0, ...list.map(x => +String(x.ref).replace(/\D/g, '') || 0)) + 1).padStart(pad, '0');

// ---------- derived state (one place, so every screen agrees: L8, L12, L23) ----------
const score = r => r.l * r.c; const band = s => s >= 12 ? 'High' : s >= 6 ? 'Medium' : 'Low';
const checkDue = c => addDays(c.last, c.every);
const assetState = a => a.quarantined ? 'quarantined' : a.checks.some(c => daysTo(checkDue(c)) < 0) ? 'overdue' : a.checks.some(c => daysTo(checkDue(c)) <= 30) ? 'due-soon' : 'ok';
const course = id => S.courses.find(c => c.id === id);
function cell(pid, cid) {
  const passed = S.records[pid]?.[cid]; const expires = passed ? addMonths(passed, course(cid).months) : null;
  const booked = S.sessions.find(s => s.course === cid && s.attendees.includes(pid) && !s.done?.includes(pid));
  const d = expires ? daysTo(expires) : -1;
  return { passed, expires, booked, state: !passed ? 'missing' : d < 0 ? 'expired' : d <= 30 ? 'due-soon' : 'ok' };
}
const internalAudit = () => {
  const last = S.audits.filter(a => a.type === 'Internal' && a.completed).sort((a, b) => b.completed.localeCompare(a.completed))[0];
  const booked = S.audits.find(a => a.type === 'Internal' && !a.completed);
  const due = last ? addMonths(last.completed, 12) : NOW;
  if (booked) return { state: daysTo(booked.date) < 0 ? 'overdue' : 'planned', booked, due, last };
  return { state: daysTo(due) < 0 ? 'overdue' : 'ok', due, last };
};
const latest = d => d.versions[d.versions.length - 1];
const docState = d => daysTo(d.review) < 0 ? 'overdue' : daysTo(d.review) <= 30 ? 'due-soon' : 'ok';
const taskState = t => t.status === 'Completed' ? 'done' : daysTo(t.due) < 0 ? 'overdue' : daysTo(t.due) <= 7 ? 'due-this-week' : 'open';

function metrics() {
  const open = S.risks.filter(r => r.status === 'Open'); const inc = S.incidents; const as = S.assets; const ia = internalAudit();
  const cells = Object.entries(S.req).flatMap(([p, cs]) => cs.map(c => cell(p, c)));
  const checks = as.flatMap(a => a.checks.map(c => daysTo(checkDue(c))));
  const m = {
    'risks.total': S.risks.length, 'risks.open': open.length, 'risks.high': open.filter(r => score(r) >= 12).length, 'risks.overdue-review': open.filter(r => r.review && daysTo(r.review) < 0).length,
    'incidents.total': inc.length, 'incidents.open': inc.filter(i => i.status !== 'Closed').length, 'incidents.investigating': inc.filter(i => i.status === 'Investigating').length,
    'incidents.this-month': inc.filter(i => i.when.slice(0, 7) === iso(NOW).slice(0, 7)).length, 'incidents.closed': inc.filter(i => i.status === 'Closed').length, 'incidents.p1-open': inc.filter(i => i.priority === 'P1' && i.status !== 'Closed').length,
    'inventory.overdue': checks.filter(d => d < 0).length, 'inventory.due-soon': checks.filter(d => d >= 0 && d <= 30).length, 'inventory.quarantined': as.filter(a => a.quarantined).length,
    'inventory.compliant-percentage': Math.round(as.filter(a => assetState(a) === 'ok' || assetState(a) === 'due-soon').length / as.length * 100),
    'training.in-date-percentage': Math.round(cells.filter(c => c.state === 'ok' || c.state === 'due-soon').length / cells.length * 100), 'training.expired': cells.filter(c => c.state === 'expired' || c.state === 'missing').length,
    'training.due-soon': cells.filter(c => c.state === 'due-soon').length, 'training.booked': S.sessions.filter(s => !s.closed).reduce((n, s) => n + s.attendees.length - (s.done?.length || 0), 0),
    'audits.overdue': ia.state === 'overdue' ? 1 : 0, 'audits.scheduled': S.audits.filter(a => !a.completed).length, 'audits.completed': S.audits.filter(a => a.completed && a.completed.slice(0, 4) === '2026').length,
    'audits.findings-open': S.audits.reduce((n, a) => n + (a.completed && a.completed.slice(0, 4) === '2026' ? a.findings || 0 : 0), 0),
    'suppliers.approved': S.suppliers.filter(s => s.status === 'Approved').length, 'suppliers.overdue-evaluation': S.suppliers.filter(s => daysTo(s.evalDue) < 0).length,
    'tasks.open': S.tasks.filter(t => t.status !== 'Completed').length, 'tasks.overdue': S.tasks.filter(t => taskState(t) === 'overdue').length,
    'tasks.due-this-week': S.tasks.filter(t => taskState(t) === 'due-this-week').length, 'tasks.completed': S.tasks.filter(t => t.status === 'Completed').length, 'tasks.in-progress': S.tasks.filter(t => t.status === 'In progress').length,
    'documents.total': S.docs.length, 'documents.overdue-review': S.docs.filter(d => docState(d) === 'overdue').length, 'documents.due-soon': S.docs.filter(d => docState(d) === 'due-soon').length,
    'documents.awaiting-approval': S.docs.filter(d => !latest(d).approvedBy).length, 'documents.approved': S.docs.filter(d => latest(d).approvedBy).length,
    'documents.awaiting-signature': S.docs.reduce((n, d) => n + d.sigs.filter(s => !s.signed).length, 0), 'documents.signed': S.docs.reduce((n, d) => n + d.sigs.filter(s => s.signed).length, 0),
    'compliance.implemented-percentage': Math.round(S.clauses.filter(c => c.status === 'Implemented').length / S.clauses.length * 100), 'compliance.gaps': S.clauses.filter(c => c.status !== 'Implemented').length,
  };
  m['dashboard.open-actions'] = brief().length;
  m['dashboard.rating'] = Math.max(0, Math.round(300 + m['compliance.implemented-percentage'] + m['training.in-date-percentage'] * 0.6 + m['inventory.compliant-percentage'] * 0.4 - m['dashboard.open-actions'] * 2));
  return m;
}

// ---------- the ALICE brief: built from the records themselves, so it changes the moment they do ----------
function brief() {
  const items = []; const ia = internalAudit();
  if (ia.state === 'overdue' && !ia.booked) items.push({ k: 'audit', mod: 'audits', when: 'now', text: `Internal audit overdue. Last one completed ${fmt(ia.last?.completed)}`, btn: 'Schedule audit', open: 'auditSchedule' });
  if (ia.booked) items.push({ k: 'audit-b', mod: 'audits', when: ia.state === 'overdue' ? 'now' : 'booked', text: ia.state === 'overdue' ? `Internal audit ${ia.booked.ref} was booked for ${fmt(ia.booked.date)} and not completed` : `Internal audit ${ia.booked.ref} booked for ${fmt(ia.booked.date)}`, btn: 'Complete audit', open: 'auditComplete', arg: ia.booked.id });
  for (const a of S.assets) for (const c of a.checks) if (daysTo(checkDue(c)) < 0) items.push({ k: `chk-${a.id}-${c.name}`, mod: 'inventory', when: 'now', text: `${a.tag} ${a.name}: ${c.name} overdue since ${fmt(checkDue(c))}`, btn: 'Record check', open: 'invCheck', arg: `${a.id}|${c.name}` });
  for (const [p, cs] of Object.entries(S.req)) for (const c of cs) { const x = cell(p, c); if (x.state === 'expired' || x.state === 'missing') {
    const who = U(p); items.push(x.booked ? { k: `tr-${p}-${c}`, mod: 'training', when: 'booked', text: `${who}: ${course(c).name} booked for ${fmt(x.booked.date)}. Record the result after the session`, btn: 'Record result', open: 'trResult', arg: `${p}|${c}` }
      : { k: `tr-${p}-${c}`, mod: 'training', when: 'now', text: `${who}: ${course(c).name} ${x.state === 'missing' ? 'never completed' : 'expired ' + fmt(x.expires)}`, btn: 'Book refresher', open: 'trPlan', arg: `${c}|${p}` }); } }
  for (const s of S.suppliers) if (daysTo(s.evalDue) < 0) items.push({ k: `sup-${s.id}`, mod: 'suppliers', when: 'now', text: `${s.name}: evaluation overdue since ${fmt(s.evalDue)}`, btn: 'Evaluate supplier', open: 'supEval', arg: s.id });
  for (const r of S.risks) if (r.status === 'Open' && r.review && daysTo(r.review) < 0) items.push({ k: `rk-${r.id}`, mod: 'risks', when: 'now', text: `${r.ref} ${r.title}: review overdue since ${fmt(r.review)}`, btn: 'Review risk', open: 'riskReview', arg: r.id });
  for (const i of S.incidents) if (i.priority === 'P1' && i.status === 'Open') items.push({ k: `inc-${i.id}`, mod: 'incidents', when: 'now', text: `${i.ref} ${i.title}: P1 open since ${fmt(i.when)}, no investigation`, btn: 'Start investigation', open: 'incInvestigate', arg: i.id });
  for (const d of S.docs) if (docState(d) === 'overdue') items.push({ k: `doc-${d.id}`, mod: 'documents', when: 'now', text: `${d.ref} ${d.title}: review overdue since ${fmt(d.review)}`, btn: 'Review document', open: 'docReview', arg: d.id });
  for (const t of S.tasks) if (taskState(t) === 'overdue' && t.assignees.includes(me.id)) items.push({ k: `task-${t.id}`, mod: 'tasks', when: 'now', text: `Task overdue: ${t.title} (due ${fmt(t.due)})`, btn: 'Complete task', open: 'taskComplete', arg: t.id });
  if (S.tenderDue.status !== 'submitted') items.push({ k: 'tender', mod: 'tender', when: 'now', text: `${S.tenderDue.title} is due today and still a draft. 2 must-fix gaps`, btn: 'Open bid', go: '/tender' });
  return items;
}

// ---------- activity log (mirrors fixes/server/activity-log.js) ----------
const logSubs = new Set();
function log(module, action, record, detail, changes = [], who = me, at = clock().toISOString(), source = 'web') {
  const entry = chain(S.log[S.log.length - 1], { id: uid('ev_'), at, actor: who ? { id: who.id, name: who.name } : null, source, module, action, record, detail, changes });
  S.log.push(entry); logSubs.forEach(f => f(entry)); return entry;
}
function seedLog() {
  const W = (d, t) => `${d}T${t}:00Z`; const z = users[1], k = users[2];
  log('documents', 'published', { id: 'd1', ref: 'DOC-19172', title: 'Example Organisational Document.pdf' }, 'version 1', [], z, W('2026-09-30', '09:00'));
  log('documents', 'uploaded', { id: 'd3', ref: 'DOC-19044', title: 'Fire risk assessment, main site' }, 'version 2', [{ field: 'version', from: '1', to: '2' }], k, W('2026-12-01', '15:30'));
  log('incidents', 'raised', { id: 'i24', ref: 'INC-0024', title: 'Minor cut from swarf' }, null, [{ field: 'priority', from: null, to: 'P4' }], users[6], W('2026-12-02', '11:15'));
  log('compliance', 'evaluated_clause', { id: '7.2', ref: '7.2', title: 'Competence' }, null, [{ field: 'status', from: 'At risk', to: 'Lapsed' }], null, W('2026-12-03', '02:00'), 'system');
  log('system', 'signed_in', null, null, [], me, W('2026-12-04', '08:47'));
  log('inventory', 'recorded', { id: 'a5', ref: 'NE-0601', title: 'Forklift FLT-2' }, 'MOT (Pass)', [], me, W('2026-12-04', '11:58'));
  log('inventory', 'recorded', { id: 'a5', ref: 'NE-0601', title: 'Forklift FLT-2' }, 'MOT (Pass)', [], me, W('2026-12-04', '11:58').replace(':00Z', ':14Z'));
  log('tender', 'updated', { id: 'wmca', ref: 'WMCA-PQQ', title: 'WMCA framework PQQ' }, 'ALICE drafted 14 answers', [], null, W('2026-12-04', '12:10'), 'alice');
  for (const d of S.docs) { let prev = null; d.versions.forEach(v => { prev = chain(prev, { id: uid('dt_'), at: v.at, actor: { id: v.by, name: U(v.by) }, module: 'documents', action: v.approvedBy ? 'approved' : 'uploaded', detail: `version ${v.v}${v.approvedBy ? ', approved by ' + U(v.approvedBy) : ''}` }); d.trail.push(prev); }); }
}
const docEvent = (d, action, detail) => d.trail.push(chain(d.trail[d.trail.length - 1], { id: uid('dt_'), at: clock().toISOString(), actor: { id: me.id, name: me.name }, module: 'documents', action, detail }));
const notify = (title, href) => S.notifications.unshift({ id: uid('n'), title, at: clock().toISOString(), read: false, href });

// ---------- shell ----------
const NAV = [
  { r: '/', label: 'Live Dashboard', icon: 'M3 12l9-8 9 8M5 10v10h14V10', sub: m => `${m['dashboard.open-actions']} things to do`, badge: m => m['dashboard.open-actions'] },
  { r: '/documents', label: 'Documents', icon: 'M6 2h9l5 5v15H6zM14 2v6h6', sub: m => `${m['documents.overdue-review']} review overdue · ${m['documents.awaiting-signature']} to sign` },
  { r: '/compliance', label: 'Compliance', icon: 'M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z', sub: m => `ISO 9001 · ${m['compliance.implemented-percentage']}% in place` },
  { r: '/tender', label: 'Tender', icon: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h5', sub: () => S.tenderDue.status === 'submitted' ? 'No bids due' : '1 bid due today', badge: () => S.tenderDue.status === 'submitted' ? 0 : 1 },
  { r: '/inventory', label: 'Inventory', icon: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', sub: m => `${m['inventory.overdue']} checks overdue`, badge: m => m['inventory.overdue'] },
  { r: '/training', label: 'Training', icon: 'M2 8l10-5 10 5-10 5zM6 10v5c3 2 9 2 12 0v-5', sub: m => `${m['training.in-date-percentage']}% in date · ${m['training.expired']} expired`, badge: m => m['training.expired'] },
  { r: '/risks', label: 'Risks', icon: 'M12 3l10 18H2zM12 10v5M12 18v.5', sub: m => `${m['risks.open']} open · ${m['risks.high']} high` },
  { r: '/incidents', label: 'Incidents', icon: 'M12 2a10 10 0 100 20 10 10 0 000-20zM12 7v6M12 16v.5', sub: m => `${m['incidents.open']} open · ${m['incidents.p1-open']} P1` },
  { r: '/audits', label: 'Audits', icon: 'M9 11l3 3 8-8M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9', sub: m => m['audits.overdue'] ? 'Internal audit overdue' : `${m['audits.scheduled']} scheduled`, badge: m => m['audits.overdue'] },
  { r: '/suppliers', label: 'Suppliers', icon: 'M3 21V8l9-5 9 5v13M9 21v-6h6v6', sub: m => `${m['suppliers.overdue-evaluation']} evaluation overdue` },
  { r: '/tasks', label: 'Tasks', icon: 'M8 6h13M8 12h13M8 18h13M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2', sub: m => m['tasks.overdue'] ? `${m['tasks.overdue']} overdue` : `${m['tasks.due-this-week']} due this week`, badge: m => m['tasks.overdue'] },
];
const ACT = { r: '/activity', label: 'Activity log', icon: 'M12 8v4l3 2M3 12a9 9 0 1018 0 9 9 0 00-18 0', sub: () => `${S.log.filter(x => x.at.slice(0, 10) === iso(NOW)).length} actions today` };
const svg = (d, s = 20) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
let route = '/', root, main, lastSubs = {}, pendingAnim = null, briefFrom = false;

function renderNav() {
  const m = metrics(); const item = n => { const sub = n.sub(m), b = n.badge?.(m) || 0, chg = lastSubs[n.r] !== undefined && lastSubs[n.r] !== sub; lastSubs[n.r] = sub;
    return `<a href="#${n.r}" class="nv ${route === n.r ? 'on' : ''} ${chg ? 'chg' : ''}" data-go="${n.r}" ${route === n.r ? 'aria-current="page"' : ''}><span class="ic">${svg(n.icon)}</span><span class="tx"><b>${e(n.label)}</b><small>${e(sub)}</small></span>${b ? `<span class="bdg">${b}</span>` : ''}</a>`; };
  root.querySelector('.nav').innerHTML = NAV.map(item).join('');
  root.querySelector('.navfoot').innerHTML = item(ACT) + `<div class="alice"><div class="al-h"><span class="al-dot">A</span><b>Ask ALICE</b></div><p>“What should I do first today?”</p><button class="al-b" data-go="/">Open my brief</button></div>`;
  root.querySelector('.rate').outerHTML = `<button class="rate" data-go="/" data-metric="dashboard.rating" data-value="${m['dashboard.rating']}" title="Relyable rating, recalculated after every action"><span>Relyable rating</span><b>${m['dashboard.rating']}</b></button>`;
  const unread = S.notifications.filter(n => !n.read).length; root.querySelector('.bell .n').textContent = unread || ''; root.querySelector('.bell .n').hidden = !unread;
}
function go(r, { changed = [] } = {}) {
  const [path] = r.split('?'); route = path in VIEWS ? path : '/'; closePanel(true);
  render(); root.querySelector('.side').classList.remove('open');
  if (changed.length) requestAnimationFrame(() => { applyHighlights(root, changed, 9000); main.scrollTop = 0; flushAnim(); });
  main.scrollTop = 0; try { history.replaceState(null, '', '#' + route); } catch {}
}
function render() {
  renderNav(); const v = VIEWS[route]; main.dataset.view = route;
  if (route === '/tender' || route === '/activity') { if (main.dataset.mounted !== route) { main.innerHTML = ''; main.append(v()); main.dataset.mounted = route; } }
  else { main.dataset.mounted = ''; main.innerHTML = `<div class="pg">${v()}</div>`; }
}
const tile = (key, label, m, opt = {}) => `<div class="tile ${opt.tone || ''}" data-metric="${key}" data-value="${m[key]}"><span class="tl">${e(label)}</span><b>${m[key]}${opt.pct ? '%' : ''}</b>${opt.note ? `<small>${e(opt.note)}</small>` : ''}</div>`;
const head = (title, sub, btn) => `<div class="ph"><div><h1>${e(title)}</h1><p>${e(sub)}</p></div>${btn || ''}</div>`;
const chip = (t, tone) => `<span class="chip ${tone}">${e(t)}</span>`;
const tone = s => ({ overdue: 'bad', expired: 'bad', missing: 'bad', quarantined: 'bad', High: 'bad', P1: 'bad', 'due-soon': 'warn', Medium: 'warn', P2: 'warn', booked: 'info', ok: 'good', Low: 'good', Open: 'info', Investigating: 'warn', Closed: 'mute', Completed: 'good', Pending: 'info', 'In progress': 'warn', planned: 'info' }[s] || '');

// ---------- views ----------
const VIEWS = {
  '/': () => { const m = metrics(), b = brief(), now = b.filter(x => x.when === 'now'), booked = b.filter(x => x.when === 'booked');
    const row = x => `<li><span class="mdot" style="background:${MODULES[x.mod]?.colour}"></span><div><p>${e(x.text)}</p><small>${e(MODULES[x.mod]?.label)}</small></div><button class="btn sm ${x.when === 'now' ? 'pri' : ''}" ${x.go ? `data-go="${x.go}"` : `data-open="${x.open}" data-arg="${e(x.arg || '')}" data-from="brief"`}>${e(x.btn)}</button></li>`;
    return `${head('Good afternoon, Nuraz', 'Blue Manufacturing · Friday 4 December 2026')}
    <div class="tiles">${tile('dashboard.rating', 'Relyable rating', m, { note: 'out of 600' })}${tile('dashboard.open-actions', 'Things to do', m, { note: `${now.length} need action now` })}${tile('compliance.implemented-percentage', 'ISO 9001 in place', m, { pct: 1 })}${tile('training.in-date-percentage', 'Training in date', m, { pct: 1 })}</div>
    <section class="card brief"><div class="bh"><span class="al-dot lg">A</span><div><h2>ALICE brief</h2><p>${now.length} to do now${booked.length ? `, ${booked.length} booked` : ''}. Every item updates the moment the record changes.</p></div></div>
      ${now.length ? `<h3>Do now</h3><ul class="bl">${now.map(row).join('')}</ul>` : '<p class="empty">Nothing needs doing right now.</p>'}${booked.length ? `<h3>Booked, waiting for a result</h3><ul class="bl">${booked.map(row).join('')}</ul>` : ''}</section>
    <section class="card"><div class="ch"><h2>Recent activity</h2><button class="lnk" data-go="/activity">Open the activity log</button></div><ul class="mini">${[...S.log].reverse().slice(0, 5).map(x => `<li><span class="mdot" style="background:${MODULES[x.module]?.colour}"></span><span>${e(x.actor?.name || (x.source === 'alice' ? 'ALICE' : 'iMS OS'))} ${e(x.action.replace('_', ' '))} ${e(x.record?.ref || '')} ${e(x.detail || '')}</span><time>${fmtDT(x.at)}</time></li>`).join('')}</ul></section>`; },

  '/risks': () => { const m = metrics(), open = S.risks.filter(r => r.status === 'Open');
    const heat = [4, 3, 2, 1].map(l => [1, 2, 3, 4].map(c => { const n = open.filter(r => r.l === l && r.c === c).length, s = l * c; return `<div class="hc ${band(s).toLowerCase()}" title="Likelihood ${l} × consequence ${c}: ${n} risks">${n || ''}</div>`; }).join('')).join('');
    return `${head('Risks', 'Risk register with likelihood × consequence scoring (1–4 each)', `<button class="btn pri" data-open="riskRaise">Raise risk</button>`)}
    <div class="tiles">${tile('risks.open', 'Open risks', m)}${tile('risks.high', 'High (12+)', m, { tone: m['risks.high'] ? 'bad' : '' })}${tile('risks.overdue-review', 'Review overdue', m)}${tile('risks.total', 'Total in register', m)}</div>
    <div class="split"><section class="card"><h2>Heat map</h2><div class="heat"><span class="ax ax-y">Likelihood</span><div class="hg">${heat}</div><span class="ax ax-x">Consequence</span></div></section>
    <section class="card grow"><h2>Register</h2><div class="tw"><table><thead><tr><th>Ref</th><th>Risk</th><th>Score</th><th>Owner</th><th>Next review</th><th></th></tr></thead><tbody>
    ${S.risks.map(r => `<tr data-id="${r.id}" class="${r.status === 'Closed' ? 'dim' : ''}"><td class="ref">${e(r.ref)}</td><td>${e(r.title)}${r.asset ? `<br><small>${e(S.assets.find(a => a.id === r.asset)?.tag)}</small>` : ''}</td><td>${r.status === 'Closed' ? chip('Closed', 'mute') : chip(`${score(r)} ${band(score(r))}`, tone(band(score(r))))}</td><td>${e(U(r.owner))}</td><td>${r.review ? (daysTo(r.review) < 0 ? chip('Overdue ' + fmt(r.review), 'bad') : fmt(r.review)) : '—'}</td>
      <td class="acts">${r.status === 'Open' ? `<button class="btn sm" data-open="riskReview" data-arg="${r.id}">Review</button><button class="btn sm ghost" data-open="riskClose" data-arg="${r.id}">Close</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section></div>`; },

  '/incidents': () => { const m = metrics();
    return `${head('Incidents', 'Accidents, near misses and dangerous occurrences', `<button class="btn pri" data-open="incRaise">Report incident</button>`)}
    <div class="tiles">${tile('incidents.open', 'Open', m)}${tile('incidents.investigating', 'Investigating', m)}${tile('incidents.p1-open', 'P1 open', m, { tone: m['incidents.p1-open'] ? 'bad' : '' })}${tile('incidents.this-month', 'This month', m)}${tile('incidents.total', 'Total', m)}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Ref</th><th>What happened</th><th>When</th><th>Priority</th><th>Status</th><th></th></tr></thead><tbody>
    ${[...S.incidents].sort((a, b) => b.when.localeCompare(a.when)).map(i => `<tr data-id="${i.id}" class="${i.status === 'Closed' ? 'dim' : ''}"><td class="ref">${e(i.ref)}</td><td>${e(i.title)}<br><small>${e(i.location)}</small></td><td>${fmtDT(i.when)}</td><td>${chip(i.priority, tone(i.priority))}</td><td>${chip(i.status, tone(i.status))}${i.investigator ? `<br><small>${e(U(i.investigator))}</small>` : ''}</td>
      <td class="acts">${i.status === 'Open' ? `<button class="btn sm" data-open="incInvestigate" data-arg="${i.id}">Investigate</button>` : ''}${i.status !== 'Closed' ? `<button class="btn sm ghost" data-open="incClose" data-arg="${i.id}">Close</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section>`; },

  '/inventory': () => { const m = metrics();
    return `${head('Inventory', 'Equipment, statutory checks and calibration (7.1.5)')}
    <div class="tiles">${tile('inventory.overdue', 'Checks overdue', m, { tone: m['inventory.overdue'] ? 'bad' : '' })}${tile('inventory.due-soon', 'Due in 30 days', m)}${tile('inventory.compliant-percentage', 'Assets compliant', m, { pct: 1 })}${tile('inventory.quarantined', 'Quarantined', m)}</div>
    <div class="cards">${S.assets.map(a => { const st = assetState(a); return `<section class="card asset" data-id="${a.id}"><div class="ch"><div><span class="ref">${e(a.tag)}</span><h2>${e(a.name)}</h2></div>${chip(st === 'ok' ? 'Compliant' : st.replace('-', ' '), tone(st))}</div>
      <ul class="checks">${a.checks.map(c => { const d = daysTo(checkDue(c)); return `<li><div><b>${e(c.name)}</b><small>Every ${c.every} days · last ${fmt(c.last)}</small></div><span class="${d < 0 ? 'bad' : d <= 30 ? 'warn' : 'good'}">${d < 0 ? `${-d} days overdue` : d === 0 ? 'Due today' : `Due ${fmt(checkDue(c))}`}</span></li>`; }).join('')}</ul>
      <div class="row"><button class="btn sm pri" data-open="invCheck" data-arg="${a.id}|">Record check</button>${a.quarantined ? '' : `<button class="btn sm ghost" data-open="invQuarantine" data-arg="${a.id}">Quarantine</button>`}</div></section>`; }).join('')}</div>`; },

  '/training': () => { const m = metrics(); const people = Object.keys(S.req);
    return `${head('Training', 'Competence matrix (7.2): who needs what, and when it runs out', `<div class="row"><button class="btn" data-open="trResult" data-arg="|">Record result</button><button class="btn pri" data-open="trPlan" data-arg="|">Plan session</button></div>`)}
    <div class="tiles">${tile('training.in-date-percentage', 'In date', m, { pct: 1 })}${tile('training.expired', 'Expired or missing', m, { tone: m['training.expired'] ? 'bad' : '' })}${tile('training.due-soon', 'Due in 30 days', m)}${tile('training.booked', 'Places booked', m)}</div>
    <section class="card"><h2>Matrix</h2><div class="tw"><table class="matrix"><thead><tr><th>Person</th>${S.courses.map(c => `<th>${e(c.name)}</th>`).join('')}</tr></thead><tbody>
    ${people.map(p => `<tr data-id="${p}"><td><b>${e(U(p))}</b><br><small>${e(users.find(u => u.id === p).role)}</small></td>${S.courses.map(c => { if (!S.req[p].includes(c.id)) return '<td class="na">Not needed</td>'; const x = cell(p, c.id);
      return `<td class="mc ${x.booked ? 'booked' : x.state}">${x.booked ? `Booked ${fmt(x.booked.date)}` : x.state === 'missing' ? 'Not done' : x.state === 'expired' ? `Expired ${fmt(x.expires)}` : `To ${fmt(x.expires)}`}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="legend"><span class="mc ok">In date</span><span class="mc due-soon">Due in 30 days</span><span class="mc expired">Expired</span><span class="mc booked">Booked</span></p></section>
    ${S.sessions.length ? `<section class="card"><h2>Sessions</h2><ul class="mini">${S.sessions.map(s => `<li><span class="mdot" style="background:${MODULES.training.colour}"></span><span>${e(course(s.course).name)} · ${s.attendees.map(U).join(', ')}</span><time>${fmtDT(s.date)}</time></li>`).join('')}</ul></section>` : ''}`; },

  '/audits': () => { const m = metrics(), ia = internalAudit();
    return `${head('Audits', 'Internal and external audits (9.2)', `<button class="btn pri" data-open="auditSchedule" ${ia.booked ? 'disabled title="An internal audit is already booked"' : ''}>Schedule audit</button>`)}
    <div class="tiles">${tile('audits.overdue', 'Internal audit overdue', m, { tone: m['audits.overdue'] ? 'bad' : '' })}${tile('audits.scheduled', 'Scheduled', m)}${tile('audits.completed', 'Completed in 2026', m)}${tile('audits.findings-open', 'Findings raised in 2026', m)}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Ref</th><th>Audit</th><th>Type</th><th>Date</th><th>Status</th><th></th></tr></thead><tbody>
    ${[...S.audits].sort((a, b) => b.date.localeCompare(a.date)).map(a => `<tr data-id="${a.id}"><td class="ref">${e(a.ref)}</td><td>${e(a.title)}</td><td>${e(a.type)}</td><td>${fmt(a.date)}</td><td>${a.completed ? chip('Completed', 'good') : daysTo(a.date) < 0 ? chip('Overdue', 'bad') : chip('Scheduled', 'info')}</td><td class="acts">${!a.completed && a.type === 'Internal' ? `<button class="btn sm" data-open="auditComplete" data-arg="${a.id}">Complete</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section>`; },

  '/suppliers': () => { const m = metrics();
    return `${head('Suppliers', 'Approved suppliers and evaluations (8.4)')}
    <div class="tiles">${tile('suppliers.approved', 'Approved', m)}${tile('suppliers.overdue-evaluation', 'Evaluation overdue', m, { tone: m['suppliers.overdue-evaluation'] ? 'bad' : '' })}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Supplier</th><th>Status</th><th>Last score</th><th>Next evaluation</th><th></th></tr></thead><tbody>
    ${S.suppliers.map(s => `<tr data-id="${s.id}"><td><b>${e(s.name)}</b></td><td>${chip(s.status, s.status === 'Approved' ? 'good' : 'warn')}</td><td>${s.score.toFixed(1)} / 5</td><td>${daysTo(s.evalDue) < 0 ? chip('Overdue ' + fmt(s.evalDue), 'bad') : fmt(s.evalDue)}</td><td class="acts"><button class="btn sm" data-open="supEval" data-arg="${s.id}">Evaluate</button></td></tr>`).join('')}</tbody></table></div></section>`; },

  '/tasks': () => { const m = metrics();
    return `${head('Tasks', 'Everything assigned to people, from every module', `<button class="btn pri" data-open="taskCreate">New task</button>`)}
    <div class="tiles">${tile('tasks.open', 'Open', m)}${tile('tasks.overdue', 'Overdue', m, { tone: m['tasks.overdue'] ? 'bad' : '' })}${tile('tasks.due-this-week', 'Due this week', m)}${tile('tasks.completed', 'Completed', m)}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Task</th><th>Assigned to</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>
    ${S.tasks.map(t => { const st = taskState(t); return `<tr data-id="${t.id}" class="${st === 'done' ? 'dim' : ''}"><td>${e(t.title)}</td><td>${t.assignees.map(U).map(e).join(', ')}</td><td>${st === 'overdue' ? chip('Overdue ' + fmt(t.due), 'bad') : fmt(t.due)}</td><td>${chip(t.status, tone(t.status))}</td>
      <td class="acts">${t.status === 'Pending' ? `<button class="btn sm" data-act="taskAccept" data-arg="${t.id}">Accept</button>` : ''}${t.status !== 'Completed' ? `<button class="btn sm ghost" data-open="taskComplete" data-arg="${t.id}">Complete</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div></section>`; },

  '/documents': () => { const m = metrics();
    return `${head('Documents', 'Controlled documents: versions, approval, signatures, review dates (7.5)')}
    <div class="tiles">${tile('documents.overdue-review', 'Review overdue', m, { tone: m['documents.overdue-review'] ? 'bad' : '' })}${tile('documents.due-soon', 'Review due in 30 days', m)}${tile('documents.awaiting-approval', 'Awaiting approval', m)}${tile('documents.awaiting-signature', 'Awaiting signature', m)}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Document</th><th>Version</th><th>Approval</th><th>Signatures</th><th>Review</th><th></th></tr></thead><tbody>
    ${S.docs.map(d => { const v = latest(d), st = docState(d), sg = d.sigs.length; return `<tr data-id="${d.id}"><td><span class="ref">${e(d.ref)}</span><br><b>${e(d.title)}</b></td><td>v${v.v}</td><td>${v.approvedBy ? chip('Approved', 'good') : chip('Not approved', 'warn')}</td>
      <td>${sg ? `${d.sigs.filter(s => s.signed).length} of ${sg} signed` : '<small>None requested</small>'}</td><td>${st === 'overdue' ? chip('Overdue ' + fmt(d.review), 'bad') : st === 'due-soon' ? chip('Due ' + fmt(d.review), 'warn') : fmt(d.review)}</td><td class="acts"><button class="btn sm" data-open="docOpen" data-arg="${d.id}">Open</button></td></tr>`; }).join('')}</tbody></table></div></section>`; },

  '/compliance': () => { const m = metrics();
    return `${head('Compliance', 'ISO 9001:2015 clauses and the evidence behind each one')}
    <div class="tiles">${tile('compliance.implemented-percentage', 'Clauses in place', m, { pct: 1 })}${tile('compliance.gaps', 'Gaps', m)}${tile('dashboard.rating', 'Relyable rating', m)}</div>
    <section class="card"><div class="tw"><table><thead><tr><th>Clause</th><th>Requirement</th><th>Status</th><th>Evidence</th><th></th></tr></thead><tbody>
    ${S.clauses.map(c => `<tr data-id="${c.id}"><td class="ref">${e(c.id)}</td><td>${e(c.name)}</td><td>${chip(c.status, c.status === 'Implemented' ? 'good' : 'bad')}</td><td>${c.evidence ? e(S.docs.find(d => d.id === c.evidence)?.title) : '<small>None linked</small>'}</td><td class="acts">${c.status !== 'Implemented' ? `<button class="btn sm" data-open="clauseImplement" data-arg="${c.id}">Implement</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section>`; },

  '/tender': () => { const w = document.createElement('div'); w.className = 'pg tender'; const el = document.createElement('ims-tender'); el.setAttribute('now', '2026-12-04T10:00:00Z'); el.setAttribute('fast', '');
    const p = new DemoProvider(); p.user = { id: me.id, name: me.name, role: me.role }; el.provider = p;
    el.addEventListener('ims-tender:changed', ev => { const st = ev.detail?.status; log('tender', st === 'signed_off' || st === 'submitted' ? 'approved' : 'updated', { id: ev.detail?.id, ref: 'TENDER', title: 'Tender' }, st ? `status ${st}` : null);
      if (st === 'submitted' || st === 'signed_off') S.tenderDue.status = 'submitted'; renderNav(); });
    w.append(el); return w; },

  '/activity': () => { const w = document.createElement('div'); w.className = 'pg'; const el = document.createElement('ims-activity-log'); el.now = clock();
    el.source = { list: async () => S.log, verify: async () => verifyLog(S.log), subscribe: f => (logSubs.add(f), () => logSubs.delete(f)), exportCsv: csv => saveFile(`activity-log-${iso(NOW)}.csv`, csv) };
    w.append(el); return w; },
};
async function saveFile(name, text) {
  try { const d = await window.claude?.use?.('downloads'); if (d) return await d.save({ filename: name, data: new TextEncoder().encode(text) }); } catch (err) { if (err?.code === 'declined') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- panel, confirm dialog, toasts ----------
let panelState = null;
function openPanel(spec) {
  panelState = spec; const p = root.querySelector('.panel'); p.classList.toggle('wide', !!spec.wide);
  p.innerHTML = `<form novalidate><header><div><small>${e(spec.kicker || '')}</small><h2 id="ptitle">${e(spec.title)}</h2></div><button type="button" class="x" data-close aria-label="Close">×</button></header>
    <div class="pb">${spec.body()}</div>${spec.submit ? `<footer><p class="perr" role="alert"></p><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" type="submit">${e(spec.submit)}</button></footer>` : ''}</form>`;
  root.classList.add('panel-open'); p.setAttribute('aria-hidden', 'false'); spec.mount?.(p);
  p.querySelector('form').onsubmit = ev => { ev.preventDefault(); submitPanel(); };
  setTimeout(() => p.querySelector('input:not([type=hidden]),select,textarea,button[type=submit]')?.focus(), 250);
}
function closePanel(instant) { const p = root.querySelector('.panel'); if (!root.classList.contains('panel-open')) return; root.classList.remove('panel-open'); p.setAttribute('aria-hidden', 'true'); panelState = null; if (instant) p.innerHTML = ''; }
async function submitPanel() {
  const p = root.querySelector('.panel'), spec = panelState; if (!spec) return; const f = p.querySelector('form');
  p.querySelectorAll('.ferr').forEach(x => x.remove()); p.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
  const vals = Object.fromEntries(new FormData(f)); const errs = spec.validate?.(vals, f) || {};
  if (Object.keys(errs).length) { for (const [k, msg] of Object.entries(errs)) { const el = f.querySelector(`[name="${k}"]`) || f.querySelector(`[data-field="${k}"]`); el?.setAttribute('aria-invalid', 'true'); el?.closest('.fld')?.insertAdjacentHTML('beforeend', `<p class="ferr">${e(msg)}</p>`); } p.querySelector('.perr').textContent = 'Check the highlighted fields.'; f.querySelector('[aria-invalid]')?.focus(); return; }
  const btn = f.querySelector('[type=submit]'); const label = btn.textContent;
  const res = await run(spec.type, spec.rec?.(vals) || {}, async () => { btn.disabled = true; btn.textContent = 'Saving…'; await wait(450); return spec.save(vals, f); }, spec.from);
  if (!res || res.cancelled || res.error) { btn.disabled = false; btn.textContent = label; }
}
function confirmDialog(text) {
  return new Promise(res => { const d = root.querySelector('.modal'); d.innerHTML = `<div class="mbox" role="alertdialog" aria-modal="true" aria-labelledby="mt" aria-describedby="md"><h2 id="mt">Please confirm</h2><p id="md">${e(text)}</p><div class="row end"><button class="btn" data-no>Cancel</button><button class="btn pri" data-yes>Confirm</button></div></div>`;
    d.hidden = false; const done = v => { d.hidden = true; d.innerHTML = ''; document.removeEventListener('keydown', k); res(v); }; const k = ev => { if (ev.key === 'Escape') done(false); };
    document.addEventListener('keydown', k); d.querySelector('[data-yes]').onclick = () => done(true); d.querySelector('[data-no]').onclick = () => done(false); d.onclick = ev => { if (ev.target === d) done(false); }; d.querySelector('[data-yes]').focus(); });
}
function toast(c, { from, kind } = {}) {
  const box = root.querySelector('.toasts'); const t = document.createElement('div'); t.className = `toast ${c.tone}`; t.setAttribute('role', 'status');
  const icon = kind && RAISE_ICON[kind] ? RAISE_ICON[kind] : c.tone === 'error' ? '<span class="ti err">!</span>' : '<svg class="ti ok" viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" class="tick"/></svg>';
  t.innerHTML = `<div class="th">${icon}<div><b>${e(c.title)}</b>${c.lines?.length ? `<ul>${c.lines.map(l => `<li>${e(l)}</li>`).join('')}</ul>` : ''}${c.tone !== 'error' && !c.lines?.length ? '<small>Saved and recorded in the activity log.</small>' : ''}</div><button class="x" aria-label="Dismiss">×</button></div>
    ${c.cta || from === 'brief' ? `<div class="tb">${c.cta ? `<button class="lnk again" data-go="${e(c.cta.href)}">Show me again</button>` : ''}${from === 'brief' ? `<button class="lnk" data-go="/${c.cta ? e(c.cta.href.slice(c.cta.href.indexOf('?'))) : ''}">Back to the brief</button>` : ''}</div>` : ''}`;
  box.prepend(t); let timer; const arm = () => timer = setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 8000);
  t.onmouseenter = () => clearTimeout(timer); t.onmouseleave = arm; t.querySelector('.x').onclick = () => t.remove(); arm();
}
// Tiles pop first (they are at the top, highlighted), then the page glides to the new row and it slides in
function flushAnim() { if (!pendingAnim) return; const { kind, id } = pendingAnim; pendingAnim = null;
  animateRaise(kind, null, [...main.querySelectorAll(`[data-metric="${kind === 'risk' ? 'risks.open' : 'incidents.open'}"],[data-metric="${kind === 'risk' ? 'risks.total' : 'incidents.total'}"]`)]);
  setTimeout(() => { const row = main.querySelector(`tr[data-id="${id}"]`); if (row) animateRaise(kind, row, []); }, 1700); }

// One call per action. Mirrors the production hook useAction() (fixes/confirm.js)
async function run(type, rec, save, from) {
  const p = plan(type, rec); let kind = null;
  return runAction(type, rec, save, {
    confirm: confirmDialog, readMetrics: async keys => { const m = metrics(); return Object.fromEntries(keys.map(k => [k, m[k]])); },
    closePanel: () => closePanel(), refresh: async () => { render(); await wait(60); },
    toast: c => toast(c, { from, kind: p.anim }), animate: (k, saved) => { kind = k; pendingAnim = { kind: k, id: saved?.id }; setTimeout(flushAnim, 1400); },
    onAnalyticsPage: page => route === page, highlight: d => { applyHighlights(root, d, 9000); flushAnim(); },
    navigate: href => setTimeout(() => go(href, { changed: parseChanged(href.split('?')[1] ? '?' + href.split('?')[1] : '') }), 650),
  });
}

// ---------- forms ----------
const opt = (list, sel, label = x => x.name, val = x => x.id) => list.map(x => `<option value="${e(val(x))}" ${val(x) === sel ? 'selected' : ''}>${e(label(x))}</option>`).join('');
const fld = (label, inner, hint) => `<label class="fld"><span>${e(label)}</span>${inner}${hint ? `<small>${e(hint)}</small>` : ''}</label>`;
const grid = (l = 2, c = 2) => `<div class="fld" data-field="lc"><span>Likelihood × consequence</span><div class="lc" role="radiogroup" aria-label="Likelihood and consequence">${[4, 3, 2, 1].map(li => [1, 2, 3, 4].map(ci => `<label class="lcc ${band(li * ci).toLowerCase()}"><input type="radio" name="lc" value="${li}-${ci}" ${li === l && ci === c ? 'checked' : ''}><span>${li * ci}</span></label>`).join('')).join('')}</div><small class="lcx">Rows: likelihood 4 (top) to 1. Columns: consequence 1 to 4.</small><p class="lcs"></p></div>`;
const lcMount = p => { const upd = () => { const v = p.querySelector('[name=lc]:checked')?.value; if (!v) return; const [l, c] = v.split('-').map(Number); p.querySelector('.lcs').innerHTML = `Score <b>${l * c}</b> · ${band(l * c)} · next review in ${band(l * c) === 'High' ? 3 : band(l * c) === 'Medium' ? 6 : 12} months`; }; p.querySelectorAll('[name=lc]').forEach(r => r.onchange = upd); upd(); };
const reviewFor = s => iso(addMonths(NOW, band(s) === 'High' ? 3 : band(s) === 'Medium' ? 6 : 12));

const FORMS = {
  riskRaise: () => ({ type: 'risk.raise', title: 'Raise a risk', kicker: 'Risks', submit: 'Raise risk',
    body: () => `${fld('Risk*', '<input name="title" maxlength="140" placeholder="What could happen, and to what">')}${fld('Owner*', `<select name="owner">${opt(users, me.id)}</select>`)}${grid()}
      ${fld('Related equipment', `<select name="asset"><option value="">None</option>${opt(S.assets, '', a => `${a.tag} ${a.name}`)}</select>`, 'From the Inventory register (NE- assets)')}${fld('Existing controls', '<textarea name="controls" rows="3"></textarea>')}`,
    mount: lcMount, validate: v => ({ ...(!v.title?.trim() && { title: 'Describe the risk' }), ...(!v.lc && { lc: 'Pick a score' }) }),
    save: v => { const [l, c] = v.lc.split('-').map(Number); const r = { id: uid('r'), ref: seq(S.risks, 'RK-'), title: v.title.trim(), owner: v.owner, l, c, status: 'Open', review: reviewFor(l * c), asset: v.asset || null };
      S.risks.push(r); log('risks', 'raised', { id: r.id, ref: r.ref, title: r.title }, null, [{ field: 'score', from: null, to: `${l * c} (${band(l * c)})` }, { field: 'owner', from: null, to: U(r.owner) }, { field: 'next review', from: null, to: fmt(r.review) }]);
      if (r.owner !== me.id) notify(`You own a new risk: ${r.ref} ${r.title}`, '/risks'); return r; } }),
  riskReview: id => { const r = S.risks.find(x => x.id === id); return { type: 'risk.review', title: `Review ${r.ref}`, kicker: r.title, submit: 'Save review', rec: () => ({ ref: r.ref }),
    body: () => `<p class="note">Current score ${score(r)} (${band(score(r))}). Review was due ${fmt(r.review)}.</p>${grid(r.l, r.c)}${fld('What changed?', '<textarea name="note" rows="3" placeholder="Controls checked, anything new"></textarea>')}`, mount: lcMount,
    save: v => { const [l, c] = v.lc.split('-').map(Number); const ch = [{ field: 'score', from: String(score(r)), to: String(l * c) }, { field: 'next review', from: fmt(r.review), to: fmt(reviewFor(l * c)) }]; Object.assign(r, { l, c, review: reviewFor(l * c) }); log('risks', 'updated', { id: r.id, ref: r.ref, title: r.title }, 'Reviewed' + (v.note ? `: ${v.note}` : ''), ch); return r; } }; },
  riskClose: id => { const r = S.risks.find(x => x.id === id); return { type: 'risk.close', title: `Close ${r.ref}`, kicker: r.title, submit: 'Close risk', rec: () => ({ ref: r.ref }),
    body: () => fld('Why is it closed?*', '<textarea name="why" rows="3" placeholder="Activity stopped, risk transferred, controls removed the hazard…"></textarea>'), validate: v => v.why?.trim() ? {} : { why: 'Say why the risk is closed' },
    save: v => { r.status = 'Closed'; log('risks', 'resolved', { id: r.id, ref: r.ref, title: r.title }, v.why, [{ field: 'status', from: 'Open', to: 'Closed' }]); return r; } }; },
  incRaise: () => ({ type: 'incident.raise', title: 'Report an incident', kicker: 'Incidents', submit: 'Report incident',
    body: () => `${fld('What happened?*', '<input name="title" maxlength="140">')}<div class="two">${fld('When*', `<input type="datetime-local" name="when" value="${clock().toISOString().slice(0, 16)}">`)}${fld('Where', '<input name="location" placeholder="Area or address">')}</div>
      ${fld('Priority', `<select name="priority"><option value="P1">P1: serious injury, dangerous occurrence (RIDDOR)</option><option value="P2">P2: injury needing treatment, major near miss</option><option value="P3" selected>P3: minor injury or near miss</option><option value="P4">P4: no injury, observation</option></select>`, 'Starts at P3. Pick P1 only for RIDDOR-reportable events')}
      ${fld('Immediate action taken', '<textarea name="action" rows="3"></textarea>')}`,
    validate: v => ({ ...(!v.title?.trim() && { title: 'Say what happened' }), ...(!v.when && { when: 'Add when it happened' }), ...(v.when && new Date(v.when + 'Z') > clock() && { when: 'This is in the future' }) }),
    save: v => { const i = { id: uid('i'), ref: seq(S.incidents, 'INC-'), title: v.title.trim(), when: new Date(v.when + 'Z').toISOString(), priority: v.priority, status: 'Open', location: v.location || '' };
      S.incidents.push(i); log('incidents', 'raised', { id: i.id, ref: i.ref, title: i.title }, null, [{ field: 'priority', from: null, to: i.priority }, { field: 'when', from: null, to: fmtDT(i.when) }]);
      if (i.priority === 'P1') notify(`P1 incident reported: ${i.ref} ${i.title}`, '/incidents'); return i; } }),
  incInvestigate: id => { const i = S.incidents.find(x => x.id === id); return { type: 'incident.investigate', title: `Investigate ${i.ref}`, kicker: i.title, submit: 'Start investigation', rec: () => ({ ref: i.ref }),
    body: () => `${fld('Investigator*', `<select name="who">${opt(users, 'u3')}</select>`)}${fld('Report due', `<input type="date" name="due" value="${iso(addDays(NOW, 14))}">`)}`,
    save: v => { Object.assign(i, { status: 'Investigating', investigator: v.who }); log('incidents', 'investigated', { id: i.id, ref: i.ref, title: i.title }, null, [{ field: 'status', from: 'Open', to: 'Investigating' }, { field: 'investigator', from: null, to: U(v.who) }]); if (v.who !== me.id) notify(`You are investigating ${i.ref}`, '/incidents'); return i; } }; },
  incClose: id => { const i = S.incidents.find(x => x.id === id); return { type: 'incident.close', title: `Close ${i.ref}`, kicker: i.title, submit: 'Close incident', rec: () => ({ ref: i.ref }),
    body: () => `${fld('Root cause*', '<textarea name="cause" rows="3"></textarea>')}${fld('Corrective action*', '<textarea name="fix" rows="3"></textarea>')}`,
    validate: v => ({ ...(!v.cause?.trim() && { cause: 'Record the root cause' }), ...(!v.fix?.trim() && { fix: 'Record what was done' }) }),
    save: v => { const was = i.status; i.status = 'Closed'; log('incidents', 'resolved', { id: i.id, ref: i.ref, title: i.title }, `Root cause: ${v.cause}`, [{ field: 'status', from: was, to: 'Closed' }]); return i; } }; },
  invCheck: arg => { const [id, want] = arg.split('|'); const a = S.assets.find(x => x.id === id);
    const pick = want || [...a.checks].sort((x, y) => daysTo(checkDue(x)) - daysTo(checkDue(y)))[0].name;   // L3: open on the requested or most overdue check
    return { type: 'inventory.check', title: 'Record a check', kicker: `${a.tag} ${a.name}`, submit: 'Save result', rec: v => ({ title: `${v.check || pick} (${v.result || 'Pass'})` }),
    body: () => `${fld('Check*', `<select name="check">${a.checks.map(c => `<option ${c.name === pick ? 'selected' : ''}>${e(c.name)}</option>`).join('')}</select>`)}
      <div class="fld" data-field="result"><span>Result*</span><div class="seg"><label><input type="radio" name="result" value="Pass" checked>Pass</label><label><input type="radio" name="result" value="Fail">Fail</label></div><p class="warnline" hidden>A fail quarantines ${e(a.tag)} until a pass is recorded.</p></div>
      <div class="two">${fld('Date*', `<input type="date" name="date" value="${iso(NOW)}" max="${iso(NOW)}">`)}${fld('Competent person*', `<select name="by">${opt(users, 'u3')}</select>`)}</div>${fld('Notes', '<textarea name="notes" rows="2"></textarea>')}`,
    mount: p => p.querySelectorAll('[name=result]').forEach(r => r.onchange = () => p.querySelector('.warnline').hidden = p.querySelector('[name=result]:checked').value !== 'Fail'),
    validate: v => v.date ? {} : { date: 'Add the date of the check' },
    save: v => { const c = a.checks.find(x => x.name === v.check); const ch = [];
      if (v.result === 'Pass') { ch.push({ field: `${c.name} next due`, from: fmt(checkDue(c)), to: fmt(addDays(v.date, c.every)) }); c.last = v.date; if (a.quarantined && !a.checks.some(x => daysTo(checkDue(x)) < 0)) { a.quarantined = false; ch.push({ field: 'quarantined', from: 'yes', to: 'no' }); } }
      else { a.quarantined = true; ch.push({ field: 'quarantined', from: 'no', to: 'yes' }); }
      log('inventory', 'recorded', { id: a.id, ref: a.tag, title: a.name }, `${c.name} (${v.result})`, ch); notify(`${a.tag}: ${c.name} recorded (${v.result})`, '/inventory'); return { id: a.id, title: `${c.name} (${v.result})` }; } }; },
  invQuarantine: id => { const a = S.assets.find(x => x.id === id); return { type: 'inventory.quarantine', title: `Quarantine ${a.tag}`, kicker: a.name, submit: 'Quarantine', rec: () => ({ ref: a.tag }),
    body: () => fld('Reason*', '<textarea name="why" rows="3" placeholder="Damaged, failed check, out of calibration…"></textarea>'), validate: v => v.why?.trim() ? {} : { why: 'Give a reason' },
    save: v => { a.quarantined = true; log('inventory', 'updated', { id: a.id, ref: a.tag, title: a.name }, `Quarantined: ${v.why}`, [{ field: 'quarantined', from: 'no', to: 'yes' }]); return a; } }; },
  trPlan: arg => { const [cid0, pid0] = arg.split('|'); const st = { course: cid0 || 'c1', sel: pid0 ? [pid0] : [] };
    const due = cid => Object.keys(S.req).filter(p => S.req[p].includes(cid) && ['expired', 'missing', 'due-soon'].includes(cell(p, cid).state) && !cell(p, cid).booked);
    const list = () => { const cid = st.course; const ppl = Object.keys(S.req).filter(p => S.req[p].includes(cid)); const d = due(cid);
      return `<div class="ah"><span>${st.sel.length} selected</span>${d.length ? `<button type="button" class="lnk" data-due>Select everyone due (${d.length})</button>` : ''}<button type="button" class="lnk" data-none>Clear</button></div>
      <ul class="people">${ppl.map(p => { const x = cell(p, cid); return `<li><label><input type="checkbox" value="${p}" ${st.sel.includes(p) ? 'checked' : ''}><span><b>${e(U(p))}</b><small>${x.booked ? 'Already booked ' + fmt(x.booked.date) : x.state === 'missing' ? 'Never completed' : x.state === 'expired' ? 'Expired ' + fmt(x.expires) : x.state === 'due-soon' ? 'Due ' + fmt(x.expires) : 'In date to ' + fmt(x.expires)}</small></span></label></li>`; }).join('')}</ul>`; };
    return { type: 'training.session', title: 'Plan a training session', kicker: 'Training', submit: 'Book session', rec: () => ({ title: course(st.course).name, count: st.sel.length }),
      body: () => `${fld('Course*', `<select name="course">${opt(S.courses, st.course)}</select>`)}${fld('Starts*', `<input type="datetime-local" name="date" value="${defaultSessionStart(NOW).toISOString().slice(0, 16)}">`, 'Defaults to the next working morning')}
        <div class="fld" data-field="attendees"><span>Attendees*</span><div class="att">${list()}</div></div>${fld('Note', '<textarea name="note" rows="2" placeholder="Trainer, room, what to bring"></textarea>')}`,
      mount: p => { const att = p.querySelector('.att'); const re = () => { att.innerHTML = list(); bindAtt(); };
        const bindAtt = () => { att.querySelectorAll('input[type=checkbox]').forEach(c => c.onchange = () => { st.sel = toggle(st.sel, c.value); re(); att.querySelector(`input[value="${c.value}"]`)?.focus(); });   // L18: one state, updated in place
          att.querySelector('[data-due]')?.addEventListener('click', () => { st.sel = selectGroup(st.sel, due(st.course)); re(); }); att.querySelector('[data-none]').onclick = () => { st.sel = []; re(); }; };
        p.querySelector('[name=course]').onchange = ev => { st.course = ev.target.value; st.sel = []; re(); }; bindAtt(); },
      validate: v => ({ ...(!st.sel.length && { attendees: 'Tick at least one person' }), ...(new Date(v.date + 'Z') < clock() && { date: 'Pick a time in the future' }) }),
      save: v => { const s = { id: uid('s'), course: st.course, date: new Date(v.date + 'Z').toISOString(), attendees: [...st.sel], done: [] }; S.sessions.push(s);
        log('training', 'booked', { id: s.id, ref: course(s.course).name, title: fmtDT(s.date) }, `${s.attendees.length} attendee${s.attendees.length > 1 ? 's' : ''}: ${s.attendees.map(U).join(', ')}`); notify(`${course(s.course).name} booked for ${fmtDT(s.date)}`, '/training'); return s; } }; },
  trResult: arg => { const [p0, c0] = arg.split('|');
    return { type: 'training.result', title: 'Record a training result', kicker: 'Training', submit: 'Save result', rec: v => ({ name: U(v.person || p0), title: course(v.course || c0 || 'c1').name }),
      body: () => `<div class="two">${fld('Person*', `<select name="person">${opt(users.filter(u => S.req[u.id]), p0)}</select>`)}${fld('Course*', `<select name="course">${opt(S.courses, c0)}</select>`, c0 ? 'Filled in from the brief' : '')}</div>
        <div class="fld"><span>Result*</span><div class="seg"><label><input type="radio" name="result" value="Pass" checked>Pass</label><label><input type="radio" name="result" value="Fail">Fail</label></div></div>
        <div class="two">${fld('Date*', `<input type="date" name="date" value="${iso(NOW)}" max="${iso(NOW)}">`)}${fld('Verified by*', `<select name="verifier"><option value="">Choose someone else</option>${opt(users.filter(u => u.id !== me.id), '')}</select>`, 'Someone other than you confirms the evidence')}</div>
        ${fld('Certificate', '<input type="file" name="file" accept=".pdf,image/*">', 'Optional, kept with the record')}`,
      validate: v => ({ ...(!v.verifier && { verifier: 'Pick who verifies it. You can’t verify your own entry' }), ...(v.verifier === v.person && { verifier: 'The person trained can’t verify their own result' }) }),
      save: v => { const ch = []; if (v.result === 'Pass') { const before = cell(v.person, v.course); (S.records[v.person] ||= {})[v.course] = v.date; ch.push({ field: 'valid to', from: before.expires ? fmt(before.expires) : 'never', to: fmt(addMonths(v.date, course(v.course).months)) }); }
        for (const s of S.sessions) if (s.course === v.course && s.attendees.includes(v.person)) s.done = [...new Set([...(s.done || []), v.person])];
        log('training', 'recorded', { id: v.person, ref: U(v.person), title: course(v.course).name }, `${v.result}, verified by ${U(v.verifier)}`, ch); notify(`${U(v.person)}: ${course(v.course).name} ${v.result}`, '/training'); return { id: v.person }; } }; },
  auditSchedule: () => ({ type: 'audit.schedule', title: 'Schedule an audit', kicker: 'Audits', submit: 'Schedule audit', rec: () => ({ ref: seq(S.audits, 'AUD-', 2) }),
    body: () => `${fld('Title*', '<input name="title" value="ISO 9001 internal audit">')}<div class="two">${fld('Type', '<select name="type"><option>Internal</option><option>External</option></select>')}${fld('Date*', `<input type="date" name="date" value="${iso(addDays(NOW, 7))}" min="${iso(NOW)}">`)}</div>
      <div class="two">${fld('Lead auditor*', `<select name="lead">${opt(users, 'u2')}</select>`)}${fld('Standard', '<select name="std"><option>ISO 9001</option><option>ISO 14001</option><option>ISO 45001</option></select>', 'Compliance body list, not business units')}</div>`,
    validate: v => ({ ...(!v.title?.trim() && { title: 'Add a title' }), ...(!v.date && { date: 'Pick a date' }) }),
    save: v => { const a = { id: uid('au'), ref: seq(S.audits, 'AUD-', 2), title: v.title.trim(), type: v.type, date: v.date, completed: null, lead: v.lead }; S.audits.push(a);
      log('audits', 'scheduled', { id: a.id, ref: a.ref, title: a.title }, `${a.type}, ${fmt(a.date)}`, [{ field: 'lead auditor', from: null, to: U(v.lead) }]); notify(`${a.ref} ${a.title} scheduled for ${fmt(a.date)}`, '/audits'); return a; } }),
  auditComplete: id => { const a = S.audits.find(x => x.id === id); return { type: 'audit.complete', title: `Complete ${a.ref}`, kicker: a.title, submit: 'Complete audit', rec: () => ({ ref: a.ref }),
    body: () => `${fld('Findings raised', '<input type="number" name="findings" min="0" value="0">')}${fld('Summary*', '<textarea name="summary" rows="3"></textarea>')}`, validate: v => v.summary?.trim() ? {} : { summary: 'Add a short summary' },
    save: v => { Object.assign(a, { completed: iso(NOW), findings: +v.findings || 0 }); log('audits', 'completed', { id: a.id, ref: a.ref, title: a.title }, `${a.findings} finding${a.findings === 1 ? '' : 's'}`, [{ field: 'next internal audit due', from: null, to: fmt(addMonths(NOW, 12)) }]); return a; } }; },
  supEval: id => { const s = S.suppliers.find(x => x.id === id); return { type: 'supplier.evaluate', title: `Evaluate ${s.name}`, kicker: 'Suppliers', submit: 'Save evaluation', rec: () => ({ title: s.name }),
    body: () => ['Quality', 'Delivery', 'Documents and certificates'].map((k, i) => `<div class="fld"><span>${k}</span><div class="seg five">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="q${i}" value="${n}" ${n === 4 ? 'checked' : ''}>${n}</label>`).join('')}</div></div>`).join('') + fld('Comments', '<textarea name="note" rows="2"></textarea>'),
    save: v => { const sc = (+v.q0 + +v.q1 + +v.q2) / 3; const ch = [{ field: 'score', from: s.score.toFixed(1), to: sc.toFixed(1) }, { field: 'next evaluation', from: fmt(s.evalDue), to: fmt(addMonths(NOW, 12)) }];
      Object.assign(s, { score: sc, evalDue: iso(addMonths(NOW, 12)), status: sc < 3 ? 'Conditional' : 'Approved' }); log('suppliers', 'evaluated', { id: s.id, ref: null, title: s.name }, `${sc.toFixed(1)} / 5`, ch); return s; } }; },
  taskCreate: () => { const st = { sel: [] }; return { type: 'task.create', title: 'New task', kicker: 'Tasks', submit: 'Create task',
    body: () => `${fld('Task*', '<input name="title" maxlength="140">')}<div class="fld" data-field="assignees"><span>Assign to*</span><ul class="people">${users.map(u => `<li><label><input type="checkbox" value="${u.id}"><span><b>${e(u.name)}</b><small>${e(u.role)}</small></span></label></li>`).join('')}</ul></div>${fld('Due*', `<input type="date" name="due" value="${iso(addDays(NOW, 7))}" min="${iso(NOW)}">`)}`,
    mount: p => p.querySelectorAll('.people input').forEach(c => c.onchange = () => st.sel = toggle(st.sel, c.value)),
    validate: v => ({ ...(!v.title?.trim() && { title: 'Name the task' }), ...(!st.sel.length && { assignees: 'Pick at least one person' }) }),
    save: v => { const t = { id: uid('t'), title: v.title.trim(), assignees: [...st.sel], due: v.due, status: 'Pending' }; S.tasks.push(t); log('tasks', 'created', { id: t.id, title: t.title }, `for ${t.assignees.map(U).join(', ')}`, [{ field: 'due', from: null, to: fmt(t.due) }]);
      t.assignees.filter(x => x !== me.id).forEach(() => notify(`Task assigned: ${t.title}`, '/tasks')); return t; } }; },
  taskComplete: id => { const t = S.tasks.find(x => x.id === id); return { type: 'task.complete', title: 'Complete task', kicker: t.title, submit: 'Mark complete',
    body: () => fld('Completion note', '<textarea name="note" rows="3" placeholder="What was done"></textarea>'),
    save: v => { const was = t.status; t.status = 'Completed'; log('tasks', 'completed', { id: t.id, title: t.title }, v.note || null, [{ field: 'status', from: was, to: 'Completed' }]); return t; } }; },
  clauseImplement: id => { const c = S.clauses.find(x => x.id === id); return { type: 'compliance.implement', title: `Implement ${c.id}`, kicker: c.name, submit: 'Mark implemented', rec: v => ({ ref: c.id, title: S.docs.find(d => d.id === v.doc)?.title || 'the evidence' }),
    body: () => fld('Evidence*', `<select name="doc"><option value="">Choose a document</option>${opt(S.docs, '', d => `${d.ref} ${d.title}`)}</select>`, 'Nothing is marked implemented until you confirm'), validate: v => v.doc ? {} : { doc: 'Link the evidence' },
    save: v => { const was = c.status; Object.assign(c, { status: 'Implemented', evidence: v.doc }); log('compliance', 'updated', { id: c.id, ref: c.id, title: c.name }, `Implemented with ${S.docs.find(d => d.id === v.doc).title}`, [{ field: 'status', from: was, to: 'Implemented' }]); return c; } }; },
  docOpen: (id, tab = 'overview') => { const d = S.docs.find(x => x.id === id); const v = latest(d); const ver = verifyLog(d.trail); const mine = d.sigs.find(s => s.user === me.id && !s.signed);
    const tabs = { overview: 'Overview', versions: 'Versions', trail: 'Audit trail', sigs: 'Signatures' };
    return { title: d.title, kicker: d.ref, wide: true,
      body: () => `<div class="dacts"><button type="button" class="btn sm pri" data-sub="docReview">Review</button><button type="button" class="btn sm" data-sub="docVersion">Upload new version</button>${!v.approvedBy ? `<button type="button" class="btn sm" data-sub="docApprove" ${v.by === me.id ? 'disabled title="Someone other than the uploader approves"' : ''}>Approve v${v.v}</button>` : ''}<button type="button" class="btn sm" data-sub="docSignReq">Request signature</button>${mine ? '<button type="button" class="btn sm pri" data-sub="docSign">Sign</button>' : ''}</div>
        <div class="tabs" role="tablist">${Object.entries(tabs).map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === tab}" data-tab="${k}">${l}</button>`).join('')}</div>
        ${tab === 'overview' ? `<dl class="dl"><dt>Version</dt><dd>v${v.v} · ${v.approvedBy ? `approved by ${e(U(v.approvedBy))} ${fmt(v.approvedAt)}` : '<span class="bad">not approved</span>'}</dd><dt>Owner</dt><dd>${e(U(d.owner))}</dd>
          <dt>Review date</dt><dd>${docState(d) === 'overdue' ? `<span class="bad">Overdue since ${fmt(d.review)}</span>` : fmt(d.review)}</dd><dt>Signature conformance</dt><dd>${d.sigs.length ? `${d.sigs.filter(s => s.signed).length} of ${d.sigs.length} signed` : 'No signatures requested'}</dd>
          <dt>File fingerprint (SHA-256)</dt><dd><code>${v.sha ? e(v.sha) : 'Not recorded. Upload a new version to record it'}</code></dd><dt>Audit trail</dt><dd>${ver.ok ? `✓ Chain verified · ${ver.count} events intact` : `⚠ ${e(ver.reason)}`}</dd></dl>`
        : tab === 'versions' ? `<div class="tw"><table><thead><tr><th>Version</th><th>What changed</th><th>By</th><th>Approved</th><th>SHA-256</th></tr></thead><tbody>${[...d.versions].reverse().map(x => `<tr><td>v${x.v}</td><td>${e(x.note)}</td><td>${e(U(x.by))}<br><small>${fmtDT(x.at)}</small></td><td>${x.approvedBy ? `${e(U(x.approvedBy))}<br><small>${fmtDT(x.approvedAt)}</small>` : chip('No', 'warn')}</td><td><code title="${e(x.sha || '')}">${x.sha ? e(x.sha.slice(0, 12)) + '…' : '—'}</code></td></tr>`).join('')}</tbody></table></div>`
        : tab === 'trail' ? `<p class="${ver.ok ? 'okline' : 'bad'}">${ver.ok ? `✓ Chain verified · all ${ver.count} events intact and in order` : '⚠ ' + e(ver.reason)}</p><ol class="trail">${[...d.trail].reverse().map(t => `<li><b>${e(t.actor?.name)}</b> ${e(t.action)} ${e(t.detail || '')}<small>${fmtDT(t.at)} · #${t.seq} · <code>${e(t.hash.slice(0, 10))}</code></small></li>`).join('')}</ol>`
        : `${d.sigs.length ? `<ul class="mini">${d.sigs.map(s => `<li><span class="mdot" style="background:${s.signed ? '#16a34a' : '#d97706'}"></span><span>${e(U(s.user))}</span><time>${s.signed ? 'Signed ' + fmtDT(s.signed) : 'Waiting since ' + fmt(s.requested)}</time></li>`).join('')}</ul>` : '<p class="empty">No signatures requested yet.</p>'}`}`,
      mount: p => { p.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => openPanel(FORMS.docOpen(id, b.dataset.tab))); p.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => openPanel({ ...FORMS[b.dataset.sub](id), back: id })); } }; },
  docReview: id => { const d = S.docs.find(x => x.id === id); return { type: 'document.review', title: 'Review document', kicker: `${d.ref} ${d.title}`, submit: 'Save review', rec: v => ({ title: d.title, next: fmt(v.next) }),
    body: () => `<div class="fld"><span>Outcome*</span><div class="seg col"><label><input type="radio" name="outcome" value="nochange" checked>Reviewed, no change needed</label><label><input type="radio" name="outcome" value="new">It needs a new version</label></div></div>${fld('Next review*', `<input type="date" name="next" value="${iso(addMonths(NOW, 12))}" min="${iso(NOW)}">`)}${fld('Comment', '<textarea name="note" rows="2"></textarea>')}`,
    mount: p => p.querySelectorAll('[name=outcome]').forEach(r => r.onchange = () => { if (r.value === 'new' && r.checked) openPanel(FORMS.docVersion(id)); }),
    save: v => { const ch = [{ field: 'review date', from: fmt(d.review), to: fmt(v.next) }]; d.review = v.next; docEvent(d, 'reviewed', `no change, next review ${fmt(v.next)}`); log('documents', 'updated', { id: d.id, ref: d.ref, title: d.title }, 'Reviewed, no change' + (v.note ? `: ${v.note}` : ''), ch); return d; } }; },
  docVersion: id => { const d = S.docs.find(x => x.id === id); const n = latest(d).v + 1; return { type: 'document.version', title: 'Upload new version', kicker: `${d.ref} ${d.title}`, submit: `Publish v${n}`, rec: () => ({ title: d.title, version: n }),
    body: () => `${fld('File*', '<input type="file" name="file" accept=".pdf,.docx,.xlsx">', 'Its SHA-256 fingerprint is recorded with the version')}${fld('What changed?*', '<textarea name="note" rows="3"></textarea>')}${fld('Next review', `<input type="date" name="next" value="${iso(addMonths(NOW, 12))}">`)}`,
    validate: (v, f) => ({ ...(!f.querySelector('[name=file]').files.length && { file: 'Choose a file to upload' }), ...(!v.note?.trim() && { note: 'Say what changed' }) }),
    save: async (v, f) => { const file = f.querySelector('[name=file]').files[0]; const buf = await file.arrayBuffer(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
      d.versions.push({ v: n, note: v.note.trim(), by: me.id, at: clock().toISOString(), sha: h, approvedBy: null, file: file.name }); d.review = v.next || d.review; docEvent(d, 'uploaded', `version ${n} (${file.name}), SHA-256 ${h.slice(0, 12)}…`);
      log('documents', 'uploaded', { id: d.id, ref: d.ref, title: d.title }, `version ${n}`, [{ field: 'version', from: String(n - 1), to: String(n) }, { field: 'SHA-256', from: null, to: h.slice(0, 16) + '…' }]); notify(`${d.title} v${n} needs approval`, '/documents'); return d; } }; },
  docApprove: id => { const d = S.docs.find(x => x.id === id); const v = latest(d); return { type: 'document.approve', title: `Approve v${v.v}`, kicker: `${d.ref} ${d.title}`, submit: 'Approve', rec: () => ({ title: d.title, version: v.v }),
    body: () => `<p class="note">Uploaded by ${e(U(v.by))} on ${fmtDT(v.at)}: “${e(v.note)}”.</p>${fld('Comment', '<textarea name="note" rows="2"></textarea>')}`,
    save: () => { Object.assign(v, { approvedBy: me.id, approvedAt: clock().toISOString() }); docEvent(d, 'approved', `version ${v.v}`); log('documents', 'approved', { id: d.id, ref: d.ref, title: d.title }, `version ${v.v}`, [{ field: 'approval', from: 'not approved', to: `approved by ${me.name}` }]); return d; } }; },
  docSignReq: id => { const d = S.docs.find(x => x.id === id); const st = { sel: [] }; return { type: 'document.sign-request', title: 'Request signatures', kicker: `${d.ref} ${d.title}`, submit: 'Send requests', rec: () => ({ count: st.sel.length }),
    body: () => `<div class="fld" data-field="signers"><span>Signers*</span><ul class="people">${users.map(u => { const has = d.sigs.find(s => s.user === u.id); return `<li><label><input type="checkbox" value="${u.id}" ${has ? 'disabled' : ''}><span><b>${e(u.name)}</b><small>${has ? (has.signed ? 'Signed' : 'Already asked') : e(u.role)}</small></span></label></li>`; }).join('')}</ul></div>${fld('Sign by', `<input type="date" name="by" value="${iso(addDays(NOW, 7))}">`, 'Reminders go out 2 days before; requests expire after this date')}${fld('Message', '<textarea name="msg" rows="2" placeholder="Please review and sign this document."></textarea>')}`,
    mount: p => p.querySelectorAll('.people input').forEach(c => c.onchange = () => st.sel = toggle(st.sel, c.value)), validate: () => st.sel.length ? {} : { signers: 'Pick at least one person' },
    save: () => { for (const u of st.sel) d.sigs.push({ user: u, requested: clock().toISOString(), signed: null }); docEvent(d, 'requested signatures from', st.sel.map(U).join(', '));
      log('documents', 'updated', { id: d.id, ref: d.ref, title: d.title }, `Signature requested from ${st.sel.map(U).join(', ')}`); st.sel.filter(u => u !== me.id).forEach(u => notify(`${U(u)} asked to sign ${d.title}`, '/documents')); if (st.sel.includes(me.id)) notify(`Please sign ${d.title}`, '/documents'); return d; } }; },
  docSign: id => { const d = S.docs.find(x => x.id === id); return { type: 'document.sign', title: 'Sign document', kicker: `${d.ref} ${d.title}`, submit: 'Sign', rec: () => ({ title: d.title }),
    body: () => `<p class="note">Your signature is stamped on v${latest(d).v} with the date and time, and recorded in the audit trail.</p>${fld('Type your full name to sign*', `<input name="name" autocomplete="name" placeholder="${e(me.name)}">`)}<p class="sigprev" aria-live="polite"></p>`,
    mount: p => { const i = p.querySelector('[name=name]'); i.oninput = () => p.querySelector('.sigprev').textContent = i.value; }, validate: v => v.name?.trim().toLowerCase() === me.name.toLowerCase() ? {} : { name: `Type your name exactly: ${me.name}` },
    save: () => { const s = d.sigs.find(x => x.user === me.id && !x.signed); s.signed = clock().toISOString(); docEvent(d, 'signed', `version ${latest(d).v}`); log('documents', 'signed', { id: d.id, ref: d.ref, title: d.title }, `version ${latest(d).v}`, [{ field: 'signatures', from: `${d.sigs.filter(x => x.signed).length - 1} of ${d.sigs.length}`, to: `${d.sigs.filter(x => x.signed).length} of ${d.sigs.length}` }]); return d; } }; },
};
async function taskAccept(id) { const t = S.tasks.find(x => x.id === id); await run('task.accept', { title: t.title }, async () => { await wait(250); t.status = 'In progress'; log('tasks', 'accepted', { id: t.id, title: t.title }, null, [{ field: 'status', from: 'Pending', to: 'In progress' }]); return t; }); }

// ---------- boot ----------
export function mountApp(el) {
  root = el; root.innerHTML = `<style>${RAISE_CSS}</style>
  <aside class="side" aria-label="iMS OS"><div class="brand"><span class="logo">iMS</span><div><b>iMS OS</b><small>Blue Manufacturing</small></div></div><nav class="nav"></nav><div class="navfoot"></div></aside>
  <div class="mainwrap"><header class="top"><button class="menu" aria-label="Open the menu">☰</button><span class="live" title="Live updates connected"><i></i>Live</span><div class="sp"></div><button class="rate" data-go="/" title="Relyable rating, recalculated after every action"></button>
    <div class="bellw"><button class="bell" aria-label="Notifications" aria-haspopup="true">${svg('M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4')}<span class="n" hidden></span></button><div class="notes" hidden></div></div><span class="me" title="${e(me.name)}">NZ</span></header>
  <main class="main" tabindex="-1"></main></div>
  <aside class="panel" aria-hidden="true" aria-labelledby="ptitle"></aside><div class="scrim" data-close></div><div class="modal" hidden></div><div class="toasts" aria-live="polite"></div>`;
  main = root.querySelector('.main'); seedLog();
  root.addEventListener('click', async ev => {
    const t = ev.target.closest('[data-go],[data-open],[data-close],[data-act],.menu,.bell');
    if (!t || !root.contains(t)) { if (!ev.target.closest('.bellw')) root.querySelector('.notes').hidden = true; return; }
    if (t.matches('[data-go]')) { ev.preventDefault(); const h = t.dataset.go; if (!t.classList.contains('again')) t.closest('.toast')?.remove(); return go(h, { changed: parseChanged(h.includes('?') ? '?' + h.split('?')[1] : '') }); }
    if (t.matches('[data-open]')) { const spec = FORMS[t.dataset.open](t.dataset.arg || ''); spec.from = t.dataset.from; return openPanel(spec); }
    if (t.matches('[data-close]')) { const back = panelState?.back; return back ? openPanel(FORMS.docOpen(back)) : closePanel(); }
    if (t.matches('[data-act=taskAccept]')) return taskAccept(t.dataset.arg);
    if (t.matches('.menu')) return root.querySelector('.side').classList.toggle('open');
    if (t.matches('.bell')) { const n = root.querySelector('.notes'); n.hidden = !n.hidden; if (!n.hidden) { n.innerHTML = `<h3>Notifications</h3>${S.notifications.slice(0, 8).map(x => `<button class="ni ${x.read ? '' : 'unread'}" data-go="${x.href}"><span>${e(x.title)}</span><small>${fmtDT(x.at)}</small></button>`).join('') || '<p class="empty">Nothing new.</p>'}`; S.notifications.forEach(x => x.read = true); setTimeout(renderNav, 1200); } }
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && panelState && root.querySelector('.modal').hidden) closePanel(); });
  const h = (location.hash || '').slice(1); go(h in VIEWS ? h : '/');
}
export const __test = { S, metrics, brief, FORMS };
