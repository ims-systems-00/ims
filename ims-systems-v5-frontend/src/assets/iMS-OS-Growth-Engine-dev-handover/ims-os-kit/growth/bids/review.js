// Full bid review: once ALICE has prepared a bid, the whole response is shown as one document to read, edit,
// approve answer by answer, sign off, and export (Word, PDF, evidence references, or copy per question for a portal).
//
// Works on the Tender v2 tender object (tender/engine.js shape): t.matrix = requirements [{ ref, text, type, limit,
// weight, section }], t.answers = { [ref]: { text, sources, status } }, t.signoff. Pure ES module, no imports.
// The server passes in the citation results (growth/bids/citations.js) and Tender v2's readiness checks.

const MARKER = /\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/;          // [confirm …], [insert …], {{placeholder}}; [1] citations are fine
const words = s => (String(s || '').replace(/\[\d+\]/g, '').match(/\S+/g) || []).length;
const chars = s => String(s || '').replace(/\s?\[\d+\]/g, '').length;
const d = x => (x instanceof Date ? x : new Date(x));
export const plain = s => String(s || '').replace(/\s?\[\d+\]/g, '').replace(/[ \t]+\n/g, '\n').trim();

// Fingerprint of everything the buyer will read: changes when any answer changes, so a sign-off can't outlive an edit
export function contentHash(t = {}) {
  const s = (t.matrix || []).map(m => `${m.ref}\u0001${t.answers?.[m.ref]?.text || ''}`).join('\u0002');
  let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function limitState(text, limit) {
  if (!limit?.n) return { state: 'none' };
  const used = limit.kind === 'chars' ? chars(text) : words(text);
  return { used, max: limit.n, kind: limit.kind || 'words', state: used > limit.n ? 'over' : used > limit.n * 0.9 ? 'near' : 'ok' };
}

// reviewModel(t, { cites: { [ref]: citeResult }, checks: readiness(t).checks, now })
export function reviewModel(t = {}, { cites = {}, checks = [], now = new Date() } = {}) {
  const hash = contentHash(t); const items = [];
  for (const m of t.matrix || []) {
    const a = t.answers?.[m.ref] || {}; const text = a.text || ''; const c = cites[m.ref];
    const answerable = !['price', 'info'].includes(m.type);
    const blocking = (c?.issues || []).filter(i => ['uncited', 'figure-not-in-source', 'broken-ref', 'missing-source', 'unusable-source'].includes(i.kind));
    const lim = limitState(text, m.limit);
    let status = !answerable ? 'n/a' : !text.trim() ? 'needs-you' : MARKER.test(text) ? 'needs-you' : a.status === 'approved' && a.approvedHash === hashOf(text) ? 'approved' : a.editedAt ? 'edited' : 'draft';
    const why = !answerable ? (m.type === 'price' ? 'Pricing is completed by you, not drafted' : '')
      : !text.trim() ? (a.gap || 'No evidence on file to draft from') : MARKER.test(text) ? `Fill in ${text.match(MARKER)[0]}` : blocking.length ? blocking[0].message : lim.state === 'over' ? `${lim.used - lim.max} ${lim.kind} over the limit` : '';
    if (answerable && (blocking.length || lim.state === 'over')) status = 'needs-you';   // even if approved before: the evidence or the text changed
    items.push({ ref: m.ref, section: sectionOf(m, t), question: m.text, type: m.type, weight: m.weight || null, mandatory: m.type === 'pass_fail', text, words: words(text), limit: lim, status, why,
      approvedBy: status === 'approved' ? a.approvedBy : null, approvedAt: status === 'approved' ? a.approvedAt : null, editedBy: a.editedBy || null, editedAt: a.editedAt || null,
      citations: (c?.citations || []).filter(x => x.used !== false), issues: c?.issues || [], coverage: c?.coverage || null, engine: a.engine || null });
  }
  const sections = []; for (const it of items) { let s = sections.find(x => x.key === it.section.key); if (!s) sections.push(s = { ...it.section, items: [] }); s.items.push(it); }
  for (const s of sections) { const ans = s.items.filter(i => i.status !== 'n/a'); s.approved = ans.filter(i => i.status === 'approved').length; s.total = ans.length; s.needsYou = ans.filter(i => i.status === 'needs-you').length; }
  const ans = items.filter(i => i.status !== 'n/a');
  const progress = { total: ans.length, approved: ans.filter(i => i.status === 'approved').length, needsYou: ans.filter(i => i.status === 'needs-you').length, toReview: ans.filter(i => ['draft', 'edited'].includes(i.status)).length, words: items.reduce((s, i) => s + i.words, 0) };
  const blockers = [
    ...ans.filter(i => i.status === 'needs-you').map(i => ({ ref: i.ref, kind: 'answer', message: `${i.ref}: ${i.why}` })),
    ...ans.filter(i => ['draft', 'edited'].includes(i.status)).map(i => ({ ref: i.ref, kind: 'approve', message: `${i.ref}: not approved yet` })),
    ...checks.filter(c => !c.ok && c.id !== 'approved').map(c => ({ kind: 'check', id: c.id, message: c.label + (c.detail ? ` (${c.detail})` : '') })),
  ];
  const signoff = t.signoff ? { ...t.signoff, valid: t.signoff.contentHash === hash } : null;
  return { tenderId: t.id, title: t.title, buyer: t.buyer, deadline: t.deadline || null, daysLeft: t.deadline ? Math.ceil((d(t.deadline) - d(now)) / 864e5) : null,
    sections, items, progress, blockers, canSignOff: !blockers.length && !(signoff?.valid), signoff, contentHash: hash, status: signoff?.valid ? 'signed-off' : blockers.length ? 'in-review' : 'ready-to-sign' };
}
const hashOf = text => { let h = 0x811c9dc5; const s = String(text); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
function sectionOf(m, t) {
  const key = m.section || String(m.ref).split('.')[0];
  return { key, title: t.sections?.[key] || (m.type === 'pass_fail' ? 'Selection questions' : `Section ${key}`) };
}

// ---------- actions ----------
// act(t, { action, ref, text, actor, now, model }) -> { tender, event } or { error }
// Never mutates t. `event` is for the Tender v2 audit chain.
export function act(t, { action, ref, text, actor = {}, now = new Date(), cites = {}, checks = [] } = {}) {
  const at = d(now).toISOString(), who = { id: actor.id || null, name: actor.name || 'Someone' };
  const next = { ...t, answers: { ...(t.answers || {}) } };
  const m = ref ? (t.matrix || []).find(x => x.ref === ref) : null; if (ref && !m) return { error: 'No such question', code: 404 };
  const clearSignoff = () => { if (next.signoff) { next.signoff = null; next.status = 'review'; } };
  if (action === 'edit') {
    if (typeof text !== 'string') return { error: 'Send the new text', code: 400 };
    if (text.length > 60000) return { error: 'Answer is too long', code: 400 };
    const prev = next.answers[ref] || {};
    if (prev.text === text) return { tender: t, event: null };
    next.answers[ref] = { ...prev, text, words: words(text), status: 'edited', editedBy: who.name, editedById: who.id, editedAt: at, approvedHash: null, previous: (prev.text ?? null) };
    clearSignoff(); return { tender: next, event: { event: 'answer_edited', detail: { ref, words: words(text), by: who.name } } };
  }
  if (action === 'approve') {
    const it = reviewModel(t, { cites, checks, now }).items.find(i => i.ref === ref);
    if (!it || it.status === 'n/a') return { error: 'This question is not answered by the bid', code: 400 };
    if (!it.text.trim() || MARKER.test(it.text)) return { error: it.why || 'Finish the answer first', code: 422 };
    if (it.limit.state === 'over') return { error: it.why, code: 422 };
    if (it.issues.some(i => ['uncited', 'figure-not-in-source', 'broken-ref', 'missing-source', 'unusable-source'].includes(i.kind))) return { error: it.why, code: 422 };
    next.answers[ref] = { ...next.answers[ref], status: 'approved', approvedBy: who.name, approvedById: who.id, approvedAt: at, approvedHash: hashOf(it.text) };
    return { tender: next, event: { event: 'answer_approved', detail: { ref, by: who.name } } };
  }
  if (action === 'unapprove') { next.answers[ref] = { ...next.answers[ref], status: 'draft', approvedHash: null }; clearSignoff(); return { tender: next, event: { event: 'answer_reopened', detail: { ref } } }; }
  if (action === 'approveAll') {
    // approves every answer that is ready; leaves the ones that need a person and says which
    let cur = t; const done = [], skipped = [];
    for (const it of reviewModel(t, { cites, checks, now }).items) {
      if (!['draft', 'edited'].includes(it.status)) { if (it.status === 'needs-you') skipped.push(it.ref); continue; }
      const r = act(cur, { action: 'approve', ref: it.ref, actor, now, cites, checks }); if (r.error) skipped.push(it.ref); else { cur = r.tender; done.push(it.ref); }
    }
    return { tender: cur, event: done.length ? { event: 'answers_approved', detail: { refs: done, by: who.name } } : null, approved: done, skipped };
  }
  if (action === 'signoff') {
    const model = reviewModel(t, { cites, checks, now });
    if (model.signoff?.valid) return { error: 'Already signed off', code: 409 };
    if (!model.canSignOff) return { error: 'Not ready to sign off', code: 422, blockers: model.blockers };
    next.signoff = { by: who.name, userId: who.id, at, contentHash: model.contentHash, answers: model.progress.total }; next.status = 'ready';
    return { tender: next, event: { event: 'signed_off', detail: { by: who.name, contentHash: model.contentHash } } };
  }
  if (action === 'reopen') { clearSignoff(); return { tender: next, event: { event: 'signoff_withdrawn', detail: { by: who.name } } }; }
  return { error: 'Unknown action', code: 400 };
}

// ---------- extract ----------
// One block per question, ready to paste into a buyer's portal: citation markers removed, counts against the limit
export function portalCopy(t = {}) {
  return (t.matrix || []).filter(m => !['price', 'info'].includes(m.type)).map(m => { const text = plain(t.answers?.[m.ref]?.text); return { ref: m.ref, question: m.text, text, words: words(text), chars: chars(text), limit: m.limit || null }; });
}
// The whole bid as Markdown: questions, answers with [n] markers, and the evidence references at the end
export function fullText(model, { appendix = [] } = {}) {
  const out = [`# ${model.title || 'Bid response'}`, model.buyer ? `For ${model.buyer}${model.deadline ? ` · due ${model.deadline}` : ''}` : ''];
  for (const s of model.sections) { out.push('', `## ${s.title}`); for (const i of s.items) { out.push('', `### ${i.ref} ${i.question}`, '', i.status === 'n/a' ? `_${i.why || 'Completed separately'}_` : (i.text || '_Not answered yet_')); } }
  if (appendix.length) { out.push('', '## Evidence references'); for (const r of appendix) out.push(`- [${r.key}] ${r.label} · ${r.status} · ${r.verified}${r.proof ? ` · ${r.proof}` : ''} (${r.answers.join(', ')})`); }
  if (model.signoff?.valid) out.push('', `Signed off by ${model.signoff.by} on ${String(model.signoff.at).slice(0, 10)} · content ${model.contentHash}`);
  return out.filter((x, i) => x !== '' || out[i - 1] !== '').join('\n');
}
