// Run: node --test tests/*.test.js   Sidebar numbers (fixes/navsummary.js, fixes/server/nav-summary-v2.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../fixes/navsummary.js';
import { navSummaryV2 } from '../fixes/server/nav-summary-v2.js';

const S = Object.fromEntries(N.navSummary(N.SAMPLE_COUNTS, N.SAMPLE_CLAUSES).map(x => [x.id, x]));
test('NS1 one badge rule: red counts what needs action now, amber only when nothing is overdue, none when nothing to do', () => {
  assert.deepEqual(S.inventory.badge, { value: 2, tone: 'bad' });     // 2 overdue; quarantine is amber in the card (today: a dot)
  assert.deepEqual(S.incidents.badge, { value: 7, tone: 'bad' });     // P1s, not every open incident (today: 16)
  assert.deepEqual(S.reviews.badge, { value: 35, tone: 'bad' });      // today: a dot
  assert.deepEqual(S.audits.badge, { value: 1, tone: 'bad' });        // today: nothing
  assert.deepEqual(S.ofi.badge, { value: 3, tone: 'soon' });          // only unowned: amber
  assert.deepEqual(S.tasks.badge, { value: 8, tone: 'bad' });         // overdue, not "1 due this week"
  assert.deepEqual(S.risks.badge, { value: 1, tone: 'soon' });       // a high risk is amber: managed, not overdue
  assert.equal(N.summarise('ofi', { open: 4 }).badge, null);
  assert.equal(N.summarise('ofi', { open: 4 }).sub, '4 open');
  assert.equal(N.summarise('tasks', {}).sub, 'Nothing to do');
});
test('NS2 the grey line leads with what the badge counts, in the page’s words', () => {
  assert.equal(S.inventory.sub, '2 checks overdue · 1 quarantined');
  assert.equal(S.incidents.sub, '7 P1 open · 3 not investigated');
  assert.equal(S.training.sub, '4 expired · 10 due in 30 days');
  assert.equal(S.ofi.sub, '3 have no owner · 13 open');
  assert.equal(N.summarise('audits', { overdue: 1 }).sub, '1 audit overdue');   // singular
});
test('NS3 the card lists every non-zero line with a link to exactly those items, plus the clause', () => {
  assert.deepEqual(S.inventory.lines.map(l => [l.count, l.label, l.href]), [[2, 'checks overdue', '/inventory/inspections?status=overdue'], [1, 'quarantined', '/inventory/assets?status=quarantined'], [2, 'checks due in 30 days', '/inventory/inspections?status=due-soon']]);
  assert.match(S.inventory.clause.text, /8\.1 has lapsed/); assert.equal(S.inventory.status, 'Needs action');
  assert.equal(S.inventory.aria, 'Inventory. Needs action. 2 checks overdue, 1 quarantined, 2 checks due in 30 days.');
});
test('NS4 NOT BREAKING: v2 items keep the exact shape today’s sidebar reads', () => {
  for (const s of Object.values(S)) { const x = N.toLegacyItem(s);
    assert.equal(typeof x.id, 'string'); assert.equal(typeof x.sub, 'string');
    if (x.badge) { assert.equal(x.badge.kind, 'count'); assert.ok(['bad', 'warn'].includes(x.badge.tone)); assert.equal(typeof x.badge.value, 'number'); }
  }
  assert.deepEqual(N.toLegacyItem(S.ofi).badge, { kind: 'count', value: 3, tone: 'warn' });
});
test('NS5 changes() finds what moved for the flash, better or worse', () => {
  const after = N.navSummary({ ...N.SAMPLE_COUNTS, inventory: { overdueChecks: 1, quarantined: 1, dueSoon: 3 } });
  assert.deepEqual(N.changes(N.navSummary(N.SAMPLE_COUNTS), after), [{ id: 'inventory', from: 2, to: 1, better: true }]);
});
test('NS6 freshness is honest', () => {
  const now = new Date('2026-12-04T14:00:00Z');
  assert.equal(N.freshness('2026-12-04T13:59:52Z', now).text, 'Live · updated 8 s ago');
  assert.equal(N.freshness('2026-12-04T13:57:00Z', now, false).text, 'Updated 3 min ago · live feed off, checking every minute');
});
const run = async (h, query = {}) => { let body; await h({ user: { orgId: 'o1' }, query }, { json: b => (body = b), status() { return this; } }, () => {}); return body; };
const legacyHandler = (req, res) => res.json({ success: true, data: { items: [{ id: 'inventory', sub: '2 checks overdue', badge: { kind: 'dot', tone: 'warn' } }, { id: 'calendar', sub: 'legacy only' }] } });
test('NS7 NOT BREAKING: flag off serves the existing handler untouched', async () => {
  const h = navSummaryV2({ legacyHandler, countsFor: { inventory: async () => N.SAMPLE_COUNTS.inventory }, flags: { isOn: () => false } });
  assert.deepEqual((await run(h)).data.items[0], { id: 'inventory', sub: '2 checks overdue', badge: { kind: 'dot', tone: 'warn' } });
});
test('NS8 NOT BREAKING: flag on keeps legacy modules, and a failing count falls back to the legacy item', async () => {
  const h = navSummaryV2({ legacyHandler, countsFor: { inventory: async () => { throw new Error('db down'); }, tasks: async () => N.SAMPLE_COUNTS.tasks }, flags: { isOn: () => true }, log: {} });
  const items = (await run(h)).data.items; const by = Object.fromEntries(items.map(i => [i.id, i]));
  assert.equal(by.inventory.sub, '2 checks overdue'); assert.equal(by.calendar.sub, 'legacy only'); assert.equal(by.tasks.badge.value, 8); assert.equal(by.tasks.v, 2);
  const only = (await run(h, { modules: 'tasks' })).data.items; assert.deepEqual(only.map(i => i.id), ['tasks']);   // the live path's ?modules= still works
});

test('NS9 product can change what counts per organisation, without a code change', () => {
  N.configure({ training: { missing: 'bad' }, incidents: { open: 'bad' } });
  try { assert.equal(N.summarise('training', N.SAMPLE_COUNTS.training).badge.value, 85); assert.equal(N.summarise('incidents', N.SAMPLE_COUNTS.incidents).badge.value, 20); }
  finally { N.configure({}); }
  assert.equal(N.summarise('training', N.SAMPLE_COUNTS.training).badge.value, 4);
});
test('NS10 live first: a save maps to the sidebar items it changes', () => {
  assert.deepEqual(N.modulesTouched('/api/v1/inventory/assets/6a1/checks'), ['inventory', 'compliance', 'dashboard']);
  assert.deepEqual(N.modulesTouched('https://app.ims-os.com/api/v1/tasks/6a1/accept'), ['tasks', 'dashboard']);
  assert.deepEqual(N.modulesTouched('/api/v1/document-repositories/r/nodes/n/new-version'), ['documents', 'compliance', 'dashboard']);
  assert.deepEqual(N.modulesTouched('/api/v1/notifications/read'), []);
});
test('NS11 the server caches per organisation and a write clears only what it touched', async () => {
  let calls = 0, t = 0; const countsFor = { tasks: async () => (calls++, N.SAMPLE_COUNTS.tasks), ofi: async () => (calls++, N.SAMPLE_COUNTS.ofi) };
  const h = navSummaryV2({ legacyHandler, countsFor, flags: { isOn: () => true }, now: () => t, ttlMs: 15000 });
  await run(h); await run(h); assert.equal(calls, 2);              // second request served from cache
  h.invalidate('o1', ['tasks']); await run(h); assert.equal(calls, 3); // only tasks recomputed
  t = 20000; await run(h); assert.equal(calls, 5);                   // expired after 15 s
  assert.equal(h.stats.requests, 4);
});
