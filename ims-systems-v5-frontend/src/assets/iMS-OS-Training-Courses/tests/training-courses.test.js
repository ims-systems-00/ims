// Run: node --test tests/*.test.js   Training: course content, assignments, scored attempts, matrix scores, insights, 7.2 check.
// Fixture: the live Northfield Engineering training data (people, roles, competencies, matrix) captured 15 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../training/engine.js';
import { STANDARD_COURSES, byKey } from '../training/library/standard-courses.js';
import { trainingCoursesRouter } from '../training/server/routes.js';

const F = JSON.parse(readFileSync(new URL('../training/samples/northfield.json', import.meta.url)));
const CAP = JSON.parse(readFileSync(new URL('../training/samples/matrix-capture.json', import.meta.url)));
const TODAY = F.today, S = F.settings;
const comp = key => F.competencies.find(c => c.key === key);
const person = name => F.people.find(p => p.name === name);
const base = () => ({ people: F.people, roles: F.roles, comps: F.competencies, records: F.records, settings: S, today: TODAY });

// ---------- Matches the live matrix ----------
test('TC1 every cell of the live matrix gets the same status from the engine', () => {
  const map = { I: 'in-date', D: 'due-soon', E: 'expired', M: 'missing' }; let n = 0;
  for (const row of CAP.rows) {
    const p = person(row.n.split('|')[0]);
    for (const [i, v] of Object.entries(row.c)) {
      const c = F.competencies.find(x => x.name === CAP.heads[+i]);
      assert.equal(E.cellStatus(c, E.latestRecord(F.records, p.id, c.id), TODAY, S.leadDays), map[v[0]], `${p.name} / ${c.name}`); n++;
    }
  }
  assert.equal(n, 195);
  // and the engine shows exactly the cells the live matrix shows (mandatory, desirable, or held)
  const { rows } = E.scoreMatrix(base());
  for (const row of CAP.rows) { const r = rows.find(x => x.name === row.n.split('|')[0]); assert.deepEqual(Object.keys(r.cells).map(id => CAP.heads.indexOf(F.competencies.find(c => c.id === id).name)).sort((a, b) => a - b), Object.keys(row.c).map(Number).sort((a, b) => a - b), r.name); }
});
test('TC2 compliance per person matches the live figures (due soon counts as in date, desirable does not count)', () => {
  const { rows } = E.scoreMatrix(base()); const r = n => rows.find(x => x.name === n);
  assert.deepEqual([r('A. Novak').inDate, r('A. Novak').required, r('A. Novak').compliance], [12, 12, 100]);
  assert.deepEqual([r('C. Dyer').inDate, r('C. Dyer').required, r('C. Dyer').compliance], [2, 9, 22]);
  assert.deepEqual([r('D. Brooks').inDate, r('D. Brooks').required, r('D. Brooks').compliance], [13, 14, 93]);
  assert.deepEqual([r('E. Wood').inDate, r('E. Wood').required, r('E. Wood').compliance], [1, 12, 8]);
  assert.deepEqual([r('J. Lee').inDate, r('J. Lee').required], [10, 10]);
  assert.equal(r('S. Ahmed').cells[comp('first-aid').id].need, 'desirable'); assert.equal(r('S. Ahmed').cells[comp('first-aid').id].status, 'expired');
});
test('TC3 month arithmetic handles month ends and leap days', () => {
  assert.equal(E.addMonths('2026-01-31', 1), '2026-02-28'); assert.equal(E.addMonths('2024-02-29', 36), '2027-02-28');
  assert.equal(E.addMonths('2025-12-26', 12), '2026-12-26'); assert.equal(E.daysBetween('2026-12-15', '2026-12-26'), 11);
});

// ---------- Standard library ----------
test('TC4 the starter library is complete, valid and lines up with live competencies', () => {
  assert.equal(STANDARD_COURSES.length, 8);
  for (const c of STANDARD_COURSES) {
    assert.deepEqual(E.validateContent(c), [], c.key); assert.ok(comp(c.matches), `${c.key} matches ${c.matches}`);
    assert.ok(c.assessment.questions.length >= 3); for (const q of c.assessment.questions) assert.ok(q.why, `${c.key} ${q.id} explains its answer`);
    for (const m of c.modules) if (m.url) assert.match(m.url, /^https:\/\/(www\.)?(ico\.org\.uk|gov\.uk|hse\.gov\.uk|ncsc\.gov\.uk)\//);
  }
  // the three live policy quizzes carry over word for word
  const live = comp('pol-hs').quiz[0]; const lib = byKey('std-pol-hs').assessment.questions[0];
  assert.equal(lib.q, live.q); assert.deepEqual(lib.opts, live.opts); assert.equal(lib.a, live.a);
});
test('TC5 adopting locks the core, adds the org section, and lets the pass mark go up but not down', () => {
  const { content } = E.adoptLibrary(byKey('std-fire'), comp('fire'), { orgSection: [{ type: 'document', title: 'Northfield Works fire plan', body: 'Assembly point: front car park by the gatehouse.' }], passMark: 90, by: 'u1', now: TODAY });
  assert.equal(content.version, 1); assert.equal(content.cid, comp('fire').id); assert.equal(content.assessment.passMark, 90);
  assert.equal(content.modules.filter(m => m.locked).length, 4); assert.equal(content.modules.at(-1).org, true);
  assert.throws(() => E.editContent(content, { modules: [{ id: 'm1', title: 'Changed' }] }), /iMS standard content/);
  assert.throws(() => E.editContent(content, { questions: [{ id: 'f1', q: 'x' }] }), /cannot be changed/);
  assert.throws(() => E.editContent(content, { passMark: 70 }), /raised, not lowered/);
  const next = E.editContent(content, { modules: [{ id: 'org1', title: 'Northfield Works fire plan (rev B)' }], questions: [{ id: 'nf1', q: 'Where is our assembly point?', opts: ['Gatehouse car park', 'Canteen'], a: 0 }] });
  assert.equal(next.modules.at(-1).title, 'Northfield Works fire plan (rev B)'); assert.equal(next.assessment.questions.length, 7);
  // policy documents stay editable so each organisation attaches its own policy
  const pol = E.adoptLibrary(byKey('std-pol-hs'), comp('pol-hs')).content; assert.equal(pol.modules[0].locked, false);
});
test('TC6 the learner view never carries answers or explanations', () => {
  const { content } = E.adoptLibrary(byKey('std-gdpr'), comp('gdpr'));
  const v = JSON.stringify(E.learnerView(content)); assert.doesNotMatch(v, /"a":|"why":|"questions"/); assert.match(v, /"count":6/);
});
test('TC7 publishing validates and numbers versions', () => {
  const bad = { modules: [{ type: 'link', title: 'Site', url: 'http://x' }], assessment: { passMark: 80, attempts: 3, questions: [{ id: 'a', q: 'Q', opts: ['x', 'y'] }] } };
  const errs = E.publishContent(bad).errors; assert.ok(errs.some(e => /https/.test(e))); assert.ok(errs.some(e => /at least 3/.test(e))); assert.ok(errs.some(e => /no correct answer/.test(e)));
  const good = { title: 'Press brake safe use (Northfield)', modules: [{ type: 'video', title: 'Light guards', url: 'https://example.com/v.mp4' }], assessment: { passMark: 80, attempts: 2, questions: [0, 1, 2].map(i => ({ id: 'q' + i, q: 'Q' + i, opts: ['a', 'b'], a: 0 })) } };
  assert.equal(E.publishContent(good, [{ version: 1 }, { version: 2 }]).content.version, 3);
});

// ---------- Assignments ----------
test('TC8 auto-assign from roles: renewals due on expiry, gaps due in 30 days, desirable items never assigned', () => {
  const list = E.autoAssign(base()); const of = (n, k) => list.find(a => a.personId === person(n).id && a.cid === comp(k).id);
  assert.deepEqual([of('D. Brooks', 'gdpr').reason, of('D. Brooks', 'gdpr').due], ['renewal', '2026-12-26']);
  assert.deepEqual([of('D. Brooks', 'pol-infosec').reason, of('D. Brooks', 'pol-infosec').due], ['role', '2027-01-14']);
  assert.deepEqual([of('J. Lee', 'first-aid').reason, of('J. Lee', 'first-aid').due], ['renewal', '2027-01-10']);
  assert.equal(of('S. Ahmed', 'first-aid'), undefined); assert.equal(of('A. Novak', 'first-aid'), undefined);
  assert.equal(list.filter(a => a.personId === person('C. Dyer').id).length, 7);
  assert.equal(list.filter(a => a.personId === person('E. Wood').id).length, 11);
  // nothing is assigned twice
  assert.equal(E.autoAssign({ ...base(), assignments: list.map(a => ({ ...a })) }).length, 0);
});
test('TC9 new starters get induction items due inductionDays after their start; course or evidence depends on content', () => {
  const ns = { id: 'p-new', name: 'TEST Claude new starter', roles: ['welder'], start: '2026-12-10', status: 'Active' };
  const content = { [comp('coshh').id]: { version: 1 } };
  const list = E.autoAssign({ ...base(), people: [ns], contentByCid: content });
  assert.ok(list.every(a => a.reason === 'new-starter' && a.due === '2026-12-24')); assert.equal(list.length, 11);
  assert.equal(list.find(a => a.cid === comp('coshh').id).kind, 'course'); assert.equal(list.find(a => a.cid === comp('face-fit').id).kind, 'evidence');
  assert.equal(E.autoAssign({ ...base(), people: [{ ...ns, status: 'Left' }] }).length, 0);
});
test('TC10 manual assignment skips people who already have it open', () => {
  const ex = [{ personId: 'a', cid: 'c', status: 'in-progress' }, { personId: 'b', cid: 'c', status: 'passed' }];
  const out = E.manualAssign({ personIds: ['a', 'b', 'd'], cid: 'c', today: TODAY, existing: ex, sessionId: 's1' });
  assert.deepEqual(out.map(a => a.personId), ['b', 'd']); assert.equal(out[0].reason, 'session'); assert.equal(out[0].due, '2027-01-14');
});

// ---------- Attempts ----------
const GDPR = () => E.adoptLibrary(byKey('std-gdpr'), comp('gdpr')).content;
const right = (at, content) => Object.fromEntries(at.order.map(id => [id, at.optOrder[id].indexOf(content.assessment.questions.find(q => q.id === id).a)]));
const asg = (o = {}) => ({ id: 'as1', personId: person('C. Dyer').id, cid: comp('gdpr').id, status: 'assigned', attemptsUsed: 0, ...o });
test('TC11 a paper is shuffled per attempt and carries no answers', () => {
  const c = GDPR(); const a1 = E.startAttempt({ assignment: asg(), content: c, now: '2026-12-15T10:00:00Z', seed: 7 }), a2 = E.startAttempt({ assignment: asg(), content: c, seed: 8 });
  assert.notDeepEqual(a1.order, a2.order); const paper = E.paperFor(a1, c);
  assert.equal(paper.length, 6); assert.doesNotMatch(JSON.stringify(paper), /"a":|"why"/);
  assert.deepEqual([...paper.find(p => p.id === 'g1').opts].sort(), [...c.assessment.questions[0].opts].sort());
});
test('TC12 a pass writes a training record with the score, pass mark and course version', () => {
  const c = GDPR(); const at = E.startAttempt({ assignment: asg(), content: c, seed: 3 });
  const res = E.submitAttempt(at, c, right(at, c), { now: '2026-12-15T10:05:00Z' }); assert.equal(res.score, 100); assert.equal(res.passed, true);
  const { assignment, record } = E.applyResult(asg(), res, c, { today: TODAY });
  assert.equal(assignment.status, 'passed'); assert.equal(record.score, 100); assert.equal(record.passMark, 80); assert.equal(record.contentVersion, 1); assert.equal(record.date, TODAY); assert.equal(record.result, 'Pass');
  assert.throws(() => E.submitAttempt(res, c, {}), /already been submitted/);
});
test('TC13 five of six is 83% and passes; four of six is 67% and fails with attempts left', () => {
  const c = GDPR(); const at = E.startAttempt({ assignment: asg(), content: c, seed: 4 }); const ans = right(at, c);
  const one = { ...ans, g2: (ans.g2 + 1) % 3 }; assert.equal(E.submitAttempt(at, c, one).score, 83);
  const two = { ...one, g4: (ans.g4 + 1) % 3 }; const r = E.submitAttempt(at, c, two); assert.equal(r.score, 67); assert.equal(r.passed, false);
  const { assignment, record } = E.applyResult(asg(), r, c, { today: TODAY }); assert.equal(assignment.status, 'failed'); assert.equal(record, null);
  const fb = E.feedbackFor(r, c, 2); assert.equal(fb.review.filter(x => !x.correct).length, 2); assert.ok(fb.review.every(x => !('answer' in x)));
});
test('TC14 three fails moves the assignment to needs-support, alerts the manager and blocks a fourth attempt; answers are then shown', () => {
  const c = GDPR(); let a = asg(); let last;
  for (let i = 0; i < 3; i++) { const at = E.startAttempt({ assignment: a, content: c, seed: i + 1 }); last = E.submitAttempt(at, c, {}); const out = E.applyResult(a, last, c, { today: TODAY }); a = out.assignment; if (i === 2) assert.equal(out.alert.type, 'training.needs-support'); }
  assert.equal(a.status, 'needs-support'); assert.equal(a.attemptsUsed, 3);
  assert.throws(() => E.startAttempt({ assignment: a, content: c }), /closed/);
  const fb = E.feedbackFor(last, c, 0); assert.ok(fb.review.every(x => x.answer && x.why));
});
test('TC15 a time limit is enforced on the server', () => {
  const c = GDPR(); c.assessment.timeLimitMin = 10; const at = E.startAttempt({ assignment: asg(), content: c, now: '2026-12-15T10:00:00Z' });
  const r = E.submitAttempt(at, c, right(at, c), { now: '2026-12-15T10:30:00Z' }); assert.equal(r.late, true); assert.equal(r.score, 0);
});

// ---------- Scores, insights, 7.2 ----------
test('TC16 the matrix carries scores, averages per person and per course, and failed counts', () => {
  const recs = [...F.records, { personId: person('C. Dyer').id, cid: comp('gdpr').id, date: TODAY, result: 'Pass', score: 83, passMark: 80 }, { personId: person('E. Wood').id, cid: comp('gdpr').id, date: TODAY, result: 'Pass', score: 100, passMark: 80 }, { personId: person('C. Dyer').id, cid: comp('fire').id, date: TODAY, result: 'Pass', score: 100, passMark: 80 }];
  const asgs = [{ personId: person('E. Wood').id, cid: comp('ig').id, status: 'failed', attemptsUsed: 1, lastScore: 50, due: '2027-01-14' }];
  const m = E.scoreMatrix({ ...base(), records: recs, assignments: asgs }); const r = n => m.rows.find(x => x.name === n);
  assert.equal(r('C. Dyer').avgScore, 92); assert.equal(r('C. Dyer').compliance, 44); assert.equal(r('E. Wood').failed, 1);
  assert.equal(r('E. Wood').cells[comp('ig').id].assignment.lastScore, 50); assert.equal(m.courses.find(c => c.cid === comp('gdpr').id).avgScore, 92);
  assert.equal(r('A. Novak').avgScore, null);
});
test('TC17 insights name the most-missed question and the wrong answer people pick', () => {
  const c = GDPR(); const results = [];
  for (let i = 0; i < 6; i++) { const at = { ...E.startAttempt({ assignment: asg(), content: c, seed: 20 + i }), n: i < 4 ? 1 : 2 }; const ans = right(at, c);
    if (i < 4) ans.g3 = at.optOrder.g3.indexOf(2); results.push(E.submitAttempt(at, c, ans)); }
  const ins = E.insights(results, c); assert.equal(ins.mostMissed[0].id, 'g3'); assert.equal(ins.mostMissed[0].missRate, 67);
  assert.equal(ins.mostMissed[0].commonWrong, 'Exactly 12 months'); assert.equal(ins.firstTimePassRate, 100); assert.equal(ins.attempts, 6);
});
test('TC18 the 7.2 check needs a scored pass: today\'s records are attendance or acknowledgement only', () => {
  const content = { [comp('gdpr').id]: GDPR(), [comp('ig').id]: E.adoptLibrary(byKey('std-infosec'), comp('ig')).content };
  const c0 = E.check72({ ...base(), contentByCid: content }); assert.equal(c0.need, 36); assert.equal(c0.met, 0); assert.equal(c0.status, 'fail');
  assert.ok(c0.gaps.some(g => g.name === 'A. Novak' && /no score/.test(g.why))); assert.ok(c0.gaps.some(g => g.name === 'C. Dyer' && g.why === 'not done'));
  const recs = [...F.records, { personId: person('A. Novak').id, cid: comp('gdpr').id, date: TODAY, result: 'Pass', score: 83, passMark: 80 }];
  assert.equal(E.check72({ ...base(), records: recs, contentByCid: content }).met, 1);
  assert.equal(E.check72({ ...base() }).status, 'not-applicable');
});

// ---------- API with an in-memory database ----------
function fakeDb() {
  const cols = {}; const get = (o, k) => k.split('.').reduce((a, p) => a?.[p], o);
  const ok = (doc, q) => Object.entries(q).every(([k, v]) => { const x = get(doc, k); if (v && typeof v === 'object' && !Array.isArray(v)) { if ('$ne' in v) return x !== v.$ne; if ('$in' in v) return v.$in.includes(x); } return x === v; });
  const col = name => cols[name] ||= (() => { const rows = []; const cursor = list => ({ toArray: async () => list.map(r => ({ ...r })), sort: s => { const [k, d] = Object.entries(s)[0]; return cursor([...list].sort((a, b) => (get(a, k) > get(b, k) ? d : -d))); }, limit: n => cursor(list.slice(0, n)) });
    const upd = (r, u) => { if (u.$set) Object.assign(r, structuredClone(u.$set)); };
    return { rows, find: q => cursor(rows.filter(r => ok(r, q || {}))), findOne: async q => { const r = rows.find(r => ok(r, q)); return r ? { ...r } : null; }, insertOne: async d => { rows.push(structuredClone(d)); },
      updateOne: async (q, u, o = {}) => { let r = rows.find(r => ok(r, q)); if (!r && o.upsert) { r = Object.fromEntries(Object.entries(q).filter(([, v]) => typeof v !== 'object')); rows.push(r); } if (r) upd(r, u); },
      updateMany: async (q, u) => { for (const r of rows.filter(r => ok(r, q))) upd(r, u); }, createIndex: async () => {} }; })();
  return { collection: col, cols };
}
const express = { Router: () => { const mw = [], routes = []; const add = m => (p, ...h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: h.filter(f => typeof f === 'function') });
  return { use: (a, b) => mw.push(typeof a === 'function' ? a : b), get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'), routes, mw }; }, json: () => (q, s, n) => n() };
const ADMIN = { id: 'u-admin', orgId: 'o1', isAdmin: true }, NOVAK = { id: 'u-novak', orgId: 'o1' }, DYER = { id: 'u-dyer', orgId: 'o1' };
async function call(r, m, path, { body, query = {}, user = ADMIN } = {}) {
  const rt = r.routes.find(x => x.m === m && x.re.test(path)); if (!rt) throw new Error(`no route ${m} ${path}`);
  const req = { method: m, path, params: path.match(rt.re).groups || {}, query, body, user }; const out = { status: 200 };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  const chain = [...r.mw, ...rt.h]; let i = 0; const next = async () => { const f = chain[i++]; if (f) await f(req, res, next); }; await next(); return out;
}
function setup({ on = true } = {}) {
  const db = fakeDb(), events = []; const o = { organizationId: 'o1' };
  for (const c of F.competencies) db.collection('training_competencies').rows.push({ ...c, ...o });
  for (const r of F.roles) db.collection('training_roles').rows.push({ ...r, ...o });
  for (const p of F.people) db.collection('training_people').rows.push({ ...p, ...o, userId: { 'A. Novak': 'u-novak', 'C. Dyer': 'u-dyer' }[p.name] });
  for (const r of F.records) db.collection('training_records').rows.push({ ...r, ...o });
  db.collection('training_settings').rows.push({ ...S, ...o });
  let s = 0; const t = trainingCoursesRouter({ db, flags: { isOn: () => on }, now: () => '2026-12-15T10:00:00.000Z', bus: { publish: (org, type, d) => events.push({ type, ...d }) }, seed: () => ++s });
  return { db, events, r: t.router(express), self: t.selfRouter(express), t };
}
const answerKey = async (db, attemptId) => { const at = db.collection('training_attempts').rows.find(a => a.id === attemptId); const c = db.collection('training_content').rows.find(x => x.cid === at.cid && x.version === at.contentVersion && x.status === 'published'); return right(at, c); };

test('TC19 API: off unless the flag is on; admin-only routes refuse learners', async () => {
  assert.equal((await call(setup({ on: false }).r, 'GET', '/training/library')).status, 404);
  const { r } = setup(); assert.equal((await call(r, 'POST', '/training/library/std-gdpr/adopt', { user: NOVAK, body: {} })).status, 403);
  assert.equal((await call(r, 'GET', '/training/scores', { user: NOVAK })).status, 403);
});
test('TC20 API: library lists 8 courses; adopting GDPR attaches to the existing live column and turns it into a scored assessment', async () => {
  const { r, db, events } = setup(); const lib = await call(r, 'GET', '/training/library');
  assert.equal(lib.body.courses.length, 8); assert.ok(lib.body.courses.every(c => !c.adopted && !('assessment' in c)));
  const a = await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: { orgSection: [{ type: 'document', title: 'Northfield data protection contacts', body: 'Data protection lead: S. Ahmed.' }] } });
  assert.equal(a.status, 201); assert.equal(a.body.content.cid, comp('gdpr').id); assert.equal(a.body.competency, 'Data protection (UK GDPR)');
  assert.equal(db.collection('training_competencies').rows.find(c => c.key === 'gdpr').contentId, a.body.content.id); assert.equal(events[0].type, 'training.content.published');
  assert.equal((await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: {} })).status, 409);
  assert.equal((await call(r, 'GET', '/training/library')).body.courses.find(c => c.key === 'std-gdpr').adopted, true);
});
test('TC21 API: learners get content without answers; locked edits are refused; org edits publish as version 2', async () => {
  const { r } = setup(); await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: {} }); const cid = comp('gdpr').id;
  const lv = await call(r, 'GET', `/training/competencies/${cid}/content`, { user: NOVAK }); assert.doesNotMatch(JSON.stringify(lv.body), /"a":|"why"/); assert.equal(lv.body.draft, null);
  assert.equal((await call(r, 'PUT', `/training/competencies/${cid}/content`, { body: { modules: [{ id: 'm1', title: 'Mine now' }] } })).status, 400);
  const put = await call(r, 'PUT', `/training/competencies/${cid}/content`, { body: { modules: [{ id: 'org1', type: 'toolbox-talk', title: 'Clear desk at Leeds depot', body: 'Lock the office at 5pm.' }], passMark: 85 } });
  assert.deepEqual(put.body.errors, []);
  const pub = await call(r, 'POST', `/training/competencies/${cid}/content/publish`); assert.equal(pub.status, 201); assert.equal(pub.body.content.version, 2); assert.equal(pub.body.content.assessment.passMark, 85);
  assert.equal(pub.body.content.modules.length, 5);
});
test('TC22 API: auto-assign, learner takes the course, the record lands with a score and the matrix shows it', async () => {
  const { r, db, events } = setup(); await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: {} });
  const auto = await call(r, 'POST', '/training/assignments/auto'); assert.ok(auto.body.created > 60); assert.ok(auto.body.byReason.renewal >= 8);
  assert.equal((await call(r, 'POST', '/training/assignments/auto')).body.created, 0);
  const me = await call(r, 'GET', '/training/me', { user: DYER }); const g = me.body.assignments.find(a => a.cid === comp('gdpr').id);
  assert.equal(g.kind, 'course'); assert.equal(g.course, 'Data protection (UK GDPR)'); assert.doesNotMatch(JSON.stringify(g.content), /"a":/);
  const st = await call(r, 'POST', '/training/attempts', { user: DYER, body: { assignmentId: g.id } }); assert.equal(st.status, 201); assert.equal(st.body.paper.length, 6); assert.equal(st.body.of, 3);
  assert.equal((await call(r, 'POST', `/training/attempts/${st.body.attemptId}/submit`, { user: NOVAK, body: { answers: {} } })).status, 404);
  const sub = await call(r, 'POST', `/training/attempts/${st.body.attemptId}/submit`, { user: DYER, body: { answers: await answerKey(db, st.body.attemptId) } });
  assert.equal(sub.body.score, 100); assert.equal(sub.body.passed, true);
  const rec = db.collection('training_records').rows.find(x => x.personId === person('C. Dyer').id && x.cid === comp('gdpr').id);
  assert.equal(rec.score, 100); assert.equal(rec.contentVersion, 1); assert.ok(events.some(e => e.type === 'training.record.created'));
  const sc = await call(r, 'GET', '/training/scores'); const row = sc.body.rows.find(x => x.name === 'C. Dyer');
  assert.equal(row.compliance, 33); assert.equal(row.avgScore, 100); assert.equal(row.cells[comp('gdpr').id].score, 100);
});
test('TC23 API: three fails → needs-support event; admin grants another attempt with a note', async () => {
  const { r, events } = setup(); await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: {} });
  const a = (await call(r, 'POST', '/training/assignments', { body: { personIds: [person('A. Novak').id], cid: comp('gdpr').id, due: '2027-01-10' } })).body.assignments[0];
  for (let i = 0; i < 3; i++) { const st = await call(r, 'POST', '/training/attempts', { user: NOVAK, body: { assignmentId: a.id } }); await call(r, 'POST', `/training/attempts/${st.body.attemptId}/submit`, { user: NOVAK, body: { answers: {} } }); }
  assert.ok(events.some(e => e.type === 'training.needs-support')); assert.equal((await call(r, 'POST', '/training/attempts', { user: NOVAK, body: { assignmentId: a.id } })).status, 409);
  const g = await call(r, 'PATCH', `/training/assignments/${a.id}`, { body: { grantAttempts: 1, note: 'Went through it together on 16 Dec' } }); assert.equal(g.body.assignment.status, 'assigned');
  assert.equal((await call(r, 'POST', '/training/attempts', { user: NOVAK, body: { assignmentId: a.id } })).status, 201);
  const ins = await call(r, 'GET', `/training/insights/${comp('gdpr').id}`); assert.equal(ins.body.insights.attempts, 3); assert.equal(ins.body.insights.mostMissed[0].missRate, 100);
});
test('TC24 API: the 7.2 live check and an expired self-service link', async () => {
  const { r, db, self } = setup(); await call(r, 'POST', '/training/library/std-gdpr/adopt', { body: {} });
  const chk = await call(r, 'GET', '/training/checks/7.2'); assert.equal(chk.body.need, 18); assert.equal(chk.body.status, 'fail'); assert.equal(chk.body.title, 'Mandatory assessments passed with a score');
  db.collection('training_self_tokens').rows.push({ token: 'old', organizationId: 'o1', personId: person('C. Dyer').id, expires: '2026-12-01' });
  const out = { status: 200 }; await self.mw[0]({ params: { token: 'old' } }, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }, () => {});
  assert.equal(out.status, 404); assert.match(out.body.error, /expired/);
});
