// Run: node --test tests/*.test.js   Tender portals: Scotland, Wales, TED, SAM.gov, aggregator, polite HTTP,
// cross-portal dedup and lifecycle, raw archive, scheduler, saved searches and alerts, and the API wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { pcs, s2w, monthsBetween, mmYYYY, PCS_TYPES } from '../growth/opportunities/portals/ocds-monthly.js';
import { ted, tedQuery, normaliseTed, pick, stageOfTed } from '../growth/opportunities/portals/ted.js';
import { sam, samUrl, normaliseSam, redact, mdy } from '../growth/opportunities/portals/sam.js';
import { aggregatorAdapter, verifyWebhook } from '../growth/opportunities/portals/aggregator.js';
import { fetchJson, retryAfterMs, backoffMs, PortalError } from '../growth/opportunities/portals/http.js';
import { PORTALS, DEFAULT_SCHEDULE } from '../growth/opportunities/portals/index.js';
import { dedupHash, normName, normTitle, mergeOpportunity, findExisting, relatedOcids } from '../growth/opportunities/dedup.js';
import { rawKey, archivePages } from '../growth/opportunities/archive.js';
import { runPortal, duePortals, scheduleFrom, portalStatus, overviewFeeds } from '../growth/opportunities/pipeline.js';
import { validateSearch, matchSaved, alertsFor, regionCodes } from '../growth/opportunities/alerts.js';
import { toRow } from '../growth/opportunities/canonical.js';
import { normalise, fromPackage } from '../growth/opportunities/ocds.js';
import { growthRouter } from '../growth/server/routes.js';

const load = n => JSON.parse(readFileSync(new URL(`../growth/samples/portals/${n}-sample.json`, import.meta.url)));
const PCS = load('pcs'), FTS = load('fts'), S2W = load('s2w'), TED = load('ted'), SAM = load('sam');
const NOW = new Date('2026-12-15T10:00:00Z');
const resp = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: k => headers[k] ?? null }, json: async () => body });
const noSleep = async () => {};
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

// ---------- Scotland and Wales ----------
test('TP1 Scotland and Wales: month windows, one notice type per call, OCDS output, Welsh API in English', () => {
  assert.equal(mmYYYY('2026-12-15T10:00:00Z'), '12-2026');
  assert.deepEqual(monthsBetween('2026-11-20T00:00:00Z', NOW), ['11-2026', '12-2026']);
  assert.deepEqual(monthsBetween('2025-01-01T00:00:00Z', NOW, 3), ['09-2026', '10-2026', '11-2026', '12-2026'].slice(-4));
  assert.equal(pcs.url('12-2026', 2), 'https://api.publiccontractsscotland.gov.uk/v1/Notices?dateFrom=12-2026&noticeType=2&outputType=0');
  assert.equal(s2w.url('12-2026', 51), 'https://api.sell2wales.gov.wales/v1/Notices?dateFrom=12-2026&noticeType=51&outputType=0&locale=2057');
  assert.ok(PCS_TYPES.tender.includes(2) && PCS_TYPES.award.includes(3) && PCS_TYPES.pipeline.includes(1));
});

test('TP2 Public Contracts Scotland: newer releases only, mapped with region, value range, incumbent, portal link', async () => {
  const urls = []; const fetchImpl = async u => (urls.push(u), resp(200, new URL(u).searchParams.get('noticeType') === '2' || new URL(u).searchParams.get('noticeType') === '3' ? PCS : { releases: [] }));
  const run = await pcs.fetchSince({ from: '2026-12-01T00:00:00Z', to: NOW, stages: ['tender', 'award'], fetchImpl, sleep: noSleep });
  assert.equal(run.errors.length, 0); assert.equal(run.pages, PCS_TYPES.tender.length + PCS_TYPES.award.length);
  const t = run.opportunities.find(o => o.ocid === 'ocds-r6ebe6-0000812345');
  assert.equal(t.id, 'pcs:ocds-r6ebe6-0000812345'); assert.equal(t.sourceName, 'Public Contracts Scotland'); assert.equal(t.stage, 'tender');
  assert.deepEqual(t.regions, ['UKM82']); assert.equal(t.valueMin, 480000); assert.equal(t.valueMax, 640000); assert.equal(t.deadline, '2027-01-22T12:00:00Z');
  assert.match(t.url, /publiccontractsscotland\.gov\.uk\/search\/show/);
  const a = run.opportunities.find(o => o.ocid === 'ocds-r6ebe6-0000799001'); assert.equal(a.stage, 'award'); assert.deepEqual(a.award.suppliers, ['Caledonian Lifting Ltd']); assert.equal(a.award.endDate, '2029-12-31');
  assert.ok(!run.opportunities.some(o => o.ocid === 'ocds-r6ebe6-0000700000'), 'releases before the checkpoint are dropped');
  assert.equal(run.checkpoint, '2026-12-10T09:30:00Z'); assert.equal(run.raw.length, run.pages);
});

test('TP3 Sell2Wales: dual-published notices keep the Find a Tender ocid but are labelled Sell2Wales; site notices too', () => {
  const opps = fromPackage(S2W, { source: 's2w' });
  const dual = opps.find(o => o.ocid === 'ocds-h6vhtk-05e0ba'); assert.equal(dual.source, 's2w'); assert.equal(dual.id, 's2w:ocds-h6vhtk-05e0ba'); assert.match(dual.url, /sell2wales\.gov\.wales\/search/);
  const site = opps.find(o => o.ocid === 'ocds-kuma6s-152515'); assert.equal(site.sourceName, 'Sell2Wales'); assert.equal(site.value.amount, 66120);
  const noLink = normalise({ ocid: 'ocds-kuma6s-1', tender: { title: 'x' } }, { source: 's2w' }); assert.equal(noLink.url, 'https://api.sell2wales.gov.wales/v1/Notice?id=ocds-kuma6s-1&locale=2057');
});

test('TP4 a cancellation is read as cancelled', () => {
  assert.equal(normalise({ ocid: 'ocds-h6vhtk-1', tag: ['tenderCancellation'], tender: { title: 'x' } }).stage, 'cancelled');
  assert.equal(normalise({ ocid: 'ocds-h6vhtk-1', tag: ['tender'], tender: { title: 'x', status: 'cancelled' } }).stage, 'cancelled');
});

// ---------- TED and SAM.gov ----------
test('TP5 TED: expert query by publication date, iteration paging, English picked from language maps', async () => {
  assert.equal(tedQuery({ from: '2027-01-04T00:00:00Z', to: '2027-01-05T23:00:00Z', extra: 'buyer-country IN (IRL)' }), 'publication-date>=20270104 AND publication-date<=20270105 AND (buyer-country IN (IRL))');
  const bodies = []; const fetchImpl = async (u, init) => { const b = JSON.parse(init.body); bodies.push(b); return resp(200, b.iterationNextToken ? { notices: [], iterationNextToken: null } : TED); };
  const run = await ted.fetchSince({ from: '2027-01-04T00:00:00Z', to: new Date('2027-01-06T00:00:00Z'), settings: { tedQuery: 'buyer-country IN (IRL FRA)' }, fetchImpl, sleep: noSleep });
  assert.equal(init(bodies[0]).method, undefined); assert.equal(bodies.length, 2); assert.equal(bodies[0].paginationMode, 'ITERATION'); assert.equal(bodies[0].limit, 250); assert.equal(bodies[1].iterationNextToken, 'tok-1');
  const o = run.opportunities.find(x => x.id === 'ted:012345-2027');
  assert.equal(o.title, 'Inspection and maintenance of lifting equipment'); assert.equal(o.buyer.name, 'Dublin City Council'); assert.equal(o.buyer.region, 'IRL');
  assert.equal(o.deadline, '2027-02-10T12:00:00Z'); assert.deepEqual(o.cpv, ['50532000', '42400000']); assert.deepEqual(o.value, { amount: 850000, currency: 'EUR' });
  assert.equal(o.stage, 'tender'); assert.match(o.documents[0].url, /pdf$/); assert.equal(o.url, 'https://ted.europa.eu/en/notice/-/detail/012345-2027');
  const fr = run.opportunities.find(x => x.id === 'ted:012399-2027'); assert.equal(fr.title, 'Attribution: entretien des ascenseurs'); assert.equal(fr.stage, 'award');
  assert.equal(run.checkpoint, '2027-01-06T00:00:00.000Z');
  function init(b) { return { method: b.method }; }
});
test('TP6 TED helpers', () => {
  assert.equal(pick({ fra: 'a', eng: 'b' }), 'b'); assert.equal(pick([{ deu: ['x'] }]), 'x'); assert.equal(pick(null), null);
  assert.equal(stageOfTed('pin-only'), 'pipeline'); assert.equal(stageOfTed('can-social'), 'award'); assert.equal(stageOfTed('cn-standard'), 'tender');
  assert.equal(normaliseTed({}), null);
});

test('TP7 SAM.gov: key required, US dates, key never archived, fields mapped, one-year window', async () => {
  assert.equal(mdy('2027-01-04T10:00:00Z'), '01/04/2027');
  const u = samUrl({ key: 'SECRET', from: '2027-01-01', to: '2027-01-05', offset: 0 }); assert.match(u, /postedFrom=01%2F01%2F2027&postedTo=01%2F05%2F2027&limit=1000&offset=0/); assert.equal(redact(u).includes('SECRET'), false);
  const skipped = await sam.fetchSince({ from: NOW, to: NOW, key: '', fetchImpl: async () => { throw new Error('no call'); } }); assert.equal(skipped.skipped, true);
  const urls = []; const run = await sam.fetchSince({ from: '2025-01-01T00:00:00Z', to: new Date('2027-01-06T00:00:00Z'), key: 'SECRET', fetchImpl: async x => (urls.push(x), resp(200, SAM)), sleep: noSleep });
  assert.match(urls[0], /postedFrom=01%2F07%2F2026/, 'clamped to one year'); assert.ok(run.raw.every(r => !r.url.includes('SECRET')));
  const o = run.opportunities.find(x => x.id === 'sam:a1b2c3d4e5');
  assert.equal(o.buyer.name, 'W6QK ACC-RSA'); assert.equal(o.buyer.department, 'DEPT OF DEFENSE'); assert.equal(o.deadline, '2027-02-03T22:00:00.000Z', '17:00 Eastern is 22:00 UTC'); assert.equal(o.published, '2027-01-04T10:15:00Z'); assert.deepEqual(o.naics, ['541350']); assert.equal(o.buyer.region, 'US-AL');
  assert.equal(o.stage, 'tender'); assert.equal(o.setAside, 'Total Small Business Set-Aside (FAR 19.5)');
  const a = run.opportunities.find(x => x.id === 'sam:f6g7h8i9j0'); assert.equal(a.stage, 'award'); assert.deepEqual(a.award.suppliers, ['Rocky Mountain Hoist LLC']); assert.deepEqual(a.value, { amount: 148500, currency: 'USD' });
  assert.equal(run.checkpoint, '2027-01-06T00:00:00.000Z');
});

// ---------- HTTP ----------
test('TP8 polite HTTP: Retry-After, back-off with jitter, retries then success, hard stop, non-JSON', async () => {
  assert.equal(retryAfterMs(resp(429, null, { 'Retry-After': '7' })), 7000);
  assert.equal(retryAfterMs(resp(429, null, { 'Retry-After': new Date(Date.now() + 60000).toUTCString() })) > 50000, true);
  assert.equal(retryAfterMs(resp(429, null)), null);
  assert.equal(backoffMs(0, { rand: () => 0.5 }), 2000); assert.equal(backoffMs(20, { rand: () => 1 }), 360000);
  const waits = []; let n = 0; const fetchImpl = async () => (++n < 3 ? resp(429, null, { 'Retry-After': '5' }) : resp(200, { ok: 1 }));
  assert.deepEqual(await fetchJson('https://x', {}, { fetchImpl, sleep: async ms => waits.push(ms), rand: () => 0.5 }), { ok: 1 }); assert.deepEqual(waits, [5000, 5000]);
  await assert.rejects(fetchJson('https://x', {}, { fetchImpl: async () => resp(403, null), sleep: noSleep, hardLimit: r => (r.status === 403 ? 300000 : 0) }), e => e instanceof PortalError && e.rateLimited && e.retryAfterMs === 300000);
  await assert.rejects(fetchJson('https://x', {}, { fetchImpl: async () => resp(503, null), sleep: noSleep, retries: 1 }), /Gave up after 2 tries/);
  await assert.rejects(fetchJson('https://x', {}, { fetchImpl: async () => ({ ...resp(200, null), json: async () => { throw new SyntaxError('x'); } }), sleep: noSleep }), /not JSON/);
});

// ---------- Dedup and lifecycle ----------
test('TP9 dedup key: same buyer, title and deadline day give one hash, whatever the case, punctuation or "Council"', () => {
  const a = { buyer: { name: 'Cardiff Council' }, title: 'Passenger Lift Maintenance – Lot 2 (Schools)', deadline: '2027-02-05T12:00:00Z' };
  const b = { buyer: { name: 'CARDIFF COUNCIL' }, title: 'Passenger lift maintenance - Lot 2 (schools)', deadline: '2027-02-05T17:00:00Z' };
  assert.equal(dedupHash(a), dedupHash(b)); assert.match(dedupHash(a), /^[0-9a-f]{64}$/);
  assert.notEqual(dedupHash(a), dedupHash({ ...b, deadline: '2027-02-06T12:00:00Z' }));
  assert.equal(dedupHash({ ...a, deadline: null }), null, 'no deadline, no fallback merge');
  assert.equal(normName('The Borough Council of Wrexham'), 'wrexham'); assert.equal(normTitle('Lot 2: Lifts & Hoists'), 'lot2 lifts and hoists');
});
test('TP10 lifecycle: stage only moves forward, cancellation wins, gaps filled, first id kept, changes reported', () => {
  const t = fromPackage(PCS, { source: 'pcs' }).find(o => o.ocid === 'ocds-r6ebe6-0000812345');
  const { record: r1, changes: c1 } = mergeOpportunity(null, t, NOW); assert.deepEqual(c1, ['new']); assert.equal(r1.alsoOn.length, 1);
  const award = { ...t, releaseDate: '2027-03-01T00:00:00Z', stage: 'award', award: { suppliers: ['A Ltd'], value: 600000 } };
  const { record: r2, changes: c2 } = mergeOpportunity(r1, award, NOW); assert.equal(r2.stage, 'award'); assert.ok(c2.includes('stage:award') && c2.includes('award'));
  const back = mergeOpportunity(r2, { ...t, releaseDate: '2027-03-02T00:00:00Z', stage: 'tender' }, NOW); assert.equal(back.record.stage, 'award');
  const moved = mergeOpportunity(r1, { ...t, releaseDate: '2026-12-20T00:00:00Z', deadline: '2027-01-29T12:00:00Z' }, NOW); assert.ok(moved.changes.includes('deadline')); assert.equal(moved.record.deadline, '2027-01-29T12:00:00Z');
  const canc = mergeOpportunity(r1, { ...t, releaseDate: '2026-12-21T00:00:00Z', stage: 'cancelled' }, NOW); assert.equal(canc.record.stage, 'cancelled'); assert.ok(canc.changes.includes('cancelled'));
  const fts = fromPackage(FTS, { source: 'fts' }).find(o => o.ocid === 'ocds-h6vhtk-07aa11');
  const x = mergeOpportunity(r1, fts, NOW); assert.equal(x.record.id, 'pcs:ocds-r6ebe6-0000812345'); assert.equal(x.record.alsoOn.length, 2); assert.ok(x.changes.includes('also:fts'));
  assert.equal(x.record.title, 'Maintenance and LOLER Inspection of Lifting Equipment'); assert.match(x.record.description, /120 council buildings/, 'a cross-posted stub never replaces the real description');
});
test('TP11 cross-portal link: a Find a Tender record pointing at a Scottish notice carries that ocid; frameworks and text never do', () => {
  const fts = fromPackage(FTS, { source: 'fts' }).find(o => o.ocid === 'ocds-h6vhtk-07aa11'); assert.deepEqual(relatedOcids(fts), ['ocds-r6ebe6-0000812345']);
  const callOff = normalise({ ocid: 'ocds-h6vhtk-0aaaaa', relatedProcesses: [{ relationship: ['framework'], identifier: 'ocds-h6vhtk-0bbbbb' }], tender: { title: 'Call-off', description: 'Replaces contract ocds-h6vhtk-0ccccc' } });
  assert.deepEqual(callOff.relatedOcids, []); assert.deepEqual(relatedOcids(callOff), []);
});

// ---------- Pipeline ----------
function pipelineDeps() { const db = fakeDb(), stored = []; return { db, opps: db.collection('growth_opportunities'), state: db.collection('growth_state'), rawStore: { put: async (key, bytes) => (stored.push({ key, size: bytes.length }), `s3://ims-tenders/${key}`) }, stored }; }
const byType = (pkg, types) => async u => { const p = new URL(u).searchParams; return resp(200, !p.get('noticeType') || types.includes(+p.get('noticeType')) ? pkg : { releases: [] }); };
test('TP12 pipeline: Scotland then Find a Tender cross-post → one record; Wales dual-post by ocid; Cardiff by hash', async () => {
  const d = pipelineDeps(); const base = { ...d, now: () => NOW, sleep: noSleep };
  const r1 = await runPortal('pcs', { ...base, stages: ['tender'], fetchImpl: byType(PCS, [2]) });
  assert.equal(r1.created, 2, 'the open tender and the award (the October notice is too old)'); assert.equal(r1.archived, r1.pages); assert.match(d.stored[0].key, /^tenders\/raw\/pcs\/2026\/12\/15\//);
  const r2 = await runPortal('fts', { ...base, stages: ['tender'], fetchImpl: async u => resp(200, new URL(u).searchParams.get('stages') === 'tender' ? FTS : { releases: [] }) });
  assert.equal(r2.notices, 3); assert.equal(r2.merged, 1, 'the Glasgow cross-post merges by link'); assert.equal(r2.created, 2);
  const r3 = await runPortal('s2w', { ...base, stages: ['tender'], fetchImpl: byType(S2W, [2]) });
  assert.equal(r3.merged, 2, 'Transport for Wales by ocid, Cardiff by hash'); assert.equal(r3.created, 1, 'the site notice is new');
  const rows = d.db.cols.growth_opportunities.rows; assert.equal(rows.length, 5);
  const gla = rows.find(o => o.id === 'pcs:ocds-r6ebe6-0000812345'); assert.deepEqual(gla.alsoOn.map(a => a.source), ['pcs', 'fts']); assert.match(gla.rawPayloadUri, /^s3:\/\/ims-tenders\/tenders\/raw\/pcs/);
  const tfw = rows.find(o => o.ocid === 'ocds-h6vhtk-05e0ba'); assert.equal(tfw.id, 'fts:ocds-h6vhtk-05e0ba'); assert.deepEqual(tfw.alsoOn.map(a => a.source), ['fts', 's2w']);
  const car = rows.find(o => o.id === 'fts:ocds-h6vhtk-07bb22'); assert.deepEqual(car.alsoOn.map(a => a.source), ['fts', 's2w']);
  assert.equal((await d.state.findOne({ id: 'checkpoint:s2w' })).at, '2026-12-12T12:00:00Z');
  const again = await runPortal('s2w', { ...base, stages: ['tender'], fetchImpl: byType(S2W, [2]) }); assert.equal(again.created, 0); assert.equal(d.db.cols.growth_opportunities.rows.length, 5, 'a re-run adds nothing');
});
test('TP13 pipeline: a lock stops overlapping runs; rate limits and failures do not move the checkpoint; status shows it', async () => {
  const d = pipelineDeps(); const base = { ...d, now: () => NOW, sleep: noSleep };
  await d.state.updateOne({ id: 'lock:pcs' }, { $set: { until: new Date(+NOW + 60000).toISOString() } }, { upsert: true });
  assert.equal((await runPortal('pcs', { ...base, fetchImpl: byType(PCS, [2]) })).skipped, 'locked');
  await d.state.updateOne({ id: 'lock:pcs' }, { $set: { until: null } });
  for (let i = 0; i < 3; i++) await runPortal('pcs', { ...base, stages: ['tender'], fetchImpl: async () => resp(500, null) });
  assert.equal(await d.state.findOne({ id: 'checkpoint:pcs' }), null);
  const st = await portalStatus(d.state, scheduleFrom(), NOW); assert.equal(st.find(x => x.id === 'pcs').status, 'failing'); assert.equal(st.find(x => x.id === 'ted').status, 'off'); assert.equal(st.find(x => x.id === 'fts').status, 'not run yet');
  const archivedNone = await archivePages(null, 'pcs', [{ url: 'u', body: {} }]); assert.deepEqual(archivedNone, []);
  const failing = await archivePages({ put: async () => { throw new Error('denied'); } }, 'pcs', [{ url: 'u', body: {} }], { log: null }); assert.equal(failing[0].uri, null);
  assert.match(rawKey('agg:tendershub', NOW, 3, Buffer.from('x')), /^tenders\/raw\/agg:tendershub\/2026\/12\/15\/100000-3-[0-9a-f]{12}\.json$/);
});
test('TP14 scheduler: due portals by interval, awards on their own slower clock, keys respected', () => {
  const sched = scheduleFrom({ ted: { on: true } });
  const due = duePortals(sched, {}, NOW); assert.deepEqual(due.map(x => x.id), ['fts', 'cf', 'pcs', 's2w', 'ted']); assert.deepEqual(due.find(x => x.id === 'pcs').stages, ['pipeline', 'tender', 'award']);
  const runs = { fts: { at: new Date(+NOW - 5 * 60000).toISOString() }, pcs: { at: new Date(+NOW - 31 * 60000).toISOString(), awardsAt: new Date(+NOW - 3600000).toISOString() } };
  const d2 = duePortals(sched, runs, NOW); assert.ok(!d2.some(x => x.id === 'fts')); assert.deepEqual(d2.find(x => x.id === 'pcs').stages, ['pipeline', 'tender']);
  assert.equal(DEFAULT_SCHEDULE.sam.on, false); assert.equal(PORTALS.sam.needsKey, true); assert.deepEqual(PORTALS.cf.defaultStages, ['award']);
});

// ---------- Saved searches and alerts ----------
const SEARCH = { id: 's1', orgId: 'o1', userId: 'u1', name: 'Lifting, Scotland and Wales', cpv: ['5053'], keywords: ['LOLER', 'crane'], regions: ['UKM', 'UKL'], valueMax: 1000000, stages: ['tender'], frequency: 'instant', active: true };
test('TP15 saved search validation', () => {
  assert.equal(validateSearch({ name: 'x' }).ok, false);
  const bad = validateSearch({ cpv: ['45a'], stages: ['open'], valueMin: 10, valueMax: 5 }); assert.ok(bad.errors.length >= 3);
  const ok = validateSearch({ name: '  Lifts ', cpv: ['50750000'], frequency: 'daily' }); assert.equal(ok.ok, true); assert.equal(ok.search.name, 'Lifts'); assert.equal(ok.search.frequency, 'daily');
});
test('TP16 matching a saved search: category, keywords, region, value, deadline, exclusions', () => {
  const [gla] = fromPackage(PCS, { source: 'pcs' }); const m = matchSaved(SEARCH, gla, NOW);
  assert.equal(m.hit, true); assert.deepEqual(m.why, ['Category 5053', 'Mentions LOLER', 'Region UKM']);
  assert.equal(matchSaved({ ...SEARCH, regions: ['UKI'] }, gla, NOW).hit, false);
  assert.equal(matchSaved({ ...SEARCH, valueMax: 100000 }, gla, NOW).hit, false);
  assert.equal(matchSaved({ ...SEARCH, excludeKeywords: ['council buildings'] }, gla, NOW).hit, false);
  assert.equal(matchSaved(SEARCH, gla, new Date('2027-02-01')).hit, false, 'deadline passed');
  assert.equal(matchSaved({ ...SEARCH, sources: ['fts'] }, gla, NOW).hit, false);
});
test('TP17 alerts: new and changed notices only, one per search, notice and change', () => {
  const [gla] = fromPackage(PCS, { source: 'pcs' }); const { record } = mergeOpportunity(null, gla, NOW);
  const a = alertsFor([SEARCH], record, ['new'], NOW); assert.equal(a.length, 1); assert.equal(a[0].headline, 'New notice: Maintenance and LOLER Inspection of Lifting Equipment'); assert.equal(a[0].key, 's1:pcs:ocds-r6ebe6-0000812345:new:');
  assert.equal(alertsFor([SEARCH], record, ['also:fts'], NOW).length, 0, 'the same notice seen on another portal is not news');
  const moved = { ...record, deadline: '2027-01-29T12:00:00Z' }; const d = alertsFor([SEARCH], moved, ['deadline'], NOW); assert.equal(d[0].kind, 'deadline'); assert.match(d[0].key, /2027-01-29/);
  const awarded = { ...record, stage: 'award', award: { suppliers: ['A'] } }; assert.equal(alertsFor([SEARCH], awarded, ['stage:award', 'award'], NOW).map(x => x.kind).join(), 'award');
  assert.equal(alertsFor([{ ...SEARCH, active: false }], record, ['new'], NOW).length, 0);
});

// ---------- Aggregator, canonical row ----------
test('TP18 aggregator: configured provider, HMAC webhook verified before reading', async () => {
  const provider = { id: 'demo', name: 'Demo aggregator', keyEnv: 'DEMO_KEY', url: (f, t, c) => `https://agg.example/v1/tenders?from=${f}&cursor=${c || ''}`, headers: k => ({ Authorization: `Bearer ${k}` }),
    items: b => b.items, next: b => b.next, map: x => ({ externalId: x.ref, title: x.name, buyer: x.authority, deadline: x.closes, cpv: x.cpv, value: x.value, url: x.link, updatedAt: x.updated }) };
  const a = aggregatorAdapter(provider); const seen = [];
  const run = await a.fetchSince({ from: '2026-12-01', to: NOW, key: 'k', sleep: noSleep, fetchImpl: async (u, i) => (seen.push(i.headers.Authorization), resp(200, u.includes('cursor=2') ? { items: [] } : { items: [{ ref: 'T-9', name: 'Lift repairs', authority: 'Leeds City Council', closes: '2027-01-30T12:00:00Z', cpv: ['50750000'], value: 90000, updated: '2026-12-14T00:00:00Z' }, { ref: 'bad' }], next: 2 })) });
  assert.equal(run.opportunities.length, 1); assert.equal(run.opportunities[0].id, 'agg:demo:T-9'); assert.equal(seen[0], 'Bearer k');
  const body = Buffer.from(JSON.stringify({ items: [{ ref: 'T-10', name: 'Hoists', authority: 'York', closes: null }] })); const sig = createHmac('sha256', 'shh').update(body).digest('hex');
  assert.equal(verifyWebhook(body, `sha256=${sig}`, 'shh'), true); assert.equal(verifyWebhook(body, sig.replace(/^./, '0'), 'shh'), false); assert.equal(verifyWebhook(body, sig, ''), false);
  assert.equal(a.fromWebhook(body, sig, 'shh').opportunities[0].id, 'agg:demo:T-10'); assert.equal(a.fromWebhook(body, 'nope', 'shh').ok, false);
});
test('TP19 canonical row: the guide\'s tenders columns', () => {
  const [gla] = fromPackage(PCS, { source: 'pcs' }); const { record } = mergeOpportunity(null, gla, NOW); record.rawPayloadUri = 's3://x';
  const row = toRow(record);
  assert.deepEqual(Object.keys(row).slice(0, 18), ['id', 'ocid', 'source_portal', 'external_notice_id', 'dedup_hash', 'notice_stage', 'title', 'description', 'buyer_name', 'buyer_region', 'cpv_codes', 'value_min', 'value_max', 'currency', 'published_at', 'deadline_at', 'source_url', 'raw_payload_uri']);
  assert.equal(row.source_portal, 'pcs'); assert.equal(row.notice_stage, 'tender'); assert.equal(row.value_min, 480000); assert.equal(row.value_max, 640000); assert.equal(row.currency, 'GBP'); assert.equal(row.buyer_region, 'UKM82');
  assert.equal(toRow({ ...record, source: 's2w', stage: 'pipeline' }).source_portal, 'sell2wales'); assert.equal(toRow({ ...record, stage: 'pipeline' }).notice_stage, 'planning');
});

// ---------- API ----------
function api({ providers = [], portalSettings = {} } = {}) {
  const db = fakeDb(), notes = [], stored = [];
  const g = growthRouter({ db, storage: {}, flags: { isOn: () => true }, now: () => NOW, sleep: noSleep, providers, portalSettings, rawStore: { put: async k => (stored.push(k), `s3://b/${k}`) },
    internal: { growthOrgs: async () => ['o1'], notify: async (o, n) => notes.push({ o, ...n }) }, fetchImpl: byType(PCS, [2]) });
  return { db, g, r: g.router(express), notes, stored };
}
test('TP20 API: saved searches CRUD per user; ingest raises an instant alert once; sources health', async () => {
  const { db, g, r, notes } = api();
  assert.equal((await call(r, 'POST', '/saved-searches', { body: { name: 'x' } })).status, 400);
  const c = await call(r, 'POST', '/saved-searches', { body: { name: 'Lifting', cpv: ['5053'], regions: ['UKM'], stages: ['tender'] } }); assert.equal(c.status, 201);
  assert.equal((await call(r, 'GET', '/saved-searches', { user: { id: 'u2', orgId: 'o1' } })).body.data.length, 0, 'another user does not see it');
  const out = await g.jobs.ingest({ sources: ['pcs'] }); assert.equal(out.pcs.created, 2); assert.equal(out.pcs.alerts, 1, 'the award is not in this search');
  assert.equal(notes.length, 1); assert.equal(notes[0].userId, 'u1'); assert.match(notes[0].title, /^New notice: Maintenance and LOLER/);
  await db.collection('growth_state').updateOne({ id: 'lock:pcs' }, { $set: { until: null } });
  const again = await g.jobs.ingest({ sources: ['pcs'] }); assert.equal(again.pcs.alerts, 0, 'no repeat alert');
  assert.equal((await call(r, 'GET', '/alerts')).body.data.length, 1);
  assert.ok(db.cols.growth_matches.rows.some(m => m.oppId === 'pcs:ocds-r6ebe6-0000812345'), 'new Scottish notices are matched for the organisation');
  const p = await call(r, 'PATCH', `/saved-searches/${c.body.data.id}`, { body: { frequency: 'daily' } }); assert.equal(p.body.data.frequency, 'daily');
  assert.equal((await call(r, 'PATCH', `/saved-searches/${c.body.data.id}`, { body: { frequency: 'daily' }, user: { id: 'u2', orgId: 'o1' } })).status, 404);
  assert.equal((await call(r, 'DELETE', `/saved-searches/${c.body.data.id}`)).status, 200); assert.equal((await call(r, 'GET', '/saved-searches')).body.data.length, 0);
  const s = (await call(r, 'GET', '/sources')).body.data; assert.equal(s.find(x => x.id === 'pcs').status, 'ok'); assert.equal(s.find(x => x.id === 'sam').status, 'off');
  const list = await call(r, 'GET', '/opportunities'); assert.ok(list.body.data.every(x => !('rawPayloadUri' in x.opportunity)), 'storage keys never reach the browser');
});
test('TP21 API: due-portal scheduling from settings; TED attribution added only when TED notices are listed', async () => {
  const { g, r, db } = api({ portalSettings: { fts: { on: false }, cf: { on: false }, s2w: { on: false } } });
  const out = await g.jobs.ingest(); assert.deepEqual(Object.keys(out), ['pcs']);
  await db.collection('growth_opportunities').insertOne(normaliseTed(TED.notices[0]));
  await db.collection('growth_matches').insertOne({ orgId: 'o1', oppId: 'ted:012345-2027', score: 70, action: 'bid', state: 'new', reasons: {} });
  const one = await call(r, 'GET', '/opportunities/ted:012345-2027'); assert.match(one.body.attribution, /© European Union/); assert.match(one.body.attribution, /Open Government Licence/);
});
test('TP22 API: aggregator webhook rejects a bad signature and upserts on a good one', async () => {
  const provider = { id: 'demo', name: 'Demo', webhookSecret: 'shh', items: b => b.items, map: x => ({ externalId: x.ref, title: x.name, buyer: x.authority, deadline: x.closes }), url: () => 'https://agg.example' };
  const { g, db } = api({ providers: [provider] });
  const body = Buffer.from(JSON.stringify({ items: [{ ref: 'T-1', name: 'Lift repairs', authority: 'Leeds City Council', closes: '2027-01-30T12:00:00Z' }] }));
  const run = async sig => { const out = { status: 200 }; await g.providerWebhook({ params: { provider: 'demo' }, body, get: () => sig }, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }); return out; };
  assert.equal((await run('bad')).status, 401); assert.equal(db.cols.growth_opportunities?.rows.length || 0, 0);
  assert.equal((await run(createHmac('sha256', 'shh').update(body).digest('hex'))).status, 202); assert.equal(db.cols.growth_opportunities.rows[0].id, 'agg:demo:T-1');
});

test('TP23 fits the live app: overview feeds shape, region names from the Growth profile, portals chosen per organisation', async () => {
  const d = pipelineDeps(); await runPortal('pcs', { ...d, now: () => NOW, sleep: noSleep, stages: ['tender'], fetchImpl: byType(PCS, [2]) });
  const feeds = overviewFeeds(await portalStatus(d.state, scheduleFrom(), NOW));
  assert.deepEqual(feeds.map(f => f.source), ['Find a Tender', 'Contracts Finder', 'Public Contracts Scotland', 'Sell2Wales']);
  const p = feeds.find(f => f.id === 'pcs'); assert.equal(p.lastSuccessAt, NOW.toISOString()); assert.equal(p.readUpTo, '2026-12-10T09:30:00Z'); assert.equal(p.stale, false); assert.equal(p.failing, false);
  assert.equal(feeds.find(f => f.id === 'fts').stale, true);
  assert.deepEqual(regionCodes(['Scotland', 'Wales', 'West Midlands', 'Ireland']), ['UKM', 'UKL', 'UKG', 'IE']);
  const { relevance } = await import('../growth/opportunities/match.js');
  const [gla] = fromPackage(PCS, { source: 'pcs' });
  assert.equal(relevance(gla, { cpv: ['5053'], sources: ['fts', 's2w'] }).score, 0);
  assert.ok(relevance(gla, { cpv: ['5053'], sources: ['fts', 'pcs'] }).score >= 40);
  assert.ok(relevance(gla, { cpv: ['5053'] }).score >= 40, 'no choice = every portal');
});
