// Run: node --test tests/*.test.js     Reproduces the live-update defects found on 4 Dec 2026, using the real records
// read from app.ims-os.com, and proves the fixed rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../fixes/actions.js';
import { keysToRefresh, streamState } from '../fixes/realtime.js';

const today = new Date('2026-12-04T12:15:00Z');
// Real audits (trimmed): last completed internal audit 10 Oct 2024; AUD-MX8XSCWT-II0V created today for 11 Dec 2026.
const audits = [
  { id: '666ac256f55fc576a2106311', reference: 'AUD-33', type: 'Internal', completed: { status: true, on: '2024-10-10T14:17:57.271Z' } },
  { id: '667532031347978b569ca986', reference: 'AUD-34', type: 'Internal', completed: { status: true, on: '2024-06-21T08:34:28.257Z' } },
  { id: '66695f6305b034f332588e54', reference: 'AUD-28', type: 'Internal', completed: { status: false } }, // "needs a date"
  { id: '66fe892a9028cb8a1dc2bd58', reference: 'AUD-38', type: 'External', completed: { status: false } },
];
const booked = { id: '6b12ac738fb9d20a5332cbc9', reference: 'AUD-MX8XSCWT-II0V', type: 'Internal', startDate: '2026-12-11T00:00:00.000Z', completed: { status: false } };

test('A1 internal audit: before booking it is overdue with "Schedule audit"', () => {
  const i = A.internalAuditItem({ audits, today });
  assert.equal(i.id, 'audit-due-2025-10-10'); assert.equal(i.state, 'open'); assert.equal(i.bucket, 'now'); assert.equal(i.action.label, 'Schedule audit');
  assert.equal(A.clause92Status(i), 'lapsed');
});
test('A2 internal audit: booking it changes the item at once (the defect: it stayed "Schedule audit")', () => {
  const i = A.internalAuditItem({ audits: [...audits, booked], today });
  assert.equal(i.state, 'planned'); assert.equal(i.title, 'Internal audit booked for 11 Dec 2026'); assert.equal(i.action.label, 'Open audit');
  assert.equal(i.bucket, 'week'); assert.equal(A.clause92Status(i), 'risk', 'still at risk until completed, no longer lapsed');
});
test('A3 internal audit: if the booked date passes without completion it is overdue again; completing it clears it', () => {
  const late = A.internalAuditItem({ audits: [...audits, booked], today: new Date('2026-12-15') });
  assert.equal(late.state, 'open'); assert.match(late.title, /booked for 11 Dec 2026 and not completed/);
  const done = A.internalAuditItem({ audits: [...audits, { ...booked, completed: { status: true, on: '2026-12-11T15:00:00Z' } }], today: new Date('2026-12-15') });
  assert.equal(done, null); assert.equal(A.clause92Status(done), 'sus');
});
test('A4 training: booking a refresher does NOT clear an expired competence (the defect: T. Begum vanished)', () => {
  const person = { id: '6b06a889d31bfbc7949f813f', name: 'T. Begum' }, competency = { id: '6b06a87fd31bfbc7949f811e', name: 'RPE face-fit test' };
  const record = { date: '2024-10-26', result: 'Pass' };
  const before = A.competenceItem({ person, competency, record, validMonths: 24, today });
  assert.equal(before.state, 'open'); assert.match(before.title, /expired 26 Oct 2026/);
  const afterBooking = A.competenceItem({ person, competency, record, validMonths: 24, booking: { date: '2026-12-04' }, today });
  assert.ok(afterBooking, 'still listed'); assert.equal(afterBooking.state, 'planned'); assert.equal(afterBooking.action.label, 'Record result'); assert.match(afterBooking.why, /Still not competent/);
  const passed = A.competenceItem({ person, competency, record: { date: '2026-12-04', result: 'Pass' }, validMonths: 24, booking: { date: '2026-12-04' }, today });
  assert.equal(passed, null, 'cleared only when the result is recorded');
});
test('A5 inventory: the action opens the form on the overdue check (the defect: it defaulted to Planned maintenance)', () => {
  const asset = { id: '6b044fb0d31bfbc7949f80b8', tag: 'NE-0201', checks: { 'Planned maintenance': { date: '2026-12-04', result: 'Pass' }, 'Guarding inspection': { date: '2026-01-27', result: 'Pass' } },
    issues: [{ severity: 'high', code: 'overdue', message: 'Guarding inspection overdue (due 2026-07-27)', checkName: 'Guarding inspection' }] };
  assert.equal(A.checkLink(asset.id, 'Guarding inspection'), '/inventory?asset=6b044fb0d31bfbc7949f80b8&tab=checks&check=Guarding%20inspection');
  assert.equal(A.defaultCheck(asset, 'Guarding inspection'), 'Guarding inspection');
  assert.equal(A.defaultCheck(asset, null), 'Guarding inspection', 'with no link parameter, the overdue check is picked, not the first one');
  const fixed = A.applyCheck(asset, { checkName: 'Guarding inspection', date: '2026-12-04', result: 'Pass' }, { 'Guarding inspection': 6, 'Planned maintenance': 12 });
  assert.equal(fixed.nextDue, '2027-06-04');
});
test('A6 inventory 7.1.5: calibration schedules are recognised and a quarantined instrument is not "calibrated"', () => {
  const assets = [{ tag: 'NE-0301', stage: 'In service', checks: { Calibration: {} } }, { tag: 'NE-0302', stage: 'Quarantined', checks: { Calibration: {} } }, { tag: 'NE-0201', stage: 'In service', checks: { 'Guarding inspection': {} } }];
  assert.deepEqual(A.calibration715(assets), { status: 'risk', detail: '1 of 2 measuring instruments not in calibration: NE-0302' });
});
test('A7 suppliers: an evaluation sets the next evaluation date (the defect: evalDue stayed empty)', () => {
  const s = A.afterEvaluation({ id: 'calderdale', evalDue: null, evals: [] }, { date: '2026-12-04', score: 3.3 });
  assert.equal(s.evalDue, '2027-12-04');
});
test('A8 one source for the brief: the header, the list and "See all" agree (the defect: 13/9 vs 11 overdue, 80 vs 82)', () => {
  const items = [...Array(11)].map(() => ({ bucket: 'now' })).concat([...Array(4)].map(() => ({ bucket: 'week' })), [...Array(67)].map(() => ({ bucket: 'later' })));
  const c = A.briefCounts(items);
  assert.equal(c.headline, '15 things need you'); assert.equal(c.sub, '11 overdue, 4 due this week, 67 coming up'); assert.equal(c.total, 82);
});
test('A9 duplicate saves are refused within 30 seconds (MOT recorded 3 times, planned maintenance twice)', () => {
  const recent = [{ body: { asset: 'NE-0601', check: 'MOT', result: 'Pass', date: '2026-12-04' }, at: 1000 }];
  assert.equal(A.isDuplicate(recent, { body: { asset: 'NE-0601', check: 'MOT', result: 'Pass', date: '2026-12-04' }, at: 9000 }), true);
  assert.equal(A.isDuplicate(recent, { body: { asset: 'NE-0601', check: 'MOT', result: 'Pass', date: '2026-12-04' }, at: 45000 }), false);
});
test('A10 every save refreshes the brief, sidebar and rating; live status is honest', () => {
  const k = keysToRefresh('/api/v1/audits').map(x => x[0]);
  for (const key of ['live-compliance', 'nav-summary', 'relyable', 'audits']) assert.ok(k.includes(key), key);
  assert.equal(streamState({ connected: false }).state, 'reconnecting');
  assert.equal(streamState({ connected: true, lastEventAt: Date.now() }).state, 'live');
  assert.equal(streamState({ error: { status: 403 } }).state, 'offline');
  for (const m of ['audits', 'documents', 'incidents', 'risks']) assert.ok(A.REEVALUATE[m].length, m);
});

import * as U from '../fixes/ui.js';
test('A11 training plan: tick boxes toggle; groups add and remove; the default start is the next working morning', () => {
  let a = ['d.brooks']; a = U.toggle(a, 'c.dyer'); a = U.toggle(a, 'a.novak'); a = U.toggle(a, 'd.brooks');
  assert.deepEqual(a, ['c.dyer', 'a.novak']); assert.deepEqual(U.selectGroup(a, ['x', 'c.dyer']), ['c.dyer', 'a.novak', 'x']);
  const d = U.defaultSessionStart(new Date('2026-12-04T12:14:00')); assert.equal(d.getDay(), 1, 'Friday 12:14 -> Monday'); assert.equal(d.getHours(), 9);
});
test('A12 after a save the panel closes, says what changed and what is next, and returns to the brief', () => {
  assert.deepEqual(U.afterSave({ module: 'inventory', what: 'Visual check recorded', next: '4 Jan 2027', from: 'brief' }),
    { closePanel: true, toast: 'Visual check recorded. Next due 4 Jan 2027', action: { label: 'Back to the brief', href: '/' }, refresh: true });
});
test('A13 management reviews: 35 overdue is not "Sustained"; each overdue review is in the brief', () => {
  const reviews = [{ id: 'rely', title: 'Relyable accept MR', date: '2026-11-25', completed: { status: true, on: '2026-11-25' } }, ...[...Array(35)].map((_, i) => ({ id: 'mr' + i, title: 'Subcontractor competence', date: '2026-0' + (1 + (i % 9)) + '-01', completed: { status: false } }))];
  assert.equal(A.reviewItems(reviews, today).length, 35); assert.equal(A.clause93(reviews, today).status, 'risk');
});
test('A14 incidents: one definition feeds the sidebar and dashboard; old P1s reach the brief', () => {
  const inc = [...Array(12)].map((_, i) => ({ id: 'o' + i, displayStatus: 'Open', priority: i < 2 ? 'P1' : 'P2', raisedOn: '2026-07-02' })).concat([...Array(3)].map((_, i) => ({ id: 'e' + i, displayStatus: 'Escalated', priority: 'P1', raisedOn: '2026-07-02' })), [...Array(5)].map((_, i) => ({ id: 'r' + i, displayStatus: 'Resolved', priority: 'P3' })));
  const c = A.incidentCounts(inc); assert.equal(c.total, 20); assert.equal(c.sidebar, '15 open · 5 P1'); assert.equal(c.pulse, '15 open incidents'); assert.ok(c.notInvestigated <= c.total);
  assert.equal(A.incidentItems(inc, today).length, 5);
});
test('A15 risks: unscored registers, missing review dates and anonymous decisions are reported', () => {
  const risks = [...Array(34)].map((_, i) => ({ currentScore: { likelihood: 1, consequence: 1 }, nextReviewDate: null, reviewIntervalMonths: 12, raisedOn: '2026-07-02', accepted: { status: i < 2, by: null, on: null } }));
  assert.deepEqual(A.riskDataIssues(risks).map(x => x.code), ['unscored', 'no-review', 'no-decider']); assert.equal(A.nextRiskReview(risks[0]), '2027-07-02');
});
test('A16 tasks and notifications: overdue is counted, unknown users are named, every action notifies with a link', () => {
  const s = U.taskSummary([{ status: 'Pending', due: '2026-07-17' }, { status: 'Pending', due: '2026-12-06' }, { status: 'Complete', due: '2026-07-09' }], today);
  assert.equal(s.label, '1 overdue'); assert.equal(U.displayUser('68b573d9', {}), 'Former user');
  const n = U.notificationFor({ type: 'inventory.check.recorded', asset: 'NE-0401 CO2 extinguisher', check: 'Visual check', result: 'Pass', next: '4 Jan 2027', assetId: 'x' });
  assert.equal(n.title, 'NE-0401 CO2 extinguisher: Visual check recorded (Pass)'); assert.equal(U.unreadCount([n, { read: true }]), 1);
});
test('A17 after an action, the numbers that moved are highlighted with old -> new, difference and %, coloured by good/bad', () => {
  const d = U.metricDeltas({ 'inventory.overdue': 2, 'inventory.due-soon': 3, 'inventory.active': 14, 'training.in-date-percentage': 53 },
                           { 'inventory.overdue': 1, 'inventory.due-soon': 3, 'inventory.active': 14, 'training.in-date-percentage': 58 });
  assert.deepEqual(d.map(x => [x.key, x.label, x.good]), [['inventory.overdue', '2 → 1 (-1, -50%)', true], ['training.in-date-percentage', '53 → 58 (+5, +9%)', true]]);
  assert.equal(U.metricDeltas({ 'incidents.open': 12 }, { 'incidents.open': 13 })[0].good, false);
});
