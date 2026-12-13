// iMS OS learn components. Framework-free custom elements; works inside React, Vue or plain HTML.
// Usage:
//   import { IMSLearn } from './ims-learn.js';
//   IMSLearn.configure({ baseUrl: '/learn', isSeen, markSeen, askAlice });
//   <ims-metric term="Escalated risks" label="Escalated" value="3"></ims-metric>
//   <ims-module-guide module="risks"></ims-module-guide>      (shows on first visit, "?" reopens)
//   <ims-help-centre></ims-help-centre>                       (IMSLearn.openHelp() or the ? key)
//   IMSLearn.showMe([{ target: 'documents.addCertificate', text: 'Click Add certificate.' }])  // needs data-learn="..." on the element

const CSS = `*{box-sizing:border-box}:host{--ink:#0e1540;--mute:#5b6290;--line:#dde2f2;--panel:#fff;--ind:#4f39f6;--indS:#efedff;--navy:#0a2368;font-family:Figtree,system-ui,sans-serif;color:var(--ink)}
@media (prefers-color-scheme:dark){:host{--ink:#eef0ff;--mute:#a3a6d6;--line:#232858;--panel:#11153a;--indS:#1e1f55}}
button{font:inherit;cursor:pointer}button:focus-visible,input:focus-visible{outline:3px solid color-mix(in srgb,var(--ind) 50%,transparent);outline-offset:2px}
.btn{border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:10px;padding:7px 12px;font-weight:600;font-size:13.5px;min-height:36px}
.btn.p{background:var(--ind);border-color:var(--ind);color:#fff}`;
const cfg = {
  baseUrl: '/learn',
  isSeen: id => { try { return localStorage.getItem('ims-learn-seen-' + id) === '1'; } catch { return false; } },   // replace with GET /learn/progress
  markSeen: id => { try { localStorage.setItem('ims-learn-seen-' + id, '1'); } catch {} },                       // replace with POST /learn/progress
  askAlice: q => console.info('Ask ALICE:', q),
  data: {}   // optional: preloaded {modules:{id:json}, glossary:[...], index:[...]}
};
const cache = {};
async function load(path) {
  await null;   // let IMSLearn.configure() run first when elements upgrade on load
  if (cfg.data[path]) return cfg.data[path];
  if (!cache[path]) cache[path] = fetch(`${cfg.baseUrl}/${path}`).then(r => { if (!r.ok) throw new Error(path); return r.json(); });
  return cache[path];
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- <ims-metric> ---------- */
class IMSMetric extends HTMLElement {
  async connectedCallback() {
    const r = this.attachShadow({ mode: 'open' });
    const term = this.getAttribute('term') || this.getAttribute('label');
    let def = this.getAttribute('definition');
    if (!def) { try { const g = await load('glossary.json'); def = (g.find(x => x.term === term) || {}).definition; } catch {} }
    r.innerHTML = `<style>${CSS}.w{position:relative;display:inline-block}.l{border-bottom:1.5px dotted color-mix(in srgb,var(--ind) 60%,transparent);cursor:help;font-size:13px;color:var(--mute)}
      .v{display:block;font:600 26px Poppins,system-ui,sans-serif;color:var(--ink)}.t{position:absolute;z-index:50;left:0;bottom:calc(100% + 8px);width:min(260px,calc(100vw - 32px));background:var(--navy);color:#fff;border-radius:12px;padding:11px 13px;font-size:13px;line-height:1.45;display:none;pointer-events:none}
      .t b{display:block;margin-bottom:2px}.l:hover+.t,.l:focus+.t{display:block}</style>
      <span class="w"><span class="l" tabindex="0">${esc(this.getAttribute('label'))}</span><span class="t" role="tooltip"><b>${esc(term)}</b>${esc(def || 'From this module\'s live records.')}</span></span><span class="v">${esc(this.getAttribute('value'))}</span>`;
  }
}

/* ---------- <ims-module-guide> ---------- */
class IMSModuleGuide extends HTMLElement {
  async connectedCallback() {
    this.r = this.attachShadow({ mode: 'open' }); this.i = 0;
    this.m = await load(`modules/${this.getAttribute('module')}.json`);
    this.open = !cfg.isSeen(this.m.id) || this.hasAttribute('open');
    this.render();
  }
  render() {
    const m = this.m, s = m.guideSteps[this.i], n = m.guideSteps.length;
    const body = s.body ? `<p>${esc(s.body)}</p>` : s.clauses ? (s.clauses.length ? `<p>Evidence here counts towards:</p><div class="c">${s.clauses.map(c => `<span>ISO ${esc(c)}</span>`).join('')}</div>` : '<p>This module supports the others rather than a clause.</p>') : `<p>${esc(m.howTo[0])}</p><button class="btn p" data-a="start">${esc(s.action.label)}</button> <button class="btn" data-a="show">Show me how</button>`;
    this.r.innerHTML = `<style>${CSS}.q{width:38px;height:38px;border-radius:50%;border:1px solid var(--line);background:var(--panel);color:var(--ind);font-weight:700}
      .card{position:absolute;right:0;top:46px;width:min(380px,90vw);background:var(--panel);border:1px solid color-mix(in srgb,var(--ind) 35%,var(--line));border-radius:18px;box-shadow:0 30px 70px -24px rgba(10,15,46,.55);overflow:hidden;z-index:40}
      .h{background:linear-gradient(135deg,#0f3cb0,#4f39f6);color:#fff;padding:14px 16px;display:flex;justify-content:space-between;gap:8px}.h small{opacity:.85;font-weight:600;font-size:12.5px}.h b{display:block;font:600 18px Poppins,system-ui,sans-serif}
      .h button{background:rgba(255,255,255,.16);border:0;color:#fff;width:30px;height:30px;border-radius:8px}.b{padding:14px 16px;min-height:150px;font-size:14.5px}.dots{display:flex;gap:4px;margin-bottom:10px}.dots i{flex:1;height:4px;border-radius:2px;background:var(--line)}.dots i.on{background:var(--ind)}
      .c{display:flex;gap:6px;flex-wrap:wrap}.c span{background:var(--indS);color:var(--ind);border-radius:999px;padding:2px 9px;font-size:12.5px;font-weight:600}
      .f{display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-top:1px solid var(--line);font-size:12.5px;color:var(--mute)}.wrap{position:relative;display:inline-block}</style>
      <span class="wrap"><button class="q" data-a="toggle" aria-label="Guide for ${esc(m.title)}">?</button>${this.open ? `<div class="card" role="dialog" aria-label="${esc(m.title)} guide">
      <div class="h"><div><small>${esc(m.title)} · ${this.i + 1} of ${n}</small><b>${esc(s.h)}</b></div><button data-a="close" aria-label="Close">✕</button></div>
      <div class="b"><div class="dots">${m.guideSteps.map((_, k) => `<i class="${k <= this.i ? 'on' : ''}"></i>`).join('')}</div>${body}</div>
      <div class="f"><button class="btn" data-a="back" ${this.i ? '' : 'disabled'}>Back</button><span>Video: about 1 min</span><button class="btn p" data-a="next">${this.i < n - 1 ? 'Next' : 'Done'}</button></div></div>` : ''}</span>`;
    this.r.querySelectorAll('[data-a]').forEach(b => b.onclick = () => this.act(b.dataset.a));
  }
  act(a) {
    if (a === 'toggle') { this.open = !this.open; this.i = 0; }
    if (a === 'close' || (a === 'next' && this.i === this.m.guideSteps.length - 1)) { this.open = false; cfg.markSeen(this.m.id); }
    else if (a === 'next') this.i++;
    if (a === 'back') this.i = Math.max(0, this.i - 1);
    if (a === 'start') this.dispatchEvent(new CustomEvent('ims-start', { detail: this.m.start, bubbles: true, composed: true }));
    if (a === 'show') IMSLearn.showMe([{ target: this.m.start.target, text: this.m.howTo[0] }]);
    this.render();
  }
}

/* ---------- <ims-help-centre> ---------- */
class IMSHelpCentre extends HTMLElement {
  async connectedCallback() {
    this.r = this.attachShadow({ mode: 'open' }); this.q = ''; this.isOpen = false;
    try { this.idx = await load('index.json'); } catch { this.idx = []; }
    document.addEventListener('keydown', e => { if (e.key === '?' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) { e.preventDefault(); this.toggle(true); } if (e.key === 'Escape') this.toggle(false); });
    this.render();
  }
  toggle(v) { this.isOpen = v; this.render(); if (v) setTimeout(() => this.r.querySelector('input')?.focus(), 50); }
  render() {
    const q = this.q.toLowerCase(), ctx = this.getAttribute('context');
    const hits = this.idx.filter(x => !q || (x.title + ' ' + x.summary).toLowerCase().includes(q)).slice(0, q ? 20 : 8);
    const here = ctx && this.idx.find(x => x.id === ctx);
    this.r.innerHTML = `<style>${CSS}.s{position:fixed;inset:0;background:rgba(10,15,46,.25);opacity:${this.isOpen ? 1 : 0};pointer-events:${this.isOpen ? 'auto' : 'none'};transition:opacity .3s;z-index:90}
      .p{position:fixed;top:0;right:0;bottom:0;width:min(420px,100%);background:var(--panel);border-left:1px solid var(--line);z-index:91;display:flex;flex-direction:column;transform:translateX(${this.isOpen ? 0 : 105}%);transition:transform .35s cubic-bezier(.2,.9,.2,1)}
      .hd{padding:16px;border-bottom:1px solid var(--line)}.hd h2{margin:0;font:600 20px Poppins,system-ui,sans-serif;display:flex;justify-content:space-between}
      input{width:100%;margin-top:10px;font:16px Figtree,system-ui,sans-serif;padding:10px 12px;border:1.5px solid var(--line);border-radius:12px;background:var(--panel);color:var(--ink)}
      .bd{flex:1;overflow:auto;padding:8px 16px}.sec{font-weight:700;font-size:12.5px;color:var(--mute);margin:14px 0 6px}
      a{display:block;padding:9px 8px;border-radius:10px;color:var(--ink);text-decoration:none;font-size:14px}a:hover{background:var(--indS)}a small{display:block;color:var(--mute);font-size:12.5px}
      .ft{padding:12px 16px;border-top:1px solid var(--line);font-size:13px;color:var(--mute)}</style>
      <div class="s" part="scrim"></div><aside class="p" aria-label="Help" ${this.isOpen ? '' : 'inert'}>
      <div class="hd"><h2>Help <button class="btn" data-x>Close</button></h2><input placeholder="Search guides and terms" value="${esc(this.q)}" aria-label="Search help"></div>
      <div class="bd">${here && !q ? `<div class="sec">On this page</div><a href="#" data-guide="${esc(here.id)}">${esc(here.title)}<small>Open the guide</small></a>` : ''}
      <div class="sec">${q ? hits.length + ' results' : 'Popular'}</div>${hits.map(h => `<a href="${h.kind === 'guide' ? esc(h.route) : '#'}" ${h.kind === 'guide' ? `data-guide="${esc(h.id)}"` : ''}>${esc(h.title)}<small>${esc(h.summary).slice(0, 100)}</small></a>`).join('')}
      ${q && !hits.length ? `<a href="#" data-ask>Ask ALICE: "${esc(this.q)}"<small>She answers from your live records</small></a>` : ''}</div>
      <div class="ft">Still stuck? Email a person: hello@imssystems.tech</div></aside>`;
    const i = this.r.querySelector('input'); i.oninput = e => { this.q = e.target.value; this.render(); const n = this.r.querySelector('input'); n.focus(); n.setSelectionRange(this.q.length, this.q.length); };
    this.r.querySelector('[data-x]').onclick = () => this.toggle(false); this.r.querySelector('.s').onclick = () => this.toggle(false);
    this.r.querySelector('[data-ask]')?.addEventListener('click', e => { e.preventDefault(); cfg.askAlice(this.q); });
    this.r.querySelectorAll('[data-guide]').forEach(a => a.addEventListener('click', () => this.dispatchEvent(new CustomEvent('ims-open-guide', { detail: a.dataset.guide, bubbles: true, composed: true }))));
  }
}

/* ---------- Show me (spotlight + coach mark) ---------- */
let layer;
function showMe(steps, i = 0) {
  endShowMe();
  const s = steps[i], el = document.querySelector(`[data-learn="${window.CSS && window.CSS.escape ? window.CSS.escape(s.target) : s.target}"]`);
  if (!el) { console.warn('Show me: no element with data-learn=', s.target); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => {
    const r = el.getBoundingClientRect(), p = 6;
    layer = document.createElement('div');
    layer.innerHTML = `<div style="position:fixed;inset:0;z-index:9998;pointer-events:none;box-shadow:0 0 0 9999px rgba(10,15,46,.55);border-radius:12px;left:${r.left - p}px;top:${r.top - p}px;width:${r.width + p * 2}px;height:${r.height + p * 2}px;outline:3px solid #8c7dff"></div>
      <div role="dialog" aria-label="ALICE" style="position:fixed;z-index:9999;left:${Math.min(Math.max(8, r.left), innerWidth - 268)}px;top:${r.bottom + 14 + 130 < innerHeight ? r.bottom + 14 : Math.max(8, r.top - 140)}px;width:260px;background:#fff;color:#0e1540;border-radius:14px;padding:12px 14px;font:14px/1.45 Figtree,system-ui,sans-serif;box-shadow:0 20px 40px -12px rgba(10,15,46,.6)">
      <b style="display:block;margin-bottom:3px">ALICE</b>${esc(s.text)}<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:12.5px;color:#5b6290"><span>${i + 1} of ${steps.length}</span><span><button data-e style="border:1px solid #dde2f2;background:#fff;border-radius:9px;padding:5px 10px;font:600 13px Figtree,sans-serif;cursor:pointer">Done</button>${i < steps.length - 1 ? ' <button data-n style="border:0;background:#4f39f6;color:#fff;border-radius:9px;padding:5px 10px;font:600 13px Figtree,sans-serif;cursor:pointer">Next</button>' : ''}</span></div></div>`;
    document.body.appendChild(layer);
    layer.querySelector('[data-e]').onclick = endShowMe;
    layer.querySelector('[data-n]')?.addEventListener('click', () => showMe(steps, i + 1));
  }, 350);
}
function endShowMe() { layer?.remove(); layer = null; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') endShowMe(); });

export const IMSLearn = {
  configure: o => Object.assign(cfg, o),
  openHelp: () => document.querySelector('ims-help-centre')?.toggle(true),
  showMe, endShowMe
};
customElements.define('ims-metric', IMSMetric);
customElements.define('ims-module-guide', IMSModuleGuide);
customElements.define('ims-help-centre', IMSHelpCentre);
