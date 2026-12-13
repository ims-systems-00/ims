// Business value: growth/value/value.js and its API
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as V from '../growth/value/value.js';
import { growthRouter } from '../growth/server/routes.js';

const S = JSON.parse(readFileSync(new URL('../growth/samples/business-sample.json', import.meta.url)));
const NOW = new Date(S.now), IN = { financials: S.financials, evidence: S.evidence, score: S.score, now: NOW, applies: S.applies };

test('VA1 revenue quality: growth, margin, recurring share, concentration (ignoring "other customers"), backlog', () => {
  const q = V.revenueQuality(S.financials, { now: NOW, evidence: S.evidence });
  assert.equal(q.ttm, 6400000); assert.equal(q.growthPct, 10.3); assert.equal(q.margin, 15); assert.equal(q.recurringPct, 62);
  assert.deepEqual(q.topCustomer, { name: 'Customer A (water utility)', pct: 22 }); assert.equal(q.customers, 38);
  assert.ok(q.backlog.m12 > 2e6 && q.backlog.m12 < q.backlog.m24 && q.backlog.m24 <= q.backlog.total);
  assert.equal(q.fromGrowthEngine.contracts, 4);
});
test('VA2 revenue resting on evidence: expired, missing or inside 90 days counts; a normal future expiry does not', () => {
  const q = V.revenueQuality(S.financials, { now: NOW, evidence: S.evidence });
  assert.deepEqual(q.atRisk.map(x => [x.key, x.why]), [['iso45001', 'Expires in 70 days, no renewal booked'], ['carbonReductionPlan', 'Not held'], ['cyberEssentials', 'Expired']]);
  assert.equal(q.atRiskValue, 2170000); assert.ok(!q.atRisk.some(x => x.key === 'iso9001'));
  const booked = S.evidence.map(e => e.key === 'iso45001' ? { ...e, renewalBooked: true } : e);
  assert.ok(!V.revenueQuality(S.financials, { now: NOW, evidence: booked }).atRisk.some(x => x.key === 'iso45001'));
});
test('VA3 due diligence: answered from records; findings carry the usual deal treatment; data room is numbered', () => {
  const dd = V.diligence(S.evidence, { now: NOW, applies: S.applies });
  assert.equal(dd.readiness, 85); assert.equal(dd.counts.items, 27);
  const ce = dd.findings.find(f => f.key === 'cyberEssentials'); assert.equal(ce.status, 'stale'); assert.equal(ce.treatment, 'Specific indemnity');
  assert.equal(dd.findings.find(f => f.key === 'financials').status, 'self');
  assert.equal(dd.dataroom[0].folder, '1 Corporate and ownership'); assert.equal(dd.dataroom[5].items[0].ref, '6.1');
  assert.equal(V.diligence(S.evidence, { now: NOW }).counts.items, 22);   // optional items count only when they apply
});
test('VA4 profile and range: factors explain the position; the range needs the adviser multiple', () => {
  const a = V.assess(IN);
  assert.equal(a.profile.level, 'Moderate'); assert.ok(a.profile.factors.find(f => f.key === 'dependency').effect < 0);
  assert.equal(a.range.low, 4320000); assert.equal(a.range.high, 6240000); assert.ok(a.range.indicative > a.range.low && a.range.indicative < a.range.high);
  assert.match(a.disclaimer, /Not a valuation/);
  assert.equal(V.assess({ ...IN, financials: { ...S.financials, multiple: null } }).range.ready, false);
});
test('VA5 levers rank the fixes; doing them all moves the profile to Low and the position up', () => {
  const L = V.levers(IN); assert.equal(L[0].key, 'cyberEssentials'); assert.ok(L.every((x, i) => !i || L[i - 1].move >= x.move));
  assert.ok(L.some(x => x.kind === 'dependency' && x.key === 'iso45001'));
  let ev = S.evidence.map(e => ({ ...e }));
  for (const l of L) ev = ev.some(e => e.key === l.key) ? ev.map(e => e.key === l.key ? { ...e, verified: true, renewalBooked: true, validTo: e.validTo ? '2027-12-31' : undefined, reviewDate: e.reviewDate && e.reviewDate < '2026-12-06' ? '2027-10-01' : e.reviewDate } : e) : [...ev, { key: l.key, id: 'x', label: l.label, verified: true }];
  const b = V.assess({ ...IN, evidence: ev }); assert.equal(b.profile.level, 'Low'); assert.ok(b.range.indicative > V.assess(IN).range.indicative); assert.equal(b.dd.readiness, 100);
});
test('VA6 weights are published and can be overridden', () => {
  const w = { ...V.WEIGHTS, band: { ...V.WEIGHTS.band, B: -0.3 } };
  assert.ok(V.assess(IN, { weights: w }).profile.position < V.assess(IN).profile.position);
});
test('VA7 investor view: no customer names, no files; revenue and range only when shared', () => {
  const a = V.assess(IN); const v = V.investorView(a, { org: { name: 'Blue Manufacturing Ltd', score: S.score }, share: {}, proofUrl: x => `p/${x.recordId}` });
  assert.equal(v.revenue, null); assert.equal(v.range, null); assert.ok(!JSON.stringify(v).includes('Customer A'));
  assert.equal(v.dataroom[0].items[0].proof, 'p/trust:inc');
  const v2 = V.investorView(a, { org: {}, share: { financials: true, range: true } }); assert.equal(v2.revenue.topCustomerPct, 22); assert.equal(v2.range.low, 4320000); assert.ok(!JSON.stringify(v2).includes('Customer A'));
});

// ---------- API ----------
function fakeDb() { const cols = {}; const ok = (d, q) => Object.entries(q).every(([k, v]) => v && typeof v === 'object' && '$ne' in v ? d[k] !== v.$ne : d[k] === v);
  const col = n => cols[n] ||= (() => { const rows = []; const cur = l => ({ toArray: async () => l.map(r => ({ ...r })), sort: () => cur(l), limit: () => cur(l) });
    return { rows, find: q => cur(rows.filter(r => ok(r, q || {}))), findOne: async q => rows.find(r => ok(r, q)) || null, insertOne: async d => { rows.push(structuredClone(d)); },
      updateOne: async (q, u, o = {}) => { let r = rows.find(x => ok(x, q)); if (!r && o.upsert) { r = { ...q }; rows.push(r); } if (r) Object.assign(r, structuredClone(u.$set)); }, createIndex: async () => {} }; })();
  return { collection: col, cols }; }
const express = { Router: () => { const mw = [], routes = []; const add = m => (p, ...h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: h.filter(f => typeof f === 'function') });
  return { use: f => mw.push(f), get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), routes, mw }; }, raw: () => (q, s, n) => n(), json: () => (q, s, n) => n() };
async function call(r, m, path, { body, user = { id: 'u1', orgId: 'o1' } } = {}) {
  const rt = r.routes.find(x => x.m === m && x.re.test(path)); const req = { params: path.match(rt.re).groups || {}, query: {}, body, user, ip: '1.2.3.4', get: () => '' }; const out = { status: 200 };
  const res = { status(c) { out.status = c; return this; }, set() { return this; }, json(b) { out.body = b; return this; } };
  const chain = [...r.mw, ...rt.h]; let i = 0; const next = async () => { const f = chain[i++]; if (f) await f(req, res, next); }; await next(); return out; }

test('VA8 API: figures validated and saved; investor link expires, can be revoked, and is logged', async () => {
  let t = NOW; const db = fakeDb(); const won = S.financials.contracts.filter(c => c.source === 'growth');
  const g = growthRouter({ db, flags: { isOn: () => true }, now: () => t, proofSecret: 'k', internal: { valueEvidence: async () => S.evidence.filter(e => !['financials', 'contracts'].includes(e.key)), wonContracts: async () => won, getOrg: async () => ({ name: 'Blue Manufacturing Ltd', rating: 742, tier: 3 }) } });
  const r = g.router(express), pub = g.publicRouter(express);
  assert.equal((await call(r, 'PUT', '/value/financials', { body: { years: [{ year: '2025/26' }] } })).status, 400);
  assert.equal((await call(r, 'PUT', '/value/financials', { body: { ...S.financials, multiple: { low: 7, high: 5 } } })).body.fields.multiple.includes('low first'), true);
  const manual = S.financials.contracts.filter(c => c.source !== 'growth');
  const put = await call(r, 'PUT', '/value/financials', { body: { ...S.financials, contracts: manual, applies: S.applies } });
  assert.equal(put.status, 200); assert.equal(put.body.data.quality.ttm, 6400000); assert.equal(put.body.data.quality.fromGrowthEngine.contracts, 4); assert.equal(put.body.data.profile.level, 'Moderate');
  const got = await call(r, 'GET', '/value'); assert.equal(got.body.data.levers[0].key, 'cyberEssentials');
  assert.equal((await call(r, 'POST', '/value/share', { body: {} })).status, 400);
  const sh = await call(r, 'POST', '/value/share', { body: { recipient: 'Sample Capital', financials: false, range: false, days: 14 } }); assert.equal(sh.status, 201);
  const token = sh.body.data.url.split('/value/')[1]; const view = await call(pub, 'GET', '/value/' + token);
  assert.equal(view.body.data.organisation, 'Blue Manufacturing Ltd'); assert.equal(view.body.data.revenue, null); assert.equal(view.body.data.compliance.band, 'B');
  assert.match(view.body.data.dataroom[0].items[0].proof || '', /\/proof\//);
  assert.equal((await call(r, 'GET', '/value/shares')).body.data[0].views, 1); assert.ok(!('tokenHash' in (await call(r, 'GET', '/value/shares')).body.data[0]));
  t = new Date(+NOW + 15 * 864e5); assert.equal((await call(pub, 'GET', '/value/' + token)).status, 404);
  t = NOW; await call(r, 'DELETE', '/value/share/' + sh.body.data.id); assert.equal((await call(pub, 'GET', '/value/' + token)).status, 404);
});
