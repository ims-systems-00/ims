// Clickable prototype: today's sidebar vs the proposed one, both on today's live numbers (Blue Manufacturing,
// 4 Dec 2026). The proposed sidebar uses exactly the shipped modules: fixes/navsummary.js for the numbers and
// components/ims-nav-card.js for the hover card and flash, attached on top of an unchanged sidebar.
import { navSummary, changes, freshness, toLegacyItem, SAMPLE_COUNTS, SAMPLE_CLAUSES, TODAY, DEFINITIONS } from '../../fixes/navsummary.js';
import { attachNavCards, flashNav } from '../../components/ims-nav-card.js';

const ICON = { dashboard: 'M3 12l9-8 9 8M5 10v10h14V10', documents: 'M6 2h9l5 5v15H6zM14 2v6h6', compliance: 'M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z', tender: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h5',
  inventory: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', training: 'M2 8l10-5 10 5-10 5zM6 10v5c3 2 9 2 12 0v-5', risks: 'M12 3l10 18H2zM12 10v5M12 18v.5', incidents: 'M12 2a10 10 0 100 20 10 10 0 000-20zM12 7v6M12 16v.5',
  audits: 'M9 11l3 3 8-8M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9', reviews: 'M4 5h16v14H4zM8 3v4M16 3v4M4 10h16', ofi: 'M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4', suppliers: 'M3 21V8l9-5 9 5v13M9 21v-6h6v6', tasks: 'M8 6h13M8 12h13M8 18h13M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2' };
const svg = d => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const START = Date.now(), NOW0 = new Date('2026-12-04T14:20:00Z'); const clock = () => new Date(+NOW0 + (Date.now() - START));

const S = { mode: 'today', collapsed: false, live: true, counts: structuredClone(SAMPLE_COUNTS), clauses: structuredClone(SAMPLE_CLAUSES), updatedAt: clock().toISOString(), view: 'inventory',
  todayItems: structuredClone(TODAY), checks: [
    { tag: 'NE-0201', asset: 'CNC machining centre', check: 'Guarding inspection', due: '27 Jul 2026', state: 'overdue' }, { tag: 'NE-0103', asset: 'Air receiver 500 L', check: 'Written scheme examination', due: '8 Nov 2026', state: 'overdue' },
    { tag: 'NE-0405', asset: 'Chain sling 2-leg 3.2t', check: 'Thorough examination', due: '6 Dec 2026', state: 'due-soon' }, { tag: 'NE-0301', asset: 'Torque wrench', check: 'Calibration', due: '8 Dec 2026', state: 'due-soon' }] };
let root, detach = null, summary = [];

const items = () => (summary = navSummary(S.counts, S.clauses, S.updatedAt));
function sidebar() {
  const list = S.mode === 'today' ? S.todayItems.map(t => ({ id: t.id, label: t.label, sub: t.sub, badge: t.badge, today: true })) : items().map(s => ({ ...s, legacy: toLegacyItem(s) }));
  const badge = i => { if (S.mode === 'today') { const b = i.badge; if (!b) return ''; return b.kind === 'dot' ? `<span class="dot ${b.tone}"></span>` : `<span class="bd ${b.tone}">${b.value}</span>`; }
    return i.badge ? `<span class="bd ${i.badge.tone === 'bad' ? 'bad' : 'warn'}">${i.badge.value}</span>` : ''; };
  return `<div class="brand"><span class="logo">OS</span><div class="bt"><b>iMS OS</b><small>Blue Manufacturing</small></div></div>
    <nav class="nav">${list.map(i => `<a class="nv ${S.view === i.id || (S.view === 'overdue' && i.id === 'inventory') ? 'on' : ''}" href="#${i.id}" data-nav-id="${i.id}" aria-label="${esc(S.mode === 'today' ? `${i.label}, ${i.sub}` : i.aria)}"><span class="ic">${svg(ICON[i.id])}${S.collapsed ? badge(i) : ''}</span><span class="tx"><b>${esc(i.label)}</b><small>${esc(i.sub)}</small></span>${S.collapsed ? '' : badge(i)}</a>`).join('')}</nav>
    <div class="alice"><span class="al">A</span><span class="tx"><b>Ask ALICE</b><small>Type a question</small></span></div>`;
}
function mainView() {
  const c = S.counts.inventory; const f = freshness(S.updatedAt, clock(), S.live);
  if (S.view === 'overdue') return `<div class="ph"><a href="#inventory" class="back">← Inventory</a><h1>Overdue checks <span class="cnt">${c.overdueChecks}</span></h1><p>Opened from the sidebar card: exactly the items the number counts.</p></div>
    <div class="card"><table><thead><tr><th>Asset</th><th>Check</th><th>Was due</th><th></th></tr></thead><tbody>${S.checks.filter(x => x.state === 'overdue').map(x => `<tr><td><b>${esc(x.tag)}</b> ${esc(x.asset)}</td><td>${esc(x.check)}</td><td class="bad">${esc(x.due)}</td><td><button class="btn pri sm" data-rec="${x.tag}">Record check</button></td></tr>`).join('') || '<tr><td colspan="4">No overdue checks.</td></tr>'}</tbody></table></div>`;
  return `<div class="ph"><h1>Inventory</h1><p>Equipment, statutory checks and calibration</p></div>
    <div class="tiles"><div class="tile ${c.overdueChecks ? 'bad' : ''}"><span>Checks overdue</span><b>${c.overdueChecks}</b></div><div class="tile"><span>Quarantined</span><b>${c.quarantined}</b></div><div class="tile"><span>Due in 30 days</span><b>${c.dueSoon}</b></div><div class="tile"><span>ISO 8.1</span><b class="small">${c.overdueChecks ? 'Lapsed' : 'In place'}</b></div></div>
    <div class="card"><h2>Inspections</h2><table><thead><tr><th>Asset</th><th>Check</th><th>Due</th><th></th></tr></thead><tbody>${S.checks.map(x => `<tr><td><b>${esc(x.tag)}</b> ${esc(x.asset)}</td><td>${esc(x.check)}</td><td class="${x.state === 'overdue' ? 'bad' : x.state === 'due-soon' ? 'warn' : 'good'}">${esc(x.due)}</td><td>${x.state === 'overdue' ? `<button class="btn pri sm" data-rec="${x.tag}">Record check</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <p class="fresh ${S.mode === 'today' ? 'stale' : f.live ? 'live' : ''}">${S.mode === 'today' ? `Sidebar last loaded at 14:20. It reloads every 5 minutes; saves don't refresh it.` : esc(f.text)}</p>`;
}
function render() {
  root.querySelector('.side').innerHTML = sidebar(); root.querySelector('.side').classList.toggle('collapsed', S.collapsed);
  root.querySelector('.main').innerHTML = mainView();
  root.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === S.mode));
  root.querySelector('[data-collapse]').textContent = S.collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  root.querySelector('[data-live]').textContent = S.live ? 'Simulate live feed off' : 'Turn live feed back on';
  root.querySelector('[data-live]').hidden = S.mode === 'today';
}
function attach() {
  detach?.(); detach = null; if (S.mode === 'today') return;
  detach = attachNavCards({ root: root.querySelector('.side'), itemSelector: 'a.nv', idOf: el => el.dataset.navId, getItem: id => summary.find(s => s.id === id),
    isLive: () => S.live, now: clock, navigate: href => { if (/inspections\?status=overdue/.test(href)) { S.view = 'overdue'; render(); } else toast(`Would open ${href}`); } });
}
function toast(t) { const el = document.createElement('div'); el.className = 'toast'; el.textContent = t; root.append(el); setTimeout(() => el.remove(), 2600); }
function recordCheck(tag) {
  const x = S.checks.find(c => c.tag === tag) || S.checks.find(c => c.state === 'overdue'); if (!x) return;
  x.state = 'ok'; x.due = '3 Jan 2027'; const before = summary.length ? summary : items();
  S.counts.inventory = { ...S.counts.inventory, overdueChecks: S.counts.inventory.overdueChecks - 1, dueSoon: S.counts.inventory.dueSoon + 1 };
  S.counts.dashboard = { ...S.counts.dashboard, overdue: S.counts.dashboard.overdue - 1 };
  if (S.counts.inventory.overdueChecks === 1) S.clauses.inventory = { ...S.clauses.inventory, text: 'ISO 9001 8.1 has lapsed because of 1 overdue check. 7.1.5 is not started.' };
  toast(`${x.check} recorded on ${x.tag}`);
  if (S.mode === 'today') { root.querySelector('.main').innerHTML = mainView(); return; }   // today: the sidebar doesn't move
  setTimeout(() => {   // the live path: module.summary.changed -> nav-summary?modules=inventory,dashboard -> flash
    S.updatedAt = clock().toISOString(); const after = items(); const moved = changes(before, after); render();
    for (const m of moved) flashNav(root.querySelector(`.nv[data-nav-id="${m.id}"]`), m);
  }, S.live ? 650 : 60000);
}
export function mountSidebarDemo(el) {
  root = el; root.innerHTML = `<aside class="side" aria-label="iMS OS sidebar"></aside><div class="mw"><div class="bar"><div class="seg" role="group" aria-label="Which sidebar"><button data-mode="today">Today</button><button data-mode="proposed">Proposed</button></div>
    <button class="btn" data-collapse></button><button class="btn" data-live></button><span class="hint">Hover or focus a sidebar item. Long-press on touch.</span></div><main class="main"></main></div>`;
  root.addEventListener('click', e => {
    const m = e.target.closest('[data-mode]'); if (m) { S.mode = m.dataset.mode; render(); attach(); return; }
    if (e.target.closest('[data-collapse]')) { S.collapsed = !S.collapsed; render(); return; }
    if (e.target.closest('[data-live]')) { S.live = !S.live; S.updatedAt = S.live ? clock().toISOString() : new Date(+clock() - 180000).toISOString(); items(); render(); return; }
    const r = e.target.closest('[data-rec]'); if (r) return recordCheck(r.dataset.rec);
    const a = e.target.closest('a[href^="#"]'); if (a) { e.preventDefault(); const id = a.getAttribute('href').slice(1); S.view = id === 'inventory' || id === 'overdue' ? id : 'inventory'; if (!['inventory', 'overdue'].includes(id)) toast(`${DEFINITIONS[id]?.label || id}: not part of this prototype`); render(); }
  });
  setInterval(() => { const p = root.querySelector('.fresh'); if (p && S.mode === 'proposed') p.textContent = freshness(S.updatedAt, clock(), S.live).text; }, 1000);
  render(); attach();
  window.demo = { mode: m => { S.mode = m; render(); attach(); }, collapse: v => { S.collapsed = v; render(); }, live: v => { S.live = v; S.updatedAt = v ? clock().toISOString() : new Date(+clock() - 180000).toISOString(); items(); render(); }, record: () => recordCheck(), view: v => { S.view = v; render(); } };
}
