// <ims-activity-log>: the Activity Log module page. Everything anyone (or ALICE, or the system) did, newest first,
// grouped by day, filterable, searchable, tamper-evident (hash chain re-checked on screen), exportable, and live.
//   const el = document.createElement('ims-activity-log');
//   el.source = { list: () => Promise<events>, verify?: () => Promise<{ok,count}|{ok:false,at,reason}>,
//                 subscribe?: (onEvent) => unsubscribe, exportCsv?: (csv) => void };
//   el.now = new Date();  el.me = { id, name };
// Live API: GET /api/v1/activity-log, /verify, /export.csv, /stream (fixes/server/activity-log.js).
import { MODULES, describe, filterEvents, groupByDay, summary, duplicates, verifyLog, toCsv } from '../fixes/activity.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const initials = n => (n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const SRC = { web: 'In the app', alice: 'ALICE', system: 'Automatic', api: 'API', mobile: 'Mobile' };

const CSS = `
:host{display:block;font:14px/1.5 Inter,system-ui,sans-serif;color:#0e1a3d;--navy:#002d72;--line:#e5e9f2;--mute:#5d6785;--soft:#f5f7fb}
*{box-sizing:border-box;min-width:0}
.top{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px}
h1{font-size:28px;line-height:1.1;letter-spacing:-.02em;margin:0 0 4px;font-weight:700}
.sub{color:var(--mute);margin:0}
.chain{display:inline-flex;align-items:center;gap:8px;padding:8px 12px;border-radius:999px;font-weight:600;font-size:13px;background:#e9f7ef;color:#11663d;border:1px solid #bfe6cf}
.chain.bad{background:#fdecee;color:#9b1c2c;border-color:#f3c2c9}
.chain button{all:unset;cursor:pointer;text-decoration:underline;font-weight:600}
.btn{font:600 13px Inter,system-ui,sans-serif;border-radius:12px;padding:9px 14px;border:1px solid var(--line);background:#fff;color:#0e1a3d;cursor:pointer}
.btn:hover{border-color:#b9c3dc}.btn:focus-visible,.chip:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #4f39f6;outline-offset:2px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}
.stat{background:#fff;border:1px solid var(--line);border-radius:16px;padding:14px 16px}
.stat b{display:block;font-size:26px;line-height:1.1;letter-spacing:-.02em}.stat span{color:var(--mute);font-size:13px}
.bar{display:flex;height:6px;border-radius:6px;overflow:hidden;margin-top:10px;background:var(--soft)}
.filters{display:flex;gap:10px;flex-wrap:wrap;align-items:center;background:#fff;border:1px solid var(--line);border-radius:16px;padding:12px;margin-bottom:16px;position:sticky;top:0;z-index:2}
input[type=search],select{font:14px Inter,system-ui,sans-serif;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:#fff;color:#0e1a3d}
input[type=search]{flex:1 1 220px}
.chips{display:flex;gap:6px;flex-wrap:wrap;width:100%}
.chip{font:600 12px Inter,system-ui,sans-serif;border:1px solid var(--line);background:#fff;border-radius:999px;padding:5px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;color:#26314f}
.chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
.chip[aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}
.day{margin:22px 0 8px;font-weight:700;font-size:13px;color:var(--mute);display:flex;gap:8px;align-items:center}
.day::after{content:"";flex:1;height:1px;background:var(--line)}
ol{list-style:none;margin:0;padding:0;background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden}
li{display:grid;grid-template-columns:52px 34px 1fr auto;gap:12px;align-items:start;padding:12px 16px;border-top:1px solid var(--line);cursor:pointer}
li:first-child{border-top:0}li:hover{background:#fafbfe}
li.new{animation:in 1.4s cubic-bezier(.2,.8,.2,1)}
@keyframes in{0%{opacity:0;transform:translateY(-10px);background:#eef3ff}60%{opacity:1;transform:none;background:#eef3ff}100%{background:#fff}}
.t{color:var(--mute);font-variant-numeric:tabular-nums;font-size:13px;padding-top:6px}
.av{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:12px;color:#fff;background:var(--navy)}
.av.sys{background:#e8ecf6;color:#41507a}.av.alice{background:linear-gradient(135deg,#4f39f6,#2b59c3)}
.what{font-weight:500}.what b{font-weight:700}
.meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;color:var(--mute);font-size:12.5px;align-items:center}
.mod{display:inline-flex;align-items:center;gap:6px;font-weight:600;color:#26314f}.mod i{width:8px;height:8px;border-radius:50%}
.warn{color:#9a5b00;background:#fff5e0;border-radius:6px;padding:1px 6px;font-weight:600}
.seq{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#8a93ad;padding-top:6px}
.detail{grid-column:3/5;background:var(--soft);border-radius:12px;padding:10px 12px;font-size:13px}
.detail table{border-collapse:collapse;width:100%}.detail td{padding:3px 8px 3px 0;vertical-align:top}.detail td:first-child{color:var(--mute);width:30%}
.detail code{font:12px ui-monospace,Menlo,monospace;word-break:break-all;color:#41507a}
.empty{padding:40px 20px;text-align:center;color:var(--mute);background:#fff;border:1px dashed #cfd6e6;border-radius:16px}
.live{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:13px;color:#11663d}.live i{width:8px;height:8px;border-radius:50%;background:#16a34a;box-shadow:0 0 0 0 rgba(22,163,74,.5);animation:p 2s infinite}
@keyframes p{70%{box-shadow:0 0 0 8px rgba(22,163,74,0)}100%{box-shadow:0 0 0 0 rgba(22,163,74,0)}}
@media (max-width:760px){.stats{grid-template-columns:repeat(2,1fr)}li{grid-template-columns:44px 30px 1fr}.seq{display:none}.detail{grid-column:1/4}}
@media (prefers-reduced-motion:reduce){li.new,.live i{animation:none}}`;

class ImsActivityLog extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }); this.events = []; this.f = { module: '', actor: '', q: '', range: 'all' }; this.open = new Set(); this.fresh = new Set(); this.chainState = null; }
  set source(s) { this._s = s; if (this.isConnected) this.load(); }
  get source() { return this._s; }
  connectedCallback() { this.load(); }
  disconnectedCallback() { this.unsub?.(); }
  async load() {
    if (!this._s) return this.render();
    this.events = await this._s.list(); this.chainState = await (this._s.verify ? this._s.verify() : verifyLog(this.events));
    this.unsub?.(); this.unsub = this._s.subscribe?.(e => { this.events = [...this.events.filter(x => x.id !== e.id), e]; this.fresh.add(e.id); this.chainState = verifyLog(this.events); this.render(); setTimeout(() => this.fresh.delete(e.id), 1500); });
    this.render();
  }
  get now() { return this._now || new Date(); } set now(d) { this._now = d; }
  filtered() {
    const now = this.now; const from = this.f.range === 'today' ? now.toISOString().slice(0, 10) : this.f.range === '7d' ? new Date(now - 7 * 864e5).toISOString() : '';
    return filterEvents(this.events, { module: this.f.module || undefined, actor: this.f.actor || undefined, q: this.f.q, from: from || undefined });
  }
  render() {
    const ev = this.filtered(), s = summary(this.events, this.now), dup = duplicates(this.events), groups = groupByDay(ev, this.now);
    const people = [...new Map(this.events.filter(e => e.actor).map(e => [e.actor.id, e.actor.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const mods = [...new Set(this.events.map(e => e.module))].filter(m => MODULES[m]);
    const c = this.chainState; const total = s.byModule.reduce((a, [, n]) => a + n, 0) || 1;
    const focus = this.shadowRoot.activeElement?.id; const caret = this.shadowRoot.activeElement?.selectionStart;
    this.shadowRoot.innerHTML = `<style>${CSS}</style>
    <div class="top"><div><h1>Activity log</h1><p class="sub">Everything that happens in iMS OS, by whom and when. Entries can't be edited or deleted.</p></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="live" title="New entries appear as they happen"><i></i>Live</span>
      <span class="chain ${c && !c.ok ? 'bad' : ''}" role="status">${!c ? 'Checking…' : c.ok ? `✓ Chain verified · ${c.count.toLocaleString('en-GB')} entries intact` : `⚠ Entry ${c.at}: ${esc(c.reason)}`} <button data-a="verify">Check again</button></span>
      <button class="btn" data-a="csv">Export CSV</button></div></div>
    <div class="stats">
      <div class="stat"><b>${s.today}</b><span>actions today</span><div class="bar">${s.byModule.map(([m, n]) => `<i title="${esc(MODULES[m]?.label || m)} ${n}" style="width:${(n / total) * 100}%;background:${MODULES[m]?.colour || '#999'}"></i>`).join('')}</div></div>
      <div class="stat"><b>${s.people}</b><span>people active today</span></div>
      <div class="stat"><b>${s.records}</b><span>records changed today</span></div>
      <div class="stat"><b>${s.automated}</b><span>automatic (ALICE and system)</span></div></div>
    <div class="filters" role="search">
      <input type="search" id="q" placeholder="Search people, records, changes…" value="${esc(this.f.q)}" aria-label="Search the activity log">
      <select id="actor" aria-label="Person"><option value="">Everyone</option>${people.map(([id, n]) => `<option value="${esc(id)}" ${this.f.actor === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="system" ${this.f.actor === 'system' ? 'selected' : ''}>Automatic only</option></select>
      <select id="range" aria-label="When"><option value="all">All time</option><option value="today" ${this.f.range === 'today' ? 'selected' : ''}>Today</option><option value="7d" ${this.f.range === '7d' ? 'selected' : ''}>Last 7 days</option></select>
      <div class="chips"><button class="chip" data-m="" aria-pressed="${!this.f.module}">All modules</button>${mods.map(m => `<button class="chip" data-m="${m}" aria-pressed="${this.f.module === m}"><i style="background:${MODULES[m].colour}"></i>${esc(MODULES[m].label)}</button>`).join('')}</div></div>
    ${groups.length ? groups.map(g => `<div class="day">${esc(g.label)} · ${g.items.length}</div><ol>${g.items.map(e => this.row(e, dup)).join('')}</ol>`).join('')
      : `<div class="empty">${this.events.length ? 'Nothing matches these filters. Clear the search or pick another module.' : 'No activity yet. Everything anyone does in iMS OS will appear here as it happens.'}</div>`}`;
    if (focus) { const el = this.shadowRoot.getElementById(focus); el?.focus(); if (caret != null && el?.setSelectionRange) el.setSelectionRange(caret, caret); }
    this.bind();
  }
  row(e, dup) {
    const m = MODULES[e.module] || MODULES.system; const who = e.actor?.name; const av = !e.actor ? (e.source === 'alice' ? 'alice' : 'sys') : '';
    const text = esc(describe(e)).replace(esc(who || ''), who ? `<b>${esc(who)}</b>` : '');
    const open = this.open.has(e.id);
    return `<li class="${this.fresh.has(e.id) ? 'new' : ''}" data-id="${esc(e.id)}" tabindex="0" aria-expanded="${open}">
      <span class="t">${time(e.at)}</span><span class="av ${av}" aria-hidden="true">${av === 'alice' ? 'A' : av ? '⚙' : esc(initials(who))}</span>
      <div><div class="what">${text}</div><div class="meta"><span class="mod"><i style="background:${m.colour}"></i>${esc(m.label)}</span><span>${esc(SRC[e.source] || e.source)}</span>${(e.changes || []).length ? `<span>${e.changes.length} field${e.changes.length > 1 ? 's' : ''} changed</span>` : ''}${dup.has(e.id) ? '<span class="warn">Saved twice within 30 s</span>' : ''}${e.backfilled ? '<span>From earlier history</span>' : ''}</div></div>
      <span class="seq">#${e.seq ?? ''}</span>
      ${open ? `<div class="detail"><table>${(e.changes || []).map(c => `<tr><td>${esc(c.field)}</td><td>${esc(c.from ?? '—')} → <b>${esc(c.to ?? '—')}</b></td></tr>`).join('')}
        <tr><td>When</td><td>${new Date(e.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' })}</td></tr>
        ${e.record?.ref || e.record?.title ? `<tr><td>Record</td><td>${esc([e.record.ref, e.record.title].filter(Boolean).join(' · '))}</td></tr>` : ''}
        <tr><td>Fingerprint</td><td><code>${esc(e.hash || '')}</code></td></tr><tr><td>Links to</td><td><code>${esc(e.prevHash || 'start of log')}</code></td></tr></table></div>` : ''}</li>`;
  }
  bind() {
    const r = this.shadowRoot;
    r.getElementById('q').oninput = e => { this.f.q = e.target.value; this.render(); };
    r.getElementById('actor').onchange = e => { this.f.actor = e.target.value; this.render(); };
    r.getElementById('range').onchange = e => { this.f.range = e.target.value; this.render(); };
    r.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { this.f.module = b.dataset.m; this.render(); });
    r.querySelectorAll('li[data-id]').forEach(li => { const t = () => { const id = li.dataset.id; this.open.has(id) ? this.open.delete(id) : this.open.add(id); this.render(); }; li.onclick = t; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t(); } }; });
    r.querySelector('[data-a=verify]').onclick = async e => { e.stopPropagation(); this.chainState = null; this.render(); await new Promise(x => setTimeout(x, 350)); this.chainState = await (this._s?.verify ? this._s.verify() : verifyLog(this.events)); this.render(); };
    r.querySelector('[data-a=csv]').onclick = () => { const csv = toCsv([...this.filtered()].sort((a, b) => a.seq - b.seq)); this._s?.exportCsv ? this._s.exportCsv(csv) : this.dispatchEvent(new CustomEvent('ims-activity:export', { detail: { csv }, bubbles: true, composed: true })); };
  }
}
if (!customElements.get('ims-activity-log')) customElements.define('ims-activity-log', ImsActivityLog);
export { ImsActivityLog };
