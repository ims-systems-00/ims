// UI fixes found in the end-to-end test on 4 Dec 2026. Pure helpers plus the React patterns to apply.

// ---------- L18 Training "Plan session": nothing can be ticked or typed ----------
// Cause (seen in the live bundle): the training page builds the attendee list from the URL on every render,
//   c = (searchParams.get("attendees") || "").split(",").filter(Boolean)
// which is a NEW array each render. The session form re-initialises its state whenever that prop changes, so every
// click or key press is wiped on the next render. Fix: memoise the URL values, and initialise the form ONCE per open.
/*
  const attendeesParam = searchParams.get('attendees') || '';
  const presetAttendees = useMemo(() => attendeesParam.split(',').filter(Boolean), [attendeesParam]);
  ...
  <SessionForm key={sessionOpenId} initialCourse={cid} initialAttendees={presetAttendees} />   // key: new form per opening
  // inside SessionForm:
  const [attendees, setAttendees] = useState(() => initialAttendees);   // initial value only: no effect that resets it
*/
export function toggle(list = [], id) { return list.includes(id) ? list.filter(x => x !== id) : [...list, id]; }
export function selectGroup(list = [], ids = [], on = true) { const s = new Set(list); for (const i of ids) on ? s.add(i) : s.delete(i); return [...s]; }
// Who to pre-tick: the people in the link, plus (offered as one click) everyone else whose same competency is expired or due.
export function suggestAttendees(people = [], competencyId, statusOf) {
  return people.filter(p => ['expired', 'due'].includes(statusOf(p.id, competencyId))).map(p => p.id);
}

// ---------- L19 Session defaults to today 09:00 (already past when booked at 12:14) ----------
export function defaultSessionStart(now = new Date(), hour = 9) {
  const d = new Date(now); d.setHours(hour, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1); // next working day
  return d;
}

// ---------- L20 After saving, the panel stays open, half-cleared, with no confirmation ----------
// One pattern for every "complete an action" form (record check, plan session, evaluate supplier, schedule audit,
// review document, close incident ...):
//   1. disable the Save button and show "Saving…" while the request runs (stops double saves)
//   2. on success: close the panel, show a toast that says WHAT changed and what is next
//      ("Visual check recorded. Next due 4 Jan 2027"), refresh everything the save touched (fixes/realtime.js),
//      and offer one follow-on: "View in analytics" / "Back to the brief"
//   3. if the user came from the ALICE brief (?from=brief), return them to it, where the item has now changed
//   4. on error: keep the panel open with the values, and say what to fix
export function afterSave({ module, what, next, from }) {
  const toast = next ? `${what}. Next due ${next}` : `${what}.`;
  const go = from === 'brief' ? { label: 'Back to the brief', href: '/' } : { label: 'View in analytics', href: `/analytics?module=${module}` };
  return { closePanel: true, toast, action: go, refresh: true };
}
/*
  const save = useMutation({ mutationFn, meta: { url: `/inventory/assets/${id}/checks` } });
  async function onSubmit(values) {
    const res = await save.mutateAsync({ ...values, idempotencyKey });        // idempotencyKey = crypto.randomUUID() per opening
    const r = afterSave({ module: 'inventory', what: `${values.checkName} recorded`, next: fmt(res.nextDue), from: searchParams.get('from') });
    closePanel(); toast.success(r.toast, { action: { label: r.action.label, onClick: () => navigate(r.action.href) } });
  }
  <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save result'}</Button>
  Brief buttons link with ?from=brief so step 3 works.
*/

// ---------- L25 Tasks: overdue not flagged; unknown assignees shown as raw ids ----------
export function taskState(t, today = new Date()) {
  if (/complete/i.test(t.status)) return 'done';
  if (!t.due) return 'open';
  const d = new Date(t.due); const days = Math.floor((d - new Date(today.toDateString())) / 864e5);
  return days < 0 ? 'overdue' : days <= 7 ? 'due-this-week' : 'open';
}
export function taskSummary(tasks = [], today) {
  const s = { overdue: 0, 'due-this-week': 0, open: 0, done: 0 }; for (const t of tasks) s[taskState(t, today)]++;
  return { ...s, label: s.overdue ? `${s.overdue} overdue` : s['due-this-week'] ? `${s['due-this-week']} due this week` : 'Nothing due', badge: s.overdue || s['due-this-week'] };
}
export function displayUser(id, users = {}) { return users[id]?.name || (id ? 'Former user' : 'Unassigned'); }

// ---------- L26 Notifications ----------
// Badge and list must come from the same query; every completed action creates a notification for the people who
// care (owner, assignee, manager), and every notification says what happened and links to it.
export function notificationFor(event) {
  const map = {
    'inventory.check.recorded': e => ({ title: `${e.asset}: ${e.check} recorded (${e.result})`, body: e.next ? `Next due ${e.next}` : '', href: `/inventory?asset=${e.assetId}&tab=checks` }),
    'training.session.planned': e => ({ title: `${e.course} booked for ${e.date}`, body: `${e.count} attendee${e.count === 1 ? '' : 's'}`, href: `/training?view=sessions&session=${e.sessionId}` }),
    'training.result.recorded': e => ({ title: `${e.person}: ${e.course} ${e.result}`, body: e.expires ? `Valid to ${e.expires}` : '', href: `/training?person=${e.personId}` }),
    'supplier.evaluated': e => ({ title: `${e.supplier} evaluated: ${e.score}/5`, body: `Next evaluation ${e.next}`, href: `/suppliers?supplier=${e.supplierId}&tab=evaluations` }),
    'audit.scheduled': e => ({ title: `${e.reference} ${e.title} scheduled for ${e.date}`, body: '', href: `/audits/internal?audit=${e.auditId}` }),
    'audit.completed': e => ({ title: `${e.reference} completed`, body: `${e.findings} finding${e.findings === 1 ? '' : 's'}`, href: `/audits/internal?audit=${e.auditId}` }),
    'review.overdue': e => ({ title: `Management review overdue: ${e.title}`, body: `Was due ${e.date}`, href: `/management-reviews?review=${e.reviewId}` }),
  };
  const f = map[event.type]; return f ? { type: event.type, ...f(event), at: event.at || new Date().toISOString(), read: false } : null;
}
export function unreadCount(items = []) { return items.filter(n => !n.read).length; }

// ---------- Show what the action changed: close the panel, then highlight the numbers that moved ----------
// Before the save, take a snapshot of the page's metric tiles (data-metric="inventory.overdue" etc.). After the save
// and refresh, compare, and briefly highlight each tile that changed with its old -> new value and the difference.
// Goodness is per metric: fewer overdue checks is good (green), more expired training is bad (red).
export const METRIC_DIRECTION = { overdue: 'down', expired: 'down', open: 'down', gaps: 'down', 'due-soon': 'down', quarantined: 'down', escalated: 'down',
  compliant: 'up', 'in-date': 'up', score: 'up', rating: 'up', percentage: 'up', sustained: 'up', completed: 'up', won: 'up', ready: 'up' };
export function direction(key = '') { const k = Object.keys(METRIC_DIRECTION).find(x => key.toLowerCase().includes(x)); return k ? METRIC_DIRECTION[k] : 'neutral'; }
export function metricDeltas(before = {}, after = {}) {
  return Object.keys(after).filter(k => before[k] != null && after[k] != null && +after[k] !== +before[k]).map(k => {
    const from = +before[k], to = +after[k], diff = to - from, pct = from ? Math.round((diff / Math.abs(from)) * 100) : null, dir = direction(k);
    const good = dir === 'neutral' ? null : (dir === 'up') === (diff > 0);
    return { key: k, from, to, diff, pct, good, label: `${from} → ${to} (${diff > 0 ? '+' : ''}${diff}${pct != null ? `, ${pct > 0 ? '+' : ''}${pct}%` : ''})` };
  });
}
export function readMetrics(root = document) {
  const out = {}; root.querySelectorAll('[data-metric]').forEach(el => { const v = parseFloat(String(el.getAttribute('data-value') ?? el.textContent).replace(/[^0-9.\-]/g, '')); if (!Number.isNaN(v)) out[el.getAttribute('data-metric')] = v; }); return out;
}
export const HIGHLIGHT_CSS = `@keyframes imsPulse{0%{box-shadow:0 0 0 0 var(--hl)}70%{box-shadow:0 0 0 10px transparent}100%{box-shadow:0 0 0 0 transparent}}
[data-metric].ims-changed{position:relative;animation:imsPulse 1.2s ease-out 2;outline:2px solid var(--hl);outline-offset:2px;border-radius:12px;transition:outline-color .6s}
[data-metric] .ims-delta{position:absolute;top:8px;right:8px;font:700 12px/1 system-ui,sans-serif;padding:4px 8px;border-radius:999px;color:#fff;background:var(--hl)}
@media (prefers-reduced-motion:reduce){[data-metric].ims-changed{animation:none}}`;
export function applyHighlights(root, deltas = [], ms = 6000) {
  if (!root.querySelector('#ims-hl-css')) { const st = document.createElement('style'); st.id = 'ims-hl-css'; st.textContent = HIGHLIGHT_CSS; (root.head || root).appendChild(st); }
  let first = null;
  for (const d of deltas) for (const el of root.querySelectorAll(`[data-metric="${d.key}"]`)) {
    first = first || el;
    el.style.setProperty('--hl', d.good === null ? '#4f39f6' : d.good ? '#0f8a5f' : '#c22a3a'); el.classList.add('ims-changed');
    const b = document.createElement('span'); b.className = 'ims-delta'; b.textContent = `${d.diff > 0 ? '+' : ''}${d.diff}${d.pct != null ? ` (${d.pct > 0 ? '+' : ''}${d.pct}%)` : ''}`; b.setAttribute('aria-hidden', 'true'); el.appendChild(b);
    el.setAttribute('aria-description', `Changed ${d.label}`);
    setTimeout(() => { el.classList.remove('ims-changed'); b.remove(); el.removeAttribute('aria-description'); }, ms);
  }
  first?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  return deltas.length;
}
/*
  Wiring (one place, with the afterSave pattern above):
    const before = readMetrics(document);                 // 1. just before submit
    await save.mutateAsync(values);
    closePanel();                                         // 2. the side panel closes
    await queryClient.refetchQueries({ type: 'active' }); // 3. the page's numbers refresh (fixes/realtime.js keys)
    requestAnimationFrame(() => {                         // 4. highlight what moved, toast with the summary
      const d = metricDeltas(before, readMetrics(document)); applyHighlights(document, d);
      toast.success(r.toast + (d.length ? ' · ' + d.map(x => `${x.key.split('.').pop()} ${x.label}`).join(', ') : ''));
    });
  Give every analytics tile data-metric="<module>.<measure>" (and data-value when the text is formatted), e.g.
    <div data-metric="inventory.overdue">2</div>  <div data-metric="training.in-date-percentage" data-value="53">53%</div>
*/
