// iMS OS learn screens: the full "Why is my score?" page, Start here, empty states and What's new.
// Framework-free custom elements. Data comes from the existing API; the display rules come from ../fixes/score.js.
//   <ims-score-page></ims-score-page>   el.data = (GET /api/v1/relyable/dashboard).data
//   <ims-start-here></ims-start-here>   el.data = same; listen for 'ims-scope-confirmed' and 'ims-start'
//   <ims-empty-state module="suppliers" points="123"></ims-empty-state>
//   <ims-whats-new></ims-whats-new>     el.releases = [{id,title,body,tour}] ; listen for 'ims-tour'
import { roundModulePoints, capsWithItems, explainRaiseIt, simulate, lastUpdatedText } from '../fixes/score.js';

const BANDS = [[850, 'A', 'Assured', '#16a34a'], [700, 'B', 'Strong', '#65a30d'], [550, 'C', 'Developing', '#ca8a04'], [400, 'D', 'At risk', '#ea580c'], [0, 'E', 'Unverified', '#dc2626']];
const band = s => BANDS.find(b => s >= b[0]);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BASE = `*{box-sizing:border-box}:host{display:block;--ink:#0e1540;--mute:#5b6290;--line:#dde2f2;--panel:#fff;--chip:#f3f5fd;--ind:#4f39f6;--indS:#efedff;--g:#16a34a;--a:#d97706;--r:#dc2626;--navy:#0a2368;font:15px/1.5 Figtree,system-ui,sans-serif;color:var(--ink)}
@media (prefers-color-scheme:dark){:host{--ink:#eef0ff;--mute:#a3a6d6;--line:#232858;--panel:#11153a;--chip:#181d4a;--indS:#1e1f55}}
h2{font:600 26px/1.15 Poppins,system-ui,sans-serif;letter-spacing:-.015em;margin:0}h3{font:600 17px/1.3 Poppins,system-ui,sans-serif;margin:0}p{margin:0}
button{font:inherit;cursor:pointer}button:focus-visible,input:focus-visible{outline:3px solid color-mix(in srgb,var(--ind) 50%,transparent);outline-offset:2px}
.btn{border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:10px;padding:8px 13px;font-weight:600;font-size:14px;min-height:40px}.btn.p{background:var(--ind);border-color:var(--ind);color:#fff}.btn.s{min-height:34px;padding:5px 11px;font-size:13px}
.box{border:1px solid var(--line);border-radius:16px;padding:18px;background:var(--panel)}.mute{color:var(--mute)}.tag{display:inline-block;font-size:12px;font-weight:700;padding:2px 9px;border-radius:999px;background:var(--chip);color:var(--mute)}`;
const fire = (el, name, detail) => el.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));

/* ================= <ims-score-page> ================= */
class IMSScorePage extends HTMLElement {
  set data(d) { this._d = d; this.fixed = new Set(); this.render(); }
  get data() { return this._d; }
  connectedCallback() { this.r = this.r || this.attachShadow({ mode: 'open' }); if (!this._d) this.r.innerHTML = `<style>${BASE}</style><p class="mute">Loading your score…</p>`; }
  render() {
    const d = this._d; if (!d || !this.r) return;
    const caps = capsWithItems(d.caps || [], d.modules || []);
    const raise = explainRaiseIt(d.raiseIt || [], d.modules || []);
    const mods = roundModulePoints((d.modules || []).filter(m => m.max > 0), d.rating);
    const limits = caps.map(c => c.limit);
    const gains = raise.filter(r => this.fixed.has(r.type)).map(r => r.gain);
    const sim = simulate(d.rating, gains, limits), raw = d.rating + gains.reduce((a, g) => a + g, 0);
    const b = band(sim), nb = BANDS.slice().reverse().find(x => x[0] > sim), C = 578;
    const binding = caps.find(c => raw > c.limit);
    this.r.innerHTML = `<style>${BASE}
      .top{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:start}.grid{display:grid;grid-template-columns:320px minmax(0,1fr);gap:18px;margin-top:16px}
      .g{position:relative;width:210px;height:210px;margin:0 auto}.g svg{width:100%;height:100%}.g .n{position:absolute;inset:0;display:grid;place-content:center;text-align:center}.g b{font:600 52px/1 Poppins,system-ui,sans-serif;letter-spacing:-.03em}
      .bandb{display:inline-block;color:#fff;font-weight:700;border-radius:9px;padding:4px 10px}.lad{display:grid;grid-template-columns:repeat(5,1fr);gap:3px;position:relative;margin-top:14px}.lad i{height:10px;border-radius:3px}.lad em{position:absolute;top:-6px;width:3px;height:22px;background:var(--ink);border-radius:2px}
      .ll{display:grid;grid-template-columns:repeat(5,1fr);gap:3px;font-size:11.5px;text-align:center;color:var(--mute);margin-top:4px}.next{background:var(--chip);border-radius:12px;padding:10px 12px;margin-top:12px;font-size:14px}
      .kv{display:grid;grid-template-columns:1fr auto;gap:6px 10px;margin-top:12px;font-size:14px}.kv b{text-align:right}
      .caps{border:1px solid color-mix(in srgb,var(--a) 40%,var(--line));background:color-mix(in srgb,var(--a) 7%,var(--panel));border-radius:16px;padding:16px}
      .cap{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 0;border-top:1px solid color-mix(in srgb,var(--a) 22%,transparent);font-size:14px}.cap:first-of-type{border-top:0}
      .ceil{font:600 20px Poppins,system-ui,sans-serif;color:var(--a)}.row{display:grid;grid-template-columns:auto 72px minmax(0,1fr) auto;gap:12px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:11px 13px;margin-top:8px}
      .row.on{border-color:color-mix(in srgb,var(--g) 50%,var(--line));background:color-mix(in srgb,var(--g) 6%,var(--panel))}.row input{width:20px;height:20px;accent-color:var(--g)}
      .gain{font:600 20px Poppins,system-ui,sans-serif;color:var(--g)}.sim{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;background:var(--navy);color:#fff;border-radius:14px;padding:12px 16px;margin-top:10px}
      .sim b{font:600 20px Poppins,system-ui,sans-serif}.area{display:grid;grid-template-columns:minmax(110px,200px) minmax(0,1fr) 90px 100px;gap:12px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px 13px;margin-top:6px}
      .bar{height:10px;border-radius:6px;background:var(--chip);overflow:hidden;position:relative}.bar i{position:absolute;inset:0 auto 0 0;background:var(--ind);border-radius:6px}.bar i.s{background:repeating-linear-gradient(135deg,#16a34a99 0 5px,#16a34a55 5px 10px)}
      .num{text-align:right;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}.warn{background:color-mix(in srgb,var(--a) 10%,var(--panel));border:1px solid color-mix(in srgb,var(--a) 40%,var(--line));border-radius:12px;padding:10px 12px;font-size:14px;margin-top:12px}
      @media(max-width:860px){.grid{grid-template-columns:minmax(0,1fr)}}@media(max-width:560px){.area{grid-template-columns:minmax(0,1fr) auto}.area .bar{grid-column:1/-1}.row{grid-template-columns:auto 60px minmax(0,1fr)}.row .btn{grid-column:2/-1;justify-self:start}}</style>
      <div class="top"><div><h2>Why is my score ${d.rating}?</h2><p class="mute">${esc(lastUpdatedText(d.lastSyncedAt, d.computedAt))}</p></div><button class="btn" data-a="alice">Ask ALICE about my score</button></div>
      ${d.scope && !d.scope.confirmed ? `<div class="warn"><b>Tell us about your organisation.</b> Your sector and size decide which evidence is mandatory. <button class="btn s" data-a="scope">Confirm now</button></div>` : ''}
      <div class="grid"><div class="box">
        <div class="g"><svg viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="92" fill="none" stroke="var(--chip)" stroke-width="16"/><circle cx="110" cy="110" r="92" fill="none" stroke="${band(d.rating)[3]}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - d.rating / 1000)}" transform="rotate(-90 110 110)"/><circle cx="110" cy="110" r="92" fill="none" stroke="#16a34a" stroke-width="16" opacity=".5" stroke-dasharray="${(sim - d.rating) / 1000 * C} ${C}" stroke-dashoffset="${-C * d.rating / 1000}" transform="rotate(-90 110 110)"/></svg>
        <div class="n"><b>${sim}</b><span class="mute">of 1,000</span></div></div>
        <p style="text-align:center;margin-top:6px"><span class="bandb" style="background:${b[3]}">${b[1]} · ${b[2]}</span> <span class="tag">Tier ${esc(d.tier ?? 0)}</span></p>
        <div class="lad">${BANDS.slice().reverse().map(x => `<i style="background:${x[3]}"></i>`).join('')}<em style="left:calc(${Math.min(99, sim / 10)}% - 1px)"></em></div><div class="ll"><span>E &lt;400</span><span>D 400</span><span>C 550</span><span>B 700</span><span>A 850</span></div>
        <div class="next">${nb ? `<b style="color:var(--ind)">${nb[0] - sim} points</b> to band ${nb[1]}.` : 'Top band reached.'}</div>
        <div class="kv"><span class="mute">Verified at source</span><b>${esc(d.verifiedRatio)}%</b><span class="mute">Sector</span><b>${d.scope && d.scope.confirmed ? esc(d.scope.family) : 'Not confirmed'}</b></div>
      </div><div>
        <div class="caps"><h3>${caps.length ? 'Limits on your score' : 'No limits on your score'}</h3><p class="mute" style="font-size:13.5px;margin-top:3px">A limit stops the score rising past it until the cause is fixed.</p>
        ${caps.map(c => `<div class="cap"><span class="ceil">${c.limit}</span><div><b>${esc(c.title)}</b><p class="mute" style="font-size:13px">${c.items.length ? c.items.map(i => esc(i.label) + ' · ' + esc(i.module)).join('<br>') : 'Verify more evidence at its source'}</p></div><span class="tag" style="${raw > c.limit ? 'color:var(--r)' : ''}">${raw > c.limit ? 'Holding you back' : 'Not limiting yet'}</span></div>`).join('')}</div>
        <h3 style="margin-top:18px">Raise it</h3><p class="mute" style="font-size:14px">Tick items to see what your score would become.</p>
        ${raise.map(r => `<label class="row ${this.fixed.has(r.type) ? 'on' : ''}"><input type="checkbox" data-fix="${esc(r.type)}" ${this.fixed.has(r.type) ? 'checked' : ''}><span class="gain">+${r.gain}</span><span><b>${esc(r.label)}</b><br><span class="mute" style="font-size:13px">${esc(r.text)}${r.module ? ' · ' + esc(r.module) : ''}</span></span><button class="btn s" data-open="${esc(r.type)}">Open</button></label>`).join('')}
        <div class="sim"><span>If you do the ticked items: <b>${sim}</b> · band <b>${b[1]}</b>${binding ? ` · ${raw - sim} held by the ${binding.limit} limit` : ''}</span><button class="btn s" data-a="reset" style="background:rgba(255,255,255,.14);color:#fff;border:0">Reset</button></div>
      </div></div>
      <h3 style="margin-top:20px">Where your points come from</h3><p class="mute" style="font-size:14px">Points earned out of points available, and how much of the score each area carries.</p>
      ${mods.map(m => { const add = raise.filter(r => this.fixed.has(r.type) && (m.items || []).some(i => i.type === r.type)).reduce((a, r) => a + r.gain, 0); return `<div class="area"><b>${esc(m.name)}</b><span class="bar"><i style="width:${m.points / m.max * 100}%"></i><i class="s" style="left:${m.points / m.max * 100}%;width:${Math.min(add, m.max - m.points) / m.max * 100}%"></i></span><span class="num">${m.pointsShown + Math.round(add)} / ${m.max}</span><span class="mute" style="font-size:12.5px;text-align:right">${m.share}% of score</span></div>`; }).join('')}`;
    this.r.querySelectorAll('[data-fix]').forEach(i => i.onchange = () => { i.checked ? this.fixed.add(i.dataset.fix) : this.fixed.delete(i.dataset.fix); this.render(); });
    this.r.querySelectorAll('[data-open]').forEach(b => b.onclick = e => { e.preventDefault(); fire(this, 'ims-open-evidence', { type: b.dataset.open }); });
    this.r.querySelector('[data-a=reset]').onclick = () => { this.fixed.clear(); this.render(); };
    this.r.querySelector('[data-a=alice]').onclick = () => fire(this, 'ims-ask-alice', { q: `Why is my score ${d.rating}?` });
    this.r.querySelector('[data-a=scope]')?.addEventListener('click', () => fire(this, 'ims-confirm-scope', d.scope));
  }
}

/* ================= <ims-start-here> ================= */
const GOALS = [['certify', 'Get certified', 'Work towards ISO 9001, 14001, 45001 or 27001'], ['stay', 'Stay compliant', 'Keep certificates and evidence current'], ['win', 'Win more work', 'Answer tenders and PQQs with your evidence'], ['clients', 'Manage clients', 'I am a consultant with several organisations']];
const SECTORS = [['construction', 'Construction'], ['manufacturing', 'Manufacturing'], ['care', 'Care and health'], ['technology', 'Technology'], ['professional', 'Professional services'], ['facilities', 'Facilities'], ['other', 'Other']];
class IMSStartHere extends HTMLElement {
  set data(d) { this._d = d; this.render(); }
  connectedCallback() { this.r = this.r || this.attachShadow({ mode: 'open' }); this.s = { step: 0, goal: 'certify', standards: new Set(['ISO 9001']), sector: null, size: null, done: new Set() }; this.render(); }
  render() {
    if (!this.r) return; const s = this.s, d = this._d || { rating: 0, raiseIt: [], modules: [] };
    const wins = [...explainRaiseIt(d.raiseIt || [], d.modules || []).slice(0, 3).map(r => ({ id: r.type, title: r.label, sub: r.text, pts: r.gain })), { id: 'invite', title: 'Invite your managers', sub: 'Users · so evidence arrives without chasing', pts: 0 }];
    const STEPS = ['Welcome', 'Your organisation', 'Your plan', 'First win'];
    const pts = wins.filter(w => s.done.has(w.id)).reduce((a, w) => a + w.pts, 0);
    const chips = (list, key, multi) => list.map(([v, l]) => `<button class="chip" aria-pressed="${multi ? s[key].has(v) : s[key] === v}" data-k="${key}" data-v="${esc(v)}" data-m="${multi ? 1 : 0}">${esc(l)}</button>`).join('');
    const views = [
      `<h2>Welcome. What brings you to iMS OS?</h2><p class="mute" style="margin-top:6px">Three quick questions and you'll have a plan. You can change any answer later.</p><div class="goals">${GOALS.map(g => `<button class="goal" aria-pressed="${s.goal === g[0]}" data-k="goal" data-v="${g[0]}" data-m="0"><b>${g[1]}</b><span>${g[2]}</span></button>`).join('')}</div>
       <div class="nav"><button class="btn" data-a="skip">Skip for now</button><button class="btn p" data-go="1">Continue</button></div>`,
      `<h2>Tell us about your organisation</h2><p class="mute" style="margin-top:6px">This decides which evidence is mandatory for you, so your score and guides fit.</p>
       <p class="lbl">Standards</p><div class="chips">${chips(['ISO 9001', 'ISO 14001', 'ISO 45001', 'ISO 27001', 'SSIP', 'Not sure yet'].map(x => [x, x]), 'standards', true)}</div>
       <p class="lbl">Sector</p><div class="chips">${chips(SECTORS, 'sector')}</div><p class="lbl">People</p><div class="chips">${chips([['micro', '1 to 9'], ['small', '10 to 49'], ['medium', '50 to 249'], ['large', '250+']], 'size')}</div>
       <div class="nav"><button class="btn" data-go="0">Back</button><button class="btn p" data-a="confirm" ${s.sector && s.size ? '' : 'disabled'}>Build my plan</button></div>`,
      `<h2>Your plan</h2><p class="mute" style="margin-top:6px">Quick wins first: the most points for the least time. Each ticks itself when the system sees it done.</p>${wins.map(w => `<div class="win ${s.done.has(w.id) ? 'done' : ''}"><div><b>${esc(w.title)}</b><p class="mute" style="font-size:13px">${esc(w.sub)}</p></div><span class="pt">${w.pts ? '+' + w.pts : ''}</span><button class="btn s ${s.done.has(w.id) ? '' : 'p'}" data-win="${esc(w.id)}">${s.done.has(w.id) ? 'Done ✓' : 'Do it now'}</button></div>`).join('')}
       <div class="nav"><button class="btn" data-go="1">Back</button><button class="btn p" data-go="3" ${pts ? '' : 'disabled'}>${pts ? 'See your first win' : 'Do one quick win to continue'}</button></div>`,
      `<div style="text-align:center;padding:20px 0"><p style="color:var(--g);font-weight:700">Your score moved</p><p style="font:600 64px/1 Poppins,system-ui,sans-serif">${d.rating + pts}</p><p class="mute">up from ${d.rating} · band ${band(Math.min(d.rating + pts, 699))[1]}</p><div class="nav" style="justify-content:center"><button class="btn p" data-a="finish">Go to my dashboard</button></div></div>`];
    this.r.innerHTML = `<style>${BASE}.w{display:grid;grid-template-columns:220px minmax(0,1fr);gap:20px}.st{display:flex;flex-direction:column;gap:6px}.st span{display:flex;gap:10px;align-items:center;padding:9px 12px;border:1px solid var(--line);border-radius:12px;font-weight:600;font-size:14px}
      .st i{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:12px;background:var(--chip)}.st .on{border-color:var(--ind)}.st .on i{background:var(--ind);color:#fff}.st .ok i{background:var(--g);color:#fff}
      .pane{border:1px solid var(--line);border-radius:18px;padding:22px;min-height:400px;background:var(--panel)}.goals{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:16px}
      .goal{border:1.5px solid var(--line);background:var(--panel);color:var(--ink);border-radius:14px;padding:13px 15px;text-align:left}.goal b{display:block}.goal span{font-size:13.5px;color:var(--mute)}.goal[aria-pressed=true],.chip[aria-pressed=true]{border-color:var(--ind);background:var(--indS);color:var(--ind)}
      .lbl{font-weight:600;font-size:14px;margin-top:16px}.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.chip{border:1.5px solid var(--line);background:var(--panel);color:var(--ink);border-radius:999px;padding:7px 13px;font-weight:600;font-size:14px;min-height:40px}
      .nav{display:flex;justify-content:space-between;gap:10px;margin-top:20px;flex-wrap:wrap}.win{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-top:10px}
      .win.done{border-color:color-mix(in srgb,var(--g) 45%,var(--line));background:color-mix(in srgb,var(--g) 6%,var(--panel))}.pt{font-weight:700;color:var(--g)}
      @media(max-width:760px){.w{grid-template-columns:minmax(0,1fr)}.st{flex-direction:row;flex-wrap:wrap}.goals{grid-template-columns:minmax(0,1fr)}}</style>
      <div class="w"><div class="st">${STEPS.map((t, i) => `<span class="${i === s.step ? 'on' : i < s.step ? 'ok' : ''}"><i>${i < s.step ? '✓' : i + 1}</i>${t}</span>`).join('')}</div><div class="pane">${views[s.step]}</div></div>`;
    this.r.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { const k = b.dataset.k, v = b.dataset.v; if (b.dataset.m === '1') s[k].has(v) ? s[k].delete(v) : s[k].add(v); else s[k] = v; this.render(); });
    this.r.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { s.step = +b.dataset.go; this.render(); });
    this.r.querySelectorAll('[data-win]').forEach(b => b.onclick = () => { const id = b.dataset.win; if (s.done.has(id)) s.done.delete(id); else { s.done.add(id); fire(this, 'ims-start', { target: id }); } this.render(); });
    this.r.querySelector('[data-a=confirm]')?.addEventListener('click', () => { fire(this, 'ims-scope-confirmed', { goal: s.goal, standards: [...s.standards], sector: s.sector, sizeBand: s.size }); s.step = 2; this.render(); });
    this.r.querySelector('[data-a=skip]')?.addEventListener('click', () => fire(this, 'ims-start-skipped', {}));
    this.r.querySelector('[data-a=finish]')?.addEventListener('click', () => fire(this, 'ims-start-finished', { points: pts }));
  }
  /** Call from the app when an event shows a quick win was really done (evidence.added, user.invited, import.completed). */
  markDone(id) { this.s.done.add(id); this.render(); }
}

/* ================= <ims-empty-state> ================= */
class IMSEmptyState extends HTMLElement {
  set module(m) { this._m = m; this.render(); }
  connectedCallback() { this.r = this.r || this.attachShadow({ mode: 'open' }); this.render(); }
  render() {
    if (!this.r) return; const m = this._m || {}, pts = this.getAttribute('points');
    this.r.innerHTML = `<style>${BASE}.e{text-align:center;padding:30px 18px;border:1.5px dashed var(--line);border-radius:16px}.e p{max-width:44ch;margin:8px auto 14px;color:var(--mute)}</style>
      <div class="e"><svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true"><rect x="8" y="12" width="40" height="32" rx="8" fill="var(--indS)"/><path d="M18 26h20M18 32h12" stroke="var(--ind)" stroke-width="3" stroke-linecap="round"/><circle cx="44" cy="14" r="8" fill="var(--ind)"/><path d="M44 10v8M40 14h8" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>
      <h3>${esc(this.getAttribute('heading') || 'Nothing here yet')}</h3><p>${esc(m.what || '')}${pts ? ` Worth up to +${esc(pts)} points.` : ''}</p>
      <button class="btn p" data-a="start">${esc(m.start ? m.start.label : 'Get started')}</button> <button class="btn" data-a="guide">How it works</button></div>`;
    this.r.querySelector('[data-a=start]').onclick = () => fire(this, 'ims-start', m.start || {});
    this.r.querySelector('[data-a=guide]').onclick = () => fire(this, 'ims-open-guide', m.id);
  }
}

/* ================= <ims-whats-new> ================= */
class IMSWhatsNew extends HTMLElement {
  set releases(r) { this._r = r; this.render(); }
  connectedCallback() { this.r = this.r || this.attachShadow({ mode: 'open' }); this.render(); }
  render() {
    if (!this.r) return; const list = this._r || [];
    this.r.innerHTML = `<style>${BASE}.i{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:start;padding:10px 0;border-bottom:1px solid var(--line)}.i:last-child{border:0}
      .n{width:34px;height:34px;border-radius:10px;background:var(--indS);color:var(--ind);display:grid;place-items:center;font-weight:700}</style>
      <div class="box"><h3>What's new</h3>${list.map((x, k) => `<div class="i"><span class="n">${k + 1}</span><div><b>${esc(x.title)}</b><p class="mute" style="font-size:13.5px">${esc(x.body)}</p></div>${x.tour ? `<button class="btn s" data-t="${k}">Show me</button>` : ''}</div>`).join('')}</div>`;
    this.r.querySelectorAll('[data-t]').forEach(b => b.onclick = () => fire(this, 'ims-tour', list[+b.dataset.t]));
  }
}

customElements.define('ims-score-page', IMSScorePage);
customElements.define('ims-start-here', IMSStartHere);
customElements.define('ims-empty-state', IMSEmptyState);
customElements.define('ims-whats-new', IMSWhatsNew);
export { IMSScorePage, IMSStartHere, IMSEmptyState, IMSWhatsNew };
