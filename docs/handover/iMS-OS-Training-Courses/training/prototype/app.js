// iMS OS Training Courses — clickable prototype on the live Northfield training data.
// Everything runs through ../engine.js, the same code the API uses, so what you click is what ships.
import * as E from '../engine.js';
import { STANDARD_COURSES, byKey, forCompetency } from '../library/standard-courses.js';
import F from '../samples/northfield.json';

const TODAY = F.today, SET = F.settings;
const COMPS = F.competencies, ROLES = F.roles, PEOPLE = F.people;
const comp = id => COMPS.find(c => c.id === id), ckey = k => COMPS.find(c => c.key === k), pers = id => PEOPLE.find(p => p.id === id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
const ini = n => n.split(/[\s.]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const roleNames = p => p.roles.map(k => ROLES.find(r => r.key === k)?.name).filter(Boolean).join(', ') || p.site;
let uid = 0; const id = p => `${p}-${++uid}`;

const S = { tab: 'matrix', mode: 'status', failedOnly: false, content: {}, drafts: {}, assignments: [], attempts: [], records: F.records.map(r => ({ ...r })),
  lib: false, editor: null, assign: null, learner: PEOPLE.find(p => p.name === 'C. Dyer').id, play: null, insight: null, toast: '', check: false, seed: 11 };
window.S = S;

// ---------- derived ----------
const contentByCid = () => S.content;
const matrix = () => E.scoreMatrix({ people: PEOPLE, roles: ROLES, comps: COMPS, records: S.records, assignments: S.assignments, settings: SET, today: TODAY });
const chk72 = () => E.check72({ people: PEOPLE, roles: ROLES, comps: COMPS, records: S.records, contentByCid: S.content, settings: SET, today: TODAY });
function overall(m) { const req = m.rows.reduce((a, r) => a + r.required, 0), ok = m.rows.reduce((a, r) => a + r.inDate, 0); return Math.round(ok / req * 100); }

// ---------- small pieces ----------
function ring(v, color = '#1d8a4e', label = v == null ? '–' : v + '%') {
  const r = 23, c = 2 * Math.PI * r, f = v == null ? 0 : v / 100;
  return `<svg class="ring" viewBox="0 0 54 54"><circle cx="27" cy="27" r="${r}" fill="none" stroke="#e8ecf4" stroke-width="5"/><circle cx="27" cy="27" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c * f} ${c}" transform="rotate(-90 27 27)"/><text x="27" y="31" text-anchor="middle" font-size="12" font-weight="700" fill="#16213a">${label}</text></svg>`;
}
const ICON = { slides: '▤', document: '📄', video: '▶', link: '↗', 'toolbox-talk': '🗣', checklist: '☑' };
const contentBadge = cid => { const c = S.content[cid]; if (!c) return '<span class="chip none">No content</span>'; return c.source === 'library' ? `<span class="chip lib">iMS standard · v${c.version}</span>` : `<span class="chip org">Your course · v${c.version}</span>`; };
function toast(t) { S.toast = t; render(); clearTimeout(toast.h); toast.h = setTimeout(() => { S.toast = ''; document.querySelector('[data-k=toast]')?.remove(); }, 2600); }

// ---------- header ----------
function header() {
  const m = matrix(), c = chk72(), open = S.assignments.filter(a => E.OPEN.includes(a.status)).length, sup = S.assignments.filter(a => a.status === 'needs-support').length;
  const col = c.value == null ? '#9aa3b8' : c.value >= 95 ? '#1d8a4e' : c.value >= 70 ? '#e19a12' : '#d2402f';
  return `<div class="top"><b>Training</b><span class="pill" style="background:#e5f4ec;color:#1d8a4e">● Live</span><div class="ask">Ask ALICE or search</div><span class="pill">Prototype · Northfield Engineering data, 15 Dec 2026</span></div>
  <div class="row"><div><h1>Training &amp; competency</h1><div class="lead">People matrix, roles, sessions, courses, scored assessments and auditor evidence.</div></div></div>
  <div class="kpis">
    <div class="card kpi">${ring(overall(m))}<div><div style="font-weight:600">Mandatory training in date</div><div class="l">Across ${m.rows.length} people · 7.2 Competence · 7.3 Awareness</div></div></div>
    <div class="card kpi" data-k="kpi72" data-act="check" style="cursor:pointer">${ring(c.value, col)}<div><div class="tag">NEW LIVE CHECK · 7.2</div><div style="font-weight:600">Assessments passed with a score</div><div class="l">${c.value == null ? 'No scored courses yet' : `${c.met} of ${c.need}`}</div></div></div>
    <div class="card kpi"><div><div class="n" data-k="kpiOpen">${open}</div><div class="l">Open assignments</div></div></div>
    <div class="card kpi"><div><div class="n" style="color:${sup ? '#d2402f' : 'inherit'}">${sup}</div><div class="l">Need support (out of attempts)</div></div></div>
  </div>
  <div class="tabs">${[['overview', 'Overview'], ['matrix', 'Matrix'], ['people', 'People'], ['courses', 'Courses', 1], ['assignments', 'Assignments', 1], ['my', 'My training', 1], ['insights', 'Insights', 1], ['sessions', 'Sessions'], ['roles', 'Roles']]
    .map(([k, l, n]) => `<button data-act="tab" data-v="${k}" data-k="tab-${k}" class="${S.tab === k ? 'on' : ''}">${l}${n ? '<span class="new">NEW</span>' : ''}</button>`).join('')}</div>`;
}

// ---------- Matrix ----------
function matrixView() {
  const m = matrix(); const rows = S.failedOnly ? m.rows.filter(r => r.failed) : m.rows;
  const cell = (r, c) => {
    const x = r.cells[c.id]; if (!x) return '<td></td>';
    const asg = x.assignment && E.OPEN.concat('needs-support').includes(x.assignment.status) ? ' asg' : '';
    const tip = `${c.name}: ${x.status.replace('-', ' ')}${x.date ? ' · done ' + fmt(x.date) : ''}${x.score != null ? ' · scored ' + x.score + '%' : ''}${x.assignment ? ' · assigned, due ' + fmt(x.assignment.due) + (x.assignment.lastScore != null ? ', last try ' + x.assignment.lastScore + '%' : '') : ''}`;
    if (S.mode === 'scores') {
      if (x.score != null) return `<td title="${esc(tip)}"><span class="c sc pass${asg}">${x.score}</span></td>`;
      if (x.assignment?.lastScore != null) return `<td title="${esc(tip)}"><span class="c sc fail${asg}">${x.assignment.lastScore}</span></td>`;
      if (x.status === 'in-date' || x.status === 'due-soon') return `<td title="${esc(tip)}"><span class="c ns">✓</span></td>`;
    }
    if (x.need === 'desirable' && x.status === 'missing') return `<td title="${esc(tip)}"><span class="c des${asg}"></span></td>`;
    const k = { 'in-date': ['in', '✓'], 'due-soon': ['due', '!'], expired: ['exp', '×'], missing: ['mis', '–'] }[x.status];
    return `<td title="${esc(tip)}"><span class="c ${k[0]}${asg}">${k[1]}</span></td>`;
  };
  return `<div class="card"><div class="row"><div><b style="font-size:15px">Training matrix</b><div class="muted">${S.mode === 'scores' ? 'Scores from iMS OS assessments. Grey ticks are in date but have no score (attendance, certificate or acknowledgement).' : 'Click a cell for details. Dashed outline = assigned and not yet done.'}</div></div><div class="sp"></div>
    <label class="row" style="gap:6px"><input type="checkbox" data-act="failed" data-k="failedOnly" ${S.failedOnly ? 'checked' : ''}>Failed attempts only</label>
    <div class="seg" data-k="seg"><button data-act="mode" data-v="status" class="${S.mode === 'status' ? 'on' : ''}">Status</button><button data-act="mode" data-v="scores" data-k="mode-scores" class="${S.mode === 'scores' ? 'on' : ''}">Scores</button></div></div>
  <div class="row" style="margin:10px 0;gap:14px;font-size:11.5px" ><span><span class="c in">✓</span> In date</span><span><span class="c due">!</span> Due soon</span><span><span class="c exp">×</span> Expired</span><span><span class="c mis">–</span> Missing</span><span><span class="c des"></span> Desirable</span>${S.mode === 'scores' ? '<span><span class="c sc pass">92</span> Passed score</span><span><span class="c sc fail">50</span> Last failed try</span>' : ''}</div>
  <div class="mx"><table><thead><tr><th>Person<br><span style="font-size:10px">${rows.length} shown</span></th>${COMPS.map(c => `<th class="v" title="${esc(c.name)}"><div>${esc(c.name)}</div></th>`).join('')}<th>${S.mode === 'scores' ? 'Avg score' : 'Compliance'}</th></tr></thead>
  <tbody>${rows.map(r => { const p = pers(r.personId); const col = r.compliance >= 90 ? '#1d8a4e' : r.compliance >= 50 ? '#e19a12' : '#d2402f';
    return `<tr data-k="row-${esc(p.name)}"><td class="p"><div class="who"><span class="av" style="border-color:${col}">${ini(p.name)}</span><div><b>${esc(p.name)}</b><small>${esc(roleNames(p))}</small></div></div></td>${COMPS.map(c => cell(r, c)).join('')}
    <td style="min-width:80px">${S.mode === 'scores' ? `<b>${r.avgScore ?? '–'}${r.avgScore != null ? '%' : ''}</b>` : `<b>${r.compliance}%</b><div class="muted" style="font-size:10.5px">${r.inDate} of ${r.required} in date</div>`}</td></tr>`; }).join('')}
  ${S.mode === 'scores' ? `<tr class="foot"><td class="p">Course average</td>${m.courses.map(c => `<td>${c.avgScore ?? ''}</td>`).join('')}<td></td></tr>` : ''}</tbody></table></div></div>`;
}

// ---------- Courses ----------
function coursesView() {
  const att = cid => S.attempts.filter(a => a.cid === cid && a.status === 'submitted');
  return `<div class="card"><div class="row"><div><b style="font-size:15px">Courses</b><div class="muted">Competency catalogue. Add content and a scored assessment to any course, or adopt one from the iMS OS standard library.</div></div><div class="sp"></div>
    <button class="btn" data-act="new-own" data-k="newOwn">Create your own course</button><button class="btn pri" data-act="lib" data-k="openLib">Standard library (${STANDARD_COURSES.length})</button></div>
  <table style="margin-top:10px"><thead><tr><th>Name</th><th>Renewal</th><th>Evidence</th><th>Content</th><th>Assessment</th><th>Avg score</th><th></th></tr></thead><tbody>
  ${COMPS.map(c => { const ct = S.content[c.id], a = att(c.id), avg = a.length ? Math.round(a.reduce((s, x) => s + x.score, 0) / a.length) : null;
    return `<tr data-k="course-${c.key}"><td><b style="font-weight:500">${esc(c.name)}</b><div class="muted" style="font-size:11px">${esc(c.basis)}</div></td><td>${c.months ? (c.months === 12 ? 'Annual' : `Every ${c.months} months`) : 'Does not expire'}</td><td>${esc(ct?.assessment ? 'Scored assessment' : c.evidence)}</td><td>${contentBadge(c.id)}</td>
    <td>${ct?.assessment ? `${ct.assessment.questions.length} questions · pass ${ct.assessment.passMark}%` : c.quiz.length ? `<span class="muted">${c.quiz.length} ack question${c.quiz.length > 1 ? 's' : ''}, not scored</span>` : ''}</td><td>${avg != null ? avg + '%' : ''}</td>
    <td><button class="btn ghost" data-act="edit" data-v="${c.id}" data-k="edit-${c.key}">${ct ? 'Edit' : 'Add content'}</button></td></tr>`; }).join('')}</tbody></table></div>`;
}
function libraryDrawer() {
  return `<div class="drawer" data-act="close-bg"><div class="panel" data-k="libPanel"><div class="row"><div><h1>iMS OS standard library</h1><div class="lead">Written by iMS, kept current, linked to the official guidance. Adopting locks the core content; you add your own section and can raise the pass mark.</div></div><div class="sp"></div><button class="btn" data-act="close">Close</button></div>
  <div class="libcards">${STANDARD_COURSES.map(c => { const col = ckey(c.matches), done = !!S.content[col.id];
    return `<div class="card libcard" data-k="lib-${c.key}"><div class="row"><span class="chip lib">${esc(c.standard)}</span><span class="muted">${c.minutes} min · ${c.modules.length} modules · ${c.assessment.questions.length} questions · pass ${c.assessment.passMark}%</span></div>
    <h3 style="margin-top:8px">${esc(c.title)}</h3><div class="meta">Fills your matrix column: <b>${esc(col.name)}</b></div><div class="meta" style="margin-top:4px">${c.modules.map(m => `${ICON[m.type]} ${esc(m.title)}`).join(' · ')}</div>
    <div class="row" style="margin-top:10px"><div class="sp"></div>${done ? '<span class="chip passed">Adopted</span>' : `<button class="btn pri" data-act="adopt" data-v="${c.key}" data-k="adopt-${c.key}">Adopt for ${esc(col.name.split(' (')[0])}</button>`}</div></div>`; }).join('')}</div></div></div>`;
}

// Editor works on a draft copy; Publish runs the same validation and versioning as the API.
function openEditor(cid) {
  const cur = S.content[cid];
  S.editor = { cid, draft: structuredClone(cur || { cid, source: 'org', title: comp(cid).name, modules: [], assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [] } }), errors: [], addMod: { type: 'toolbox-talk', title: '', body: '' }, addQ: { q: '', opts: ['', '', ''], a: 0 } };
}
function editorView() {
  const e = S.editor, d = e.draft, c = comp(e.cid), lib = d.source === 'library';
  return `<div class="drawer" data-act="close-bg"><div class="panel" data-k="editor"><div class="row"><div><div class="tag">${lib ? 'IMS STANDARD COURSE · ' + esc(d.libraryKey) : 'YOUR COURSE'}</div><h1>${esc(c.name)}</h1><div class="lead">${esc(d.basis || c.basis)} · renews ${c.months ? 'every ' + c.months + ' months' : 'never'}${S.content[e.cid] ? ' · live version ' + S.content[e.cid].version : ''}</div></div><div class="sp"></div><button class="btn" data-act="close">Close</button></div>
  <div class="grid2"><div><b>Modules</b><div class="muted" style="margin-bottom:6px">${lib ? 'iMS content is locked so every organisation trains to the same standard. Add your own section below.' : 'Documents, videos, slides, links, toolbox talks and checklists.'}</div>
    ${d.modules.map(m => `<div class="mod ${m.org ? 'org' : ''}"><span class="ic">${ICON[m.type]}</span><div style="flex:1"><b style="font-weight:600">${esc(m.title)}</b><div class="muted" style="font-size:11.5px">${esc(m.body || m.url || (m.items || []).join(' · ')).slice(0, 120)}</div></div>${m.locked ? '<span class="lock">🔒 iMS</span>' : m.org ? '<span class="chip org">Yours</span>' : ''}</div>`).join('') || '<div class="muted">No modules yet.</div>'}
    <div class="card" style="margin-top:8px" data-k="addMod"><b>${lib ? 'Add your own section' : 'Add a module'}</b>
      <label class="f">Type</label><select class="inp" data-in="mod.type">${Object.keys(ICON).map(t => `<option ${e.addMod.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label class="f">Title</label><input class="inp" data-in="mod.title" data-k="modTitle" value="${esc(e.addMod.title)}" placeholder="e.g. Northfield Works fire plan">
      <label class="f">Text or link</label><textarea class="inp" rows="2" data-in="mod.body" data-k="modBody" placeholder="What people need to know at your site">${esc(e.addMod.body)}</textarea>
      <div class="row" style="margin-top:8px"><div class="sp"></div><button class="btn" data-act="add-mod" data-k="addModBtn">Add section</button></div></div></div>
  <div><div class="row"><b>Assessment</b><div class="sp"></div><label>Pass mark <input class="inp" style="width:64px" type="number" data-in="pass" data-k="pass" value="${d.assessment.passMark}">%</label><label>Attempts <input class="inp" style="width:52px" type="number" data-in="attempts" value="${d.assessment.attempts}"></label></div>
    <div class="muted" style="margin:4px 0 8px">Scored on the server. Questions and options are shuffled per attempt; answers never reach the learner's browser.</div>
    ${d.assessment.questions.map((q, i) => `<div class="qq"><div class="row"><b style="font-weight:600">${i + 1}. ${esc(q.q)}</b><div class="sp"></div>${q.locked ? '<span class="lock">🔒 iMS</span>' : '<span class="chip org">Yours</span>'}</div><ol type="a">${q.opts.map((o, j) => `<li class="${j === q.a ? 'ok' : ''}">${esc(o)}${j === q.a ? ' ✓' : ''}</li>`).join('')}</ol></div>`).join('')}
    <div class="card" data-k="addQ"><b>Add a question</b><label class="f">Question</label><input class="inp" data-in="q.q" data-k="qText" value="${esc(e.addQ.q)}" placeholder="e.g. Where is our assembly point?">
      ${e.addQ.opts.map((o, j) => `<div class="row" style="margin-top:5px;gap:6px"><input type="radio" name="corr" data-act="corr" data-v="${j}" data-k="corr${j}" ${e.addQ.a === j ? 'checked' : ''} title="Correct answer"><input class="inp" style="flex:1" data-in="q.o${j}" data-k="qOpt${j}" value="${esc(o)}" placeholder="Option ${'abc'[j]}"></div>`).join('')}
      <div class="row" style="margin-top:8px"><span class="muted" style="font-size:11px">Tick the correct answer</span><div class="sp"></div><button class="btn" data-act="add-q" data-k="addQBtn">Add question</button></div></div></div></div>
  ${e.errors.length ? `<div class="card" style="margin-top:10px">${e.errors.map(x => `<div class="err">• ${esc(x)}</div>`).join('')}</div>` : ''}
  <div class="row" style="margin-top:14px"><div class="sp"></div><button class="btn pri" data-act="publish" data-k="publish">Publish version ${(S.content[e.cid]?.version || 0) + 1}</button></div></div></div>`;
}

// ---------- Assignments ----------
function assignmentsView() {
  const st = ['assigned', 'in-progress', 'failed', 'needs-support', 'passed'], cnt = s => S.assignments.filter(a => a.status === s).length;
  const f = S.asgFilter || 'all', list = S.assignments.filter(a => f === 'all' || a.status === f).sort((a, b) => a.due.localeCompare(b.due));
  return `<div class="card"><div class="row"><div><b style="font-size:15px">Assignments</b><div class="muted">Built from roles every night: renewals are due on the expiry date, gaps in 30 days, new starters within ${SET.inductionDays} days of starting.</div></div><div class="sp"></div>
    <button class="btn" data-act="assign-open" data-k="assignOpen">Assign a course</button><button class="btn pri" data-act="auto" data-k="auto">Run auto-assign now</button></div>
  <div class="row" style="margin:10px 0"><button class="btn ${f === 'all' ? 'pri' : ''}" data-act="asgf" data-v="all">All ${S.assignments.length}</button>${st.map(s => `<button class="btn" data-act="asgf" data-v="${s}" data-k="asgf-${s}" style="${f === s ? 'border-color:#1d4fd8' : ''}"><span class="chip ${s}">${s.replace('-', ' ')}</span> ${cnt(s)}</button>`).join('')}</div>
  ${S.assignments.length ? `<table><thead><tr><th>Person</th><th>Course</th><th>Why</th><th>Due</th><th>Type</th><th>Status</th><th>Attempts</th><th>Last score</th><th></th></tr></thead><tbody>
  ${list.slice(0, 60).map(a => `<tr data-k="asg-${esc(pers(a.personId).name)}-${comp(a.cid).key}"><td>${esc(pers(a.personId).name)}</td><td>${esc(comp(a.cid).name)}</td><td class="muted">${a.reason.replace('-', ' ')}</td><td>${fmt(a.due)}</td><td>${a.kind === 'course' ? 'Online course' : '<span class="chip evidence">Evidence</span>'}</td><td><span class="chip ${a.status}">${a.status.replace('-', ' ')}</span></td><td>${a.kind === 'course' ? a.attemptsUsed + ' of ' + (S.content[a.cid]?.assessment.attempts ?? 3) : ''}</td><td>${a.lastScore != null ? a.lastScore + '%' : ''}</td>
  <td>${a.status === 'needs-support' ? `<button class="btn" data-act="grant" data-v="${a.id}" data-k="grant">Give 1 more attempt</button>` : ''}</td></tr>`).join('')}</tbody></table>${list.length > 60 ? `<div class="muted" style="padding:8px">and ${list.length - 60} more</div>` : ''}` : '<div class="muted" style="padding:20px;text-align:center">No assignments yet. Run auto-assign to build them from roles.</div>'}</div>`;
}
function assignModal() {
  const a = S.assign, withContent = COMPS.filter(c => S.content[c.id]);
  return `<div class="drawer" data-act="close-bg"><div class="panel" style="width:min(560px,92vw)" data-k="assignPanel"><div class="row"><h1>Assign a course</h1><div class="sp"></div><button class="btn" data-act="close">Close</button></div>
  <label class="f">Course</label><select class="inp" data-in="asg.cid" data-k="asgCourse">${withContent.map(c => `<option value="${c.id}" ${a.cid === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option>Add content to a course first</option>'}</select>
  <label class="f">Due</label><input class="inp" type="date" data-in="asg.due" value="${a.due}">
  <label class="f">People</label><div class="card" style="max-height:330px;overflow:auto">${PEOPLE.map(p => `<label class="row" style="padding:3px 0"><input type="checkbox" data-act="asg-p" data-v="${p.id}" data-k="asgP-${esc(p.name)}" ${a.people.includes(p.id) ? 'checked' : ''}>${esc(p.name)} <span class="muted">${esc(roleNames(p))}</span></label>`).join('')}</div>
  <div class="row" style="margin-top:12px"><div class="sp"></div><button class="btn pri" data-act="assign" data-k="assignGo" ${a.people.length && a.cid ? '' : 'disabled'}>Assign to ${a.people.length} ${a.people.length === 1 ? 'person' : 'people'}</button></div></div></div>`;
}

// ---------- My training (learner) ----------
function myView() {
  if (S.play) return playerView();
  const p = pers(S.learner), mine = S.assignments.filter(a => a.personId === p.id && a.status !== 'cancelled').sort((a, b) => (a.kind === 'course' ? 0 : 1) - (b.kind === 'course' ? 0 : 1) || a.due.localeCompare(b.due));
  return `<div class="row" style="margin-bottom:10px"><span class="muted">Viewing as</span><select class="inp" style="width:auto" data-in="learner" data-k="learner">${PEOPLE.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><span class="muted">This is what ${esc(p.name)} sees on their phone or PC, or through their self-service link.</span></div>
  <div class="card"><b style="font-size:15px">My training</b><div class="muted" style="margin-bottom:8px">${mine.filter(a => E.OPEN.includes(a.status)).length} to do · ${mine.filter(a => a.status === 'passed').length} done</div>
  ${mine.map(a => { const c = comp(a.cid), ct = S.content[a.cid], mins = ct ? ct.modules.reduce((s, m) => s + (m.minutes || 3), 0) : 0;
    return `<div class="mod" data-k="my-${c.key}" style="align-items:center"><span class="ic">${a.kind === 'course' ? '▶' : '📎'}</span><div style="flex:1"><b style="font-weight:600">${esc(c.name)}</b><div class="muted" style="font-size:11.5px">${a.kind === 'course' ? `${ct.modules.length} modules · about ${mins} min · ${ct.assessment.questions.length}-question check, pass ${ct.assessment.passMark}%` : 'Upload your certificate or card, or book a session'} · due ${fmt(a.due)}</div></div>
    <span class="chip ${a.status}">${a.status === 'passed' ? 'Passed ' + a.lastScore + '%' : a.status.replace('-', ' ')}</span>${a.kind === 'course' && E.OPEN.includes(a.status) ? `<button class="btn pri" data-act="play" data-v="${a.id}" data-k="play-${c.key}">${a.status === 'assigned' ? 'Start' : 'Continue'}</button>` : a.kind === 'evidence' && E.OPEN.includes(a.status) ? '<button class="btn">Upload</button>' : ''}</div>`; }).join('') || '<div class="muted" style="padding:16px">Nothing assigned. Run auto-assign on the Assignments tab first.</div>'}</div>`;
}
function playerView() {
  const P = S.play, a = S.assignments.find(x => x.id === P.aid), ct = S.content[a.cid], mods = ct.modules, total = mods.length + 1;
  const steps = `<div class="steps">${Array.from({ length: total }, (_, i) => `<i class="${i < P.step ? 'done' : i === P.step ? 'on' : ''}"></i>`).join('')}</div>`;
  let body;
  if (P.launch) {
    const mins = mods.reduce((t, m) => t + (m.minutes || 3), 0);
    body = `<div class="launch" data-k="launch"><div class="orb">🎓</div><h2>${esc(comp(a.cid).name)}</h2><div class="sub">${mods.length} short modules · about ${mins} min · ${ct.assessment.questions.length}-question check · pass ${ct.assessment.passMark}%</div>
      <div class="chips">${mods.map((m, i) => `<span style="animation-delay:${0.5 + i * 0.12}s">${ICON[m.type]} ${esc(m.title)}</span>`).join('')}<span style="animation-delay:${0.5 + mods.length * 0.12}s">✅ Knowledge check</span></div>
      <div class="load"><i></i></div><button class="btn" data-act="begin" data-k="begin">Begin</button></div>`;
  } else if (P.result) {
    const r = P.result, ok = r.passed, fresh = !P.shown; P.shown = true;
    const R = 62, C = 2 * Math.PI * R, O = C * (1 - r.score / 100), col = ok ? '#1d8a4e' : '#d2402f';
    const conf = ok && fresh ? Array.from({ length: 46 }, (_, i) => { const ang = (i / 46) * Math.PI * 2 + (i % 3) * 0.2, d = 170 + (i * 37) % 160;
      return `<i class="conf" style="background:${['#1d4fd8', '#1d8a4e', '#9fe3bf', '#e19a12', '#6b4fd8'][i % 5]};--x:${Math.round(Math.cos(ang) * d * 1.6)}px;--y:${Math.round(Math.sin(ang) * d - 60)}px;--r:${(i * 53) % 720 - 360}deg;animation-delay:${1.2 + (i % 7) * 0.03}s"></i>`; }).join('') : '';
    const mark = ok ? '<path class="mark" d="M55 76 L69 90 L97 60" fill="none" stroke="#1d8a4e" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>' : '<path class="mark" d="M60 60 L92 92 M92 60 L60 92" fill="none" stroke="#d2402f" stroke-width="8" stroke-linecap="round"/>';
    body = `<div class="slide result resbox ${ok ? 'pass' : 'fail'}${fresh ? '' : ' seen'}" data-k="result">${conf}<div class="shakeme"><svg class="rres" viewBox="0 0 152 152"><circle cx="76" cy="76" r="${R}" fill="none" stroke="#e8ecf4" stroke-width="11"/><circle class="fg" cx="76" cy="76" r="${R}" fill="none" stroke="${col}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${C}" style="--c:${C};--o:${O};stroke-dashoffset:${O}${fresh ? '' : ';animation:none'}" transform="rotate(-90 76 76)"/>
      <g class="markg" style="opacity:0" transform="translate(86 86) scale(.45)"><circle cx="76" cy="76" r="44" fill="#fff" stroke="${col}" stroke-width="7"/>${mark}</g><text class="num" x="76" y="88" text-anchor="middle" fill="${col}" data-count="${r.score}">${fresh ? 0 : r.score}%</text></svg></div>
      <div class="msg" style="font-size:17px;font-weight:600;margin-top:8px">${ok ? 'Passed. Well done.' : r.attemptsLeft ? `Not this time. Pass mark is ${r.passMark}%. ${r.attemptsLeft} attempt${r.attemptsLeft > 1 ? 's' : ''} left.` : 'Out of attempts. Your manager has been asked to go through it with you.'}</div>
      ${ok ? '<div class="stamp">✓ Training record updated · score, pass mark and version saved</div>' : '<div class="msg muted" style="margin-top:4px">Have a look at the questions you missed, then go again.</div>'}
      <div class="rv" style="text-align:left;max-width:560px;margin:16px auto 0">${r.review.map(x => `<div class="gap"><span style="color:${x.correct ? '#1d8a4e' : '#d2402f'};font-weight:700">${x.correct ? '✓' : '✗'}</span><div>${esc(x.q)}${x.answer ? `<div class="muted">Answer: ${esc(x.answer)}. ${esc(x.why)}</div>` : ''}</div></div>`).join('')}</div>
      <div class="row acts" style="justify-content:center;margin-top:14px">${!ok && r.attemptsLeft ? `<button class="btn" data-act="replay" data-k="replay">Review the course again</button><button class="btn pri pulse" data-act="start-quiz" data-k="retry">Try again</button>` : ''}<button class="btn ${ok ? 'pri' : ''}" data-act="leave" data-k="leave">Back to my training</button></div></div>`;
  } else if (P.step < mods.length) {
    const m = mods[P.step];
    body = `<div class="slide enter" data-k="slide"><div class="tag">${ICON[m.type]} ${m.type.toUpperCase()}${m.org ? ' · NORTHFIELD' : ''}</div><h2>${esc(m.title)}</h2>${m.body ? `<p>${esc(m.body)}</p>` : ''}${m.items ? m.items.map(it => `<label class="opt"><input type="checkbox">${esc(it)}</label>`).join('') : ''}${m.url ? `<p><a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.url)}</a></p>` : ''}</div>
      <div class="row" style="margin-top:12px">${P.step ? '<button class="btn" data-act="back">Back</button>' : ''}<div class="sp"></div><button class="btn pri" data-act="next" data-k="next">${P.step === mods.length - 1 ? 'Go to the check' : 'Next'}</button></div>`;
  } else if (!P.attempt) {
    body = `<div class="slide" data-k="quizIntro"><div class="tag">KNOWLEDGE CHECK</div><h2>${ct.assessment.questions.length} questions · pass mark ${ct.assessment.passMark}%</h2><p>Attempt ${a.attemptsUsed + 1} of ${ct.assessment.attempts}. Questions come in a different order each time.</p></div>
      <div class="row" style="margin-top:12px"><div class="sp"></div><button class="btn pri" data-act="start-quiz" data-k="startQuiz">Start the check</button></div>`;
  } else {
    const paper = P.paper, done = Object.keys(P.answers).length;
    body = `<div class="slide" data-k="quiz">${paper.map((q, i) => `<div style="margin-bottom:14px${P.qAnim ? `;animation-delay:${i * 0.09}s` : ""}" class="${P.qAnim ? "qin" : ""}" data-k="q${i}"><b style="font-size:14.5px">${i + 1}. ${esc(q.q)}</b>${q.opts.map((o, j) => `<label class="opt ${P.answers[q.id] === j ? 'sel' : ''}" data-k="q${i}o${j}"><input type="radio" name="${q.id}" data-act="ans" data-q="${q.id}" data-v="${j}" ${P.answers[q.id] === j ? 'checked' : ''}>${esc(o)}</label>`).join('')}</div>`).join('')}</div>
      <div class="row" style="margin-top:12px"><span class="muted">${done} of ${paper.length} answered</span><div class="sp"></div><button class="btn pri" data-act="submit" data-k="submit" ${done < paper.length ? 'disabled' : ''}>Submit answers</button></div>`;
  }
  return `<div class="player"><div class="row"><button class="btn ghost" data-act="leave">← My training</button><div class="sp"></div><span class="muted">${esc(pers(a.personId).name)}</span></div><h1>${esc(comp(a.cid).name)}</h1>${steps}${body}</div>`;
}

// ---------- Insights ----------
function insightsView() {
  const withC = COMPS.filter(c => S.content[c.id]?.assessment); const cid = S.insight && S.content[S.insight] ? S.insight : withC[0]?.id; const c = chk72();
  let ins = null; if (cid) { const ct = S.content[cid]; ins = E.insights(S.attempts.filter(a => a.cid === cid && a.status === 'submitted' && a.contentVersion === ct.version), ct); }
  const byWhy = c.gaps.reduce((m, g) => (m[g.why] = (m[g.why] || 0) + 1, m), {});
  return `<div class="grid2"><div class="card" data-k="insights"><div class="row"><b style="font-size:15px">Course insights</b><div class="sp"></div><select class="inp" style="width:auto" data-in="insight">${withC.map(x => `<option value="${x.id}" ${x.id === cid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
    ${ins && ins.attempts ? `<div class="row" style="gap:22px;margin:12px 0"><div><div class="big" style="font-size:26px">${ins.attempts}</div><div class="muted">attempts</div></div><div><div class="big" style="font-size:26px">${ins.firstTimePassRate}%</div><div class="muted">pass first time</div></div><div><div class="big" style="font-size:26px">${ins.avgScore}%</div><div class="muted">average score</div></div></div>
    <b>Most-missed questions</b><div class="muted" style="margin-bottom:6px">Where the course or the way of working needs another look.</div>${ins.mostMissed.map(q => `<div style="margin:8px 0"><div class="row"><span style="flex:1">${esc(q.q)}</span><b>${q.missRate}%</b></div><div class="bar"><i style="width:${q.missRate}%"></i></div>${q.commonWrong ? `<div class="muted" style="font-size:11.5px">Most common wrong answer: “${esc(q.commonWrong)}”</div>` : ''}</div>`).join('')}`
    : `<div class="muted" style="padding:16px 0">${cid ? 'No attempts yet on this version.' : 'Adopt or create a scored course first.'}</div>`}
    ${cid ? `<div class="row" style="margin-top:10px"><span class="muted" style="font-size:11px">Prototype only: fills attempts with simulated learners so you can see the view.</span><div class="sp"></div><button class="btn" data-act="simulate" data-k="simulate">Simulate learners (demo)</button></div>` : ''}</div>
  <div class="card" data-k="check72"><div class="tag">LIVE CHECK · ISO 9001 / 14001 / 45001 CLAUSE 7.2</div><div class="row" style="margin:6px 0 10px">${ring(c.value, c.value >= 95 ? '#1d8a4e' : c.value >= 70 ? '#e19a12' : '#d2402f')}<div><b style="font-size:15px">Mandatory assessments passed with a score</b><div class="muted">${c.need ? `${c.met} of ${c.need} required scored passes are in place` : 'Becomes live when a mandatory course has a scored assessment'}</div></div></div>
    ${Object.entries(byWhy).map(([w, n]) => `<div class="gap"><b style="width:28px">${n}</b><span>${esc(w)}</span></div>`).join('')}
    <div style="margin-top:10px;max-height:300px;overflow:auto">${c.gaps.slice(0, 14).map(g => `<div class="gap" style="font-size:12px"><span style="flex:1">${esc(g.name)} · ${esc(g.course)}</span><span class="muted">${esc(g.why)}</span></div>`).join('')}</div></div></div>`;
}

function placeholder(t) { return `<div class="card muted" style="padding:30px;text-align:center">${t} works as it does today in the live system.</div>`; }

// ---------- render ----------
const app = document.getElementById('app');
function render() {
  const keepY = app.scrollTop; const views = { matrix: matrixView, courses: coursesView, assignments: assignmentsView, my: myView, insights: insightsView };
  app.innerHTML = header() + (views[S.tab] ? views[S.tab]() : placeholder(S.tab[0].toUpperCase() + S.tab.slice(1)))
    + (S.lib ? libraryDrawer() : '') + (S.editor ? editorView() : '') + (S.assign ? assignModal() : '') + (S.toast ? `<div class="toast" data-k="toast">${esc(S.toast)}</div>` : '');
  app.scrollTop = keepY;
  const num = app.querySelector('.resbox:not(.seen) [data-count]');
  if (num) { const to = +num.dataset.count, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, t0 = performance.now(), dur = reduce ? 0 : 1500;
    const step = now => { const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = 1 - (1 - k) ** 3; num.textContent = Math.round(to * e) + '%'; if (k < 1) requestAnimationFrame(step); else { const g = app.querySelector('.markg'); if (g) g.style.opacity = 1; } };
    requestAnimationFrame(step); }
  else { const g = app.querySelector('.resbox.seen .markg'); if (g) g.style.opacity = 1; }
}

// ---------- actions ----------
const A = {
  tab: v => { S.tab = v; S.play = null; },
  mode: v => { S.mode = v; }, failed: () => { S.failedOnly = !S.failedOnly; },
  check: () => { S.tab = 'insights'; },
  lib: () => { S.lib = true; }, close: () => { S.lib = false; S.editor = null; S.assign = null; },
  adopt: key => { const c = byKey(key), col = ckey(c.matches); const { content } = E.adoptLibrary(c, col, { by: 'nz', now: TODAY }); S.content[col.id] = content; S.lib = false; openEditor(col.id); toast(`${c.title} adopted. It now fills the ${col.name} column.`); },
  edit: cid => openEditor(cid),
  'new-own': () => openEditor(ckey('press-brake').id),
  'add-mod': () => { const e = S.editor, m = e.addMod; if (!m.title) return; const mod = { id: id('org'), type: m.type, title: m.title, minutes: 3, ...(m.type === 'link' || m.type === 'video' ? { url: m.body } : { body: m.body }) };
    e.draft = e.draft.source === 'library' ? E.editContent(e.draft, { modules: [mod] }) : { ...e.draft, modules: [...e.draft.modules, mod] }; e.addMod = { type: 'toolbox-talk', title: '', body: '' }; },
  corr: v => { S.editor.addQ.a = +v; },
  'add-q': () => { const e = S.editor, q = e.addQ; if (!q.q || q.opts.filter(Boolean).length < 2) return; const opts = q.opts.filter(Boolean);
    const nq = { id: id('nq'), q: q.q, opts, a: Math.min(q.a, opts.length - 1), why: '' };
    e.draft = e.draft.source === 'library' ? E.editContent(e.draft, { questions: [nq] }) : { ...e.draft, assessment: { ...e.draft.assessment, questions: [...e.draft.assessment.questions, nq] } }; e.addQ = { q: '', opts: ['', '', ''], a: 0 }; },
  publish: () => { const e = S.editor, cur = S.content[e.cid]; const { errors, content } = E.publishContent(e.draft, cur ? [cur] : [], { by: 'nz', now: TODAY });
    if (errors.length) { e.errors = errors; return; } S.content[e.cid] = content; S.editor = null;
    S.assignments.filter(a => a.cid === e.cid && a.kind === 'evidence' && E.OPEN.includes(a.status)).forEach(a => { a.kind = 'course'; a.contentVersion = content.version; });
    toast(`Version ${content.version} published. New attempts use it; past scores keep their version.`); },
  auto: () => { const list = E.autoAssign({ people: PEOPLE, roles: ROLES, comps: COMPS, records: S.records, assignments: S.assignments, contentByCid: S.content, settings: SET, today: TODAY }).map(a => ({ ...a, id: id('as') }));
    S.assignments.push(...list); const by = list.reduce((m, a) => (m[a.reason] = (m[a.reason] || 0) + 1, m), {});
    toast(list.length ? `${list.length} assignments created: ${by.renewal || 0} renewals, ${by.role || 0} gaps, ${by['new-starter'] || 0} new starters. ${list.filter(a => a.kind === 'course').length} are online courses.` : 'Everyone already has what they need assigned.'); },
  asgf: v => { S.asgFilter = v; },
  'assign-open': () => { const first = COMPS.find(c => S.content[c.id]); S.assign = { cid: first?.id || '', due: E.addDays(TODAY, 30), people: [] }; },
  'asg-p': v => { const p = S.assign.people; S.assign.people = p.includes(v) ? p.filter(x => x !== v) : [...p, v]; },
  assign: () => { const a = S.assign; const list = E.manualAssign({ personIds: a.people, cid: a.cid, due: a.due, by: 'nz', today: TODAY, existing: S.assignments }).map(x => ({ ...x, id: id('as'), contentVersion: S.content[a.cid]?.version }));
    S.assignments.push(...list); S.assign = null; toast(`${list.length} assigned${a.people.length - list.length ? `, ${a.people.length - list.length} already had it` : ''}.`); },
  grant: aid => { const a = S.assignments.find(x => x.id === aid); a.attemptsUsed = Math.max(0, a.attemptsUsed - 1); a.status = 'assigned'; toast(`${pers(a.personId).name} has one more attempt.`); },
  play: aid => { S.play = { aid, step: 0, attempt: null, answers: {}, result: null, launch: true }; clearTimeout(A.lt); A.lt = setTimeout(() => { if (S.play?.launch) { S.play.launch = false; render(); app.scrollTop = 0; } }, 3000); },
  begin: () => { S.play.launch = false; clearTimeout(A.lt); },
  next: () => { S.play.step++; }, back: () => { S.play.step--; },
  replay: () => { S.play = { aid: S.play.aid, step: 0, attempt: null, answers: {}, result: null }; },
  'start-quiz': () => { const P = S.play, a = S.assignments.find(x => x.id === P.aid), ct = S.content[a.cid]; const at = { ...E.startAttempt({ assignment: a, content: ct, now: TODAY + 'T10:00:00Z', seed: S.seed++ }), id: id('at') };
    a.status = 'in-progress'; S.attempts.push(at); Object.assign(P, { step: ct.modules.length, attempt: at.id, paper: E.paperFor(at, ct), answers: {}, result: null, shown: false, qAnim: true }); },
  ans: (v, el) => { S.play.answers[el.dataset.q] = +v; S.play.qAnim = false; },
  submit: () => { const P = S.play; P.result = submit(P.aid, P.attempt, P.answers); if (P.result.passed) P.step = S.content[S.assignments.find(x => x.id === P.aid).cid].modules.length + 1; },
  leave: () => { S.play = null; },
  simulate: () => { simulate(S.insight && S.content[S.insight] ? S.insight : COMPS.find(c => S.content[c.id]?.assessment).id); },
  'close-bg': (v, el, ev) => { if (ev.target === el) A.close(); },
};
function submit(aid, atId, answers) {
  const a = S.assignments.find(x => x.id === aid), at = S.attempts.find(x => x.id === atId), ct = S.content[a.cid];
  const res = E.submitAttempt(at, ct, answers, { now: TODAY + 'T10:12:00Z' }); Object.assign(at, res);
  const out = E.applyResult(a, { ...res, id: at.id }, ct, { today: TODAY }); Object.assign(a, out.assignment);
  if (out.record) S.records.push({ ...out.record, id: id('rec') });
  return E.feedbackFor(res, ct, ct.assessment.attempts - a.attemptsUsed);
}
// Prototype-only: simulated learners so the insights view has something to show. Clearly labelled in the UI.
function simulate(cid) {
  const ct = S.content[cid]; let made = 0;
  const hard = ct.assessment.questions[2]?.id; const rnd = E.rngFrom(99);
  for (const p of PEOPLE) {
    let a = S.assignments.find(x => x.personId === p.id && x.cid === cid && E.OPEN.includes(x.status));
    if (!a) { if (S.records.some(r => r.personId === p.id && r.cid === cid && r.score != null)) continue; a = { ...E.manualAssign({ personIds: [p.id], cid, today: TODAY })[0], id: id('as'), demo: true }; S.assignments.push(a); }
    while (E.OPEN.includes(a.status)) {
      const at = { ...E.startAttempt({ assignment: a, content: ct, seed: S.seed++ }), id: id('at') }; S.attempts.push(at);
      const ans = Object.fromEntries(at.order.map(qid => { const q = ct.assessment.questions.find(x => x.id === qid); const right = rnd() < (qid === hard ? 0.45 : 0.9); const pick = right ? q.a : (q.a + 1) % q.opts.length; return [qid, at.optOrder[qid].indexOf(pick)]; }));
      submit(a.id, at.id, ans); made++;
    }
  }
  toast(`${made} simulated attempts added (demo data).`);
}

app.addEventListener('click', ev => { const el = ev.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio')) return; const f = A[el.dataset.act]; if (!f) return; if (el.dataset.act === 'close-bg' && ev.target !== el) return; f(el.dataset.v, el, ev); render(); if (['play', 'begin', 'next', 'back', 'start-quiz', 'submit', 'replay', 'leave', 'tab'].includes(el.dataset.act)) app.scrollTop = 0; });
app.addEventListener('input', ev => { const el = ev.target, k = el.dataset.in; if (!k) return; const e = S.editor;
  if (k.startsWith('mod.')) e.addMod[k.slice(4)] = el.value; else if (k === 'q.q') e.addQ.q = el.value; else if (k.startsWith('q.o')) e.addQ.opts[+k.slice(3)] = el.value;
  else if (k === 'pass') { const v = +el.value; if (e.draft.source === 'library' && v < (S.content[e.cid]?.assessment.passMark || 0)) return; e.draft.assessment.passMark = v; } else if (k === 'attempts') e.draft.assessment.attempts = +el.value;
  else if (k === 'asg.due') S.assign.due = el.value; });
app.addEventListener('change', ev => { const k = ev.target.dataset.in; if (k === 'learner') { S.learner = ev.target.value; S.play = null; } else if (k === 'insight') S.insight = ev.target.value; else if (k === 'asg.cid') S.assign.cid = ev.target.value; else if (k === 'mod.type') S.editor.addMod.type = ev.target.value; else return; render(); });

render();
// Hooks for the walkthrough film and for developers poking at state from the console
window.PROTO = { S, A, render, submit, simulate, E, answerKey: () => { const P = S.play, at = S.attempts.find(x => x.id === P.attempt), ct = S.content[S.assignments.find(x => x.id === P.aid).cid];
  return Object.fromEntries(at.order.map(qid => [qid, at.optOrder[qid].indexOf(ct.assessment.questions.find(q => q.id === qid).a)])); } };
window.__ready = true;
