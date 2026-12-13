// ---------- Won work register (growth/won/contracts.js → NS_won) and full bid review (growth/bids/review.js → NS_review) ----------
const BIDS = "__BID__"; const RNOW = new Date(BIDS.now);
const RV = { t: structuredClone(BIDS.tender), recs: BIDS.records.map(r => ({ ...r })), editing: null, files: false, actor: { id: 'u1', name: 'Nuraz Zamal' } };
const WONC = BIDS.contracts.map(c => ({ ...c }));
const RDATES = () => ({ deadline: RV.t.deadline, contractStart: RV.t.contractStart, now: RNOW });
const rcites = () => Object.fromEntries(Object.entries(RV.t.answers).filter(([, a]) => a.text).map(([ref, a]) => [ref, NS_cite.cite(a, RV.recs, RDATES())]));
const rmodel = () => NS_review.reviewModel(RV.t, { cites: rcites(), now: RNOW });
const ST = { approved: ['ok', 'Approved'], draft: ['info', 'To review'], edited: ['info', 'Edited · to review'], 'needs-you': ['warn', 'Needs you'], 'n/a': ['mute', 'Completed separately'] };
GROWTH.splice(GROWTH.findIndex(g => g[0] === 'bid') + 1, 0, ['review', 'doc', 'Bid review', () => { const m = rmodel(); return m.signoff?.valid ? 'Signed off · ready to export' : `${m.progress.approved} of ${m.progress.total} approved`; }]);

function answerHTML(it) {
  if (RV.editing === it.ref) return `<form class="redit" data-ref="${it.ref}"><textarea name="t" rows="${Math.max(4, Math.ceil(it.text.length / 95))}">${esc(it.text)}</textarea><div class="row end"><span class="muted wc"></span><button type="button" class="btn sm" data-rcancel>Cancel</button><button class="btn sm pri">Save</button></div></form>`;
  if (!it.text) return `<p class="rempty">${esc(it.why || 'Not answered yet')}</p>`;
  return `<p class="rtext">${esc(it.text).replace(/\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/g, m => `<mark>${m}</mark>`).replace(/\s?\[(\d+)\]/g, (m, n) => { const c = it.citations.find(x => x.n === +n); return ` <button class="cite ${c && !c.usable ? 'bad' : ''}" data-rcite="${it.ref}|${n}" title="${esc(c?.label || '')}">${n}</button>`; })}</p>`;
}
function qBlock(it) {
  const [cls, lbl] = ST[it.status]; const lim = it.limit.state !== 'none' ? `<span class="lim ${it.limit.state}"><i style="width:${Math.min(100, it.limit.used / it.limit.max * 100)}%"></i></span><small>${it.limit.used} / ${it.limit.max} ${it.limit.kind}</small>` : '';
  return `<article class="rq ${it.status}" id="q-${it.ref.replace('.', '-')}"><header><span class="ref">${it.ref}</span><h3>${esc(it.question)}</h3><span class="st-chip ${cls}">${lbl}</span></header>
    <div class="meta">${it.mandatory ? '<span>Pass/fail</span>' : it.weight ? `<span>${it.weight}% weighting</span>` : ''}${lim}${it.engine ? `<span class="eng">${it.engine === 'library' ? 'From your approved library' : 'Drafted by ALICE'}</span>` : ''}</div>
    ${answerHTML(it)}
    ${it.status === 'needs-you' ? `<div class="need">${ico(I.alert || I.check)}<span>${esc(it.why)}</span>${fixButton(it)}</div>` : ''}
    ${it.status !== 'n/a' && RV.editing !== it.ref ? `<footer>${it.status === 'approved' ? `<span class="okby">${ico(I.check)} Approved by ${esc(it.approvedBy)}</span><button class="lnk" data-runapprove="${it.ref}">Undo</button>` : it.status !== 'needs-you' ? `<button class="btn sm pri" data-rapprove="${it.ref}">Approve</button>` : ''}<button class="lnk" data-redit="${it.ref}">Edit</button>${it.text ? `<button class="lnk" data-rcopy="${it.ref}">Copy for portal</button>` : ''}</footer>` : ''}</article>`;
}
function fixButton(it) {
  if (it.ref === '1.3' || /Expired/.test(it.why)) return `<button class="btn sm" data-rfix="renew-ce">Upload renewed certificate</button>`;
  if (/confirm/.test(it.why)) return `<button class="btn sm" data-redit="${it.ref}">Fill it in</button>`;
  if (!it.text) return `<button class="btn sm" data-rfix="write-${it.ref}">Write it with ALICE</button>`;
  return `<button class="btn sm" data-redit="${it.ref}">Edit</button>`;
}
V.review = () => {
  const m = rmodel(); const p = m.progress; const so = m.signoff?.valid;
  const checks = [['Every answer approved', p.approved === p.total, `${p.approved} of ${p.total}`], ['Every claim linked to a live record', !m.items.some(i => i.issues.some(x => ['uncited', 'figure-not-in-source', 'broken-ref', 'missing-source'].includes(x.kind))), ''],
    ['Evidence current on the deadline', !m.items.some(i => i.issues.some(x => x.kind === 'unusable-source')), ''], ['No placeholders left', !m.items.some(i => /\[(?!\d+\])[^\]]+\]/.test(i.text)), ''], ['Within every word limit', !m.items.some(i => i.limit.state === 'over'), '']];
  return `<div class="ph"><div><h1>${esc(m.buyer)} · full bid</h1><p>${esc(m.title)} · due ${fmtD(m.deadline)} · ${m.daysLeft} days left · ${p.words.toLocaleString()} words</p></div><div class="row"><button class="btn" data-v="bid">Back to the bid</button><button class="btn" id="rportal">Copy all for portal</button></div></div>
  <div class="rgrid"><nav class="card rout" aria-label="Bid outline"><div class="rprog"><b>${p.approved}/${p.total}</b><span>approved${p.needsYou ? ` · <em>${p.needsYou} need you</em>` : ''}</span><i><b style="width:${p.approved / p.total * 100}%"></b></i></div>
    ${m.sections.map(s => `<div class="rsec"><small>${esc(s.title)}</small>${s.items.map(i => `<a href="#q-${i.ref.replace('.', '-')}" data-rjump="${i.ref}" class="${i.status}"><span class="dot"></span>${i.ref} ${esc(i.question.length > 38 ? i.question.slice(0, 36) + '…' : i.question)}</a>`).join('')}</div>`).join('')}</nav>
  <div class="paper" id="paper"><div class="ptitle"><small>Response to invitation to tender</small><h2>${esc(m.title)}</h2><p>${esc(m.buyer)} · submitted by Blue Manufacturing Ltd</p></div>
    ${m.sections.map(s => `<section><h2 class="psec">${esc(s.title)}</h2>${s.items.map(qBlock).join('')}</section>`).join('')}
    <section class="refs"><h2 class="psec">Evidence references</h2><ol>${NS_cite.appendix(Object.entries(rcites()).map(([ref, cite]) => ({ ref, cite }))).map(r => `<li><b>${esc(r.label)}</b> · ${esc(r.status)} · ${esc(r.verified)} <small>${esc(r.answers.join(', '))}</small></li>`).join('')}</ol></section></div>
  <aside class="card rside"><h2>Sign off</h2><ul class="rchecks">${checks.map(([l, ok, dtl]) => `<li class="${ok ? 'ok' : ''}">${ok ? ico(I.check) : '<span class="o"></span>'}<span>${l}${dtl ? ` <small>${dtl}</small>` : ''}</span></li>`).join('')}</ul>
    ${so ? `<div class="signed">${ico(I.check)}<div><b>Signed off by ${esc(m.signoff.by)}</b><small>${new Date(m.signoff.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} · content ${m.contentHash}</small></div></div><button class="lnk" id="rreopen">Withdraw sign-off</button>`
      : `${p.approved < p.total - p.needsYou ? `<button class="btn" id="rall" style="width:100%">Approve all ready answers (${p.total - p.needsYou - p.approved})</button>` : ''}<button class="btn al" id="rsign" style="width:100%;margin-top:8px" ${m.canSignOff ? '' : 'disabled'}>Sign off bid</button><p class="tiny">${m.canSignOff ? 'Evidence is re-checked as you sign.' : `${m.blockers.length} thing${m.blockers.length > 1 ? 's' : ''} to finish first`}</p>`}
    <h3 class="vh3">Export</h3><div class="exports">${so ? `<div class="file"><i class="w">DOC</i>Severn Trent ITT response.docx<em>Buyer’s template</em></div><div class="file"><i class="p">PDF</i>Severn Trent ITT response.pdf<em>Ready to upload</em></div><div class="file"><i class="p" style="background:var(--alice)">REF</i>Evidence references.pdf<em>Proof link per source</em></div>` : '<p class="tiny">Word, PDF and evidence references unlock once the bid is signed off. You can copy answers for a portal at any time.</p>'}</div></aside></div>`;
};
function rerender(focusRef) { const sc = document.querySelector('.main, main')?.scrollTop; render(); const mn = document.querySelector('.main, main'); if (mn && sc != null) mn.scrollTop = sc; if (focusRef) document.getElementById('q-' + focusRef.replace('.', '-'))?.classList.add('flash'); }
function ract(action, ref, text) { const r = NS_review.act(RV.t, { action, ref, text, actor: RV.actor, now: RNOW, cites: rcites() }); if (r.error) { tToast(r.error, r.blockers ? r.blockers.slice(0, 3).map(b => b.message) : []); return null; } RV.t = r.tender; return r; }
function approveAll() { const r = ract('approveAll'); if (!r) return; rerender(); tToast(`${r.approved.length} answers approved`, r.skipped.length ? [`${r.skipped.join(', ')} need you first`] : []); }
function fixAnswer(ref) {
  if (ref === '1.3') { RV.recs = RV.recs.map(r => r.id === 'trust:ce' ? { ...r, validTo: '2027-11-30', hash: 'c2', label: 'Cyber Essentials certificate (renewed)' } : r); rerender('1.3'); tToast('Cyber Essentials certificate saved', ['Valid to 30 Nov 2027 · answer 1.3 can be approved']); return; }
  if (ref === '2.4') { ract('edit', '2.4', RV.t.answers['2.4'].text.replace(/\[confirm mobilisation date\]/, 'Monday 1 March 2027')); rerender('2.4'); return; }
  if (ref === '4.1') { ract('edit', '4.1', 'We will publish a carbon reduction plan in the PPN 06/21 format before the contract starts, covering Scope 1, Scope 2 and the required Scope 3 emissions, with a commitment to net zero by 2045.'); rerender('4.1'); tToast('ALICE drafted 4.1', ['From your CarbonOS footprint · check the commitment before approving']); return; }
}
function signOffReview() { const r = ract('signoff'); if (!r) return; rerender(); tToast('Bid signed off', [`Evidence re-checked · all ${rmodel().progress.total} answers approved · Word, PDF and evidence references ready`]); }
function portalCopyModal(ref) {
  const list = NS_review.portalCopy(RV.t).filter(x => !ref || x.ref === ref);
  const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="mbox wide"><h2>${ref ? `Answer ${ref} for the portal` : 'Answers for the buyer’s portal'}</h2><p class="muted" style="margin-top:-6px">Citation markers removed. Paste each answer into the matching box.</p>
    <div class="pcl">${list.map(x => `<div class="pc"><div class="row sp"><b>${x.ref} ${esc(x.question)}</b><button class="btn sm" data-pc="${x.ref}">Copy</button></div><p>${esc(x.text) || '<em class="muted">Not answered yet</em>'}</p><small class="muted">${x.words} words${x.limit ? ` of ${x.limit.n}` : ''} · ${x.chars} characters</small></div>`).join('')}</div><div class="row end"><button class="btn" data-x>Close</button></div></div>`;
  document.body.append(m); m.querySelector('[data-x]').onclick = () => m.remove();
  m.querySelectorAll('[data-pc]').forEach(b => b.onclick = async () => { const x = list.find(y => y.ref === b.dataset.pc); try { await navigator.clipboard.writeText(x.text); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy'; } });
}
document.addEventListener('click', e => {
  const q = s => e.target.closest(s);
  if (q('[data-rapprove]')) { const ref = q('[data-rapprove]').dataset.rapprove; if (ract('approve', ref)) rerender(); return; }
  if (q('[data-runapprove]')) { if (ract('unapprove', q('[data-runapprove]').dataset.runapprove)) rerender(); return; }
  if (q('[data-redit]')) { RV.editing = q('[data-redit]').dataset.redit; rerender(); document.querySelector('.redit textarea')?.focus(); return; }
  if (q('[data-rcancel]')) { RV.editing = null; return rerender(); }
  if (q('[data-rcopy]')) return portalCopyModal(q('[data-rcopy]').dataset.rcopy);
  if (q('#rportal')) return portalCopyModal(); if (q('#rall')) return approveAll(); if (q('#rsign')) return signOffReview();
  if (q('#rreopen')) { if (ract('reopen')) rerender(); return; }
  if (q('[data-rfix]')) { const f = q('[data-rfix]').dataset.rfix; return fixAnswer(f === 'renew-ce' ? '1.3' : f.replace('write-', '')); }
  const c = q('[data-rcite]'); if (c) { e.preventDefault(); const [ref, n] = c.dataset.rcite.split('|'); const a = RV.t.answers[ref]; const rec = RV.recs.find(r => r.id === a.sources[n - 1]); if (rec) proofDrawer(n - 1, { ...rec, used: `Answer ${ref}` }); return; }
  const j = q('[data-rjump]'); if (j) { e.preventDefault(); document.getElementById('q-' + j.dataset.rjump.replace('.', '-'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
});
document.addEventListener('submit', e => { const f = e.target.closest('.redit'); if (!f) return; e.preventDefault(); const ref = f.dataset.ref; RV.editing = null; ract('edit', ref, f.t.value); rerender(ref); });
document.addEventListener('input', e => { const ta = e.target.closest('.redit textarea'); if (ta) ta.closest('form').querySelector('.wc').textContent = `${(ta.value.replace(/\[\d+\]/g, '').match(/\S+/g) || []).length} words`; });

// ---------- Won work: add contracts by hand ----------
const REQ_CHIPS = ['iso9001', 'iso14001', 'iso45001', 'iso27001', 'cyberEssentials', 'cyberEssentialsPlus', 'ssip', 'publicLiability', 'employersLiability', 'professionalIndemnity', 'carbonReductionPlan', 'modernSlavery', 'socialValue', 'gdpr', 'loler', 'dbs', 'gasSafe', 'niceic'];
const SHORT = { iso9001: 'ISO 9001', iso14001: 'ISO 14001', iso45001: 'ISO 45001', iso27001: 'ISO 27001', cyberEssentials: 'Cyber Essentials', cyberEssentialsPlus: 'Cyber Essentials Plus', ssip: 'SSIP (CHAS etc.)', publicLiability: 'Public liability', employersLiability: "Employers' liability", professionalIndemnity: 'Professional indemnity', carbonReductionPlan: 'Carbon reduction plan', modernSlavery: 'Modern slavery', socialValue: 'Social value', gdpr: 'GDPR policy', loler: 'LOLER', dbs: 'DBS checks', gasSafe: 'Gas Safe', niceic: 'NICEIC/NAPIT' };
function contractsCard() {
  const s = NS_won.wonSummary(WONC, { now: RNOW });
  return `<section class="card wonc"><div class="row sp"><div><h2>Contracts</h2><p class="muted" style="margin:2px 0 0">${WONC.length} on record · ${s.live.count} live · ${gbpS(s.live.annualValue)} a year. Add work won before iMS OS or outside a tender so it counts too.</p></div><button class="btn al" id="addwon">Add won work</button></div>
    <ul class="clist">${[...WONC].sort((a, b) => String(b.wonOn).localeCompare(String(a.wonOn))).map(c => `<li class="${c.fresh ? 'fresh' : ''}"><div><b>${esc(c.buyer)}</b><span>${esc(c.title)}</span><small>${esc(NS_won.HOW[c.how] || '')} · ${fmtD(c.start)} to ${fmtD(c.end)}</small></div>
      <div class="creq">${(c.requires || []).map(k => `<span>${esc(SHORT[k] || NS_won.requirementLabel(k))}</span>`).join('')}${(c.otherRequirements || []).map(x => `<span class="o">${esc(x)}</span>`).join('')}</div>
      <div class="cval"><b>${gbpS(c.totalValue)}</b><small>${gbpS(c.annualValue)} a year</small><span class="st-chip ${c.source === 'tender' ? 'ok' : 'info'}">${c.source === 'tender' ? 'Won in iMS OS' : 'Added by you'}</span></div></li>`).join('')}</ul></section>`;
}
const gbpS = v => v >= 995000 ? `£${(v / 1e6).toFixed(2).replace(/\.?0+$/, '')}m` : `£${Math.round(v / 1000)}k`;
const _won = V.won; V.won = () => _won().replace('<div class="next">', contractsCard() + '<div class="next">');
function openAddWon(prefill = {}) {
  const sel = new Set(prefill.requires || []);
  const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<form class="mbox wide" novalidate><h2>Add won work</h2><p class="muted" style="margin-top:-6px">A contract you won, with what the buyer asked for. It counts in Won work and in Business value.</p>
    <div class="two"><label class="fld"><span>Customer</span><input name="buyer" value="${esc(prefill.buyer || '')}" placeholder="e.g. Greenway Housing"></label><label class="fld"><span>How you won it</span><select name="how">${Object.entries(NS_won.HOW).map(([k, v]) => `<option value="${k}" ${k === (prefill.how || 'tender') ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <label class="fld"><span>What is the contract for?</span><input name="title" value="${esc(prefill.title || '')}" placeholder="e.g. Planned maintenance of lifting equipment"></label>
    <div class="three"><label class="fld"><span>Start</span><input type="date" name="start" value="${prefill.start || ''}"></label><label class="fld"><span>End</span><input type="date" name="end" value="${prefill.end || ''}"></label><label class="fld"><span>Total value (£)</span><input name="totalValue" inputmode="numeric" value="${prefill.totalValue || ''}" placeholder="1,560,000"></label></div>
    <label class="fld"><span>What did the buyer ask for? Paste their wording and we’ll pick them out</span><textarea name="words" rows="2" placeholder="e.g. Suppliers must hold ISO 9001 and ISO 45001, CHAS, and £10m public liability">${esc(prefill.words || '')}</textarea></label>
    <div class="chips" id="rchips">${REQ_CHIPS.map(k => `<button type="button" class="chip ${sel.has(k) ? 'on' : ''}" data-k="${k}">${esc(SHORT[k])}</button>`).join('')}</div>
    <div class="two"><label class="fld"><span>Anything else they required</span><input name="other" placeholder="e.g. DBS checks for site staff"></label><label class="fld"><span>Award letter or contract (optional)</span><input type="file" name="file" accept=".pdf,.doc,.docx"></label></div>
    <p class="perr" role="alert"></p><div class="row end"><button type="button" class="btn" data-x>Cancel</button><button class="btn pri">Add to Won work</button></div></form>`;
  document.body.append(m); const f = m.querySelector('form'); m.querySelector('[data-x]').onclick = () => m.remove();
  const paint = () => m.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', sel.has(c.dataset.k)));
  m.querySelector('#rchips').onclick = e => { const c = e.target.closest('.chip'); if (!c) return; sel.has(c.dataset.k) ? sel.delete(c.dataset.k) : sel.add(c.dataset.k); paint(); };
  f.words.oninput = () => { for (const r of NS_won.suggestRequirements(f.words.value)) sel.add(r.key); paint(); };
  if (prefill.words) f.words.oninput();
  f.onsubmit = ev => { ev.preventDefault(); const v = Object.fromEntries(new FormData(f));
    const { contract, errors } = NS_won.normaliseContract({ ...v, requires: [...sel], otherRequirements: v.other ? [v.other] : [], wonOn: v.start && v.start > RNOW.toISOString().slice(0, 10) ? RNOW.toISOString().slice(0, 10) : v.start }, { now: RNOW });
    if (errors) { f.querySelector('.perr').textContent = Object.values(errors)[0]; return; }
    contract.fresh = true; WONC.push(contract); m.remove();
    BV.financials.contracts.push(...NS_won.toValueContracts([contract]));   // Business value sees it straight away
    if (new Date(contract.wonOn).getUTCFullYear() === RNOW.getUTCFullYear()) { S.total = +(S.total + contract.totalValue / 1e6).toFixed(2); S.won += 1; }
    render(); celebrate('win', { kicker: 'Added to Won work', amount: contract.totalValue, buyer: contract.buyer, title: contract.title, chips: [...contract.requires.slice(0, 3).map(k => SHORT[k] || NS_won.requirementLabel(k)), 'Business value updated'] });
  };
}
document.addEventListener('click', e => { if (e.target.closest('#addwon')) openAddWon(); });
Object.assign(window.demo, { approveAll, fixAnswer, signOffReview, portalCopyModal, openAddWon, editAnswer: (ref, text) => { ract('edit', ref, text); rerender(ref); } });
