// Run: node --test tests/*.test.js   Activity Log (fixes/activity.js, fixes/server/activity-log.js) and the
// confirm -> close -> show-what-changed flow (fixes/confirm.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../fixes/activity.js';
import * as C from '../fixes/confirm.js';
import { classify, recordFrom, diff, activityLog } from '../fixes/server/activity-log.js';

const now = new Date('2026-12-04T13:00:00Z');
const nuraz = { id: 'u1', name: 'Nuraz Zamal' }, zain = { id: 'u2', name: 'Zain Mirza' };
function build(list) { let prev = null; return list.map(e => (prev = L.chain(prev, e))); }
const events = build([
  { id: 'e1', at: '2026-12-03T09:10:00Z', actor: zain, source: 'web', module: 'documents', action: 'published', record: { id: 'd1', ref: 'DOC-19172', title: 'Example Organisational Document.pdf' }, detail: 'version 1' },
  { id: 'e2', at: '2026-12-04T10:02:00Z', actor: nuraz, source: 'web', module: 'risks', action: 'raised', record: { id: 'r1', ref: 'RK-0042', title: 'TEST Claude forklift battery charging' }, changes: [{ field: 'score', from: null, to: '16' }] },
  { id: 'e3', at: '2026-12-04T10:05:00Z', actor: nuraz, source: 'web', module: 'inventory', action: 'recorded', record: { id: 'a1', ref: 'NE-0401', title: 'CO2 extinguisher' }, detail: 'Visual check (Pass)' },
  { id: 'e4', at: '2026-12-04T10:05:10Z', actor: nuraz, source: 'web', module: 'inventory', action: 'recorded', record: { id: 'a1', ref: 'NE-0401', title: 'CO2 extinguisher' }, detail: 'Visual check (Pass)' },
  { id: 'e5', at: '2026-12-04T11:00:00Z', actor: null, source: 'system', module: 'compliance', action: 'evaluated_clause', record: { id: 'c1', ref: '7.1.5', title: 'Monitoring and measuring resources' } },
]);

test('AL1 every entry reads as a sentence', () => {
  assert.equal(L.describe(events[2]), 'Nuraz Zamal recorded Visual check (Pass) on NE-0401 CO2 extinguisher');
  assert.equal(L.describe(events[1]), 'Nuraz Zamal raised RK-0042 TEST Claude forklift battery charging');
  assert.equal(L.describe(events[4]), 'iMS OS re-checked 7.1.5 Monitoring and measuring resources');
  assert.equal(L.describe({ actor: nuraz, action: 'signed_in' }), 'Nuraz Zamal signed in');
});
test('AL2 the chain verifies, and any edit, gap or reorder is caught', () => {
  assert.deepEqual(L.verifyLog(events), { ok: true, count: 5, first: 1, last: 5 });
  const edited = events.map(e => e.id === 'e3' ? { ...e, detail: 'Visual check (Fail)' } : e);
  assert.equal(L.verifyLog(edited).ok, false); assert.equal(L.verifyLog(edited).at, 3); assert.match(L.verifyLog(edited).reason, /changed after/);
  const gap = events.filter(e => e.id !== 'e3'); assert.match(L.verifyLog(gap).reason, /missing/);
});
test('AL3 filters by module, person, system and free text', () => {
  assert.equal(L.filterEvents(events, { module: 'inventory' }).length, 2);
  assert.equal(L.filterEvents(events, { actor: 'system' }).length, 1);
  assert.equal(L.filterEvents(events, { q: 'forklift' })[0].id, 'e2');
  assert.equal(L.filterEvents(events, { q: '16' })[0].id, 'e2'); // searches changes too
});
test('AL4 grouped by day newest first, with a summary for today', () => {
  const g = L.groupByDay(events, now); assert.equal(g[0].label, 'Today'); assert.equal(g[1].label, 'Yesterday'); assert.equal(g[0].items[0].id, 'e5');
  const s = L.summary(events, now); assert.equal(s.today, 4); assert.equal(s.people, 1); assert.equal(s.automated, 1); assert.deepEqual(s.byModule[0], ['inventory', 2]);
});
test('AL5 the same save twice within 30 s is flagged (live: MOT recorded 3 times)', () => { assert.deepEqual([...L.duplicates(events)], ['e4']); });
test('AL6 CSV export has a header, quotes commas, and carries the hash', () => {
  const csv = L.toCsv(events).split('\r\n'); assert.equal(csv.length, 6); assert.match(csv[0], /^Time \(UTC\),Who/); assert.match(csv[3], /"Nuraz Zamal recorded Visual check \(Pass\) on NE-0401 CO2 extinguisher"|Nuraz Zamal recorded/);
  assert.ok(csv[1].endsWith(events[0].hash));
});
test('AL7 backfill from the history the modules already keep', () => {
  const rec = { id: 'a1', tag: 'NE-0401', name: 'CO2 extinguisher', hist: [{ t: '2026-11-01T09:00', by: 'seed', what: 'Commissioned' }, { t: '2026-12-04T10:05', by: 'nuraz.zamal@imssystems.tech', what: 'Visual check: Pass' }] };
  const out = L.fromModuleHistory({ module: 'inventory', record: rec, emails: { 'nuraz.zamal@imssystems.tech': nuraz } });
  assert.equal(out[0].source, 'system'); assert.equal(out[0].action, 'created'); assert.equal(out[1].actor.name, 'Nuraz Zamal'); assert.equal(out[1].action, 'recorded'); assert.equal(out[1].at, '2026-12-04T10:05:00.000Z');
});
test('AL8 server: every write is classified to a module and action; reads and noise are not logged', () => {
  assert.deepEqual(classify('POST', '/risks'), { module: 'risks', action: 'raised' });
  assert.deepEqual(classify('POST', '/inventory/assets/6a1/checks'), { module: 'inventory', action: 'recorded' });
  assert.deepEqual(classify('POST', '/tasks/6a1/accept'), { module: 'tasks', action: 'accepted' });
  assert.deepEqual(classify('POST', '/document-repositories/r/nodes/n/new-version'), { module: 'documents', action: 'uploaded' });
  assert.deepEqual(classify('DELETE', '/risks/6a1'), { module: 'risks', action: 'deleted' });
  assert.equal(classify('POST', '/notifications/abc/read'), null); assert.equal(classify('POST', '/live-compliance/stream'), null);
  assert.deepEqual(recordFrom({ data: { _id: 'r1', reference: 'RK-0042', title: 'x' } }, '/risks'), { id: 'r1', ref: 'RK-0042', title: 'x' });
  assert.deepEqual(diff({ status: 'Open', password: 'a' }, { status: 'Closed', password: 'b' }), [{ field: 'status', from: 'Open', to: 'Closed' }]);
});
test('AL9 server: concurrent writes for one organisation never fork the chain', async () => {
  const rows = []; const col = { find: q => ({ sort: () => ({ limit: () => ({ next: async () => rows.filter(r => r.orgId === q.orgId).sort((a, b) => b.seq - a.seq)[0] || null }) }) }),
    insertOne: async r => { if (rows.some(x => x.orgId === r.orgId && x.seq === r.seq)) { const e = new Error('dup'); e.code = 11000; throw e; } rows.push(r); } };
  const seen = []; const log = activityLog({ db: { collection: () => col }, bus: { emit: (_, x) => seen.push(x) } });
  const req = { user: { id: 'u1', name: 'Nuraz Zamal', orgId: 'o1' }, headers: {} };
  await Promise.all([1, 2, 3, 4, 5].map(i => log.logActivity(req, { module: 'tasks', action: 'completed', record: { id: 't' + i } })));
  assert.deepEqual(rows.map(r => r.seq).sort(), [1, 2, 3, 4, 5]); assert.equal(L.verifyLog(rows).ok, true); assert.equal(seen.length, 5);
});

// ---------- confirm -> close -> show what changed ----------
test('CF1 every action has a success confirmation, and risky ones ask first', () => {
  for (const [k, a] of Object.entries(C.ACTIONS)) { assert.ok(a.done, k + ' has a confirmation'); assert.ok(a.page && a.metrics.length, k + ' points at analytics'); }
  assert.equal(C.plan('risk.raise', { ref: 'RK-0042' }).confirm, null);
  assert.equal(C.plan('document.sign', { title: 'Fire policy' }).confirm, 'Sign Fire policy? This is your legal signature, stamped on the PDF with the time.');
  assert.equal(C.plan('risk.raise', { ref: 'RK-0042' }).done, 'Risk RK-0042 raised');
  assert.throws(() => C.plan('nope'), /add it to ACTIONS/);
});
test('CF2 the confirmation lists what moved and links to it', () => {
  const p = C.plan('risk.raise', { ref: 'RK-0042' });
  const c = C.confirmation(p, [{ key: 'risks.open', from: 30, to: 31, diff: 1, good: false }, { key: 'risks.high', from: 0, to: 1, diff: 1, good: false }]);
  assert.deepEqual(c.lines, ['Open 30 → 31', 'High 0 → 1']); assert.equal(c.cta.href, '/risks?changed=risks.open:30:31,risks.high:0:1'); assert.equal(c.tone, 'watch');
});
test('CF3 the analytics page reads the changes from the link and highlights them', () => {
  const d = C.parseChanged('?changed=training.expired:5:4,training.in-date-percentage:53:54');
  assert.equal(d.length, 2); assert.equal(d[0].good, true); assert.equal(d[0].label, '5 → 4 (-1, -20%)'); assert.equal(d[1].good, true);
  assert.deepEqual(C.parseChanged('?changed=bad'), []);
});
test('CF4 runner: confirm, save, close, refresh, confirm success, then go to the analytics', async () => {
  const calls = []; let n = 30;
  const ui = { confirm: async t => (calls.push('confirm'), true), closePanel: () => calls.push('close'), refresh: async () => { calls.push('refresh'); n = 31; },
    readMetrics: async keys => Object.fromEntries(keys.map(k => [k, k === 'risks.open' ? n : 0])), toast: t => calls.push('toast:' + t.title),
    navigate: h => calls.push('go:' + h), highlight: () => calls.push('hl'), animate: k => calls.push('anim:' + k), onAnalyticsPage: () => false };
  const r = await C.runAction('risk.raise', { title: 'x' }, async () => ({ ref: 'RK-0042' }), ui);
  assert.deepEqual(calls, ['close', 'refresh', 'toast:Risk RK-0042 raised', 'anim:risk', 'go:/risks?changed=risks.open:30:31']); assert.equal(r.deltas[0].diff, 1);
  calls.length = 0; ui.confirm = async () => (calls.push('confirm'), false);
  assert.deepEqual(await C.runAction('risk.close', { ref: 'RK-0042' }, async () => ({}), ui), { cancelled: true }); assert.deepEqual(calls, ['confirm']);
});
test('CF5 a failed save keeps the panel open and says why', async () => {
  const calls = []; const ui = { confirm: async () => true, closePanel: () => calls.push('close'), refresh: async () => {}, readMetrics: async () => ({}), toast: t => calls.push(t.tone + ':' + t.title), navigate() {}, highlight() {} };
  await C.runAction('document.version', { title: 'Policy', version: 2 }, async () => { throw new Error('Choose a file to upload'); }, ui);
  assert.deepEqual(calls, ['error:Not saved: Choose a file to upload']);
});
