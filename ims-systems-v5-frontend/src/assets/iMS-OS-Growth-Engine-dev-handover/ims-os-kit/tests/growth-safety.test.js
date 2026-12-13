// Growth is additive: it fails closed, contains its own errors, and rate limits its public endpoints
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { growthRouter } from '../growth/server/routes.js';

function fakeDb() { const cols = {}; const col = n => cols[n] ||= { rows: [], find: () => ({ toArray: async () => [], sort() { return this; }, limit() { return this; } }), findOne: async () => null, insertOne: async () => {}, updateOne: async () => {}, createIndex: async () => {} }; return { collection: col }; }
const express = { Router: () => { const mw = [], routes = []; const add = m => (p, ...h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: h.filter(f => typeof f === 'function') });
  return { use: f => mw.push(f), get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), routes, mw }; }, raw: () => (q, s, n) => n(), json: () => (q, s, n) => n() };
async function call(r, m, path, { body, user = { id: 'u1', orgId: 'o1' }, ip = '1.1.1.1' } = {}) {
  const rt = r.routes.find(x => x.m === m && x.re.test(path)); const req = { params: path.match(rt.re).groups || {}, query: {}, body, user, ip, get: () => '' }; const out = { status: 200 };
  const res = { headersSent: false, status(c) { out.status = c; return this; }, set() { return this; }, json(b) { out.body = b; this.headersSent = true; return this; } };
  const chain = [...r.mw, ...rt.h]; let i = 0; const next = async () => { const f = chain[i++]; if (f) await f(req, res, next); }; await next(); return out; }

test('GS1 a flag service that throws means Growth is off, not a crash; no user means 401', async () => {
  const g = growthRouter({ db: fakeDb(), flags: { isOn: () => { throw new Error('flag service down'); } }, log: { warn() {}, error() {} } }); const r = g.router(express);
  assert.equal((await call(r, 'GET', '/value')).status, 404);
  assert.equal((await call(r, 'GET', '/value', { user: null })).status, 401);
});
test('GS2 an error inside a Growth route is contained as a clean 500', async () => {
  const g = growthRouter({ db: fakeDb(), flags: { isOn: () => true }, internal: { getTender: async () => { throw new Error('tender service down'); } }, log: { warn() {}, error() {} } }); const r = g.router(express);
  const out = await call(r, 'GET', '/bids/t1/review'); assert.equal(out.status, 500); assert.match(out.body.error, /Something went wrong in Growth/);
});
test('GS3 public endpoints are rate limited per IP; buyer requests more tightly', async () => {
  const g = growthRouter({ db: fakeDb(), flags: { isOn: () => true }, log: { warn() {}, error() {} } }); const pub = g.publicRouter(express);
  let last; for (let i = 0; i < 61; i++) last = await call(pub, 'GET', '/trust/acme', { ip: '9.9.9.9' }); assert.equal(last.status, 429);
  assert.equal((await call(pub, 'GET', '/trust/acme', { ip: '8.8.8.8' })).status, 404);
  for (let i = 0; i < 6; i++) last = await call(pub, 'POST', '/trust/acme/request', { ip: '7.7.7.7', body: {} }); assert.equal(last.status, 429);
});
test('GS4 Growth only touches its own collections', async () => {
  const names = new Set(); const db = { collection: n => (names.add(n), fakeDb().collection(n)) };
  growthRouter({ db, flags: { isOn: () => true } });
  assert.ok([...names].every(n => /^(growth_|trust_)/.test(n)), [...names].join(', '));
});
