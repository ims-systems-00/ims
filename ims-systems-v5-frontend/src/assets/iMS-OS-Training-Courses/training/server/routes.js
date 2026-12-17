// iMS OS Training — course content, assignments and scored attempts.
// Express + MongoDB, mounted under /api/v1 behind the `training.courses` feature flag.
// Collections (all carry organizationId):
//   training_competencies, training_roles, training_people, training_records, training_settings  (existing)
//   training_content      { cid, version, status, source, libraryKey, modules[], assessment{questions[], passMark, attempts, shuffle, timeLimitMin} }
//   training_assignments  { personId, cid, reason, status, due, kind, attemptsUsed, bestScore, lastScore }
//   training_attempts     { assignmentId, personId, cid, contentVersion, n, order[], optOrder{}, items[], score, passed }
import { randomUUID } from 'node:crypto';
import * as E from '../engine.js';
import { STANDARD_COURSES, byKey } from '../library/standard-courses.js';

export function trainingCoursesRouter({ db, flags, now = () => new Date().toISOString(), bus = { publish() {} }, seed = () => Math.floor(Math.random() * 2 ** 31) }) {
  const C = n => db.collection(n);
  const today = () => now().slice(0, 10);
  const org = req => req.user.orgId;
  const canManage = req => !!(req.user.isAdmin || req.user.can?.('training.manage'));

  async function load(o) {
    const q = { organizationId: o };
    const [comps, roles, people, records, settingsDoc, content, assignments] = await Promise.all([
      C('training_competencies').find(q).toArray(), C('training_roles').find(q).toArray(), C('training_people').find(q).toArray(),
      C('training_records').find(q).toArray(), C('training_settings').findOne(q), C('training_content').find({ ...q, status: 'published' }).toArray(), C('training_assignments').find(q).toArray()]);
    const contentByCid = {};
    for (const c of content) if (!contentByCid[c.cid] || c.version > contentByCid[c.cid].version) contentByCid[c.cid] = c;
    return { comps: comps.filter(c => !c.archived), roles, people, records, settings: settingsDoc || {}, contentByCid, assignments };
  }
  const latest = async (o, cid) => (await C('training_content').find({ organizationId: o, cid, status: 'published' }).sort({ version: -1 }).limit(1).toArray())[0] || null;
  const personFor = async req => req.selfPerson || C('training_people').findOne({ organizationId: org(req), userId: req.user.id });

  function router(express) {
    const r = express.Router(); r.use(express.json());
    r.use((req, res, next) => flags.isOn('training.courses', org(req)) ? next() : res.status(404).json({ error: 'Training courses are not enabled for this organisation.' }));
    const admin = (req, res, next) => canManage(req) ? next() : res.status(403).json({ error: 'You need training admin rights for this.' });

    // ----- Standard library -----
    r.get('/training/library', async (req, res) => {
      const adopted = await C('training_content').find({ organizationId: org(req), source: 'library' }).toArray();
      res.json({ courses: STANDARD_COURSES.map(c => ({ key: c.key, title: c.title, matches: c.matches, basis: c.basis, standard: c.standard, minutes: c.minutes, months: c.months,
        modules: c.modules.map(m => ({ type: m.type, title: m.title, minutes: m.minutes })), questions: c.assessment.questions.length, passMark: c.assessment.passMark,
        adopted: adopted.some(a => a.libraryKey === c.key) })) });
    });
    r.post('/training/library/:key/adopt', admin, async (req, res) => {
      const course = byKey(req.params.key); if (!course) return res.status(404).json({ error: 'No such library course.' });
      const o = org(req); const comps = await C('training_competencies').find({ organizationId: o }).toArray();
      let comp = req.body?.cid ? comps.find(c => c.id === req.body.cid) : comps.find(c => c.key === course.matches);
      if (!comp) { comp = { id: randomUUID(), organizationId: o, key: course.matches, name: course.title, months: course.months, evidence: 'Assessment', basis: course.basis, covers: [], quiz: [], custom: false, archived: false }; await C('training_competencies').insertOne(comp); }
      if (await latest(o, comp.id)) return res.status(409).json({ error: `${comp.name} already has course content. Edit it instead.` });
      const { errors, content } = E.adoptLibrary(course, comp, { orgSection: req.body?.orgSection || [], passMark: req.body?.passMark, by: req.user.id, now: now() });
      if (errors.length) return res.status(400).json({ errors });
      const doc = { id: randomUUID(), organizationId: o, ...content }; await C('training_content').insertOne(doc);
      // the competency's evidence becomes a scored assessment once it has a scored course
      await C('training_competencies').updateOne({ organizationId: o, id: comp.id }, { $set: { evidence: 'Assessment', contentId: doc.id } });
      bus.publish(o, 'training.content.published', { cid: comp.id, version: doc.version, source: 'library' });
      res.status(201).json({ content: doc, competency: comp.name });
    });

    // ----- Content (admin sees all, learners never get answers) -----
    r.get('/training/competencies/:id/content', async (req, res) => {
      const o = org(req); const c = await latest(o, req.params.id);
      const draft = canManage(req) ? await C('training_content').findOne({ organizationId: o, cid: req.params.id, status: 'draft' }) : null;
      if (!c && !draft) return res.json({ content: null });
      res.json({ content: c && (canManage(req) ? c : E.learnerView(c)), draft });
    });
    r.put('/training/competencies/:id/content', admin, async (req, res) => {
      const o = org(req), cid = req.params.id; const cur = await latest(o, cid);
      let body = req.body || {};
      if (cur?.source === 'library') { try { body = E.editContent(cur, body); } catch (e) { return res.status(400).json({ error: e.message }); } }
      const draft = { cid, source: cur?.source || 'org', libraryKey: cur?.libraryKey || null, libraryVersion: cur?.libraryVersion || null, title: body.title || cur?.title, basis: body.basis || cur?.basis || '', modules: body.modules || [], assessment: body.assessment || null };
      await C('training_content').updateOne({ organizationId: o, cid, status: 'draft' }, { $set: { ...draft, updatedAt: now(), updatedBy: req.user.id } }, { upsert: true });
      res.json({ draft, errors: E.validateContent(draft) });
    });
    r.post('/training/competencies/:id/content/publish', admin, async (req, res) => {
      const o = org(req), cid = req.params.id; const draft = await C('training_content').findOne({ organizationId: o, cid, status: 'draft' });
      if (!draft) return res.status(404).json({ error: 'Nothing to publish. Save a draft first.' });
      const versions = await C('training_content').find({ organizationId: o, cid, status: 'published' }).toArray();
      const { errors, content } = E.publishContent(draft, versions, { by: req.user.id, now: now() }); if (errors.length) return res.status(400).json({ errors });
      const { _id, ...rest } = content; const doc = { ...rest, id: randomUUID(), organizationId: o, status: 'published' };
      await C('training_content').insertOne(doc); await C('training_content').updateOne({ organizationId: o, cid, status: 'draft' }, { $set: { status: 'superseded-draft' } });
      bus.publish(o, 'training.content.published', { cid, version: doc.version });
      res.status(201).json({ content: doc });
    });

    // ----- Assignments -----
    r.get('/training/assignments', admin, async (req, res) => {
      const q = { organizationId: org(req) }; if (req.query.status) q.status = req.query.status; if (req.query.cid) q.cid = req.query.cid;
      res.json({ assignments: await C('training_assignments').find(q).toArray() });
    });
    r.post('/training/assignments', admin, async (req, res) => {
      const o = org(req); const { personIds = [], cid, due, sessionId } = req.body || {};
      if (!cid || !personIds.length) return res.status(400).json({ error: 'Choose a course and at least one person.' });
      const existing = await C('training_assignments').find({ organizationId: o, cid }).toArray(); const content = await latest(o, cid);
      const list = E.manualAssign({ personIds, cid, due, by: req.user.id, today: today(), sessionId, existing }).map(a => ({ ...a, id: randomUUID(), organizationId: o, kind: content ? 'course' : 'evidence', contentVersion: content?.version ?? null }));
      for (const a of list) await C('training_assignments').insertOne(a);
      bus.publish(o, 'training.assigned', { count: list.length, cid });
      res.status(201).json({ created: list.length, skipped: personIds.length - list.length, assignments: list });
    });
    // Run nightly by the scheduler, and on demand from the matrix
    r.post('/training/assignments/auto', admin, async (req, res) => res.json(await autoRun(org(req))));
    r.patch('/training/assignments/:id', admin, async (req, res) => {
      const o = org(req); const a = await C('training_assignments').findOne({ organizationId: o, id: req.params.id }); if (!a) return res.status(404).json({ error: 'Assignment not found.' });
      const set = {}; if (req.body.due) set.due = req.body.due; if (req.body.status === 'cancelled') set.status = 'cancelled';
      if (req.body.grantAttempts) { set.attemptsUsed = Math.max(0, a.attemptsUsed - req.body.grantAttempts); set.status = 'assigned'; set.supportNote = req.body.note || ''; }
      await C('training_assignments').updateOne({ organizationId: o, id: a.id }, { $set: set }); res.json({ assignment: { ...a, ...set } });
    });

    // ----- Learner -----
    r.get('/training/me', async (req, res) => {
      const p = await personFor(req); if (!p) return res.json({ person: null, assignments: [] });
      const o = org(req); const list = await C('training_assignments').find({ organizationId: o, personId: p.id }).toArray();
      const comps = await C('training_competencies').find({ organizationId: o }).toArray();
      const out = [];
      for (const a of list.filter(x => x.status !== 'cancelled')) { const c = await latest(o, a.cid); out.push({ ...a, course: comps.find(x => x.id === a.cid)?.name, content: c ? E.learnerView(c) : null }); }
      res.json({ person: { id: p.id, name: p.name }, assignments: out });
    });
    r.post('/training/attempts', async (req, res) => {
      const o = org(req); const p = await personFor(req);
      const a = await C('training_assignments').findOne({ organizationId: o, id: req.body?.assignmentId });
      if (!a || !p || a.personId !== p.id) return res.status(404).json({ error: 'Assignment not found.' });
      const content = await latest(o, a.cid); if (!content) return res.status(409).json({ error: 'This course has no content yet.' });
      let at; try { at = E.startAttempt({ assignment: a, content, now: now(), seed: seed() }); } catch (e) { return res.status(409).json({ error: e.message }); }
      const doc = { ...at, id: randomUUID(), organizationId: o }; await C('training_attempts').insertOne(doc);
      if (a.status === 'assigned' || a.status === 'failed') await C('training_assignments').updateOne({ organizationId: o, id: a.id }, { $set: { status: 'in-progress' } });
      res.status(201).json({ attemptId: doc.id, n: doc.n, of: content.assessment.attempts, passMark: content.assessment.passMark, timeLimitMin: content.assessment.timeLimitMin, paper: E.paperFor(doc, content) });
    });
    r.post('/training/attempts/:id/submit', async (req, res) => {
      const o = org(req); const p = await personFor(req);
      const at = await C('training_attempts').findOne({ organizationId: o, id: req.params.id }); if (!at || !p || at.personId !== p.id) return res.status(404).json({ error: 'Attempt not found.' });
      const content = (await C('training_content').find({ organizationId: o, cid: at.cid, status: 'published', version: at.contentVersion }).toArray())[0];
      let result; try { result = E.submitAttempt(at, content, req.body?.answers || {}, { now: now() }); } catch (e) { return res.status(409).json({ error: e.message }); }
      await C('training_attempts').updateOne({ organizationId: o, id: at.id }, { $set: { status: result.status, submittedAt: result.submittedAt, items: result.items, score: result.score, passed: result.passed, late: result.late } });
      const a = await C('training_assignments').findOne({ organizationId: o, id: at.assignmentId });
      const { assignment, record, alert } = E.applyResult({ ...a, scores: a.scores || [] }, result, content, { today: today() });
      await C('training_assignments').updateOne({ organizationId: o, id: a.id }, { $set: { status: assignment.status, attemptsUsed: assignment.attemptsUsed, bestScore: assignment.bestScore, lastScore: assignment.lastScore, scores: [...(a.scores || []), result.score], completedAt: assignment.completedAt || null } });
      if (record) { await C('training_records').insertOne({ ...record, id: randomUUID(), organizationId: o, enteredById: req.user.id, t: now() }); bus.publish(o, 'training.record.created', { personId: p.id, cid: at.cid, score: result.score }); }
      if (alert) bus.publish(o, alert.type, alert);
      res.json(E.feedbackFor(result, content, content.assessment.attempts - assignment.attemptsUsed));
    });

    // ----- Matrix scores, insights, live check -----
    r.get('/training/scores', admin, async (req, res) => { const d = await load(org(req)); res.json(E.scoreMatrix({ ...d, today: today() })); });
    r.get('/training/insights/:competencyId', admin, async (req, res) => {
      const o = org(req); const content = await latest(o, req.params.competencyId); if (!content?.assessment) return res.json({ insights: null });
      const results = await C('training_attempts').find({ organizationId: o, cid: req.params.competencyId, status: 'submitted' }).toArray();
      res.json({ insights: E.insights(results.filter(x => x.contentVersion === content.version), content), version: content.version });
    });
    r.get('/training/checks/7.2', admin, async (req, res) => { const d = await load(org(req)); res.json(E.check72({ ...d, today: today() })); });
    return r;
  }

  // Self-service link (settings.selfTokenDays): /training/self/:token resolves the person, then reuses the learner routes.
  function selfRouter(express) {
    const r = express.Router();
    r.use('/training/self/:token', async (req, res, next) => {
      const t = await C('training_self_tokens').findOne({ token: req.params.token });
      if (!t || t.expires < today()) return res.status(404).json({ error: 'This link has expired. Ask your manager for a new one.' });
      req.user = { id: `self:${t.personId}`, orgId: t.organizationId }; req.selfPerson = await C('training_people').findOne({ organizationId: t.organizationId, id: t.personId }); next();
    });
    return r;
  }

  async function autoRun(o) {
    const d = await load(o); const list = E.autoAssign({ ...d, today: today() }).map(a => ({ ...a, id: randomUUID(), organizationId: o }));
    for (const a of list) await C('training_assignments').insertOne(a);
    if (list.length) bus.publish(o, 'training.assigned', { count: list.length, auto: true });
    return { created: list.length, byReason: list.reduce((m, a) => (m[a.reason] = (m[a.reason] || 0) + 1, m), {}) };
  }
  return { router, selfRouter, autoRun };
}
