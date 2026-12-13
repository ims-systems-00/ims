// Every action: confirm (when it matters) -> save -> panel closes -> success confirmation -> take the user to the
// analytics that changed and highlight each number that moved. One registry, one runner, used by every module.
// Pure ES module. Works with fixes/ui.js (metricDeltas, applyHighlights) and fixes/activity.js (logged entry).
import { metricDeltas, direction } from './ui.js';

// ---------- 1. The registry: what each action says, and which analytics it moves ----------
// confirm: asked BEFORE saving (only for actions that are hard to undo or that other people see)
// done:    the success confirmation (toast title); {ref} {title} {name} are filled from the saved record
// page:    where the analytics live; metrics: the data-metric keys on that page this action can move
export const ACTIONS = {
  'risk.raise':            { done: 'Risk {ref} raised', page: '/risks', metrics: ['risks.open', 'risks.high', 'risks.total'], anim: 'risk' },
  'risk.review':           { done: 'Risk {ref} reviewed', page: '/risks', metrics: ['risks.overdue-review', 'risks.high'] },
  'risk.close':            { confirm: 'Close risk {ref}? It moves to closed risks and stops counting towards your open total.', done: 'Risk {ref} closed', page: '/risks', metrics: ['risks.open', 'risks.high'] },
  'incident.raise':        { done: 'Incident {ref} reported', page: '/incidents', metrics: ['incidents.open', 'incidents.total', 'incidents.this-month'], anim: 'incident' },
  'incident.investigate':  { done: 'Investigation started on {ref}', page: '/incidents', metrics: ['incidents.open', 'incidents.investigating'] },
  'incident.close':        { confirm: 'Close incident {ref}? Make sure the root cause and actions are recorded first.', done: 'Incident {ref} closed', page: '/incidents', metrics: ['incidents.open', 'incidents.closed'] },
  'inventory.check':       { done: '{title} recorded', page: '/inventory', metrics: ['inventory.overdue', 'inventory.due-soon', 'inventory.compliant-percentage'] },
  'inventory.quarantine':  { confirm: 'Quarantine {ref}? It is marked unsafe to use until it passes a check.', done: '{ref} quarantined', page: '/inventory', metrics: ['inventory.quarantined', 'inventory.compliant-percentage'] },
  'training.session':      { done: '{title} booked for {count} people', page: '/training', metrics: ['training.booked', 'training.due-soon'] },
  'training.result':       { done: '{name}: {title} recorded', page: '/training', metrics: ['training.expired', 'training.in-date-percentage', 'training.due-soon'] },
  'audit.schedule':        { done: 'Audit {ref} scheduled', page: '/audits', metrics: ['audits.overdue', 'audits.scheduled'] },
  'audit.complete':        { confirm: 'Complete audit {ref}? Findings are locked and actions are raised for each one.', done: 'Audit {ref} completed', page: '/audits', metrics: ['audits.completed', 'audits.findings-open', 'audits.overdue'] },
  'review.complete':       { done: 'Management review completed', page: '/management-reviews', metrics: ['reviews.overdue', 'reviews.completed'] },
  'supplier.evaluate':     { done: '{title} evaluated', page: '/suppliers', metrics: ['suppliers.overdue-evaluation', 'suppliers.approved'] },
  'task.create':           { done: 'Task created and assigned', page: '/tasks', metrics: ['tasks.open', 'tasks.due-this-week'] },
  'task.accept':           { done: 'Task accepted: {title}', page: '/tasks', metrics: ['tasks.open', 'tasks.in-progress'] },
  'task.complete':       { done: 'Task completed', page: '/tasks', metrics: ['tasks.open', 'tasks.overdue', 'tasks.due-this-week', 'tasks.completed'] },
  'ofi.raise':             { done: 'Improvement {ref} raised', page: '/ofi', metrics: ['ofi.open'] },
  'document.review':       { done: '{title} reviewed, next review {next}', page: '/documents', metrics: ['documents.overdue-review', 'documents.due-soon'] },
  'document.version':      { confirm: 'Publish version {version} of {title}? Owners are told and the old version is kept in history.', done: 'Version {version} of {title} published', page: '/documents', metrics: ['documents.awaiting-approval', 'documents.overdue-review', 'documents.due-soon'] },
  'document.approve':      { confirm: 'Approve {title} version {version}? Your name and the time are recorded on the document.', done: '{title} approved', page: '/documents', metrics: ['documents.awaiting-approval', 'documents.approved'] },
  'document.sign-request': { done: 'Signature requested from {count} people', page: '/documents', metrics: ['documents.awaiting-signature'] },
  'document.sign':         { confirm: 'Sign {title}? This is your legal signature, stamped on the PDF with the time.', done: 'You signed {title}', page: '/documents', metrics: ['documents.awaiting-signature', 'documents.signed'] },
  'document.delete':       { confirm: 'Move {title} to the bin? You can restore it for 30 days.', done: '{title} moved to the bin', page: '/documents', metrics: ['documents.total'] },
  'compliance.implement':  { confirm: 'Mark {ref} as implemented with {title} as evidence? It counts towards your compliance score.', done: '{ref} implemented', page: '/compliance', metrics: ['compliance.implemented-percentage', 'compliance.gaps'] },
  'tender.signoff':        { confirm: 'Sign off {title}? Answers are locked and the submission pack is ready to download.', done: '{title} signed off', page: '/tender', metrics: ['tender.ready', 'tender.gaps'] },
  'tender.accept':         { done: 'Answer accepted', page: '/tender', metrics: ['tender.ready', 'tender.gaps'] },
};

// Scores every action can move, wherever it happens: shown in the confirmation and highlighted where they appear
// (the rating chip in the top bar is on every page)
export const ALWAYS = ['dashboard.rating', 'dashboard.open-actions'];

export function fill(s = '', rec = {}) { return s.replace(/\{(\w+)\}/g, (_, k) => rec[k] ?? '').replace(/\s+/g, ' ').replace(/\s([,.])/g, '$1').trim(); }

// ---------- 2. The plan for one action (pure: testable, the same on every screen) ----------
export function plan(type, rec = {}) {
  const a = ACTIONS[type]; if (!a) throw new Error(`Unknown action ${type}: add it to ACTIONS`);
  return { type, confirm: a.confirm ? fill(a.confirm, rec) : null, done: fill(a.done, rec), page: a.page, metrics: [...a.metrics, ...ALWAYS.filter(k => !a.metrics.includes(k))], anim: a.anim || null };
}

// The success confirmation: title, a line per number that moved, and the button that goes to them
export function confirmation(p, deltas = []) {
  const name = k => ({ 'dashboard.rating': 'Relyable rating', 'dashboard.open-actions': 'Things to do' }[k] || k.split('.').pop().replace(/-percentage$/, ' %').replace(/-/g, ' '));
  const lines = deltas.map(d => `${name(d.key)[0].toUpperCase() + name(d.key).slice(1)} ${d.from} → ${d.to}`);
  return { title: p.done, lines, cta: deltas.length ? { label: 'See what changed', href: changedUrl(p.page, deltas) } : null,
    tone: deltas.length && deltas.every(d => d.good !== false) ? 'good' : deltas.some(d => d.good === false) ? 'watch' : 'neutral' };
}

// ---------- 3. Carry the changes to the analytics page ----------
// ?changed=risks.open:30:31,risks.high:0:1  (old and new value per metric; short, readable, no personal data)
export function changedUrl(page, deltas = []) { return `${page}?changed=${deltas.map(d => `${d.key}:${d.from}:${d.to}`).join(',')}`; }
export function parseChanged(search = '') {
  const v = new URLSearchParams(search).get('changed'); if (!v) return [];
  const before = {}, after = {};
  for (const part of v.split(',')) { const [k, f, t] = part.split(':'); if (k && f !== undefined && t !== undefined && !isNaN(+f) && !isNaN(+t)) { before[k] = +f; after[k] = +t; } }
  return metricDeltas(before, after);
}

// ---------- 4. The runner: one call per action, in every module ----------
// ui: { confirm(text) -> Promise<bool>, closePanel(), toast({title,lines,cta,tone}), navigate(href), readMetrics(keys) -> {key:value},
//       refresh() -> Promise, highlight(deltas), animate(kind, record) }
export async function runAction(type, rec, save, ui) {
  const p = plan(type, rec);
  if (p.confirm && !(await ui.confirm(p.confirm))) return { cancelled: true };
  const before = await ui.readMetrics(p.metrics);
  let saved;
  try { saved = await save(); } catch (err) { ui.toast({ title: `Not saved: ${err?.message || 'please try again'}`, lines: [], cta: null, tone: 'error' }); return { error: err }; }
  const done = plan(type, { ...rec, ...saved });
  ui.closePanel();
  await ui.refresh();
  const deltas = metricDeltas(before, await ui.readMetrics(p.metrics));
  const c = confirmation(done, deltas);
  ui.toast(c);
  if (p.anim) ui.animate?.(p.anim, saved);
  if (deltas.length) { if (ui.onAnalyticsPage?.(p.page)) ui.highlight(deltas); else if (ui.autoGo !== false) ui.navigate(c.cta.href); }
  return { saved, deltas, confirmation: c };
}
export { direction };

/* React wiring (once, in a hook every form uses):
   const run = useAction();                                   // wraps runAction with the app's dialog, toast, router, queryClient
   onSubmit = v => run('risk.raise', v, () => api.post('/risks', v));
   // Analytics pages: on mount, applyHighlights(document, parseChanged(location.search)); then remove ?changed from the URL.
   // readMetrics(keys) reads the cached summary query (not the DOM), so it works even when the tiles are on another page.
*/

// ---------- 5. Raise animations (risk and incident) ----------
export const RAISE_CSS = `
@keyframes imsRowIn{0%{opacity:0;transform:translateY(-14px) scale(.98);background:var(--raise-bg)}60%{opacity:1;transform:none}100%{background:transparent}}
@keyframes imsPop{0%{transform:scale(1)}35%{transform:scale(1.12)}100%{transform:scale(1)}}
@keyframes imsPlus{0%{opacity:0;transform:translateY(6px)}20%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0;transform:translateY(-10px)}}
@keyframes imsShield{0%{stroke-dashoffset:120}60%{stroke-dashoffset:0}100%{stroke-dashoffset:0}}
@keyframes imsRing{0%,100%{transform:rotate(0)}15%{transform:rotate(-14deg)}30%{transform:rotate(12deg)}45%{transform:rotate(-8deg)}60%{transform:rotate(5deg)}}
.ims-raised{animation:imsRowIn 1.6s cubic-bezier(.2,.8,.2,1) both}
.ims-raised.risk{--raise-bg:#fff1e6}.ims-raised.incident{--raise-bg:#ffe4e8}
.ims-tile-pop{animation:imsPop .6s ease-out}
.ims-plus{position:absolute;right:12px;top:-6px;font:700 13px/1 Inter,system-ui,sans-serif;color:#fff;padding:4px 8px;border-radius:999px;animation:imsPlus 2.4s ease-out forwards}
.ims-raise-icon path.draw{stroke-dasharray:120;animation:imsShield 1s ease-out .1s both}
.ims-raise-icon.ring{animation:imsRing 1s ease-in-out .2s;transform-origin:50% 10%}
@media (prefers-reduced-motion:reduce){.ims-raised,.ims-tile-pop,.ims-plus,.ims-raise-icon path.draw,.ims-raise-icon.ring{animation:none}}`;
export const RAISE_ICON = {
  risk: `<svg class="ims-raise-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#c2410c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="draw" d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z"/><path d="M12 8v5M12 16.5v.5"/></svg>`,
  incident: `<svg class="ims-raise-icon ring" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#be123c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="draw" d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><path d="M12 9v4M12 17v.5"/></svg>`,
};
// row: the new table row/card; tiles: elements whose number went up (e.g. Open, Total)
export function animateRaise(kind, row, tiles = []) {
  if (row) { row.classList.add('ims-raised', kind); row.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); setTimeout(() => row.classList.remove('ims-raised', kind), 1800); }
  for (const t of tiles) {
    t.classList.add('ims-tile-pop'); const s = t.ownerDocument.createElement('span'); s.className = 'ims-plus'; s.textContent = '+1';
    s.style.background = kind === 'incident' ? '#be123c' : '#c2410c'; if (getComputedStyle(t).position === 'static') t.style.position = 'relative'; t.appendChild(s);
    setTimeout(() => { t.classList.remove('ims-tile-pop'); s.remove(); }, 2500);
  }
}
