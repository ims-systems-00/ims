// Run: node --test tests/*.test.js   Growth: Opportunities (OCDS feeds, requirements, matching, ingest, inbox)
// and the Trust Centre (documents, readiness, public page), plus the API with an in-memory database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalise, fromPackage, OGL_ATTRIBUTION } from '../growth/opportunities/ocds.js';
import { extractRequirements } from '../growth/opportunities/requirements.js';
import { match, renewals, digest } from '../growth/opportunities/match.js';
import { ingest, buildUrl } from '../growth/opportunities/ingest.js';
import { parseForwarded, inboxAddress, orgFromAddress } from '../growth/opportunities/inbox.js';
import * as TD from '../growth/trust/documents.js';
import { growthRouter } from '../growth/server/routes.js';

const PKG = JSON.parse(readFileSync(new URL('../growth/samples/ocds-sample.json', import.meta.url)));
const NOW = new Date('2026-12-05T09:00:00Z');
const OPPS = fromPackage(PKG); const by = id => OPPS.find(o => o.ocid === id);

test('GR1 a Find a Tender notice becomes one clean opportunity', () => {
  const o = by('ocds-h6vhtk-04a1b2');
  assert.equal(o.id, 'fts:ocds-h6vhtk-04a1b2'); assert.equal(o.stage, 'tender'); assert.equal(o.buyer.name, 'Birmingham City Council');
  assert.deepEqual(o.cpv, ['50532000', '71631300']); assert.deepEqual(o.regions, ['UKG31']); assert.deepEqual(o.value, { amount: 1200000, currency: 'GBP' });
  assert.equal(o.deadline, '2027-01-19T12:00:00Z'); assert.equal(o.documents[0].title, 'Invitation to tender'); assert.match(o.url, /find-tender\.service\.gov\.uk\/Procurement\/ocds-h6vhtk-04a1b2/);
  assert.match(OGL_ATTRIBUTION, /Open Government Licence v3\.0/);
});
test('GR2 several releases of one procurement collapse to the newest', () => { assert.equal(OPPS.filter(o => o.ocid === 'ocds-h6vhtk-04a1b2').length, 1); assert.equal(OPPS.length, 5); });
test('GR3 pipeline and award notices: ITL regions read as UK codes; award gives incumbent and end date', () => {
  const p = by('ocds-h6vhtk-05c3d4'); assert.equal(p.stage, 'pipeline'); assert.deepEqual(p.regions, ['UKG24', 'UKI41']); assert.equal(p.futureNoticeDate, '2027-02-02T00:00:00Z');
  const a = by('ocds-h6vhtk-03a9b8'); assert.equal(a.stage, 'award'); assert.deepEqual(a.award.suppliers, ['Midlands Lifting Services Ltd']); assert.equal(a.award.endDate, '2027-06-30'); assert.equal(a.award.value, 380000);
});
test('GR4 Contracts Finder notices are recognised by their prefix', () => { const o = OPPS.find(o => o.source === 'cf'); assert.equal(o.sourceName, 'Contracts Finder'); assert.equal(o.value.amount, 210000); });
test('GR5 requirements are read from the notice text, with insurance levels and mandatory flags', () => {
  const r = Object.fromEntries(extractRequirements(by('ocds-h6vhtk-04a1b2').text).map(x => [x.key, x]));
  assert.equal(r.iso9001.mandatory, true); assert.equal(r.publicLiability.minAmount, 10e6); assert.equal(r.employersLiability.minAmount, 5e6);
  for (const k of ['carbonReductionPlan', 'modernSlavery', 'socialValue', 'loler']) assert.ok(r[k], k);
  const ea = Object.fromEntries(extractRequirements(by('ocds-h6vhtk-06e5f6').text).map(x => [x.key, x])); assert.equal(ea.iso14001.mandatory, true); assert.ok(ea.cyberEssentials);
  assert.ok(!Object.fromEntries(extractRequirements('Cyber Essentials Plus is required').map(x => [x.key, x])).cyberEssentials);
});

// ---------- Trust Centre ----------
const doc = (type, o = {}) => ({ id: `${type}-1`, orgId: 'o1', type, fileId: 'f', uploadedAt: '2026-06-01T00:00:00Z', ...o });
const DOCS = [doc('publicLiability', { amount: 10e6, validTo: '2027-06-30', issuer: 'Aviva', verifiedAt: '2026-07-01' }), doc('employersLiability', { amount: 10e6, validTo: '2027-06-30', issuer: 'Aviva' }),
  doc('iso9001', { validTo: '2028-03-14', issuer: 'BSI' }), doc('iso45001', { validTo: '2026-12-20', issuer: 'BSI' }), doc('cyberEssentials', { validTo: '2026-11-01', issuer: 'IASME' }),
  doc('carbonReductionPlan', { reviewedAt: '2026-03-01' }), doc('modernSlavery', { reviewedAt: '2026-02-01' }), doc('healthSafetyPolicy', { reviewedAt: '2026-04-01' }), doc('socialValue', { reviewedAt: '2026-04-01' }),
  doc('accounts', { reviewedAt: '2026-05-01' })];
test('GR6 Trust Centre: guesses the type from the file name, checks what each type needs, and tracks expiry', () => {
  assert.deepEqual(TD.suggestType('Aviva Public Liability 2026-27.pdf'), { key: 'publicLiability', confidence: 'high' });
  assert.equal(TD.suggestType('BSI_ISO9001_cert.pdf').key, 'iso9001'); assert.equal(TD.suggestType('CE+ certificate.pdf').key, 'cyberEssentialsPlus'); assert.equal(TD.suggestType('CHAS 2026.pdf').key, 'ssip');
  assert.equal(TD.suggestType('scan001.pdf', 'This is to certify ... ISO 14001:2015').key, 'iso14001');
  assert.deepEqual(Object.keys(TD.validate({ type: 'publicLiability', fileId: 'f' })).sort(), ['amount', 'validTo']);
  assert.ok(TD.validate({ type: 'iso9001', fileId: 'f', validTo: '2028-01-01' }).issuer);
  assert.equal(TD.status(DOCS[3], NOW), 'expiring'); assert.equal(TD.status(DOCS[4], NOW), 'expired'); assert.equal(TD.status(doc('modernSlavery', { reviewedAt: '2025-10-01' }), NOW), 'review-due'); assert.equal(TD.status(DOCS[0], NOW), 'valid');
});
test('GR7 Trust Centre: readiness score, what is missing first, public page only shows what is shared', () => {
  const r = TD.readiness(DOCS, NOW);
  assert.ok(r.score > 40 && r.score < 90, String(r.score)); assert.equal(r.missing[0].pack, 'core'); assert.ok(r.missing.some(m => m.key === 'equalityPolicy'));
  assert.ok(r.attention.some(a => a.key === 'cyberEssentials' && a.status === 'expired'));
  const p = TD.publicView({ name: 'Blue Manufacturing Ltd', slug: 'blue', rating: 742 }, DOCS, {}, NOW);
  assert.ok(!p.items.some(i => i.type === 'accounts'), 'accounts are private by default'); assert.ok(!p.items.some(i => i.type === 'cyberEssentials'), 'expired not shown');
  assert.equal(p.items.find(i => i.type === 'publicLiability').cover, '£10m'); assert.equal(p.items.find(i => i.type === 'publicLiability').verified, true);
  assert.ok(TD.publicView({ name: 'x' }, DOCS, { share: { iso9001: false } }, NOW).items.every(i => i.type !== 'iso9001'));
  assert.deepEqual(TD.reminders([DOCS[3]], NOW).map(x => x.daysBefore), [7]);
});

// ---------- Matching ----------
const ORG = { id: 'o1', profile: { cpv: ['50532'], keywords: ['lifting', 'hoist'], regions: ['UKG'], minValue: 50000, maxValue: 2e6 }, evidence: TD.toEvidence(DOCS, NOW, { loler: { status: 'valid' } }) };
test('GR8 a good fit scores high and says why; a missing mandatory certificate caps it and becomes a gap to close', () => {
  const m = match(by('ocds-h6vhtk-04a1b2'), ORG, NOW);
  assert.equal(m.action, 'bid'); assert.ok(m.score >= 85, String(m.score)); assert.ok(m.reasons.relevant.includes('Category 50532')); assert.ok(m.reasons.have.includes('ISO 9001'));
  const ea = match(by('ocds-h6vhtk-06e5f6'), ORG, NOW);
  assert.equal(ea.action, 'close-gap'); assert.ok(ea.score <= 60); assert.ok(ea.reasons.gaps.some(g => g.key === 'iso14001' && g.mandatory && g.canUpload));
  assert.ok(ea.reasons.gaps.some(g => g.key === 'cyberEssentials' && /expired/.test(g.reason)), 'expired certificate counts as a gap');
});
test('GR9 insurance below the level asked is a gap; closed tenders score zero; pipeline means prepare', () => {
  const low = { ...ORG, evidence: { ...ORG.evidence, publicLiability: { status: 'valid', amount: 5e6 } } };
  assert.ok(match(by('ocds-h6vhtk-04a1b2'), low, NOW).reasons.gaps.some(g => g.reason === 'Public liability insurance: £5m held, £10m asked'));
  assert.equal(match(by('ocds-h6vhtk-04a1b2'), ORG, new Date('2027-02-01')).action, 'closed');
  assert.equal(match(by('ocds-h6vhtk-05c3d4'), ORG, NOW).action, 'prepare');
});
test('GR10 award notices become a re-tender watch: who holds it and when it ends', () => {
  assert.deepEqual(renewals(OPPS, ORG, NOW), [{ oppId: 'fts:ocds-h6vhtk-03a9b8', buyer: 'South Staffs Water', title: 'Lifting and load testing at water treatment works', incumbent: 'Midlands Lifting Services Ltd', value: 380000, endsOn: '2027-06-30' }]);
  const ms = OPPS.map(o => match(o, ORG, NOW)); const d = digest(ms, OPPS, { threshold: 50 });
  assert.equal(d[0].buyer, 'Birmingham City Council'); assert.ok(d.every(x => ['bid', 'close-gap', 'prepare'].includes(x.action)));
});

// ---------- Ingest ----------
const resp = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: k => headers[k] ?? null }, json: async () => body });
test('GR11 ingest follows pages, waits on 429, removes duplicates, and returns a checkpoint', async () => {
  const calls = [], waits = []; const r1 = PKG.releases.slice(0, 3), r2 = PKG.releases.slice(2);
  let n = 0; const fetchImpl = async url => { calls.push(url); n++;
    if (n === 1) return resp(429, null, { 'Retry-After': '2' });
    if (n === 2) return resp(200, { releases: r1, links: { next: `${url}&cursor=MTAw` } });
    return resp(200, { releases: url.includes('cursor=') ? r2 : [] }); };
  const out = await ingest('fts', { from: '2026-12-01T00:00:00Z', to: NOW, stages: ['tender'], fetchImpl, sleep: async ms => waits.push(ms), gapMs: 5 });
  assert.equal(out.opportunities.length, 5); assert.equal(out.pages, 2); assert.deepEqual(waits, [2000, 5]); assert.equal(out.checkpoint, '2026-12-04T11:05:00Z');
  assert.match(calls[0], /updatedFrom=2026-12-01T00%3A00%3A00&updatedTo=2026-12-05T09%3A00%3A00&stages=tender&limit=100/);
});
test('GR12 Find a Tender is asked one stage at a time; Contracts Finder rate limit stops the run safely', async () => {
  const urls = []; await ingest('fts', { from: NOW, to: NOW, fetchImpl: async u => (urls.push(u), resp(200, { releases: [] })), sleep: async () => {} });
  assert.deepEqual(urls.map(u => new URL(u).searchParams.get('stages')), ['planning', 'tender', 'award']);
  const cf = await ingest('cf', { from: NOW, fetchImpl: async () => resp(403, null), sleep: async () => {} }); assert.equal(cf.rateLimited, true); assert.equal(cf.errors[0].retryAfterMs, 300000);
  assert.match(buildUrl('cf', { from: '2025-01-01', stages: ['award'] }), /publishedFrom=2025-01-01T00%3A00%3A00\.000Z&stages=award&limit=100/);
});

// ---------- Forwarding inbox ----------
test('GR13 a forwarded buyer email becomes an opportunity, with deadline, value, portal and requirements', () => {
  assert.equal(inboxAddress('Blue-Manufacturing'), 'bids@blue-manufacturing.ims-os.com'); assert.equal(orgFromAddress('Bids <bids@blue-manufacturing.ims-os.com>'), 'blue-manufacturing');
  const o = parseForwarded({ from: 'nuraz@bluemanufacturing.co.uk', subject: 'Fwd: Supplier onboarding - Ashworth Steel',
    text: '---------- Forwarded message ---------\nFrom: Procurement Team <procurement@ashworth-steel.co.uk>\nPlease complete our supplier questionnaire. Closing date: 15/01/2027 at 12:00. Estimated contract value £380k.\nYou must hold ISO 9001 and public liability insurance of £10m.\nPortal: https://ashworth.proactis.com/supplier/123',
    attachments: [{ filename: 'Supplier questionnaire 2027.xlsx', contentType: 'application/vnd.ms-excel', size: 40213 }] });
  assert.equal(o.kind, 'questionnaire'); assert.equal(o.title, 'Supplier onboarding - Ashworth Steel'); assert.equal(o.buyer.name, 'Procurement Team'); assert.equal(o.deadline, '2027-01-15T12:00:00');
  assert.equal(o.value.amount, 380000); assert.equal(o.portal, 'Proactis'); assert.ok(o.requirements.some(r => r.key === 'publicLiability' && r.minAmount === 10e6)); assert.match(o.id, /^inbox:[0-9a-f]{16}$/);
});

// ---------- API with an in-memory database ----------
function fakeDb() {
  const cols = {}; const get = (o, k) => k.split('.').reduce((a, p) => a?.[p], o);
  const ok = (doc, q) => Object.entries(q).every(([k, v]) => { const x = get(doc, k); if (v && typeof v === 'object' && !Array.isArray(v)) { if ('$ne' in v) return x !== v.$ne; if ('$in' in v) return v.$in.includes(x); } return x === v; });
  const col = name => cols[name] ||= (() => { const rows = []; const cursor = list => ({ toArray: async () => list.map(r => ({ ...r })), sort: s => { const [k, d] = Object.entries(s)[0]; return cursor([...list].sort((a, b) => (get(a, k) > get(b, k) ? d : -d))); }, limit: n => cursor(list.slice(0, n)) });
    const upd = (r, u) => { if (u.$set) Object.assign(r, structuredClone(u.$set)); if (u.$addToSet) for (const [k, v] of Object.entries(u.$addToSet)) { r[k] = r[k] || []; if (!r[k].includes(v)) r[k].push(v); } };
    return { rows, find: q => cursor(rows.filter(r => ok(r, q || {}))), findOne: async q => { const r = rows.find(r => ok(r, q)); return r ? { ...r } : null; }, insertOne: async d => { rows.push(structuredClone(d)); },
      updateOne: async (q, u, o = {}) => { let r = rows.find(r => ok(r, q)); if (!r && o.upsert) { r = Object.fromEntries(Object.entries(q).filter(([, v]) => typeof v !== 'object')); rows.push(r); } if (r) upd(r, u); },
      updateMany: async (q, u) => { for (const r of rows.filter(r => ok(r, q))) upd(r, u); }, createIndex: async () => {} }; })();
  return { collection: col, cols };
}
// A tiny stand-in for express.Router, enough to drive the handlers
const express = { Router: () => { const mw = [], routes = []; const add = m => (p, ...h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: h.filter(f => typeof f === 'function') });
  return { use: f => mw.push(f), get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), routes, mw }; }, raw: () => (q, s, n) => n(), json: () => (q, s, n) => n() };
async function call(r, m, path, { body, query = {}, headers = {}, user = { id: 'u1', orgId: 'o1' } } = {}) {
  const [p] = path.split('?'); const rt = r.routes.find(x => x.m === m && x.re.test(p)); if (!rt) throw new Error(`no route ${m} ${p}`);
  const req = { method: m, path: p, params: p.match(rt.re).groups || {}, query, body, user, ip: '10.0.0.1', get: k => headers[k] }; let out = { status: 200 };
  const res = { status(c) { out.status = c; return this; }, set() { return this; }, json(b) { out.body = b; return this; } };
  const chain = [...r.mw, ...rt.h]; let i = 0; const next = async () => { const f = chain[i++]; if (f) await f(req, res, next); }; await next(); return out;
}
function setup({ on = true } = {}) {
  const db = fakeDb(), created = [], notes = [], events = [];
  const g = growthRouter({ db, storage: { put: async ({ name }) => `file-${name}` }, flags: { isOn: () => on }, bus: { publish: (o, e, d) => events.push(d) }, now: () => NOW, inboundSecret: 's3cret',
    internal: { createTender: async t => (created.push(t), { id: 'tender-1' }), notify: async (o, n) => notes.push(n), growthOrgs: async () => ['o1'], getOrg: async () => ({ name: 'Blue Manufacturing Ltd', rating: 742 }), moduleEvidence: async () => ({ loler: { status: 'valid' } }) } });
  return { db, g, r: g.router(express), pub: g.publicRouter(express), created, notes, events };
}
test('GR14 API: off unless the flag is on; profile validation; matches listed best first with the OGL credit', async () => {
  assert.equal((await call(setup({ on: false }).r, 'GET', '/opportunities')).status, 404);
  const { db, r } = setup(); for (const o of OPPS) await db.collection('growth_opportunities').insertOne(o);
  assert.equal((await call(r, 'PUT', '/profile', { body: { cpv: ['abc'] } })).body.fields.cpv.length > 0, true);
  const p = await call(r, 'PUT', '/profile', { body: { cpv: ['50532'], keywords: ['lifting'], regions: ['UKG'], minValue: 50000, maxValue: 2000000 } }); assert.equal(p.status, 200);
  const list = await call(r, 'GET', '/opportunities'); assert.equal(list.body.attribution, OGL_ATTRIBUTION); assert.equal(list.body.data[0].opportunity.buyer.name, 'Birmingham City Council');
  assert.ok(!('text' in list.body.data[0].opportunity), 'full text is not sent to the browser'); assert.ok(list.body.data.every((x, i, a) => !i || a[i - 1].score >= x.score));
});
test('GR15 API: upload a document, the matches improve at once; start a bid once; feedback teaches the profile', async () => {
  const { db, r, created, events } = setup(); for (const o of OPPS) await db.collection('growth_opportunities').insertOne(o);
  await call(r, 'PUT', '/profile', { body: { cpv: ['50532', '71300'], keywords: ['lifting'], regions: ['UKG', 'UKK'] } });
  const before = (await call(r, 'GET', '/opportunities')).body.data.find(x => x.oppId === 'fts:ocds-h6vhtk-06e5f6');
  const f = await call(r, 'POST', '/trust/files', { body: Buffer.from('%PDF-1.4 iso 14001'), headers: { 'X-File-Name': 'BSI ISO 14001 certificate.pdf' } });
  assert.equal(f.status, 201); assert.equal(f.body.data.suggested.key, 'iso14001'); assert.match(f.body.data.sha256, /^[0-9a-f]{64}$/);
  assert.equal((await call(r, 'POST', '/trust/documents', { body: { type: 'iso14001', fileId: f.body.data.fileId } })).body.fields.validTo.length > 0, true);
  const d = await call(r, 'POST', '/trust/documents', { body: { type: 'iso14001', fileId: f.body.data.fileId, validTo: '2029-01-01', issuer: 'BSI' } }); assert.equal(d.status, 201); assert.equal(d.body.data.status, 'valid');
  const after = (await call(r, 'GET', '/opportunities')).body.data.find(x => x.oppId === 'fts:ocds-h6vhtk-06e5f6');
  assert.ok(!after.reasons.gaps.some(g => g.key === 'iso14001')); assert.ok(after.score >= before.score); assert.ok(events.some(e => e.modules.includes('documents')));
  const s1 = await call(r, 'POST', '/opportunities/fts:ocds-h6vhtk-04a1b2/start-bid'); const s2 = await call(r, 'POST', '/opportunities/fts:ocds-h6vhtk-04a1b2/start-bid');
  assert.equal(s1.status, 201); assert.equal(s2.body.data.existing, true); assert.equal(created.length, 1); assert.ok(created[0].requirements.some(x => x.key === 'iso9001'));
  await call(r, 'POST', '/opportunities/fts:ocds-h6vhtk-06e5f6/feedback', { body: { relevant: false, reason: 'buyer' } });
  assert.deepEqual((await db.collection('growth_profiles').findOne({ orgId: 'o1' })).excludeBuyers, ['Environment Agency']);
  assert.ok(!(await call(r, 'GET', '/opportunities')).body.data.some(x => x.oppId === 'fts:ocds-h6vhtk-06e5f6'));
});
test('GR16 API: public trust page shows only shared, current documents and records the view; buyer requests are checked', async () => {
  const { db, r, pub, notes } = setup(); for (const x of DOCS) await db.collection('trust_documents').insertOne(x);
  assert.equal((await call(r, 'PUT', '/trust/settings', { body: { slug: 'Blue Manufacturing' } })).status, 400);
  await call(r, 'PUT', '/trust/settings', { body: { slug: 'blue-manufacturing', share: { iso45001: false } } });
  const page = await call(pub, 'GET', '/trust/blue-manufacturing', { user: null, query: { ref: 'bid-123' } });
  assert.equal(page.body.data.name, 'Blue Manufacturing Ltd'); assert.ok(!page.body.data.items.some(i => ['accounts', 'iso45001', 'cyberEssentials'].includes(i.type)));
  assert.equal(db.cols.trust_views.rows.length, 1); assert.ok(!('ip' in db.cols.trust_views.rows[0]));
  assert.equal((await call(pub, 'POST', '/trust/blue-manufacturing/request', { user: null, body: { name: 'A' } })).status, 400);
  assert.equal((await call(pub, 'POST', '/trust/blue-manufacturing/request', { user: null, body: { name: 'Sam', email: 'sam@severntrent.co.uk', organisation: 'Severn Trent', documents: ['publicLiability', 'nonsense'] } })).status, 201);
  assert.deepEqual(db.cols.trust_requests.rows[0].documents, ['publicLiability']); assert.match(notes[0].title, /Severn Trent asked for 1 documents/);
});
test('GR17 inbound email needs the secret, then lands as a private, matched opportunity', async () => {
  const { db, g, r } = setup(); await call(r, 'PUT', '/trust/settings', { body: { slug: 'blue-manufacturing' } });
  const res = (o = {}) => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, ...o });
  const msg = { to: ['bids@blue-manufacturing.ims-os.com'], subject: 'Fwd: ITT hoist servicing', text: 'From: Buyer <b@uni.ac.uk>\nDeadline 20 January 2027 5pm. ISO 9001 required.' };
  const bad = res(); await g.inboundEmail({ get: () => 'nope', body: msg }, bad); assert.equal(bad.code, 401);
  const good = res(); await g.inboundEmail({ get: () => 's3cret', body: msg }, good); assert.equal(good.code, 201);
  const o = await db.collection('growth_opportunities').findOne({ id: good.body.data.id }); assert.equal(o.orgId, 'o1'); assert.equal(o.deadline, '2027-01-20T17:00:00');
  const other = await call(r, 'GET', `/opportunities/${encodeURIComponent(o.id)}`, { user: { id: 'x', orgId: 'o2' } }); assert.equal(other.status, 404);
});
test('GR18 the 15-minute job ingests, keeps a checkpoint, and matches for every organisation', async () => {
  const db = fakeDb(); let urls = [];
  const g = growthRouter({ db, storage: {}, flags: { isOn: () => true }, now: () => NOW, internal: { growthOrgs: async () => ['o1'] },
    fetchImpl: async u => (urls.push(u), resp(200, { releases: new URL(u).searchParams.get('stages') === 'tender' ? PKG.releases : [] })) });
  const out = await g.jobs.ingest({ sources: ['fts'] }); assert.equal(out.fts.notices, 5); assert.equal((await db.collection('growth_state').findOne({ id: 'checkpoint:fts' })).at, '2026-12-04T11:05:00Z');
  assert.ok(db.cols.growth_matches.rows.length >= 3);
  urls = []; await g.jobs.ingest({ sources: ['fts'] }); assert.match(urls[0], /updatedFrom=2026-12-04T11%3A05%3A00/);
});
