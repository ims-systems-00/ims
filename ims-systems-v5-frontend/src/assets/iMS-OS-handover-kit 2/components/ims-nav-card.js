// Sidebar hover cards and change flash, added ON TOP of the existing sidebar: no markup or class changes to it.
// attachNavCards() listens on the sidebar container and opens a card (in its own shadow root, so no style clashes)
// when an item is hovered, focused, or long-pressed. Items whose data has no `lines` (legacy nav-summary) get no
// card, so it is safe to ship before or after the v2 API. Remove with the returned detach().
//
//   import { attachNavCards, flashNav } from './components/ims-nav-card.js';
//   const detach = attachNavCards({
//     root: document.querySelector('aside'),                    // the existing sidebar
//     itemSelector: 'a[href], button[aria-label^="Expand"]',     // existing items
//     idOf: el => el.dataset.navId || hrefToId(el),              // add data-nav-id to items when you can; href mapping is the fallback
//     getItem: id => queryClient.getQueryData(['nav-summary', orgId])?.items.find(i => i.id === id),
//     isLive: () => streamState() === 'live', navigate: href => router.push(href) });
import { freshness } from '../fixes/navsummary.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CSS = `
:host{all:initial}
.card{position:fixed;z-index:2147483000;width:360px;max-width:calc(100vw - 24px);background:#fff;color:#0e1a3d;border:1px solid #e5e9f2;border-radius:16px;
  box-shadow:0 22px 50px rgba(14,26,61,.22);padding:14px 14px 10px;font:13.5px/1.45 Inter,system-ui,sans-serif;opacity:0;transform:translateX(-6px);transition:opacity .14s,transform .14s;pointer-events:auto}
.card.on{opacity:1;transform:none}
.h{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px}.h b{font-size:15px}
.st{font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px}.st.bad{background:#fdecee;color:#9b1c2c}.st.soon{background:#fff3dc;color:#8a5200}.st.ok{background:#e6f6ee;color:#11663d}
a.ln{display:flex;align-items:center;gap:10px;padding:8px 9px;border-radius:11px;border:1px solid #eef1f8;margin-bottom:6px;color:inherit;text-decoration:none}
a.ln:hover,a.ln:focus-visible{background:#f5f7fb;outline:none;border-color:#c9d3ee}
.n{flex:none;min-width:30px;height:24px;border-radius:8px;display:grid;place-items:center;font-weight:700;font-size:12.5px;padding:0 6px}
.n.bad{background:#fdecee;color:#9b1c2c}.n.soon{background:#fff3dc;color:#8a5200}.n.info{background:#eef1f8;color:#41507a}
.ln .lbl{flex:1}.ln i{font-style:normal;color:#2b4fd1;font-weight:600;font-size:12.5px}
.cl{margin:6px 0;padding:8px 10px;border-radius:11px;background:#f5f7fb;color:#334166;font-size:12.5px}
.ft{display:flex;align-items:center;gap:6px;margin-top:6px;font-size:12px;color:#5d6785}.ft.live{color:#11663d;font-weight:600}.ft.live::before{content:"";width:7px;height:7px;border-radius:50%;background:#16a34a}
.empty{color:#5d6785;padding:4px 2px 6px}
@media (prefers-reduced-motion:reduce){.card{transition:none}}`;

export function attachNavCards({ root, itemSelector = 'a[href]', idOf, getItem, isLive = () => true, navigate, now = () => new Date(), openDelay = 180 }) {
  if (!root) return () => {};
  const host = document.createElement('div'); host.setAttribute('data-ims-nav-card', ''); document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' }); shadow.innerHTML = `<style>${CSS}</style><div class="card" role="dialog" aria-modal="false" hidden></div>`;
  const card = shadow.querySelector('.card'); let current = null, openT, closeT, pressT, quietUntil = 0;   // quiet: focus returned by Escape doesn't reopen
  const render = (el, item) => {
    const tone = item.badge?.tone === 'bad' ? 'bad' : item.badge ? 'soon' : 'ok'; const f = freshness(item.updatedAt || now(), now(), isLive());
    card.innerHTML = `<div class="h"><b>${esc(item.label || el.getAttribute('aria-label')?.split(',')[0] || '')}</b><span class="st ${tone}">${esc(item.status || '')}</span></div>
      ${item.lines?.length ? item.lines.map(l => `<a class="ln" href="${esc(l.href)}" data-href="${esc(l.href)}"><span class="n ${l.tone}">${l.count}</span><span class="lbl">${esc(l.label)}</span><i>Open →</i></a>`).join('') : '<p class="empty">Nothing to do.</p>'}
      ${item.clause?.text ? `<div class="cl">${esc(item.clause.text)}</div>` : ''}<div class="ft ${f.live ? 'live' : ''}">${esc(f.text)}</div>`;
    card.setAttribute('aria-label', `${item.label}: details`);
  };
  const place = el => { const r = el.getBoundingClientRect(), w = Math.min(360, innerWidth - 24); let x = r.right + 10, y = r.top - 6;
    if (x + w > innerWidth - 12) x = Math.max(12, r.left - w - 10); const h = card.offsetHeight || 220; if (y + h > innerHeight - 12) y = Math.max(12, innerHeight - h - 12);
    card.style.left = x + 'px'; card.style.top = y + 'px'; };
  const open = el => { const id = idOf(el); const item = id && getItem(id); if (!item || !item.lines) return; clearTimeout(closeT); current = el; render(el, item); card.hidden = false; place(el);
    requestAnimationFrame(() => card.classList.add('on'));
    if (item.aria && el.getAttribute('aria-description') !== item.aria) el.setAttribute('aria-description', `${item.aria} Press the right arrow for details.`); };
  const close = () => { card.classList.remove('on'); closeT = setTimeout(() => { card.hidden = true; current = null; }, 140); };
  const itemOf = t => t?.closest?.(itemSelector);
  const onOver = e => { const el = itemOf(e.target); if (!el || !root.contains(el)) return; clearTimeout(openT); openT = setTimeout(() => open(el), openDelay); };
  const onOut = e => { if (!itemOf(e.relatedTarget) && !host.contains(e.relatedTarget)) { clearTimeout(openT); closeT = setTimeout(close, 160); } };
  const onFocus = e => { const el = itemOf(e.target); if (el && Date.now() > quietUntil) open(el); };
  const onBlur = e => { if (!itemOf(e.relatedTarget) && !host.contains(e.relatedTarget)) close(); };
  // Keyboard: right arrow from a focused item moves into the card; up/down move between its links; left or Escape go back
  const onKey = e => {
    if (!current) return;
    if (e.key === 'Escape') { const el = current; quietUntil = Date.now() + 500; close(); el.focus?.(); return; }
    if (e.key === 'ArrowRight' && document.activeElement === current) { const a = card.querySelector('a.ln'); if (a) { e.preventDefault(); a.focus(); } }
  };
  card.addEventListener('keydown', e => {
    const links = [...card.querySelectorAll('a.ln')], i = links.indexOf(shadow.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); links[(i + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length]?.focus(); }
    if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const el = current; quietUntil = Date.now() + 500; close(); el?.focus?.(); }
  });
  card.addEventListener('focusout', e => { if (!card.contains(e.relatedTarget) && !itemOf(e.relatedTarget)) close(); });
  const onTouchStart = e => { const el = itemOf(e.target); if (!el) return; pressT = setTimeout(() => { open(el); el.addEventListener('click', ev => ev.preventDefault(), { once: true, capture: true }); }, 450); };
  const onTouchEnd = () => clearTimeout(pressT);
  card.addEventListener('mouseenter', () => clearTimeout(closeT)); card.addEventListener('mouseleave', () => closeT = setTimeout(close, 160));
  card.addEventListener('click', e => { const a = e.target.closest('a.ln'); if (a && navigate) { e.preventDefault(); close(); navigate(a.dataset.href); } });
  // The sidebar re-renders (React, collapse, data refresh): close a card whose item has gone, or refresh it in place
  const mo = new MutationObserver(() => { if (!current) return; if (!current.isConnected) { clearTimeout(closeT); card.classList.remove('on'); card.hidden = true; current = null; } });
  mo.observe(root, { childList: true, subtree: true });
  root.addEventListener('mouseover', onOver); root.addEventListener('mouseout', onOut); root.addEventListener('focusin', onFocus); root.addEventListener('focusout', onBlur);
  root.addEventListener('touchstart', onTouchStart, { passive: true }); root.addEventListener('touchend', onTouchEnd); document.addEventListener('keydown', onKey);
  return function detach() {
    mo.disconnect();
    root.removeEventListener('mouseover', onOver); root.removeEventListener('mouseout', onOut); root.removeEventListener('focusin', onFocus); root.removeEventListener('focusout', onBlur);
    root.removeEventListener('touchstart', onTouchStart); root.removeEventListener('touchend', onTouchEnd); document.removeEventListener('keydown', onKey); host.remove();
  };
}

// Flash an existing sidebar item when its number changes: "3 → 2", green if better, red if worse. Adds a temporary
// overlay inside the item; nothing of the item itself is changed.
export function flashNav(el, { from, to, better }, ms = 2600) {
  if (!el) return;
  const pos = getComputedStyle(el).position; if (pos === 'static') el.style.position = 'relative';
  const c = better === false ? '220,38,38' : better === true ? '22,163,74' : '120,190,255';
  const o = document.createElement('span'); o.setAttribute('aria-hidden', 'true');
  o.style.cssText = `position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 1.5px rgba(${c},.75);background:rgba(${c},.22);transition:opacity .6s`;
  const chip = document.createElement('span'); chip.textContent = `${from} → ${to}`; chip.setAttribute('aria-hidden', 'true');
  chip.style.cssText = `position:absolute;right:44px;top:50%;transform:translateY(-50%);background:rgb(${c});color:#fff;font:700 11.5px/1 Inter,system-ui,sans-serif;padding:4px 8px;border-radius:999px;pointer-events:none`;
  el.append(o, chip);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) o.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 1 }, { opacity: 0 }], { duration: ms });
  setTimeout(() => { o.remove(); chip.remove(); if (pos === 'static') el.style.position = ''; }, ms);
}
