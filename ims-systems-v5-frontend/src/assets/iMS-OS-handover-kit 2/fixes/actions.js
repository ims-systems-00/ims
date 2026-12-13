// Action centre and live updates: one set of rules for "what needs you", shared by the ALICE brief, the module
// cards, the sidebar and the clause checks, so they always agree. Pure ES module, no dependencies.
//
// The rule every module follows (found broken on 4 Dec 2026):
//   OPEN      something is due or overdue and nothing is planned        -> shows, with the action button
//   PLANNED   it is booked/scheduled for a date, but not done yet       -> still shows, moved to "Booked", button
//             becomes "Record result"/"Open audit"; the clause stays at risk; if the booked date passes, it is
//             overdue again ("Booked for 11 Dec, not completed")
//   DONE      evidence is recorded (audit completed, result recorded, check of THAT type recorded) -> disappears,
//             and the next due date is set so it comes back on time
// Booking never clears an item (T. Begum case). Scheduling always changes it (internal audit case).

const DAY = 864e5;
const d = x => (x instanceof Date ? x : new Date(x));
const iso = x => d(x).toISOString().slice(0, 10);
export const addMonths = (x, m) => { const t = d(x); const r = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + m, t.getUTCDate())); return r; };
export function bucket(due, today = new Date()) {
  if (!due) return 'now';
  const days = Math.floor((d(due) - d(iso(today))) / DAY);
  return days < 0 ? 'now' : days <= 7 ? 'week' : 'later';
}
const fmt = x => d(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// ---------- Audits (ISO 9.2) ----------
// audits: the org's audits as returned by GET /audits (type, startDate, completed.status, completed.on, displayStatus)
export function internalAuditItem({ audits = [], intervalMonths = 12, today = new Date() }) {
  const internal = audits.filter(a => a.type === 'Internal' && !a.deletedAt);
  const done = internal.filter(a => a.completed?.status && a.completed.on).sort((a, b) => d(b.completed.on) - d(a.completed.on))[0];
  const due = done ? addMonths(done.completed.on, intervalMonths) : null;
  const booked = internal.filter(a => !a.completed?.status && a.startDate).sort((a, b) => d(a.startDate) - d(b.startDate));
  const next = booked.find(a => d(a.startDate) >= d(iso(today))) || null;
  const missed = booked.filter(a => d(a.startDate) < d(iso(today)));
  const base = { module: 'audits', clause: '9.2', standards: ['ISO 9001', 'ISO 14001', 'ISO 45001'] };
  if (due && d(due) > d(today) && bucket(due, today) === 'later' && !missed.length) return null; // nothing needed yet
  if (missed.length && !next) {
    const m = missed[missed.length - 1];
    return { ...base, id: `audit-missed-${m.id}`, state: 'open', severity: 'high', due: iso(m.startDate), bucket: 'now', title: `Internal audit ${m.reference} was booked for ${fmt(m.startDate)} and not completed`,
      why: 'A booked audit that does not happen is a finding in itself. Complete it or rebook it.', action: { type: 'navigate', label: 'Open audit', href: `/audits/internal?audit=${m.id}` } };
  }
  if (next) {
    return { ...base, id: `audit-booked-${next.id}`, state: 'planned', severity: due && d(due) < d(today) ? 'med' : 'low', due: iso(next.startDate), bucket: bucket(next.startDate, today),
      title: `Internal audit booked for ${fmt(next.startDate)}`, why: done ? `Last internal audit completed ${fmt(done.completed.on)}. Clause 9.2 stays at risk until this audit is completed.` : 'No internal audit completed yet. Clause 9.2 stays at risk until this audit is completed.',
      action: { type: 'navigate', label: 'Open audit', href: `/audits/internal?audit=${next.id}` } };
  }
  return { ...base, id: `audit-due-${due ? iso(due) : 'never'}`, state: 'open', severity: 'high', due: due ? iso(due) : null, bucket: bucket(due, today),
    title: due && d(due) < d(today) ? 'Internal audit overdue' : 'Internal audit due', why: done ? `Last internal audit completed ${fmt(done.completed.on)}. Audit at planned intervals to show the system works.` : 'No internal audit has been completed.',
    action: { type: 'navigate', label: 'Schedule audit', href: '/audits/internal?create=1&type=Internal' } };
}
export function clause92Status(item) { return !item ? 'sus' : item.state === 'planned' ? 'risk' : 'lapsed'; }

// ---------- Training (ISO 7.2) ----------
// record: latest result for this person+competency { date, result }; validMonths; booking: { date } from person.hist "Booked: ..."
export function competenceItem({ person, competency, record, validMonths, booking, today = new Date() }) {
  if (!validMonths) return null;
  const expiry = record && record.result === 'Pass' ? addMonths(record.date, validMonths) : null;
  const base = { module: 'training', clause: '7.2', standards: ['ISO 9001', 'ISO 14001', 'ISO 45001'], id: `tr-${person.id}-${competency.id}` };
  if (booking && record && d(record.date) >= d(booking.date) && record.result === 'Pass') booking = null; // attended and passed: booking used
  if (expiry && bucket(expiry, today) === 'later') return null;
  const expired = !expiry || d(expiry) < d(today);
  if (booking) {
    const missed = d(booking.date) < d(iso(today));
    return { ...base, state: missed ? 'open' : 'planned', severity: expired ? 'high' : 'med', due: iso(booking.date), bucket: missed ? 'now' : bucket(booking.date, today),
      title: `${person.name}: ${competency.name} ${missed ? `booked for ${fmt(booking.date)}, no result recorded` : `booked for ${fmt(booking.date)}`}${expired ? ` (expired ${expiry ? fmt(expiry) : 'never held'})` : ''}`,
      why: expired ? 'Still not competent until the result is recorded. Keep them off tasks that need it.' : 'Record the result after the session so the new expiry date is set.',
      action: { type: 'navigate', label: 'Record result', href: `/training?person=${person.id}&record=${competency.id}` } };
  }
  return { ...base, state: 'open', severity: expired ? 'high' : 'med', due: expiry ? iso(expiry) : null, bucket: bucket(expiry, today),
    title: `${person.name}: ${competency.name} ${expired ? (expiry ? `expired ${fmt(expiry)}` : 'not held') : `expires ${fmt(expiry)}`}`,
    why: 'ISO 7.2 needs everyone competent for their role. Book the refresher before it lapses.',
    action: { type: 'navigate', label: 'Book refresher', href: `/training?createSession=1&cid=${competency.id}&attendees=${person.id}` } };
}

// ---------- Inventory checks (ISO 7.1.5, 8.1) ----------
// The action must open the form on the check that is due. Before: the form defaulted to the first check type
// ("Planned maintenance"), so the guarding inspection was never recorded.
export function checkLink(assetId, checkName) { return `/inventory?asset=${encodeURIComponent(assetId)}&tab=checks&check=${encodeURIComponent(checkName)}`; }
export function defaultCheck(asset, requested, today = new Date()) {
  const names = Object.keys(asset.schedule || asset.checks || {});
  if (requested && names.includes(requested)) return requested;
  const overdue = (asset.issues || []).find(i => i.code === 'overdue' && i.checkName)?.checkName; if (overdue) return overdue;
  return names[0] || '';
}
// A recorded check only satisfies the schedule entry with the SAME name, and sets that entry's next due date.
export function applyCheck(asset, { checkName, date, result }, intervals = {}) {
  const checks = { ...(asset.checks || {}), [checkName]: { ...(asset.checks?.[checkName] || {}), date, result } };
  const nextDue = Object.entries(checks).map(([n, c]) => intervals[n] ? iso(addMonths(c.date, intervals[n])) : null).filter(Boolean).sort()[0] || asset.nextDue;
  return { ...asset, checks, nextDue, quarantine: result === 'Fail' ? true : asset.quarantine };
}
// Calibration: an asset with a "Calibration" check IS measuring equipment with a calibration schedule (clause 7.1.5).
// A quarantined asset after a failed calibration is NOT "calibrated".
export function calibration715(assets = [], today = new Date()) {
  const meas = assets.filter(a => !a.deletedAt && a.stage !== 'Disposed' && Object.keys(a.schedule || a.checks || {}).some(n => /calibrat/i.test(n)));
  if (!meas.length) return { status: 'not', detail: 'No measuring equipment with calibration schedules' };
  const bad = meas.filter(a => a.stage === 'Quarantined' || (a.issues || []).some(i => i.code === 'overdue' && /calibrat/i.test(i.checkName || '')));
  return bad.length ? { status: 'risk', detail: `${bad.length} of ${meas.length} measuring instruments not in calibration: ${bad.map(a => a.tag).join(', ')}` }
    : { status: 'sus', detail: `All ${meas.length} measuring instruments in calibration` };
}

// ---------- Suppliers (ISO 8.4) ----------
export function afterEvaluation(supplier, evaluation, months = 12) {
  return { ...supplier, evals: [...(supplier.evals || []), evaluation], evalDue: iso(addMonths(evaluation.date, months)) }; // before: evalDue stayed null, so it would never come back
}

// ---------- Brief counts: one source for the header, the list and "See all" ----------
export function briefCounts(items = []) {
  const c = { now: 0, week: 0, later: 0 }; for (const i of items) c[i.bucket] = (c[i.bucket] || 0) + 1;
  return { ...c, total: items.length, needYou: c.now + c.week, headline: `${c.now + c.week} thing${c.now + c.week === 1 ? '' : 's'} need you`, sub: `${c.now} overdue, ${c.week} due this week, ${c.later} coming up` };
}

// ---------- Which clauses to re-check when a module changes ----------
// Clause checks for audits, documents, incidents and risks had not run since 27 Nov 2026: re-run on every write.
export const REEVALUATE = {
  audits: ['9.2', '10.2', '10.1'], documents: ['7.5', '5.2'], incidents: ['9.1', '10.2', '6.1.2'], risks: ['6.1', '6.1.2'], inventory: ['7.1.3', '7.1.5', '8.1'],
  training: ['7.2', '7.3'], suppliers: ['8.4', '8.1.4'], reviews: ['9.3', '6.2'], compliance: ['6.1.3', '9.1.2', '4.3'], ofi: ['10.3'],
};

// ---------- Same submission twice (MOT x3, planned maintenance x2 on 4 Dec) ----------
// Server: honour an Idempotency-Key header (client sends one per form opening). Fallback: refuse an identical body
// for the same record within the window and return the first result.
export function isDuplicate(recent = [], { key, body, at = Date.now() }, windowMs = 30000) {
  const sig = key || JSON.stringify(body);
  return recent.some(r => (r.key || JSON.stringify(r.body)) === sig && at - r.at < windowMs);
}

// ---------- Management reviews (ISO 9.3): 35 overdue showed as "Sustained, 100%" (L22) ----------
export function reviewItems(reviews = [], today = new Date()) {
  return reviews.filter(r => !r.completed?.status && r.date && new Date(r.date) < new Date(iso(today)))
    .map(r => ({ id: `mr-${r.id}`, module: 'reviews', clause: '9.3', standards: ['ISO 9001', 'ISO 14001', 'ISO 45001'], state: 'open', severity: 'high', due: iso(r.date), bucket: 'now',
      title: `Management review overdue: ${r.title}`, why: 'Top management must review the system at planned intervals. An overdue review is a common audit finding.', action: { type: 'navigate', label: 'Hold or reschedule review', href: `/management-reviews?review=${r.id}` } }));
}
export function clause93(reviews = [], today = new Date(), months = 12) {
  const done = reviews.filter(r => r.completed?.status && r.completed.on).sort((a, b) => new Date(b.completed.on) - new Date(a.completed.on))[0];
  const overdue = reviewItems(reviews, today).length;
  if (!done) return { status: 'lapsed', detail: 'No management review completed' };
  if (addMonths(done.completed.on, months) < today) return { status: 'lapsed', detail: `Last management review completed ${fmt(done.completed.on)}` };
  return overdue ? { status: 'risk', detail: `${overdue} scheduled reviews overdue` } : { status: 'sus', detail: `Last review ${fmt(done.completed.on)}` };
}

// ---------- Incidents (ISO 9.1, 10.2): counts from one definition (L23) ----------
export function incidentCounts(incidents = []) {
  const live = incidents.filter(i => !i.deletedAt);
  const open = live.filter(i => i.displayStatus === 'Open').length, escalated = live.filter(i => i.displayStatus === 'Escalated').length;
  const notInvestigated = live.filter(i => i.displayStatus !== 'Resolved' && !i.investigation?.completed).length;
  const p1 = live.filter(i => i.displayStatus !== 'Resolved' && i.priority === 'P1').length;
  return { total: live.length, open, escalated, unresolved: open + escalated, resolved: live.length - open - escalated, notInvestigated, p1,
    sidebar: `${open + escalated} open · ${p1} P1`, pulse: `${open + escalated} open incidents` };
}
export function incidentItems(incidents = [], today = new Date(), p1Days = 7) {
  return incidents.filter(i => i.displayStatus !== 'Resolved' && i.priority === 'P1' && (today - new Date(i.raisedOn || i.createdAt)) / DAY > p1Days)
    .map(i => ({ id: `inc-${i.id}`, module: 'incidents', clause: '10.2', standards: ['ISO 9001', 'ISO 14001', 'ISO 45001'], state: 'open', severity: 'high', due: null, bucket: 'now',
      title: `${i.reference}: P1 "${i.title}" open for ${Math.floor((today - new Date(i.raisedOn || i.createdAt)) / DAY)} days`, why: 'Priority 1 incidents need investigation and corrective action without delay.', action: { type: 'navigate', label: 'Open incident', href: `/incidents?incident=${i.id}` } }));
}

// ---------- Risks: every risk scored 1 x 1, no review dates, decisions without who/when (L24) ----------
export function riskDataIssues(risks = []) {
  const live = risks.filter(r => !r.deletedAt); const issues = [];
  const unscored = live.filter(r => (r.currentScore?.likelihood ?? 1) === 1 && (r.currentScore?.consequence ?? 1) === 1);
  if (live.length && unscored.length / live.length > 0.8) issues.push({ code: 'unscored', count: unscored.length, text: `${unscored.length} of ${live.length} risks are scored 1 x 1. Score likelihood and consequence, or the heat map and risk analytics mean nothing.` });
  const noReview = live.filter(r => !r.nextReviewDate); if (noReview.length) issues.push({ code: 'no-review', count: noReview.length, text: `${noReview.length} risks have no next review date` });
  const anon = live.filter(r => ['accepted', 'mitigated', 'escalated'].some(k => r[k]?.status && (!r[k].by || !r[k].on))); if (anon.length) issues.push({ code: 'no-decider', count: anon.length, text: `${anon.length} risks were accepted, mitigated or escalated with no record of who or when` });
  return issues;
}
export function nextRiskReview(r) { const base = r.lastReviewedOn || r.raisedOn || r.createdAt; return base ? iso(addMonths(base, r.reviewIntervalMonths || 12)) : null; }
