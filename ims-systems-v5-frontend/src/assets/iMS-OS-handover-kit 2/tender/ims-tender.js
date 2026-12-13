// <ims-tender>: the iMS OS Tender module. Framework-free custom element (shadow DOM), drops into the existing app
// at /tender behind the tender_v2 flag. Works inside React, Vue or plain HTML.
//
//   import { DemoProvider, LiveProvider } from './provider.js';
//   import './ims-tender.js';
//   const el = document.createElement('ims-tender');
//   el.provider = new LiveProvider({ getToken });    // or omit for sample data
//   el.addEventListener('ims-tender:navigate', e => router.push(e.detail.path));   // fix routes open other modules
//   document.querySelector('#main').append(el);
//
// Attributes: now="2026-12-03T10:00:00Z" (fixed clock for demos/tests), persist (keep demo state in localStorage)
import * as E from './engine.js';
import { DemoProvider } from './provider.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MODULE_PATHS = { 'Document Management': '/documents', 'Carbon OS': '/carbon', 'IMS Guardian': '/guardian', 'Training (Org Matrix)': '/training', 'Supplier Compliance': '/suppliers',
  'Live Compliance': '/live-compliance', 'Tender: Facts': '/tender?tab=facts', 'Tender: Library': '/tender?tab=library', 'Audits': '/audits', 'Incidents': '/incidents', 'Risk Register': '/risks', 'iMS Score (Relyable)': '/relyable', 'Inventory and Assets': '/inventory' };
const figWarn = u => (u || []).length ? `<div class="warn bad">Check ${u.map(esc).join(', ')}: ${u.length > 1 ? 'these figures are' : 'this figure is'} not in your evidence. Fix it or link the record.</div>` : '';
const JOURNEY = [['read', 'Read'], ['match', 'Match'], ['draft', 'Draft'], ['gaps', 'Fix gaps'], ['review', 'Review'], ['submit', 'Submit'], ['learn', 'Learn']];

const CSS = `*{box-sizing:border-box}
:host{scroll-margin-top:var(--ims-tender-offset,0px);--ink:#0e1540;--mute:#5b6290;--line:#dde2f2;--bg:#f6f7fc;--panel:#fff;--ind:#4f39f6;--indS:#efedff;--navy:#0a2368;--ok:#0f8a5f;--okS:#e3f6ee;--warn:#a15c00;--warnS:#fff1dc;--bad:#c22a3a;--badS:#fde8ea;
display:block;font:15px/1.5 Figtree,system-ui,-apple-system,Segoe UI,sans-serif;color:var(--ink);background:var(--bg);min-height:100%;-webkit-font-smoothing:antialiased}
@media (prefers-color-scheme:dark){:host(:not([theme=light])){--ink:#eef0ff;--mute:#a3a6d6;--line:#262b5e;--bg:#0b0e2a;--panel:#12163d;--indS:#221f63;--okS:#0d3326;--warnS:#3a2a0c;--badS:#3d1219;--ok:#4fd1a1;--warn:#f0b35a;--bad:#ff8090}}
:host([theme=dark]){--ink:#eef0ff;--mute:#a3a6d6;--line:#262b5e;--bg:#0b0e2a;--panel:#12163d;--indS:#221f63;--okS:#0d3326;--warnS:#3a2a0c;--badS:#3d1219;--ok:#4fd1a1;--warn:#f0b35a;--bad:#ff8090}
button,input,select,textarea{font:inherit;color:inherit}button{cursor:pointer}
:focus-visible{outline:3px solid color-mix(in srgb,var(--ind) 55%,transparent);outline-offset:2px}
.wrap{max-width:1240px;margin:0 auto;padding:24px max(4vw,16px) 64px}
h1{font:700 32px/1.1 Figtree,sans-serif;letter-spacing:-.02em;margin:0}h2{font:700 20px/1.2 Figtree,sans-serif;margin:0 0 12px;letter-spacing:-.01em}h3{font:600 16px/1.3 Figtree,sans-serif;margin:0}
.sub{color:var(--mute);margin:6px 0 0}.mute{color:var(--mute)}.small{font-size:13px}
.btn{text-decoration:none;color:inherit;display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--panel);border-radius:10px;padding:9px 14px;font-weight:600;white-space:nowrap}
.btn:hover{border-color:var(--ind)}.btn.p{background:var(--ind);border-color:var(--ind);color:#fff}.btn.p:hover{background:#3f2ae0}.btn.big{padding:13px 20px;font-size:16px}
.btn[disabled]{opacity:.45;cursor:not-allowed}.btn.ghost{border-color:transparent;background:none}.btn.round{width:38px;height:38px;justify-content:center;padding:0;border-radius:50%}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px;min-width:0}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:22px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin-bottom:22px}
.stat{background:var(--panel);padding:16px 18px;min-width:0}.stat b{display:block;font-size:28px;line-height:1.1;letter-spacing:-.02em}.stat span{color:var(--mute);font-size:13px}
.grid2{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px}
.pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:2px 10px;font-size:13px;font-weight:600;white-space:nowrap}
.pill.met{background:var(--okS);color:var(--ok)}.pill.partial{background:var(--warnS);color:var(--warn)}.pill.gap{background:var(--badS);color:var(--bad)}.pill.na{background:var(--bg);color:var(--mute)}.pill.ind{background:var(--indS);color:var(--ind)}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.empty{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:8px 0 18px}
.step{border:1px dashed var(--line);border-radius:12px;padding:16px;background:var(--panel)}.step i{font-style:normal;display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--indS);color:var(--ind);font-weight:700;margin-bottom:8px}
.tlist{display:grid;gap:12px}.trow{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:18px;align-items:center;text-align:left;width:100%;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.trow:hover{border-color:var(--ind)}
.ring{--p:0;width:46px;height:46px;border-radius:50%;background:conic-gradient(var(--ind) calc(var(--p)*1%),var(--line) 0);display:grid;place-items:center;flex:none}.ring b{width:36px;height:36px;border-radius:50%;background:var(--panel);display:grid;place-items:center;font-size:12px}
.attn li{display:flex;gap:10px;padding:10px 0;border-top:1px solid var(--line)}.attn li:first-child{border-top:0}ul{list-style:none;margin:0;padding:0}
.field{display:grid;gap:6px;margin-bottom:16px}.field label{font-weight:600}.field small{color:var(--mute)}
input[type=text],input[type=datetime-local],input[type=number],select,textarea{width:100%;border:1px solid var(--line);background:var(--panel);border-radius:10px;padding:10px 12px}
textarea{min-height:260px;line-height:1.6;resize:vertical}
.drop{border:2px dashed var(--line);border-radius:14px;padding:26px;text-align:center;background:var(--bg);transition:border-color .15s}.drop.on{border-color:var(--ind);background:var(--indS)}
.err{color:var(--bad);font-size:13px}
.modal{position:fixed;inset:0;background:rgba(8,12,40,.55);display:grid;place-items:center;padding:16px;z-index:20}
.sheet{background:var(--panel);border-radius:18px;width:min(640px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:26px;box-shadow:0 30px 80px rgba(0,0,30,.35)}
.reading{display:grid;gap:14px;max-width:560px;margin:60px auto}.rl{display:flex;gap:12px;align-items:center;font-size:17px;opacity:.35;transition:opacity .3s}.rl.on{opacity:1}.rl .ck{width:26px;height:26px;border-radius:50%;border:2px solid var(--line);display:grid;place-items:center;flex:none}.rl.done .ck{background:var(--ind);border-color:var(--ind);color:#fff}
.rl.on:not(.done) .ck{border-color:var(--ind);border-top-color:transparent;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.journey{display:flex;gap:0;margin:0 0 18px;overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
.journey div{flex:1 0 auto;padding:10px 14px;font-size:13px;font-weight:600;color:var(--mute);display:flex;gap:8px;align-items:center;border-left:1px solid var(--line)}.journey div:first-child{border-left:0}
.journey .done{color:var(--ok)}.journey .now{color:var(--ind);background:var(--indS)}.journey i{font-style:normal;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;border:1.5px solid currentColor;font-size:11px}
.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:20px;overflow-x:auto}
.tab{border:0;background:none;padding:10px 14px;font-weight:600;color:var(--mute);border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;display:flex;gap:6px;align-items:center}.tab[aria-selected=true]{color:var(--ink);border-color:var(--ind)}
.count{background:var(--badS);color:var(--bad);border-radius:999px;font-size:12px;padding:0 7px}
.dial{display:grid;grid-template-columns:auto minmax(0,1fr);gap:22px;align-items:center}
.gauge{width:120px;height:120px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),var(--line) 0)}.gauge b{width:96px;height:96px;border-radius:50%;background:var(--panel);display:grid;place-items:center;font-size:34px;letter-spacing:-.03em}
.verdict{font:700 24px/1.15 Figtree,sans-serif;letter-spacing:-.01em}
.reasons li{display:flex;gap:10px;padding:6px 0}.yes{color:var(--ok);font-weight:700}.no{color:var(--bad);font-weight:700}
.tbl{width:100%;border-collapse:collapse;font-size:14px}.tbl th{text-align:left;font-weight:600;color:var(--mute);font-size:13px;padding:8px 10px;border-bottom:1px solid var(--line)}
.tbl td{padding:12px 10px;border-bottom:1px solid var(--line);vertical-align:top}.tbl tr:hover td{background:color-mix(in srgb,var(--indS) 45%,transparent)}
.chip{display:inline-block;border:1px solid var(--line);border-radius:7px;padding:1px 7px;font-size:12px;margin:2px 4px 2px 0;background:var(--bg)}
.issue{color:var(--warn);font-size:13px;margin-top:4px}.issue.bad{color:var(--bad)}
.filters{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}.filters button{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600}.filters button[aria-pressed=true]{background:var(--ink);color:var(--panel);border-color:var(--ink)}
.ans{display:grid;grid-template-columns:300px minmax(0,1fr);gap:20px}
.qlist{display:grid;gap:6px;align-content:start}.qbtn{text-align:left;border:1px solid var(--line);background:var(--panel);border-radius:10px;padding:10px 12px;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center}
.qbtn[aria-current=true]{border-color:var(--ind);box-shadow:0 0 0 1px var(--ind)}.qbtn .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
.st{width:10px;height:10px;border-radius:50%}.st.empty{background:var(--line)}.st.draft{background:var(--warn)}.st.accepted,.st.approved{background:var(--ok)}.st.gap{background:var(--bad)}
.meter{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:6px}.meter span{display:block;height:100%;background:var(--ind)}.meter.over span{background:var(--bad)}
.srcs li{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--line);font-size:14px}.srcs .n{width:22px;height:22px;flex:none;border-radius:6px;background:var(--indS);color:var(--ind);display:grid;place-items:center;font-size:12px;font-weight:700}
.warn{background:var(--warnS);color:var(--warn);border-radius:10px;padding:10px 12px;font-size:14px;margin-top:10px}.bad{background:var(--badS);color:var(--bad)}
.gaps{display:grid;gap:12px}.gapc{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:16px;align-items:start}
.sev{font-size:12px;font-weight:700;text-transform:none;border-radius:6px;padding:2px 8px}.sev.blocker{background:var(--badS);color:var(--bad)}.sev.major{background:var(--warnS);color:var(--warn)}.sev.minor{background:var(--bg);color:var(--mute)}
.checks li{display:flex;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line)}.checks li:first-child{border-top:0}.ok{color:var(--ok)}.nok{color:var(--bad)}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:var(--panel);padding:12px 18px;border-radius:12px;font-weight:600;z-index:40;max-width:calc(100vw - 32px)}
.tour{position:fixed;inset:0;z-index:30;pointer-events:none}.tour .hole{position:fixed;border-radius:12px;box-shadow:0 0 0 9999px rgba(8,12,40,.62);transition:all .25s ease;pointer-events:none}
.tour .tip{position:fixed;width:min(340px,calc(100vw - 32px));background:var(--panel);color:var(--ink);border-radius:14px;padding:18px;box-shadow:0 20px 60px rgba(0,0,30,.4);pointer-events:auto;transition:top .25s,left .25s}
.tour .tip p{margin:6px 0 14px}.tour .dots{display:flex;gap:5px}.tour .dots span{width:6px;height:6px;border-radius:50%;background:var(--line)}.tour .dots span.on{background:var(--ind)}
.dl li{display:flex;gap:14px;align-items:center;padding:14px 0;border-top:1px solid var(--line)}.dl li:first-child{border-top:0}
.ft{width:46px;height:56px;border-radius:8px;display:grid;place-items:center;font:800 12px Figtree,sans-serif;color:#fff;flex:none;background:#2b579a}.ft.pdf{background:#c22a3a}.ft.original{background:var(--ind)}
@media (max-width:600px){.dl li{flex-wrap:wrap}}
.chg{animation:pulse 1.1s ease-out 2;border-radius:50%}.chg.up{box-shadow:0 0 0 3px var(--ok)}.chg.down{box-shadow:0 0 0 3px var(--bad)}
@keyframes pulse{0%{transform:scale(1)}40%{transform:scale(1.12)}100%{transform:scale(1)}}
.dchip{display:inline-block;margin-left:6px;font:700 12px Figtree,sans-serif;padding:3px 8px;border-radius:999px;color:#fff;vertical-align:middle}.dchip.up{background:var(--ok)}.dchip.down{background:var(--bad)}
.pack{font-family:Georgia,serif;line-height:1.55}.pack h4{font-family:Figtree,sans-serif;margin:18px 0 4px}
.kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 16px;font-size:14px}.kv dt{color:var(--mute)}.kv dd{margin:0}
@media (max-width:900px){.grid2,.ans{grid-template-columns:minmax(0,1fr)}.stats{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:600px){h1{font-size:26px}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.empty{grid-template-columns:minmax(0,1fr)}.trow{grid-template-columns:minmax(0,1fr) auto}.trow .vchip{display:none}
.tbl thead{display:none}.tbl tr{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;border-bottom:1px solid var(--line);padding:10px 0}.tbl td{border:0;padding:0 4px}.tbl td.req,.tbl td.ev{grid-column:1/-1}
.gapc{grid-template-columns:minmax(0,1fr)}.dial{grid-template-columns:minmax(0,1fr);justify-items:start}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`;

class IMSTender extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }); this.s = { view: 'home', tab: 'overview', filter: 'all' }; this.tours = TOURS; }
  set provider(p) { this._p = p; if (this.isConnected) this.load(); }
  get provider() { return this._p || (this._p = new DemoProvider({ persist: this.hasAttribute('persist') })); }
  now() { return this.getAttribute('now') ? new Date(this.getAttribute('now')) : new Date(); }
  connectedCallback() { this.load(); }
  async load() {
    await null; const p = this.provider;
    try {
      [this.snap, this.tenders, this.hist, this.lib, this.legacy] = await Promise.all([p.loadSnapshot(), p.listTenders(), p.history(), p.library(), p.legacy()]);
      this.err = null;
    } catch (e) { this.err = e; }
    this.render();
    if (!this.err) this.maybeTour('home');
  }
  get t() { return this.tenders?.find(x => x.id === this.s.tenderId); }
  go(patch) { Object.assign(this.s, patch); this.render(); if (this.getBoundingClientRect().top < 0) this.scrollIntoView({ block: 'start' }); if (patch.view === 'tender' || patch.tab) this.maybeTour(this.s.view === 'tender' ? 'workspace' : this.s.view); }
  toast(msg) { const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = msg; this.shadowRoot.append(el); setTimeout(() => el.remove(), 3200); }
  emit(name, detail) { this.dispatchEvent(new CustomEvent('ims-tender:' + name, { detail, bubbles: true, composed: true })); }
  async audit(event, detail = {}) {
    const t = this.t; if (!t) return; const u = this.provider.user || { id: 'user', name: 'User' };
    t.audit = t.audit || []; t.audit.push(E.auditEvent(t.audit[t.audit.length - 1], { tenderId: t.id, event, actor: u, detail, at: this.now().toISOString() }));
    this.provider.audit?.(t.audit[t.audit.length - 1]);
  }
  async save() { if (this.t) { await this.provider.saveTender(this.t); this.emit('changed', { id: this.t.id, status: this.t.status }); } }

  // ---------- render ----------
  render() {
    const v = this.s.view; let body = '';
    if (this.err) body = `<div class="card"><h2>Tender could not load your evidence</h2><p>${esc(this.err.message)}. Your bids are safe. Try again, or open the classic Tender Hub while we fix it.</p><div class="row"><button class="btn p" data-a="retry">Try again</button><a class="btn" href="?classic=1">Open classic Tender Hub</a></div></div>`;
    else if (!this.snap) body = `<p class="mute">Loading your evidence…</p>`;
    else body = v === 'home' ? this.home() : v === 'reading' ? this.reading() : this.workspace();
    this.shadowRoot.innerHTML = `<style>${CSS}</style><div class="wrap">${body}</div>${this.s.view === 'start' || this.s.startOpen ? this.startSheet() : ''}${this.s.modal || ''}`;
    this.bind(); this.flash();
  }
  home() {
    const all = [...(this.hist || []), ...(this.tenders || [])]; const r = E.results(all);
    const active = (this.tenders || []).filter(t => !['won', 'lost'].includes(t.status));
    const attn = (this.snap.records || []).map(x => ({ x, f: E.freshness(x, { now: this.now(), contractStart: new Date(this.now().getTime() + 90 * 864e5) }) })).filter(o => o.f.level !== 'ok');
    return `<div class="head"><div><h1>Tender</h1><p class="sub">Win contracts with the evidence you already keep in iMS OS.</p></div>
      <div class="row"><button class="btn round" data-a="guide" aria-label="Show me how this works" title="Show me how this works">?</button><button class="btn p big" data-a="start" data-tour="start">Start a tender</button></div></div>
    <div class="stats" data-tour="results">${[[r.submitted, 'Bids submitted'], [r.won, 'Won'], [r.winRate == null ? '—' : r.winRate + '%', 'Win rate'], [E.fmtMoney(r.valueWon) || '£0', 'Value won'], [r.hoursSaved + ' h', 'Hours saved']].map(([b, s]) => `<div class="stat"><b>${esc(b)}</b><span>${s}</span></div>`).join('')}</div>
    <div class="grid2"><div>
      ${active.length ? `<h2>Bids in progress</h2><div class="tlist">${active.map(t => this.tRow(t)).join('')}</div>` : `<h2>${(this.hist || []).length ? 'Start your next bid in three steps' : 'Your first bid takes three steps'}</h2>
      <div class="empty">${[['Tell us the tender', 'What it is for, who the buyer is and the deadline.'], ['Upload the pack', 'PDF, Word, Excel or a zip. iMS OS reads every question and requirement.'], ['Review and submit', 'Every answer is drafted from your evidence. You check, fix the gaps and export.']].map((s, i) => `<div class="step"><i>${i + 1}</i><h3>${s[0]}</h3><p class="mute small" style="margin:4px 0 0">${s[1]}</p></div>`).join('')}</div>
      <button class="btn p" data-a="start">Start a tender</button>`}
      ${(this.legacy || []).length ? `<h2 style="margin-top:28px">From the classic Tender Hub</h2><p class="mute small" style="margin-top:-6px">Shown read-only. Nothing in the classic hub is changed.</p><div class="tlist">${this.legacy.map(q => { const L = E.fromLegacyQuestionnaire(q); return `<div class="trow"><div><h3>${esc(L.title)}</h3><div class="mute small">${esc(L.buyer)}${L.deadline ? ' · due ' + E.fmtDate(L.deadline) : ''} · ${L.matrix.length} questions</div></div><span class="pill na vchip">Classic</span><div class="row"><a class="btn" href="?classic=1&id=${esc(L.legacyId)}">Open</a><button class="btn" data-a="import" data-id="${esc(L.legacyId)}">Copy into Tender</button></div></div>`; }).join('')}</div>` : ''}
      ${[...(this.tenders || []).filter(t => ['won', 'lost'].includes(t.status)), ...(this.hist || [])].length ? `<h2 style="margin-top:28px">Decided</h2><div class="tlist">${[...(this.tenders || []).filter(t => ['won', 'lost'].includes(t.status)), ...(this.hist || [])].map(t => `<div class="trow"><div><h3>${esc(t.title)}</h3><div class="mute small">${esc(t.buyer)} · ${E.fmtMoney(t.value)}</div></div><span class="pill ${t.status === 'won' ? 'met' : 'na'}">${t.status === 'won' ? 'Won' : 'Lost'}</span><span></span></div>`).join('')}</div>` : ''}
    </div>
    <aside class="card" data-tour="attention"><h2>Fix before your next bid</h2><p class="mute small" style="margin-top:-6px">Buyers mark these down. Each one is checked against the deadline and the contract start, not just today.</p>
      ${attn.length ? `<ul class="attn">${attn.map(o => `<li><span class="dot" style="color:var(--${o.f.level === 'warn' ? 'warn' : 'bad'});margin-top:8px"></span><div><b>${esc(o.x.label)}</b><div class="mute small">${esc(o.f.note)}</div><button class="btn ghost small" style="padding:4px 0" data-a="nav" data-m="${esc(o.x.module)}">Open ${esc(o.x.module)}</button></div></li>`).join('')}</ul>` : '<p>Everything is current.</p>'}
      <p class="mute small" style="margin-bottom:0">Evidence read ${E.fmtDate(this.snap.takenAt)} from ${new Set(this.snap.records.map(r => r.module)).size} iMS OS modules.</p></aside></div>`;
  }
  tRow(t) {
    const rd = E.readiness(t); const days = E.daysBetween(this.now(), t.deadline);
    return `<button class="trow" data-a="open" data-id="${esc(t.id)}"><div><h3>${esc(t.title)}</h3><div class="mute small">${esc(t.buyer)} · ${days >= 0 ? days + ' days left' : 'deadline passed'} · ${E.fmtDate(t.deadline)}</div></div>
      <span class="pill ${t.bid.verdict === 'Bid' ? 'met' : t.bid.verdict === 'No bid' ? 'gap' : 'partial'} vchip">${esc(t.status === 'submitted' ? 'Submitted' : t.bid.verdict)}</span><span class="ring" style="--p:${rd.pct}" title="Ready to submit"><b>${rd.pct}%</b></span></button>`;
  }
  startSheet() {
    const f = this.s.form || {}; const e = this.s.formErr || {}; const sample = this.provider.sample;
    return `<div class="modal" data-a="closebg"><form class="sheet" role="dialog" aria-modal="true" aria-labelledby="st" novalidate>
      <h2 id="st">Start a tender</h2><p class="mute" style="margin-top:-6px">Three answers and the pack. Everything else is read from the pack and your iMS OS evidence.</p>
      <div class="field"><label for="f-what">What are you tendering for?</label><input id="f-what" type="text" value="${esc(f.what)}" placeholder="For example, cleaning services for 12 council buildings">${e.what ? `<span class="err">${e.what}</span>` : ''}</div>
      <div class="field"><label for="f-who">Who are you submitting to?</label><input id="f-who" type="text" list="buyers" value="${esc(f.who)}" placeholder="The buyer"><datalist id="buyers">${[...new Set((this.hist || []).map(h => h.buyer))].map(b => `<option value="${esc(b)}">`).join('')}</datalist>${e.who ? `<span class="err">${e.who}</span>` : ''}</div>
      <div class="field"><label for="f-when">Deadline</label><input id="f-when" type="datetime-local" value="${esc(f.when)}"><small>Date and time. We also pick up the clarification deadline from the pack.</small>${e.when ? `<span class="err">${e.when}</span>` : ''}</div>
      <div class="field"><label>Tender pack</label><div class="drop ${this.s.drag ? 'on' : ''}" data-tour="drop"><input id="f-file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.txt" hidden>
        ${f.fileName ? `<b>${esc(f.fileName)}</b><div class="mute small">Ready to read</div>` : `<b>Drop the pack here</b><div class="mute small">PDF, Word, Excel or zip</div>`}
        <div class="row" style="justify-content:center;margin-top:10px"><button type="button" class="btn" data-a="pick">Choose file</button>${sample ? `<button type="button" class="btn ghost" data-a="sample">Use the sample pack</button>` : ''}</div></div>${e.file ? `<span class="err">${e.file}</span>` : ''}</div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-a="cancel">Cancel</button><button class="btn p" data-a="go">Read the pack</button></div></form></div>`;
  }
  reading() {
    const st = this.s.readStep || 0; const r = this.s.readInfo || {};
    const L = [['Reading the pack', r.name], ['Finding every requirement', r.reqs != null ? `${r.reqs} found: ${r.pf} pass/fail, ${r.sc} scored` : ''], ['Checking your evidence', r.mods ? `${r.recs} records from ${r.mods} modules` : ''], ['Drafting every answer', r.drafted != null ? `${r.drafted} drafted with sources` : ''], ['Working out whether to bid', '']];
    return `<div class="reading" aria-live="polite"><h1 style="margin-bottom:10px">${esc(this.s.form?.what || 'Your tender')}</h1>${L.map((l, i) => `<div class="rl ${i <= st ? 'on' : ''} ${i < st ? 'done' : ''}"><span class="ck">${i < st ? '✓' : ''}</span><div>${l[0]}<div class="mute small">${esc(l[1] || '')}</div></div></div>`).join('')}</div>`;
  }
  workspace() {
    const t = this.t; if (!t) return '';
    const rd = E.readiness(t); const days = E.daysBetween(this.now(), t.deadline); const openGaps = (t.gaps || []).filter(g => g.status !== 'closed');
    const stage = t.status === 'won' || t.status === 'lost' ? 7 : t.status === 'submitted' ? 6 : rd.checks.find(c => c.id === 'signoff').ok ? 5 : !openGaps.some(g => g.severity !== 'minor') ? 4 : 3;
    const tabs = [['overview', 'Overview'], ['matrix', 'Requirements'], ['answers', 'Answers'], ['gaps', 'Gaps', openGaps.length], ['submit', 'Submit'], ['learn', 'Result']];
    const tab = this.s.tab;
    return `<div class="head"><div><button class="btn ghost small" style="padding:0;margin-bottom:6px" data-a="home">← All tenders</button><h1>${esc(t.title)}</h1>
      <p class="sub">${esc(t.buyer)} · <b style="color:var(--${days < 7 ? 'bad' : 'ink'})">${days >= 0 ? days + ' days left' : 'Deadline passed'}</b> · ${E.fmtDate(t.deadline)}, ${new Date(t.deadline).toISOString().slice(11, 16)}${t.value ? ' · ' + E.fmtMoney(t.value) : ''}</p></div>
      <div class="row"><button class="btn round" data-a="guide" aria-label="Show me how this works" title="Show me how this works">?</button><span class="ring" data-metric="ready" style="--p:${rd.pct}" title="Ready to submit"><b>${rd.pct}%</b></span></div></div>
      <div class="journey" data-tour="journey" aria-label="Progress">${JOURNEY.map(([, l], i) => `<div class="${i < stage ? 'done' : i === stage ? 'now' : ''}"><i>${i < stage ? '✓' : i + 1}</i>${l}</div>`).join('')}</div>
      <div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button class="tab" role="tab" data-a="tab" data-k="${k}" data-tour="tab-${k}" aria-selected="${tab === k}">${l}${n ? `<span class="count" ${k === 'gaps' ? 'data-metric="gaps"' : ''}>${n}</span>` : ''}</button>`).join('')}</div>
      ${this['tab_' + tab](t, rd)}`;
  }
  tab_overview(t) {
    const b = t.bid; const c = b.verdict === 'Bid' ? 'var(--ok)' : b.verdict === 'No bid' ? 'var(--bad)' : 'var(--warn)';
    const next = (t.gaps || []).filter(g => g.status !== 'closed').slice(0, 3);
    const secs = {}; t.matrix.filter(m => m.type !== 'price').forEach(m => { const k = m.type === 'pass_fail' ? 'Pass/fail' : 'Quality'; secs[k] = secs[k] || { met: 0, partial: 0, gap: 0, n: 0 }; secs[k][m.match.status]++; secs[k].n++; });
    return `<div class="grid2"><div class="card" data-tour="bid"><div class="dial"><div class="gauge" data-metric="bid" style="--p:${b.score};--c:${c}"><b>${b.score}</b></div><div><div class="mute small">Should you bid?</div><div class="verdict" style="color:${c}">${esc(b.verdict)}</div>
        <ul class="reasons">${b.reasons.map(r => `<li><span class="${r.good ? 'yes' : 'no'}" aria-label="${r.good ? 'Good' : 'Risk'}">${r.good ? '✓' : '✗'}</span><span>${esc(r.text)}</span></li>`).join('')}</ul></div></div></div>
      <div class="card"><h2>What to do next</h2>${next.length ? `<ul class="attn">${next.map(g => `<li><span class="sev ${g.severity}">${g.severity === 'blocker' ? 'Must fix' : g.severity === 'major' ? 'Loses marks' : 'Check'}</span><div><b>${esc(g.ref)} ${esc(g.issue)}</b><div class="mute small">${esc(g.fix.label)}</div></div></li>`).join('')}</ul><button class="btn" data-a="tab" data-k="gaps" style="margin-top:8px">See all gaps</button>` : `<p>No gaps. Review the answers, then go to Submit.</p><button class="btn p" data-a="tab" data-k="answers">Review answers</button>`}</div></div>
      <div class="grid2" style="margin-top:20px"><div class="card"><h2>Coverage</h2>${Object.entries(secs).map(([k, s]) => `<div style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><b>${k}</b><span class="mute small">${s.met} met · ${s.partial} partly · ${s.gap} gaps</span></div>
        <div style="display:flex;height:10px;border-radius:5px;overflow:hidden;margin-top:6px;background:var(--line)"><span style="width:${100 * s.met / s.n}%;background:var(--ok)"></span><span style="width:${100 * s.partial / s.n}%;background:var(--warn)"></span><span style="width:${100 * s.gap / s.n}%;background:var(--bad)"></span></div></div>`).join('')}</div>
      <div class="card"><h2>Key dates</h2><dl class="kv">${[['Clarification questions', t.clarification], ['Submission', t.deadline], ['Contract start', t.contractStart]].filter(x => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${E.fmtDate(v)} (${E.daysBetween(this.now(), v)} days)</dd>`).join('')}
        <dt>Evidence used</dt><dd>${t.snapshot.records} records, frozen ${E.fmtDate(t.snapshot.at)} · <span title="Snapshot fingerprint for audit">#${esc(t.snapshot.hash.slice(0, 10))}</span></dd></dl></div></div>`;
  }
  tab_matrix(t) {
    const f = this.s.filter; const rows = t.matrix.filter(m => f === 'all' || (f === 'gaps' && m.match.status === 'gap') || (f === 'pf' && m.type === 'pass_fail') || (f === 'sc' && m.type === 'scored'));
    const lab = { met: 'Met', partial: 'Partly met', gap: 'Gap', 'n/a': 'You complete' };
    return `<div class="filters">${[['all', 'All'], ['gaps', 'Gaps'], ['pf', 'Pass/fail'], ['sc', 'Scored']].map(([k, l]) => `<button data-a="filter" data-k="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
      <div class="card" style="padding:4px 10px;overflow-x:auto"><table class="tbl"><thead><tr><th>Ref</th><th>Requirement</th><th>Type</th><th>Status</th><th>Evidence in iMS OS</th></tr></thead><tbody>
      ${rows.map(m => `<tr><td><b>${esc(m.ref)}</b></td><td class="req">${esc(m.text)}${m.limit ? `<div class="mute small">Max ${m.limit.n} ${m.limit.kind}</div>` : ''}${m.match.issues.map(i => `<div class="issue ${m.match.status === 'gap' ? 'bad' : ''}">${esc(i)}</div>`).join('')}</td>
        <td>${m.type === 'pass_fail' ? 'Pass/fail' : m.type === 'price' ? 'Price' : (m.weight ? m.weight + '%' : 'Scored')}</td><td><span class="pill ${m.match.status === 'n/a' ? 'na' : m.match.status}"><span class="dot"></span>${lab[m.match.status]}</span></td>
        <td class="ev">${m.match.links.map(l => `<span class="chip" title="${esc(l.module)}${l.note ? ' · ' + esc(l.note) : ''}">${esc(l.label)}</span>`).join('') || '<span class="mute small">—</span>'}</td></tr>`).join('')}</tbody></table></div>`;
  }
  tab_answers(t) {
    const qs = t.matrix.filter(m => m.type === 'scored'); const ref = this.s.ref && qs.find(q => q.ref === this.s.ref) ? this.s.ref : qs[0]?.ref; this.s.ref = ref;
    const q = qs.find(x => x.ref === ref); const a = t.answers[ref] || {}; const over = q.limit && (q.limit.kind === 'characters' ? (a.text || '').length > q.limit.n : E.countWords(a.text) > q.limit.n);
    const used = E.countWords(a.text); const byId = Object.fromEntries(this.snap.records.map(r => [r.id, r]));
    const ready = qs.filter(x => (t.answers[x.ref]?.confidence || 0) >= 0.8 && t.answers[x.ref]?.status === 'draft').length;
    return `<div class="row" style="justify-content:space-between;margin-bottom:12px"><p class="mute" style="margin:0">ALICE drafted each answer from your evidence. Numbers in brackets point to the record behind each claim.</p>${ready ? `<button class="btn" data-a="acceptall">Accept ${ready} strong answer${ready > 1 ? 's' : ''}</button>` : ''}</div>
      <div class="ans"><div class="qlist" role="list">${qs.map(x => { const s = t.answers[x.ref]?.text ? t.answers[x.ref].status : x.match.status === 'gap' ? 'gap' : 'empty'; return `<button class="qbtn" role="listitem" data-a="q" data-k="${esc(x.ref)}" aria-current="${x.ref === ref}"><span class="st ${s}" title="${s}"></span><span class="t"><b>${esc(x.ref)}</b> ${esc(x.text)}</span><span class="mute small">${x.weight ? x.weight + '%' : ''}</span></button>`; }).join('')}</div>
      <div class="card" data-tour="editor"><div class="row" style="justify-content:space-between;align-items:flex-start"><div style="min-width:0;flex:1"><div class="mute small">${esc(q.ref)} · ${esc(q.section)}${q.weight ? ' · ' + q.weight + '% of the marks' : ''}</div><h3 style="margin-top:4px">${esc(q.text)}</h3></div>
        ${a.confidence != null && a.text ? `<span class="pill ${a.confidence >= 0.8 ? 'met' : a.confidence >= 0.5 ? 'partial' : 'gap'}" title="How fully your evidence answers it">${Math.round(a.confidence * 100)}% evidenced</span>` : ''}</div>
        ${!a.text ? `<div class="warn bad" style="margin:14px 0">No evidence in iMS OS answers this yet, so nothing was written. ${esc(q.match.fix?.label || '')}</div>` : ''}
        <textarea id="ans" aria-label="Answer to ${esc(q.ref)}" style="margin-top:14px">${esc(a.text || '')}</textarea>
        <div class="row" style="justify-content:space-between;margin-top:6px"><span class="small ${over ? 'nok' : 'mute'}" id="wc">${used}${q.limit ? ' of ' + q.limit.n : ''} ${q.limit?.kind || 'words'}</span><span class="small mute">${a.engine === 'alice' ? 'Drafted by ALICE' : a.engine === 'rules' ? 'Drafted from your evidence' : ''}${a.status === 'accepted' ? ' · Accepted by ' + esc(a.by || 'you') : ''}</span></div>
        ${q.limit ? `<div class="meter ${over ? 'over' : ''}"><span id="wm" style="width:${Math.min(100, 100 * used / q.limit.n)}%"></span></div>` : ''}
        <div id="figs">${figWarn(a.unverified)}</div>
        ${q.match.issues.filter(i => !/completed by you/.test(i)).map(i => `<div class="warn">${esc(i)}</div>`).join('')}
        ${q.match.links.some(l => !l.verified) ? `<div class="warn">Some evidence is self-declared. Verified evidence scores better with buyers.</div>` : ''}
        <div class="row" style="margin-top:16px"><button class="btn p" data-a="accept" ${!a.text || over || a.status === 'accepted' ? 'disabled' : ''}>${a.status === 'accepted' ? 'Accepted' : 'Accept answer'}</button><button class="btn" data-a="redraft">Redraft</button>
          <label class="row small"><span class="mute">Assign to</span><select data-a="assign" style="width:auto">${['Me', 'Site manager', 'HR', 'Finance', 'Quality lead'].map(o => `<option ${a.assignee === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>
        <h3 style="margin:20px 0 4px">Sources</h3><ul class="srcs">${(a.sources || []).map((id, i) => { const r = byId[id]; const libItem = (this.lib || []).find(x => 'library:' + x.id === id); return `<li><span class="n">${i + 1}</span><div><b>${esc(r?.label || (libItem ? 'Past answer: ' + libItem.question : id))}</b><div class="mute small">${esc(r?.module || 'Tender: Library')}${r?.validTo ? ' · valid to ' + E.fmtDate(r.validTo) : ''}${r?.version ? ' · version ' + esc(r.version) : ''}${r?.verified === false ? ' · self-declared' : r ? ' · verified' : libItem?.won ? ' · from a winning bid' : ''}</div></div></li>`; }).join('') || '<li class="mute">No sources</li>'}</ul></div></div>`;
  }
  tab_gaps(t) {
    const g = t.gaps || [];
    if (!g.length) return `<div class="card"><h2>No gaps</h2><p>Every requirement is backed by current evidence.</p></div>`;
    return `<p class="mute" style="margin-top:0">Every gap has an owner, a due date before the deadline and a way to close it inside iMS OS. Close it there and the bid updates.</p><div class="gaps">${g.map((x, i) => `<div class="card gapc" style="${x.status === 'closed' ? 'opacity:.6' : ''}"><span class="sev ${x.severity}">${x.severity === 'blocker' ? 'Must fix' : x.severity === 'major' ? 'Loses marks' : 'Check'}</span>
      <div><h3>${esc(x.ref)} · ${esc(x.issue)}</h3><p class="mute small" style="margin:4px 0 8px">${esc(x.requirement)}</p><b>${esc(x.fix.label)}</b>
        <div class="row small" style="margin-top:10px"><label class="row"><span class="mute">Owner</span><select data-a="owner" data-i="${i}" style="width:auto">${['Managing director', 'Quality lead', 'Finance', 'HR', 'Operations', 'Procurement', 'Sustainability lead', 'Bid manager'].map(o => `<option ${x.owner === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label><span class="mute">Due ${E.fmtDate(x.due)}</span>${!x.closable ? '<span class="nok">Cannot close before the deadline</span>' : ''}${x.fix.upsell ? `<span class="pill ind">Fix inside iMS OS</span>` : ''}</div></div>
      <div class="row" style="flex-direction:column;align-items:stretch">${x.status === 'closed' ? '<span class="pill met">Closed</span>' : `<button class="btn p" data-a="nav" data-m="${esc(x.fix.module)}">Open ${esc(x.fix.module)}</button><button class="btn" data-a="close" data-i="${i}">Mark as fixed</button>`}</div></div>`).join('')}</div>`;
  }
  tab_submit(t, rd) {
    const pre = rd.checks.filter(c => c.id !== 'signoff').every(c => c.ok);
    return `<div class="grid2"><div class="card" data-tour="checks"><h2>Ready to submit? ${rd.pct}%</h2><ul class="checks">${rd.checks.map(c => `<li><span class="${c.ok ? 'ok' : 'nok'}" style="font-weight:700">${c.ok ? '✓' : '✗'}</span><span style="flex:1">${c.label}</span><span class="mute small">${esc(c.detail || '')}</span></li>`).join('')}</ul></div>
      <div class="card"><h2>Sign off and export</h2><p class="mute">A director checks the claims against the evidence and signs off. Nothing exports without it.</p>
        ${t.signoff ? `<p class="ok"><b>Signed off by ${esc(t.signoff.by)}</b>, ${E.fmtDate(t.signoff.at)}</p>` : `<button class="btn p" data-a="signoff" ${pre ? '' : 'disabled'}>Sign off as ${esc(this.provider.user?.name || 'director')}</button>${pre ? '' : '<p class="small mute">Clear the other checks first.</p>'}`}
        <div class="row" style="margin-top:14px"><button class="btn ${t.signoff ? 'p' : ''}" data-a="export" ${rd.canExport ? '' : 'disabled'}>Preview submission pack</button>${t.status !== 'submitted' && rd.canExport ? '<button class="btn" data-a="submitted">Mark as submitted</button>' : ''}</div>
        <p class="small mute" style="margin-bottom:0">The pack records the evidence fingerprint #${esc(t.snapshot.hash.slice(0, 10))}, so you can show exactly what backed each claim on the day.</p></div></div>
      ${this.downloads(t, rd)}`;
  }
  downloads(t, rd) {
    const ex = this.s.exp?.id === t.id ? this.s.exp : null; const isTpl = /\.(docx|xlsx)$/i.test(t.pack || '');
    const DESC = { original: `The buyer's own ${/xlsx$/i.test(t.pack || '') ? 'Excel' : 'Word'} file, with every answer in its box, yes/no responses, evidence and the signed declaration. Upload this one if the portal asks for the completed template.`, docx: 'Every answer in the buyer\'s numbering and order, with the evidence list and declaration. Edit it in Word if the buyer asks for changes.', pdf: 'The same response as a PDF, for portals that ask for PDF uploads.' };
    const ICON = { original: isTpl && /xlsx$/i.test(t.pack) ? 'XLS' : 'DOC', docx: 'DOC', pdf: 'PDF' };
    const LABEL = { original: 'Completed buyer template', docx: 'Word response document', pdf: 'PDF' };
    if (!rd.canExport) return `<div class="card" style="margin-top:20px" data-tour="downloads"><h2>Files for the tender portal</h2><p class="mute" style="margin:0">Unlocks when every check is green and a director has signed off. You'll get ${isTpl ? 'the buyer\'s own template filled in, ' : ''}a Word document and a PDF, ready to upload.</p></div>`;
    if (!ex) return `<div class="card" style="margin-top:20px" data-tour="downloads"><h2>Files for the tender portal</h2><p class="mute">${isTpl ? `Your answers go into the buyer's own file (${esc(t.pack)}), in the same template and order, plus` : 'You get'} a Word response document and a PDF. Source numbers are removed: they are for your reviewers, not the buyer.</p><button class="btn p" data-a="prepare">Create submission files</button></div>`;
    const r = ex.report || {};
    return `<div class="card" style="margin-top:20px" data-tour="downloads"><h2>Files for the tender portal</h2>
      ${r.placed ? `<p class="${r.missing?.length || r.added?.length ? 'nok' : 'ok'}" style="margin-top:0"><b>${r.missing?.length || r.added?.length ? `${r.placed.length} answers placed in the buyer's template.` : `All ${r.placed.length} answers placed in the buyer's template.`}</b>${r.added?.length ? ` ${r.added.join(', ')} had no answer box, so the answer was added under the question.` : ''}${r.missing?.length ? ` ${r.missing.join(', ')} could not be found in the template: check before uploading.` : ''}</p>` : ''}
      <ul class="dl">${ex.files.map((f, i) => `<li><span class="ft ${f.kind}">${ICON[f.kind]}</span><div style="flex:1;min-width:0"><b>${LABEL[f.kind]}</b><div class="small" style="word-break:break-all">${esc(f.filename)}</div><div class="mute small">${DESC[f.kind]}</div></div><button class="btn ${i === 0 ? 'p' : ''}" data-a="dl" data-i="${i}">Download</button></li>`).join('')}</ul>
      <p class="mute small" style="margin-bottom:0">Check the portal's file rules (format and size) before uploading. Pricing is uploaded separately.</p></div>`;
  }
  tab_learn(t) {
    if (!['submitted', 'won', 'lost'].includes(t.status)) return `<div class="card"><h2>Log the result after you submit</h2><p class="mute">Win or lose, the result and buyer feedback make your next bid stronger. Winning answers go to the top of your library.</p></div>`;
    if (t.outcome) return `<div class="card"><h2>${t.status === 'won' ? 'Won' : 'Lost'}${t.status === 'won' && t.value ? ', ' + E.fmtMoney(t.value) : ''}</h2><p>${t.outcome.added} answers added to your library${t.status === 'won' ? ' and ranked first for future bids' : ''}. Your results on the Tender home page are updated.</p><button class="btn" data-a="home">Back to all tenders</button></div>`;
    return `<form class="card" data-f="outcome" style="max-width:620px"><h2>How did it go?</h2><div class="row" style="margin-bottom:14px"><label class="row"><input type="radio" name="res" value="won" checked> Won</label><label class="row"><input type="radio" name="res" value="lost"> Lost</label></div>
      <div class="field"><label for="o-val">Contract value</label><input id="o-val" type="number" value="${esc(t.value || '')}"></div>
      <div class="field"><label for="o-fb">Buyer feedback</label><textarea id="o-fb" style="min-height:90px" placeholder="Paste the evaluator's comments. Scores per question improve future drafts."></textarea></div>
      <button class="btn p" data-a="outcome">Save result</button></form>`;
  }

  // ---------- events ----------
  bind() {
    const R = this.shadowRoot;
    R.querySelectorAll('[data-a]').forEach(el => {
      const a = el.dataset.a;
      if (['assign', 'owner'].includes(a)) return el.addEventListener('change', () => this.act(a, el));
      if (a === 'closebg') return el.addEventListener('click', e => { if (e.target === el) this.go({ startOpen: false }); });
      el.addEventListener('click', e => { if (el.tagName === 'A') return; e.preventDefault(); this.act(a, el); });
    });
    const ta = R.getElementById('ans');
    if (ta) ta.addEventListener('input', () => { const t = this.t, q = t.matrix.find(x => x.ref === this.s.ref); const a = t.answers[q.ref] = t.answers[q.ref] || {}; a.text = ta.value; a.status = 'draft'; a.edited = true; if (t.signoff) { t.signoff = null; this.s.exp = null; this.toast('Answer changed, so the sign-off was cleared. Sign off again before exporting'); }
      a.unverified = E.verifyFigures(a.text, [...(a.sources || []).map(id => this.snap.records.find(r => r.id === id)?.statement || ''), JSON.stringify(this.snap.facts)]);
      const n = E.countWords(a.text); const wc = R.getElementById('wc'); if (wc) { wc.textContent = `${n}${q.limit ? ' of ' + q.limit.n : ''} ${q.limit?.kind || 'words'}`; wc.className = 'small ' + (q.limit && n > q.limit.n ? 'nok' : 'mute'); }
      const fg = R.getElementById('figs'); if (fg) fg.innerHTML = figWarn(a.unverified); const ab = R.querySelector('[data-a=accept]'); if (ab) { ab.disabled = !a.text || (q.limit && n > q.limit.n); ab.textContent = 'Accept answer'; }
      const wm = R.getElementById('wm'); if (wm) wm.style.width = Math.min(100, 100 * n / q.limit.n) + '%'; clearTimeout(this._sv); this._sv = setTimeout(() => this.save(), 800); });
    const drop = R.querySelector('.drop'), file = R.getElementById('f-file');
    if (drop) { ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('on'); })); drop.addEventListener('dragleave', () => drop.classList.remove('on'));
      drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('on'); const f = e.dataTransfer.files[0]; if (f) this.setFile(f); }); }
    if (file) file.addEventListener('change', () => file.files[0] && this.setFile(file.files[0]));
    R.querySelector('form.sheet')?.addEventListener('submit', e => { e.preventDefault(); this.act('go'); });
    if (this.s.startOpen) R.getElementById('f-what')?.focus();
    R.addEventListener('keydown', e => { if (e.key === 'Escape' && this.s.startOpen) this.go({ startOpen: false }); if (e.key === 'Escape' && this.s.modal) this.go({ modal: '' }); });
  }
  readForm() { const R = this.shadowRoot; const f = this.s.form = this.s.form || {}; ['what', 'who', 'when'].forEach(k => { const el = R.getElementById('f-' + k); if (el) f[k] = el.value.trim(); }); return f; }
  setFile(file) { const f = this.readForm(); f.file = file; f.fileName = file.name; f.packText = null; f.packBytes = null; this.render(); }
  async act(a, el) {
    const t = this.t;
    switch (a) {
      case 'retry': return this.load();
      case 'home': return this.go({ view: 'home', tenderId: null });
      case 'start': return this.go({ startOpen: true, form: this.s.form || {}, formErr: {} });
      case 'cancel': return this.go({ startOpen: false });
      case 'pick': this.readForm(); return this.shadowRoot.getElementById('f-file').click();
      case 'sample': { const f = this.readForm(); const sm = this.provider.sample; f.fileName = sm.name;
        if (sm.bytes) { const r = await this.provider.readPackBytes(sm.name, sm.bytes()); f.packText = r.text; f.packBytes = r.bytes; } else f.packText = sm.text;
        const m = E.readMeta(f.packText);
        f.what = f.what || 'Planned and reactive maintenance of mechanical plant, 14 sites'; f.who = f.who || 'West Midlands Combined Authority'; f.when = f.when || (m.deadline ? m.deadline.slice(0, 16) : ''); return this.render(); }
      case 'go': return this.startTender();
      case 'open': return this.go({ view: 'tender', tenderId: el.dataset.id, tab: 'overview' });
      case 'tab': return this.go({ tab: el.dataset.k });
      case 'filter': return this.go({ filter: el.dataset.k });
      case 'q': return this.go({ ref: el.dataset.k });
      case 'guide': { const k = this.s.view === 'tender' ? 'workspace' : 'home'; this.provider.resetSeen?.('tour.' + k); return this.tour(k); }
      case 'nav': { const m = el.dataset.m; this.emit('navigate', { module: m, path: MODULE_PATHS[m] || '/' }); return this.toast(`Opens ${m} in iMS OS`); }
      case 'import': { const q = this.legacy.find(x => String(x.id ?? x.uuid) === el.dataset.id); const L = E.fromLegacyQuestionnaire(q); const id = 'tdr-' + Date.now();
        const matrix = E.matchAll(L.matrix, this.snap, { deadline: L.deadline, now: this.now() }); const nt = this.newTender({ id, title: L.title, buyer: L.buyer, deadline: L.deadline || new Date(this.now().getTime() + 14 * 864e5).toISOString(), matrix, answers: L.answers, meta: {} });
        nt.importedFrom = L.legacyId; nt.reference = L.reference;
        for (const w of [...L.warnings, ...E.companyMismatch(L.answers, this.snap.facts)]) nt.gaps.unshift({ ref: w.ref, requirement: 'Copied from the classic Tender Hub', mandatory: false, severity: 'blocker', issue: w.issue, fix: { kind: 'data', label: 'Correct the answer before it is accepted', module: 'Tender', owner: 'Bid manager', days: 1 }, owner: 'Bid manager', due: new Date(Math.min(new Date(nt.deadline) - 864e5, this.now().getTime() + 864e5)).toISOString(), closable: true, status: 'open' });
        for (const w of [...L.warnings, ...E.companyMismatch(L.answers, this.snap.facts)]) if (nt.answers[w.ref]) nt.answers[w.ref] = { ...nt.answers[w.ref], status: 'draft' }; this.tenders.unshift(nt); await this.provider.saveTender(nt); this.toast('Copied. The classic version is unchanged'); return this.go({ view: 'tender', tenderId: id, tab: 'overview' }); }
      case 'accept': { this.mark(t); const a2 = t.answers[this.s.ref]; a2.status = 'accepted'; a2.by = this.provider.user?.name; await this.audit('answer_accepted', { ref: this.s.ref }); await this.save(); this.toast('Answer accepted'); return this.render(); }
      case 'acceptall': { this.mark(t); let n = 0; t.matrix.forEach(m => { const x = t.answers[m.ref]; if (x?.status === 'draft' && x.confidence >= 0.8 && !(x.unverified || []).length) { x.status = 'accepted'; x.by = this.provider.user?.name; n++; } }); await this.audit('answers_accepted', { count: n }); await this.save(); this.toast(`${n} answers accepted`); return this.render(); }
      case 'redraft': { const q = t.matrix.find(x => x.ref === this.s.ref); t.answers[q.ref] = await this.draft(q, t); await this.save(); this.toast('Redrafted from your latest evidence'); return this.render(); }
      case 'assign': { t.answers[this.s.ref] = { ...(t.answers[this.s.ref] || {}), assignee: el.value }; await this.save(); return this.toast(el.value === 'Me' ? 'Assigned to you' : `Assigned to ${el.value}. They see only this question, with the deadline`); }
      case 'owner': { t.gaps[+el.dataset.i].owner = el.value; await this.save(); return this.toast(`${el.value} owns this gap`); }
      case 'close': { this.mark(t); const g = t.gaps[+el.dataset.i]; const who = this.provider.user?.name || 'you';
        await this.provider.simulateFix?.(g); this.snap = await this.provider.loadSnapshot();   // live: re-reads the evidence the user just fixed
        const dates = { deadline: t.deadline, contractStart: t.contractStart, now: this.now() }; const m = t.matrix.find(x => x.ref === g.ref);
        const m2 = E.matchRequirement(m, this.snap, dates);
        if (m2.status === 'gap' || (g.severity === 'minor' && m2.issues.length)) { m.match = m2; await this.save(); this.toast(`Still missing: ${m2.issues[0] || 'evidence'}. Fix it in ${g.fix.module}, then try again`); return this.render(); }
        t.matrix.forEach(x => { if (x.type !== 'price') x.match = E.matchRequirement(x, this.snap, dates); });
        for (const x of t.gaps) { const mm = t.matrix.find(y => y.ref === x.ref); if (x.status !== 'closed' && mm.match.status !== 'gap' && !(x.severity === 'minor' && mm.match.issues.length)) { x.status = 'closed'; x.closedBy = who; if (mm.type === 'scored' && !t.answers[mm.ref]?.text) t.answers[mm.ref] = await this.draft(mm, t); } }
        t.snapshot = { at: this.now().toISOString(), hash: E.snapshotHash(this.snap), records: this.snap.records.length };
        t.bid = E.bidNoBid({ matrix: t.matrix, meta: t.meta, facts: this.snap.facts, score: this.score(), now: this.now() });
        await this.audit('gap_closed', { ref: g.ref, snapshot: t.snapshot.hash }); await this.save(); this.toast('Fixed. Evidence re-read, requirement and bid score updated'); return this.render(); }
      case 'signoff': this.mark(t); t.signoff = { by: this.provider.user?.name || 'Director', position: this.provider.user?.role || 'Director', at: this.now().toISOString() }; await this.audit('signed_off'); await this.save(); this.toast('Signed off'); return this.render();
      case 'export': await this.audit('exported'); return this.go({ modal: this.packModal(t) });
      case 'closemodal': return this.go({ modal: '' });
      case 'prepare': { el.disabled = true; el.textContent = 'Creating files…';
        try { const out = await this.provider.exportTender(t, this.snap); this.s.exp = { id: t.id, ...out }; await this.audit('files_created', { files: out.files.map(f => f.filename) }); await this.save(); this.toast('Files ready to download'); }
        catch (e) { this.toast(e.code === 'not_ready' ? 'Not ready yet: ' + e.message.replace(/^Not ready to export: /, '') : 'Could not create the files. Try again'); }
        return this.render(); }
      case 'dl': { const f = this.s.exp.files[+el.dataset.i]; const ok = await this.provider.saveFile(f.filename, f.bytes || f.url, f.mime); await this.audit('downloaded', { file: f.filename }); return ok && this.toast('Downloaded ' + f.filename); }
      case 'submitted': t.status = 'submitted'; t.submittedAt = this.now().toISOString(); await this.audit('submitted'); await this.save(); this.toast('Marked as submitted. Log the result when you hear back'); return this.go({ tab: 'learn' });
      case 'outcome': { const R = this.shadowRoot; const res = R.querySelector('input[name=res]:checked').value; t.status = res; t.value = +R.getElementById('o-val').value || t.value;
        this.lib = E.recordOutcome(this.lib, t, { result: res, at: this.now().toISOString(), feedback: R.getElementById('o-fb').value }); await this.provider.saveLibrary(this.lib);
        t.outcome = { result: res, added: t.matrix.filter(m => m.type === 'scored' && t.answers[m.ref]?.text).length }; await this.audit('outcome', { result: res }); await this.save(); this.toast('Result saved. Your library learned from this bid'); return this.render(); }
    }
    if (el?.dataset?.a === 'closemodal') this.go({ modal: '' });
  }
  // Show what an action changed: remember the numbers before it, and after the re-render highlight the ones that moved
  mark(t) { this._before = { ready: E.readiness(t).pct, bid: t.bid.score, gaps: (t.gaps || []).filter(g => g.status !== 'closed').length }; }
  flash() {
    const t = this.t; if (!t || !this._before) return; const b = this._before; this._before = null;
    const now = { ready: E.readiness(t).pct, bid: t.bid.score, gaps: (t.gaps || []).filter(g => g.status !== 'closed').length };
    const good = { ready: 'up', bid: 'up', gaps: 'down' };
    for (const k of Object.keys(now)) { if (now[k] === b[k]) continue; const el = this.shadowRoot.querySelector(`[data-metric="${k}"]`); if (!el) continue;
      const diff = now[k] - b[k]; const ok = (good[k] === 'up') === (diff > 0);
      el.classList.add('chg', ok ? 'up' : 'down'); const chip = document.createElement('span'); chip.className = 'dchip ' + (ok ? 'up' : 'down'); chip.textContent = `${diff > 0 ? '+' : ''}${diff}${k === 'gaps' ? '' : k === 'ready' ? '%' : ''}`; el.after(chip);
      setTimeout(() => { el.classList.remove('chg', 'up', 'down'); chip.remove(); }, 5000); }
  }
  score() { const r = this.snap.records.find(x => x.source === 'score'); const m = r?.label.match(/(\d{3}) \(band ([A-E])\)/); return m ? { score: +m[1], band: m[2] } : null; }
  newTender({ id, title, buyer, deadline, clarification, contractStart, value, matrix, answers, meta, pack, reference }) {
    const m2 = { ...meta, deadline }; const bid = E.bidNoBid({ matrix, meta: m2, facts: this.snap.facts, score: this.score(), now: this.now() });
    return { id, title, buyer, reference: reference || null, deadline, clarification, contractStart, value, status: 'drafting', createdAt: this.now().toISOString(), pack, meta: m2, matrix, answers, bid,
      gaps: E.gapsFrom(matrix, deadline, this.now()), snapshot: { at: this.snap.takenAt, hash: E.snapshotHash(this.snap), records: this.snap.records.length }, audit: [] };
  }
  async draft(q, t, fixed = false) {
    const req = q; const match = q.match; const p = this.provider;
    const payload = E.aliceRequest('draft', { req, match, snap: this.snap, library: this.lib, tender: t });
    const out = await p.alice?.('draft', payload);
    if (out) { const g = E.guardAliceAnswer(out, req, payload.context, this.snap.facts); if (g.ok) return { ...g, status: 'draft' }; }
    const d = E.draftAnswer(req, match, this.snap, this.lib); return { ...d, status: d.text ? 'draft' : 'empty' };
  }
  async startTender() {
    const f = this.readForm(); const e = {};
    if (!f.what) e.what = 'Say what the contract is for.'; if (!f.who) e.who = 'Add the buyer.';
    if (!f.when) e.when = 'Add the deadline.'; else if (new Date(f.when) < this.now()) e.when = 'The deadline has passed. Check the date.';
    if (!f.packText && !f.file) e.file = 'Add the tender pack.';
    if (Object.keys(e).length) { this.s.formErr = e; return this.render(); }
    let text = f.packText, bytes = f.packBytes;
    if (!text && f.file) { try { const r = await this.provider.readPackFile(f.file); text = r?.text; bytes = r?.bytes; } catch { text = null; } if (!text) { this.s.formErr = { file: this.provider.sample ? 'The demo reads Word, Excel and text files. PDF packs are read on the server in the live system.' : 'We could not read that file. Try a Word or PDF version.' }; return this.render(); } }
    const deadline = new Date(f.when).toISOString();
    this.s.startOpen = false; this.go({ view: 'reading', readStep: 0, readInfo: { name: f.fileName } });
    const tick = (step, info) => new Promise(r => setTimeout(() => { this.s.readStep = step; Object.assign(this.s.readInfo, info); this.render(); r(); }, this.hasAttribute('fast') ? 0 : +(this.getAttribute('read-ms') || 750)));
    const reqs = E.readPack(text); const meta = E.readMeta(text);
    await tick(1, { reqs: reqs.length, pf: reqs.filter(r => r.type === 'pass_fail').length, sc: reqs.filter(r => r.type === 'scored').length });
    const dates = { deadline, contractStart: meta.contractStart, now: this.now() }; const matrix = E.matchAll(reqs, this.snap, dates);
    await tick(2, { recs: this.snap.records.length, mods: new Set(this.snap.records.map(r => r.module)).size });
    const id = 'tdr-' + Date.now(); const t0 = { id, buyer: f.who, title: f.what, deadline, contractStart: meta.contractStart };
    const answers = {}; for (const q of matrix.filter(m => m.type === 'scored')) answers[q.ref] = await this.draft(q, t0);
    await tick(3, { drafted: Object.values(answers).filter(a => a.text).length });
    const t = this.newTender({ id, title: f.what, buyer: f.who, deadline, clarification: meta.clarification, contractStart: meta.contractStart, value: meta.value, matrix, answers, meta, pack: f.fileName, reference: meta.reference });
    if (bytes) this.provider.keepPack?.(id, f.fileName, bytes);
    await tick(4, {}); this.tenders.unshift(t); this.s.tenderId = id; await this.audit('created', { pack: f.fileName, snapshot: t.snapshot.hash }); await this.save(); this.s.form = {};
    await tick(5, {}); this.go({ view: 'tender', tab: 'overview' });
  }
  packModal(t) {
    const byId = Object.fromEntries(this.snap.records.map(r => [r.id, r]));
    return `<div class="modal"><div class="sheet" role="dialog" aria-modal="true" aria-label="Submission pack" style="width:min(820px,100%)"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Submission pack</h2><button class="btn" data-a="closemodal">Close</button></div>
      <p class="mute small">Exports as Word or PDF, or into the buyer's own template. Evidence fingerprint #${esc(t.snapshot.hash.slice(0, 16))}.</p><div class="pack"><h4>${esc(t.title)} · ${esc(t.buyer)}</h4>
      ${t.matrix.filter(m => m.type === 'pass_fail').map(m => `<p><b>${esc(m.ref)}</b> ${esc(m.text)} <b>${m.match.status === 'gap' ? 'Not met' : 'Yes'}</b>${m.match.links[0] ? ` — ${esc(m.match.links[0].label)}` : ''}</p>`).join('')}
      ${t.matrix.filter(m => m.type === 'scored').map(m => `<h4>${esc(m.ref)} ${esc(m.text)}</h4><p>${esc(t.answers[m.ref]?.text || '')}</p>`).join('')}
      <h4>Evidence attached</h4><ul>${[...new Set(Object.values(t.answers).flatMap(a => a.sources || []))].map(id => byId[id]).filter(Boolean).map(r => `<li>${esc(r.label)}${r.validTo ? ', valid to ' + E.fmtDate(r.validTo) : ''}</li>`).join('')}</ul></div></div></div>`;
  }

  // ---------- first-run guide ----------
  maybeTour(k) { if (this.tours[k] && !this.provider.isSeen?.('tour.' + k) && !this.hasAttribute('no-tour')) setTimeout(() => this.tour(k), 350); }
  tour(k, i = 0) {
    const steps = this.tours[k]; if (!steps) return; const R = this.shadowRoot; R.querySelector('.tour')?.remove();
    if (i >= steps.length) { this.provider.markSeen?.('tour.' + k); return; }
    const st = steps[i]; if (st.tab && this.s.tab !== st.tab) { this.s.tab = st.tab; this.render(); }
    const target = st.el ? R.querySelector(`[data-tour="${st.el}"]`) : null; target?.scrollIntoView?.({ block: 'center' });
    const box = target?.getBoundingClientRect(); const ov = document.createElement('div'); ov.className = 'tour';
    const pad = 8; const W = innerWidth, H = innerHeight;
    const hole = box ? `top:${box.top - pad}px;left:${box.left - pad}px;width:${box.width + pad * 2}px;height:${box.height + pad * 2}px` : `top:${H / 2}px;left:${W / 2}px;width:0;height:0`;
    let top = box ? (box.bottom + 16 + 220 < H ? box.bottom + 16 : Math.max(16, box.top - 236)) : H / 2 - 110; let left = box ? Math.min(Math.max(16, box.left), W - Math.min(340, W - 32) - 16) : (W - Math.min(340, W - 32)) / 2;
    ov.innerHTML = `<div class="hole" style="${hole}"></div><div class="tip" role="dialog" aria-modal="true" aria-labelledby="tt" style="top:${top}px;left:${left}px"><div class="mute small">Step ${i + 1} of ${steps.length}</div><h3 id="tt" style="margin-top:2px">${st.title}</h3><p>${st.text}</p>
      <div class="row" style="justify-content:space-between"><div class="dots">${steps.map((_, j) => `<span class="${j === i ? 'on' : ''}"></span>`).join('')}</div><div class="row"><button class="btn ghost small" data-t="skip">${i === steps.length - 1 ? '' : 'Skip'}</button>${i ? '<button class="btn small" data-t="back">Back</button>' : ''}<button class="btn p small" data-t="next">${i === steps.length - 1 ? (st.done || 'Got it') : 'Next'}</button></div></div></div>`;
    R.append(ov); const tip = ov.querySelector('.tip'); tip.querySelector('[data-t=next]').focus();
    tip.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; const a = b.dataset.t; if (a === 'skip') { ov.remove(); this.provider.markSeen?.('tour.' + k); } else this.tour(k, a === 'next' ? i + 1 : i - 1); });
    tip.addEventListener('keydown', e => { if (e.key === 'Escape') { ov.remove(); this.provider.markSeen?.('tour.' + k); } if (e.key === 'ArrowRight') this.tour(k, i + 1); if (e.key === 'ArrowLeft' && i) this.tour(k, i - 1); });
  }
}

// The step-by-step guide shown the first time a user opens Tender, and again from the ? button.
export const TOURS = {
  home: [
    { title: 'Welcome to Tender', text: 'Tender turns the evidence you already keep in iMS OS into bids. You don\'t retype anything: certificates, policies, training, audits and more flow straight into your answers.' },
    { el: 'start', title: 'Start here', text: 'Tell us what the tender is for, who the buyer is and the deadline, then upload the pack. That\'s all you do.' },
    { el: 'attention', title: 'Fix these before you bid', text: 'Anything expired or overdue is listed here, checked against the deadline and the contract start. Buyers mark these down.' },
    { el: 'results', title: 'Your results', text: 'Every bid you submit and win shows here, with the value won and the hours saved.', done: 'Start using Tender' },
  ],
  workspace: [
    { el: 'bid', tab: 'overview', title: 'Should you bid?', text: 'A score and plain reasons: how much of the marks your evidence covers, what fails, how much time is left and whether the contract fits your size.' },
    { el: 'journey', title: 'Your seven steps', text: 'Read, match, draft, fix gaps, review, submit, learn. The bar shows where you are. iMS OS has done the first three already.' },
    { el: 'tab-matrix', title: 'Every requirement', text: 'Each requirement from the pack, whether you meet it, and the record in iMS OS that proves it.' },
    { el: 'tab-answers', title: 'Answers, already drafted', text: 'Every answer is written to the word limit from your evidence. Numbers in brackets show the source of each claim. Check, edit and accept.' },
    { el: 'tab-gaps', title: 'Gaps become tasks', text: 'Anything missing gets an owner, a date before the deadline and a button that opens the place to fix it.' },
    { el: 'tab-submit', title: 'Submit with confidence', text: 'When every check is green, a director signs off and you export the pack in the buyer\'s format.', done: 'Got it' },
  ],
};

if (!customElements.get('ims-tender')) customElements.define('ims-tender', IMSTender);
export { IMSTender };
