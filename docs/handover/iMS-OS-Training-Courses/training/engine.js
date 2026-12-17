// iMS OS Training — learning engine (pure functions, no I/O).
// Courses with content, assignments, scored attempts, matrix scores, insights and the 7.2 check.
// Works on the live shapes: competencies {id,key,name,months,evidence,quiz}, roles {key,mandatory[],desirable[]},
// people {id,roles[],start,status}, records {personId,cid,date,result}, settings {leadDays,inductionDays}.

export const DAY = 864e5;
const iso = d => new Date(d).toISOString().slice(0, 10);
export const addDays = (date, n) => iso(new Date(date + 'T00:00:00Z').getTime() + n * DAY);
export function addMonths(date, m) {
  const d = new Date(date + 'T00:00:00Z'); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + m);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return iso(d);
}
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / DAY);

// ---------- What each person needs ----------
export function requiredFor(person, roles) {
  const mandatory = new Set(), desirable = new Set();
  const keys = ['all', ...(person.roles || [])];
  for (const r of roles) if (keys.includes(r.key)) { r.mandatory.forEach(c => mandatory.add(c)); r.desirable.forEach(c => desirable.add(c)); }
  for (const c of mandatory) desirable.delete(c);
  return { mandatory, desirable };
}

export function latestRecord(records, personId, cid) {
  let best = null;
  for (const r of records) if (r.personId === personId && r.cid === cid && r.result === 'Pass' && (!best || r.date > best.date)) best = r;
  return best;
}

export function expiryOf(comp, rec) { return rec && comp.months ? addMonths(rec.date, comp.months) : null; }

// in-date | due-soon | expired | missing — matches the live matrix (due soon counts as in date for compliance)
export function cellStatus(comp, rec, today, leadDays = 60) {
  if (!rec) return 'missing';
  const exp = expiryOf(comp, rec); if (!exp) return 'in-date';
  const left = daysBetween(today, exp);
  return left < 0 ? 'expired' : left <= leadDays ? 'due-soon' : 'in-date';
}
const inDate = s => s === 'in-date' || s === 'due-soon';

// ---------- Course content ----------
const MODULE_TYPES = ['document', 'video', 'slides', 'link', 'toolbox-talk', 'checklist'];
export function validateContent(c) {
  const errors = [];
  if (!c.modules?.length) errors.push('Add at least one module.');
  for (const m of c.modules || []) {
    if (!MODULE_TYPES.includes(m.type)) errors.push(`Module "${m.title}" has an unknown type.`);
    if (!m.title) errors.push('Every module needs a title.');
    if ((m.type === 'link' || m.type === 'video') && m.url && !/^https:\/\//.test(m.url)) errors.push(`Module "${m.title}" needs an https link.`);
  }
  const a = c.assessment;
  if (a) {
    if (!(a.passMark >= 1 && a.passMark <= 100)) errors.push('Pass mark must be between 1 and 100.');
    if (!(a.attempts >= 1)) errors.push('Allow at least one attempt.');
    if ((a.questions || []).length < 3) errors.push('An assessment needs at least 3 questions.');
    const ids = new Set();
    for (const q of a.questions || []) {
      if (ids.has(q.id)) errors.push(`Question id ${q.id} is used twice.`); ids.add(q.id);
      if (!q.q || !(q.opts?.length >= 2)) errors.push(`Question ${q.id} needs text and at least two options.`);
      if (!(Number.isInteger(q.a) && q.a >= 0 && q.a < (q.opts?.length || 0))) errors.push(`Question ${q.id} has no correct answer set.`);
    }
  }
  return errors;
}

// Publish a draft as the next version. Earlier versions stay readable so old records keep their meaning.
export function publishContent(draft, versions = [], { by, now } = {}) {
  const errors = validateContent(draft); if (errors.length) return { errors };
  const version = Math.max(0, ...versions.map(v => v.version)) + 1;
  return { errors: [], content: { ...structuredClone(draft), version, status: 'published', publishedBy: by, publishedAt: now } };
}

// Adopt a standard library course for a competency. Core modules and questions are locked;
// the organisation adds its own section (site rules, contacts) and may raise the pass mark.
export function adoptLibrary(course, comp, { orgSection = [], passMark, by, now } = {}) {
  const content = {
    cid: comp.id, source: 'library', libraryKey: course.key, libraryVersion: course.version, title: course.title, basis: course.basis,
    modules: [...course.modules.map(m => ({ ...m, locked: !m.orgEditable })), ...orgSection.map((m, i) => ({ ...m, id: m.id || `org${i + 1}`, org: true, locked: false }))],
    assessment: { ...structuredClone(course.assessment), passMark: Math.max(course.assessment.passMark, passMark || 0), questions: course.assessment.questions.map(q => ({ ...q, locked: true })) },
  };
  return publishContent(content, [], { by, now });
}

// Edits to an adopted course: locked items cannot change; org items and new org questions can.
export function editContent(content, patch) {
  const next = structuredClone(content);
  for (const m of patch.modules || []) {
    const cur = next.modules.find(x => x.id === m.id);
    if (cur?.locked) throw new Error(`"${cur.title}" is iMS standard content and cannot be changed. Add your own section instead.`);
    if (cur) Object.assign(cur, m); else next.modules.push({ ...m, org: content.source === 'library', locked: false });
  }
  for (const q of patch.questions || []) {
    const cur = next.assessment.questions.find(x => x.id === q.id);
    if (cur?.locked) throw new Error(`Question ${q.id} is iMS standard content and cannot be changed.`);
    if (cur) Object.assign(cur, q); else next.assessment.questions.push({ ...q, locked: false });
  }
  if (patch.passMark != null) {
    if (content.source === 'library' && patch.passMark < content.assessment.passMark) throw new Error('The pass mark of a standard course can be raised, not lowered.');
    next.assessment.passMark = patch.passMark;
  }
  return next;
}

// Learner view: never send the answers or explanations to the browser.
export function learnerView(content) {
  const { assessment, ...rest } = structuredClone(content);
  return { ...rest, assessment: assessment && { passMark: assessment.passMark, attempts: assessment.attempts, timeLimitMin: assessment.timeLimitMin, count: assessment.questions.length } };
}

// ---------- Assignments ----------
// Open = assigned | in-progress | failed (attempts left). Closed = passed | needs-support | cancelled.
export const OPEN = ['assigned', 'in-progress', 'failed'];
export function autoAssign({ people, roles, comps, records, assignments = [], contentByCid = {}, settings = {}, today }) {
  const lead = settings.leadDays ?? 60, induction = settings.inductionDays ?? 14, gapDays = settings.missingDueDays ?? 30;
  const out = [];
  for (const p of people) {
    if (p.status && p.status !== 'Active') continue;
    const { mandatory } = requiredFor(p, roles);
    for (const cid of mandatory) {
      const comp = comps.find(c => c.id === cid); if (!comp || comp.archived) continue;
      if (assignments.some(a => a.personId === p.id && a.cid === cid && OPEN.includes(a.status))) continue;
      const rec = latestRecord(records, p.id, cid), st = cellStatus(comp, rec, today, lead);
      if (st === 'in-date') continue;
      const newStarter = p.start && daysBetween(p.start, today) <= induction;
      const due = rec ? expiryOf(comp, rec) : newStarter ? addDays(p.start, induction) : addDays(today, gapDays);
      out.push({ personId: p.id, cid, reason: rec ? 'renewal' : newStarter ? 'new-starter' : 'role', status: 'assigned', due,
        kind: contentByCid[cid] ? 'course' : 'evidence', contentVersion: contentByCid[cid]?.version ?? null, attemptsUsed: 0, createdAt: today });
    }
  }
  return out;
}

export function manualAssign({ personIds, cid, due, by, today, sessionId, existing = [] }) {
  return personIds.filter(pid => !existing.some(a => a.personId === pid && a.cid === cid && OPEN.includes(a.status)))
    .map(personId => ({ personId, cid, reason: sessionId ? 'session' : 'manual', sessionId: sessionId || null, status: 'assigned', due: due || addDays(today, 30), kind: 'course', attemptsUsed: 0, assignedBy: by, createdAt: today }));
}

// ---------- Attempts (scored on the server) ----------
export function rngFrom(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const shuffle = (arr, rnd) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export function startAttempt({ assignment, content, now, seed = 1 }) {
  const a = content.assessment; if (!a) throw new Error('This course has no assessment.');
  if (!OPEN.includes(assignment.status)) throw new Error('This assignment is closed.');
  if (assignment.attemptsUsed >= a.attempts) throw new Error('No attempts left. Your manager has been asked to help.');
  const rnd = rngFrom(seed);
  const order = a.shuffle ? shuffle(a.questions.map(q => q.id), rnd) : a.questions.map(q => q.id);
  const optOrder = Object.fromEntries(a.questions.map(q => [q.id, a.shuffle ? shuffle(q.opts.map((_, i) => i), rnd) : q.opts.map((_, i) => i)]));
  return { assignmentId: assignment.id, personId: assignment.personId, cid: assignment.cid, contentVersion: content.version, n: assignment.attemptsUsed + 1, order, optOrder, startedAt: now, status: 'open' };
}

// The paper the browser gets: questions in shuffled order, options shuffled, no answers.
export function paperFor(attempt, content) {
  return attempt.order.map(id => { const q = content.assessment.questions.find(x => x.id === id); return { id, q: q.q, opts: attempt.optOrder[id].map(i => q.opts[i]) }; });
}

// answers: { questionId: displayedOptionIndex }
export function submitAttempt(attempt, content, answers, { now } = {}) {
  if (attempt.status !== 'open') throw new Error('This attempt has already been submitted.');
  const a = content.assessment, lim = a.timeLimitMin;
  const late = lim && now && attempt.startedAt && (new Date(now) - new Date(attempt.startedAt)) > (lim + 1) * 60e3;
  const items = attempt.order.map(id => {
    const q = a.questions.find(x => x.id === id); const shown = answers?.[id];
    const chosen = Number.isInteger(shown) ? attempt.optOrder[id][shown] : null;
    return { id, chosen, correct: chosen === q.a };
  });
  const right = items.filter(i => i.correct).length;
  const score = late ? 0 : Math.round((right / items.length) * 100);
  return { ...attempt, status: 'submitted', submittedAt: now, items, right, total: items.length, score, passMark: a.passMark, passed: score >= a.passMark, late: !!late };
}

// What the learner sees after submitting. Correct answers are shown only once they pass or run out of attempts.
export function feedbackFor(result, content, attemptsLeft) {
  const reveal = result.passed || attemptsLeft === 0;
  return { score: result.score, passMark: result.passMark, passed: result.passed, attemptsLeft,
    review: result.items.map(i => { const q = content.assessment.questions.find(x => x.id === i.id);
      return { id: i.id, q: q.q, correct: i.correct, ...(reveal && !i.correct ? { answer: q.opts[q.a], why: q.why || '' } : {}) }; }) };
}

// Apply a submitted attempt to its assignment; on a pass, write the training record with the score.
export function applyResult(assignment, result, content, { today, provider = 'iMS OS e-learning' } = {}) {
  const used = assignment.attemptsUsed + 1, max = content.assessment.attempts;
  const best = Math.max(assignment.bestScore ?? 0, result.score);
  if (result.passed) {
    return { assignment: { ...assignment, attemptsUsed: used, bestScore: best, lastScore: result.score, status: 'passed', completedAt: today },
      record: { personId: assignment.personId, cid: assignment.cid, date: today, result: 'Pass', provider, score: result.score, passMark: result.passMark,
        attemptId: result.id ?? null, contentVersion: result.contentVersion, verifiedBy: 'iMS OS (scored assessment)', toVerify: false, note: `Scored ${result.score}% (pass mark ${result.passMark}%), attempt ${used} of ${max}` } };
  }
  const status = used >= max ? 'needs-support' : 'failed';
  return { assignment: { ...assignment, attemptsUsed: used, bestScore: best, lastScore: result.score, status }, record: null,
    alert: status === 'needs-support' ? { type: 'training.needs-support', personId: assignment.personId, cid: assignment.cid, scores: [...(assignment.scores || []), result.score] } : null };
}

// ---------- Matrix with scores ----------
export function scoreMatrix({ people, roles, comps, records, assignments = [], settings = {}, today }) {
  const lead = settings.leadDays ?? 60;
  const rows = people.map(p => {
    const { mandatory, desirable } = requiredFor(p, roles); const cells = {}; let ok = 0; const scores = [];
    for (const c of comps) {
      const need = mandatory.has(c.id) ? 'mandatory' : desirable.has(c.id) ? 'desirable' : null;
      const rec = latestRecord(records, p.id, c.id);
      if (!need && !rec) continue;
      const status = cellStatus(c, rec, today, lead);
      const asg = assignments.find(a => a.personId === p.id && a.cid === c.id && a.status !== 'cancelled' && a.status !== 'passed');
      cells[c.id] = { need, status, date: rec?.date ?? null, expires: expiryOf(c, rec), score: rec?.score ?? null, assignment: asg ? { status: asg.status, due: asg.due, attemptsUsed: asg.attemptsUsed, lastScore: asg.lastScore ?? null } : null };
      if (need === 'mandatory' && inDate(status)) ok++;
      if (rec?.score != null) scores.push(rec.score);
    }
    const required = mandatory.size;
    return { personId: p.id, name: p.name, cells, required, inDate: ok, compliance: required ? Math.round(ok / required * 100) : null,
      avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null, failed: Object.values(cells).filter(x => x.assignment && ['failed', 'needs-support'].includes(x.assignment.status)).length };
  });
  const courses = comps.map(c => {
    const s = rows.map(r => r.cells[c.id]?.score).filter(x => x != null);
    return { cid: c.id, avgScore: s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null, scored: s.length };
  });
  return { rows, courses };
}

// ---------- Insights ----------
export function insights(results, content) {
  const qs = content.assessment.questions; const stat = Object.fromEntries(qs.map(q => [q.id, { id: q.id, q: q.q, seen: 0, missed: 0, wrongPick: {} }]));
  for (const r of results) for (const i of r.items) { const s = stat[i.id]; if (!s) continue; s.seen++; if (!i.correct) { s.missed++; if (i.chosen != null) s.wrongPick[i.chosen] = (s.wrongPick[i.chosen] || 0) + 1; } }
  const list = Object.values(stat).filter(s => s.seen).map(s => {
    const q = qs.find(x => x.id === s.id); const top = Object.entries(s.wrongPick).sort((a, b) => b[1] - a[1])[0];
    return { id: s.id, q: s.q, seen: s.seen, missed: s.missed, missRate: Math.round(s.missed / s.seen * 100), commonWrong: top ? q.opts[+top[0]] : null };
  }).sort((a, b) => b.missRate - a.missRate || b.seen - a.seen);
  const first = results.filter(r => r.n === 1);
  return { attempts: results.length, firstTimePassRate: first.length ? Math.round(first.filter(r => r.passed).length / first.length * 100) : null,
    avgScore: results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : null, mostMissed: list.slice(0, 5) };
}

// ---------- ISO 7.2 live check: "Mandatory assessments passed with a score" ----------
// For every mandatory item whose course has a scored assessment, the in-date record must carry a score at or above the pass mark.
export function check72({ people, roles, comps, records, contentByCid = {}, settings = {}, today }) {
  const lead = settings.leadDays ?? 60; let need = 0, met = 0; const gaps = [];
  for (const p of people) {
    if (p.status && p.status !== 'Active') continue;
    for (const cid of requiredFor(p, roles).mandatory) {
      const content = contentByCid[cid]; if (!content?.assessment) continue;
      const comp = comps.find(c => c.id === cid); const rec = latestRecord(records, p.id, cid); need++;
      const st = cellStatus(comp, rec, today, lead);
      if (inDate(st) && rec.score != null && rec.score >= (rec.passMark ?? content.assessment.passMark)) met++;
      else gaps.push({ personId: p.id, name: p.name, cid, course: comp.name, why: !rec ? 'not done' : !inDate(st) ? 'expired' : rec.score == null ? 'no score on record (attendance or acknowledgement only)' : 'below pass mark' });
    }
  }
  const value = need ? Math.round(met / need * 100) : null;
  return { clause: 'ISO 9001 / 14001 / 45001 7.2', title: 'Mandatory assessments passed with a score', need, met, value, status: value == null ? 'not-applicable' : value >= 95 ? 'pass' : value >= 70 ? 'partial' : 'fail', gaps };
}
