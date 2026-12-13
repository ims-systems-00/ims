// Won work register (growth/won/contracts.js) and full bid review (growth/bids/review.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as W from '../growth/won/contracts.js';
import * as R from '../growth/bids/review.js';
import { cite } from '../growth/bids/citations.js';
import { growthRouter } from '../growth/server/routes.js';

const B = JSON.parse(readFileSync(new URL('../growth/samples/bid-sample.json', import.meta.url))); const NOW = new Date(B.now);
const DATES = { deadline: B.tender.deadline, contractStart: B.tender.contractStart, now: NOW };
const citesFor = (t, recs = B.records) => Object.fromEntries(Object.entries(t.answers).filter(([, a]) => a.text).map(([ref, a]) => [ref, cite(a, recs, DATES)]));

test('WR1 add won work by hand: validated, value worked out, requirements detected from the buyer’s wording', () => {
  assert.deepEqual(Object.keys(W.normaliseContract({}).errors).sort(), ['buyer', 'end', 'start', 'title', 'value']);
  assert.equal(W.normaliseContract({ buyer: 'A', title: 'B', start: '2026-05-01', end: '2026-01-01', totalValue: 1 }).errors.end, 'The end date is before the start');
  const { contract: c } = W.normaliseContract({ buyer: 'Greenway Housing', title: 'Planned maintenance', start: '2025-04-01', end: '2028-03-31', totalValue: '£1,560,000', how: 'direct', requires: ['iso9001', 'nonsense'], otherRequirements: ['DBS checks'] });
  assert.equal(c.annualValue, 520000); assert.deepEqual(c.requires, ['iso9001']); assert.equal(c.source, 'manual'); assert.deepEqual(c.otherRequirements, ['DBS checks']);
  const s = W.suggestRequirements('Suppliers must hold ISO 9001 and ISO 45001, CHAS, and public liability insurance of £10m.');
  assert.deepEqual(s.map(x => x.key).sort(), ['iso45001', 'iso9001', 'publicLiability', 'ssip']); assert.equal(s.find(x => x.key === 'publicLiability').minAmount, 1e7);
});
test('WR2 Won work summary: this year, which evidence won what, renewals coming up', () => {
  const s = W.wonSummary(B.contracts, { now: NOW });
  assert.equal(s.thisYear.count, 3); assert.equal(s.thisYear.viaIMS, 3); assert.equal(s.thisYear.totalValue, 3630000);
  assert.equal(s.wonIt[0].key, 'iso9001'); assert.equal(s.wonIt[0].contracts, 4);
  assert.deepEqual(s.renewals.map(r => [r.id, r.daysLeft]), [['c-ha', 359]]);   // Greenway ends 30 Nov 2027
  assert.deepEqual(W.wonSummary(B.contracts, { now: new Date('2027-12-15') }).renewals.map(r => r.id), ['c-bcc']);
  assert.equal(W.toValueContracts(B.contracts).find(c => c.id === 'c-ha').source, 'manual');
});
test('WR3 a won tender becomes a contract with its requirements', () => {
  const { contract } = W.fromTender({ ...B.tender, status: 'won', contractEnd: '2030-03-31', outcome: { value: 420000, at: '2026-12-20' } }, { now: NOW });
  assert.equal(contract.source, 'tender'); assert.equal(contract.totalValue, 420000); assert.equal(contract.id, 't-st-lifting-2027');
  assert.ok(['iso9001', 'publicLiability', 'employersLiability', 'cyberEssentials', 'modernSlavery', 'loler', 'carbonReductionPlan', 'socialValue'].every(k => contract.requires.includes(k)));
});
test('WR4 review model: sections, statuses, and the three answers that need a person', () => {
  const m = R.reviewModel(B.tender, { cites: citesFor(B.tender), now: NOW });
  assert.deepEqual(m.sections.map(s => s.title), ['Selection questions', 'Technical and quality', 'Social value', 'Environment', 'Commercial']);
  const st = Object.fromEntries(m.items.map(i => [i.ref, i.status]));
  assert.equal(st['1.3'], 'needs-you'); assert.match(m.items.find(i => i.ref === '1.3').why, /Expired/);
  assert.equal(st['2.4'], 'needs-you'); assert.match(m.items.find(i => i.ref === '2.4').why, /confirm mobilisation date/);
  assert.equal(st['4.1'], 'needs-you'); assert.equal(st['5.1'], 'n/a'); assert.equal(st['2.1'], 'draft');
  assert.equal(m.progress.total, 10); assert.equal(m.progress.needsYou, 3); assert.equal(m.canSignOff, false);
  assert.equal(m.items.find(i => i.ref === '2.1').limit.state, 'ok');
});
test('WR5 approve all, fix the rest, sign off; an edit after sign-off withdraws it', () => {
  let t = B.tender; const actor = { id: 'u1', name: 'Reviewer' };
  const all = R.act(t, { action: 'approveAll', actor, now: NOW, cites: citesFor(t) }); t = all.tender;
  assert.equal(all.approved.length, 7); assert.deepEqual(all.skipped.sort(), ['1.3', '2.4', '4.1']);
  assert.equal(R.act(t, { action: 'approve', ref: '2.4', actor, now: NOW, cites: citesFor(t) }).code, 422);
  t = R.act(t, { action: 'edit', ref: '2.4', text: t.answers['2.4'].text.replace('[confirm mobilisation date]', 'Monday 1 March 2027'), actor, now: NOW }).tender;
  t = R.act(t, { action: 'edit', ref: '4.1', text: 'We will publish a carbon reduction plan to the PPN 06/21 format before the contract starts.', actor, now: NOW }).tender;
  const recs = B.records.map(r => r.id === 'trust:ce' ? { ...r, validTo: '2027-11-30', hash: 'c2' } : r);   // renewed certificate uploaded
  for (const ref of ['2.4', '4.1', '1.3']) { const r = R.act(t, { action: 'approve', ref, actor, now: NOW, cites: citesFor(t, recs) }); assert.ok(!r.error, ref + ': ' + r.error); t = r.tender; }
  const m = R.reviewModel(t, { cites: citesFor(t, recs), now: NOW }); assert.equal(m.canSignOff, true); assert.equal(m.status, 'ready-to-sign');
  const so = R.act(t, { action: 'signoff', actor, now: NOW, cites: citesFor(t, recs) }); t = so.tender; assert.equal(so.event.event, 'signed_off');
  assert.equal(R.reviewModel(t, { cites: citesFor(t, recs), now: NOW }).status, 'signed-off');
  t = R.act(t, { action: 'edit', ref: '2.2', text: t.answers['2.2'].text + ' ', actor, now: NOW }).tender;
  const after = R.reviewModel(t, { cites: citesFor(t, recs), now: NOW }); assert.equal(after.signoff, null); assert.equal(after.items.find(i => i.ref === '2.2').status, 'edited');
});
test('WR6 sign-off is refused with blockers; portal copy strips citation markers; full text lists references', () => {
  const r = R.act(B.tender, { action: 'signoff', actor: { name: 'X' }, now: NOW, cites: citesFor(B.tender) }); assert.equal(r.code, 422); assert.ok(r.blockers.length >= 3);
  const pc = R.portalCopy(B.tender); assert.equal(pc.length, 10); assert.ok(!pc.some(p => /\[\d+\]/.test(p.text))); assert.equal(pc.find(p => p.ref === '1.1').text.endsWith('2028.'), true);
  const md = R.fullText(R.reviewModel(B.tender, { cites: citesFor(B.tender), now: NOW }), { appendix: [{ key: 1, label: 'ISO 9001:2015 certificate', status: 'Valid to 14 Mar 2028', verified: 'Verified', answers: ['1.1[1]'] }] });
  assert.match(md, /^# Lifting equipment maintenance/); assert.match(md, /## Evidence references/); assert.match(md, /### 2\.1 Describe how/);
});

// ---------- API ----------
function fakeDb() { const cols = {}; const ok = (d, q) => Object.entries(q).every(([k, v]) => v && typeof v === 'object' && '$ne' in v ? d[k] !== v.$ne : d[k] === v);
  const col = n => cols[n] ||= (() => { const rows = []; const cur = l => ({ toArray: async () => l.map(r => ({ ...r })), sort: () => cur(l), limit: () => cur(l) });
    return { rows, find: q => cur(rows.filter(r => ok(r, q || {}))), findOne: async q => rows.find(r => ok(r, q)) || null, insertOne: async d => { rows.push(structuredClone(d)); },
      updateOne: async (q, u, o = {}) => { let r = rows.find(x => ok(x, q)); if (!r && o.upsert) { r = { ...q }; rows.push(r); } if (r) Object.assign(r, structuredClone(u.$set)); }, createIndex: async () => {} }; })();
  return { collection: col, cols }; }
const express = { Router: () => { const mw = [], routes = []; const add = m => (p, ...h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: h.filter(f => typeof f === 'function') });
  return { use: f => mw.push(f), get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), routes, mw }; }, raw: () => (q, s, n) => n(), json: () => (q, s, n) => n() };
async function call(r, m, path, { body, user = { id: 'u1', orgId: 'o1', name: 'Reviewer' } } = {}) {
  const rt = r.routes.find(x => x.m === m && x.re.test(path)); if (!rt) throw new Error('no route ' + path); const req = { params: path.match(rt.re).groups || {}, query: {}, body, user, ip: '1.2.3.4', get: () => '' }; const out = { status: 200 };
  const res = { status(c) { out.status = c; return this; }, set() { return this; }, json(b) { out.body = b; return this; } };
  const chain = [...r.mw, ...rt.h]; let i = 0; const next = async () => { const f = chain[i++]; if (f) await f(req, res, next); }; await next(); return out; }

test('WR7 API: add won work (feeds Business value), review a bid, refuse export until signed off', async () => {
  const db = fakeDb(); let tender = structuredClone(B.tender); const audit = [], exported = [];
  const g = growthRouter({ db, flags: { isOn: () => true }, now: () => NOW, internal: { evidenceSnapshot: async () => ({ records: B.records }), getTender: async () => structuredClone(tender), saveTender: async (o, t) => { tender = structuredClone(t); }, audit: async (o, id, e) => audit.push(e), exportTender: async () => (exported.push(1), [{ filename: 'response.docx' }]), getOrg: async () => ({ name: 'Blue Manufacturing Ltd' }) } });
  const r = g.router(express);
  assert.equal((await call(r, 'POST', '/contracts', { body: { buyer: 'X' } })).status, 400);
  const add = await call(r, 'POST', '/contracts', { body: { buyer: 'Greenway Housing', title: 'Planned maintenance', start: '2025-04-01', end: '2027-11-30', annualValue: 520000, how: 'direct', requires: ['iso9001', 'publicLiability'] } });
  assert.equal(add.status, 201); const list = await call(r, 'GET', '/contracts'); assert.equal(list.body.data.contracts.length, 1); assert.equal(list.body.data.summary.wonIt[0].key, 'iso9001');
  const val = await call(r, 'GET', '/value'); assert.ok(val.body.data.quality.depends.some(d => d.key === 'publicLiability'));
  assert.deepEqual((await call(r, 'POST', '/contracts/suggest', { body: { text: 'Must hold Cyber Essentials Plus' } })).body.data.map(x => x.key), ['cyberEssentialsPlus']);
  const rv = await call(r, 'GET', '/bids/st-lifting-2027/review'); assert.equal(rv.body.data.progress.needsYou, 3); assert.ok(rv.body.data.appendix.length >= 8);
  const all = await call(r, 'POST', '/bids/st-lifting-2027/review', { body: { action: 'approveAll' } }); assert.equal(all.body.data.approved.length, 7); assert.equal(audit[0], 'answers_approved');
  assert.equal(tender.answers['1.1'].approvedBy, 'Reviewer');
  assert.equal((await call(r, 'POST', '/bids/st-lifting-2027/review', { body: { action: 'signoff' } })).status, 422);
  assert.equal((await call(r, 'POST', '/bids/st-lifting-2027/export')).status, 422); assert.equal(exported.length, 0);
  assert.equal((await call(r, 'GET', '/bids/st-lifting-2027/portal-copy')).body.data.length, 10);
});
