// Answers linked to their source record: growth/bids/citations.js and its API
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import * as C from '../growth/bids/citations.js';
import * as E from '../tender/engine.js';
import { SAMPLE_SNAPSHOT as S, SAMPLE_LIBRARY as L } from '../tender/sample-data.js';
import { growthRouter } from '../growth/server/routes.js';

const NOW = new Date('2026-12-05T09:00:00Z'), DATES = { deadline: '2026-12-19', contractStart: '2027-04-01', now: NOW };
const REQ = { ref: '3.2', tags: ['health_safety'], type: 'quality', limit: { kind: 'words', n: 400 } };
const draft = () => E.draftAnswer(REQ, E.matchRequirement(REQ, S, DATES), S, L);
const rec = id => S.records.find(r => r.id === id);

test('CI1 a Tender v2 draft: every specific claim cites a live record, with an in-app link and a proof link', () => {
  const c = C.cite(draft(), S.records, { ...DATES, library: L, proofUrl: x => `https://trust.ims-os.com/proof/${x.recordId}.${x.rev}` });
  assert.equal(c.coverage.pct, 100); assert.ok(c.coverage.claims >= 5);
  assert.deepEqual(c.issues.map(i => i.kind), ['general']);              // the opening line only
  const iso = c.citations.find(x => x.id === 'cert-45001');
  assert.equal(iso.href, '/documents?node=cert-45001'); assert.match(iso.proof, /^https:\/\/trust\.ims-os\.com\/proof\/cert-45001\.[0-9a-f]{8}$/); assert.equal(iso.level, 'warn'); assert.match(iso.note, /before the contract starts/);   // ISO 45001 lapses 14 Feb, contract starts 1 Apr
});
test('CI2 a figure or named standard with no source blocks; a figure not in the cited record blocks', () => {
  const c = C.cite({ text: 'We hold ISO 27001. Our accident frequency rate is 0.12 per 100,000 hours [1].', sources: ['inc'] }, S.records, DATES);
  const kinds = c.issues.map(i => i.kind); assert.ok(kinds.includes('uncited')); assert.ok(kinds.includes('figure-not-in-source'));
  assert.deepEqual(c.issues.find(i => i.kind === 'figure-not-in-source').figures, ['0.12']);
  assert.equal(C.gate([{ ref: '1', cite: c }]).ok, false);
});
test('CI3 a reference to a missing record or an expired certificate blocks; one lapsing before contract start warns', () => {
  const recs = [...S.records, { ...rec('cert-9001'), id: 'old', validTo: '2026-12-10' }, { ...rec('cert-14001'), id: 'soon', validTo: '2027-02-01' }];
  const c = C.cite({ text: 'We are certified to ISO 9001 [1]. Our EMS is certified to ISO 14001 [2]. See also [3].', sources: ['old', 'soon'] }, recs, DATES);
  const kinds = c.issues.map(i => i.kind); assert.ok(kinds.includes('unusable-source')); assert.ok(kinds.includes('broken-ref'));
  const g = C.gate([{ ref: '2.1', cite: c }]); assert.equal(g.ok, false); assert.ok(g.warn.some(w => w.kind === 'lapses-in-contract' && /before the contract starts/.test(w.message)));
});
test('CI4 recheck at sign-off: an edited record warns, an expired or deleted one blocks', () => {
  const c = C.cite(draft(), S.records, { ...DATES, library: L });
  assert.equal(C.recheck(c.citations, S.records, DATES).changes.length, 0);
  const later = S.records.map(r => r.id === 'trn' ? { ...r, statement: r.statement.replace('96%', '91%'), hash: 't2' } : r.id === 'rsk' ? null : r).filter(Boolean);
  const rc = C.recheck(c.citations, later, DATES);
  assert.deepEqual(rc.changes.map(x => x.kind).sort(), ['changed', 'removed']); assert.equal(rc.ok, false);
  const g = C.gate([{ ref: REQ.ref, cite: { ...c, issues: [] }, recheck: rc }]); assert.equal(g.block.length, 1); assert.equal(g.warn[0].kind, 'changed');
});
test('CI5 the export appendix lists each record once, with the answers that cite it', () => {
  const a = C.cite(draft(), S.records, { ...DATES, library: L }), b = C.cite({ text: 'We are certified to ISO 45001 [1].', sources: ['cert-45001'] }, S.records, DATES);
  const rows = C.appendix([{ ref: '3.2', cite: a }, { ref: '4.1', cite: b }]); const iso = rows.find(r => r.id === 'cert-45001');
  assert.deepEqual(iso.answers, ['3.2[1]', '4.1[1]']); assert.equal(iso.status, 'Valid to 14 Feb 2027'); assert.equal(rows.filter(r => r.id === 'cert-45001').length, 1);
});
test('CI6 proof tokens are signed; buyers see current/unchanged, never certificate numbers or the statement', () => {
  const sign = b => createHmac('sha256', 'k').update(b).digest('base64url');
  const t = C.proofPayload({ orgId: 'o1', recordId: 'cert-45001', rev: C.recordRev(rec('cert-45001')), tenderId: 't1' }, sign);
  assert.deepEqual(C.readProof(t, sign), { orgId: 'o1', recordId: 'cert-45001', rev: C.recordRev(rec('cert-45001')), tenderId: 't1' });
  assert.equal(C.readProof(t.replace(/.$/, c => c === 'A' ? 'B' : 'A'), sign), null); assert.equal(C.readProof('nonsense', sign), null);
  const p = C.publicProof(rec('cert-45001'), C.recordRev(rec('cert-45001')), { now: NOW });
  assert.equal(p.status, 'current'); assert.equal(p.unchangedSinceBid, true); assert.ok(!('statement' in p)); assert.ok(!JSON.stringify(p).includes('OHS-22904'));
  assert.equal(C.publicProof({ ...rec('cert-45001'), version: '3' }, C.recordRev(rec('cert-45001')), { now: NOW }).unchangedSinceBid, false);
  assert.equal(C.publicProof(null, 'x').status, 'withdrawn');
});
test('CI7 validity() agrees with the Tender engine on every sample record', () => {
  for (const r of S.records) { const a = C.validity(r, DATES), b = E.freshness(r, DATES); assert.equal(a.usable, b.usable, r.id); assert.equal(a.level, b.level, r.id); }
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

test('CI8 API: cite stores the links, recheck catches a change, the buyer proof link works and is logged', async () => {
  let records = S.records; const db = fakeDb();
  const g = growthRouter({ db, flags: { isOn: () => true }, now: () => NOW, proofSecret: 'test-secret', internal: { evidenceSnapshot: async () => ({ records }), getOrg: async () => ({ name: 'Blue Manufacturing Ltd' }) } });
  const r = g.router(express), pub = g.publicRouter(express); const a = draft();
  const out = await call(r, 'POST', '/bids/cite', { body: { tenderId: 't1', deadline: '2026-12-19', contractStart: '2027-04-01', library: L, answers: [{ ref: '3.2', text: a.text, sources: a.sources }] } });
  assert.equal(out.status, 200); assert.equal(out.body.data.gate.ok, true); assert.equal(out.body.data.gate.coverage.pct, 100);
  const proof = out.body.data.results[0].cite.citations.find(x => x.id === 'cert-45001').proof; assert.match(proof, /^https:\/\/trust\.ims-os\.com\/proof\//);
  const seen = await call(pub, 'GET', '/proof/' + proof.split('/proof/')[1]);
  assert.equal(seen.body.data.status, 'current'); assert.equal(seen.body.data.unchangedSinceBid, true); assert.equal(seen.body.data.supplier, 'Blue Manufacturing Ltd');
  assert.equal(db.cols.trust_views.rows[0].kind, 'proof');
  assert.equal((await call(pub, 'GET', '/proof/abc.def')).status, 404);
  records = S.records.map(x => x.id === 'cert-45001' ? { ...x, validTo: '2026-12-01' } : x);
  const rc = await call(r, 'POST', '/bids/t1/recheck', { body: { deadline: '2026-12-19' } });
  assert.equal(rc.body.data.ok, false); assert.equal(rc.body.data.changes[0].kind, 'lapsed');
  assert.equal((await call(r, 'POST', '/bids/cite', { body: { answers: [] } })).status, 400);
});
