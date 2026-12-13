// ---------- Business value (engine: growth/value/value.js, bundled as NS_value) ----------
const BIZ = "__BIZ__"; const BNOW = new Date(BIZ.now);
const BV = { evidence: BIZ.evidence.map(e => ({ ...e })), financials: structuredClone(BIZ.financials), done: new Set(), tab: 'overview', share: null, first: null };
const bassess = () => NS_value.assess({ financials: BV.financials, evidence: BV.evidence, score: BIZ.score, now: BNOW, applies: BIZ.applies });
const blevers = () => NS_value.levers({ financials: BV.financials, evidence: BV.evidence, score: BIZ.score, now: BNOW, applies: BIZ.applies });
const gbp = NS_value.gbp; const toast = (a, b) => tToast(a, [b]); const LVL = { Low: 'ok', Moderate: 'warn', Elevated: 'bad' };
I.gauge = 'M4 16a8 8 0 1116 0M12 16l4-5M8.5 9.5l.01 0M12 8l.01 0M15.5 9.5l.01 0';
GROWTH.push(['value', 'gauge', 'Business value', () => { const a = bassess(); return `${a.profile.level} risk · ${gbp(a.range.indicative)}`; }]);

function rangeBar(a, ghost) {
  const p = a.range.position * 100, g = ghost ? ghost.range.position * 100 : null;
  return `<div class="vbar"><div class="vtrack"><i style="width:${p}%"></i>${g != null && g > p ? `<b class="vghost" style="left:${p}%;width:${g - p}%"></b>` : ''}</div>
    <span class="vmark" style="left:${p}%"><em>Today</em></span>${g != null && g > p ? `<span class="vmark g" style="left:${g}%"><em>After fixes</em></span>` : ''}
    <div class="vends"><span>${gbp(a.range.low)}<small>${a.range.multiple.low}x</small></span><span>${gbp(a.range.high)}<small>${a.range.multiple.high}x</small></span></div></div>`;
}
function factorRows(f) { const max = 0.15; return f.map(x => `<li><span class="fl">${esc(x.label)}<small>${esc(x.value)}</small></span><span class="fb"><i class="${x.effect >= 0 ? 'p' : 'n'}" style="${x.effect >= 0 ? 'left:50%' : `right:50%`};width:${Math.min(50, Math.abs(x.effect) / max * 50)}%"></i></span></li>`).join(''); }

V.value = () => {
  const a = bassess(), L = blevers(), q = a.quality, dd = a.dd; BV.first ||= a;
  const ghostEv = L.reduce((ev, l) => ev.some(e => e.key === l.key) ? ev.map(e => e.key === l.key ? { ...e, verified: true, renewalBooked: true, validTo: e.validTo ? '2027-12-31' : e.validTo, reviewDate: e.reviewDate && e.reviewDate < '2026-12-06' ? '2027-10-01' : e.reviewDate } : e) : [...ev, { key: l.key, id: 'x', label: l.label, verified: true }], BV.evidence);
  const ghost = NS_value.assess({ financials: BV.financials, evidence: ghostEv, score: BIZ.score, now: BNOW, applies: BIZ.applies });
  const tab = BV.tab;
  const head = `<div class="ph"><div><h1>Business value</h1><p>How your live compliance, contracts and revenue look to an investor or a buyer</p></div><div class="row"><button class="btn" id="vfig">Update figures</button><button class="btn al" id="vshare">Share with an investor</button></div></div>
    <div class="seg2 vtabs"><button class="${tab === 'overview' ? 'on' : ''}" data-vtab="overview">Overview</button><button class="${tab === 'room' ? 'on' : ''}" data-vtab="room">Data room</button><button class="${tab === 'investor' ? 'on' : ''}" data-vtab="investor">What an investor sees</button></div>`;
  if (tab === 'room') return head + dataRoom(dd);
  if (tab === 'investor') return head + investorPage(a);
  return head + `<div class="vgrid">
    <section class="card vhero"><small class="muted">Indicative enterprise value</small><div class="vbig" id="vbig">${gbp(a.range.indicative)}</div>
      <p class="muted">${a.range.impliedMultiple}x EBITDA of ${gbp(a.range.ebitda)}, inside the ${a.range.multiple.low}x to ${a.range.multiple.high}x range ${esc(a.range.multiple.source.toLowerCase())}</p>
      ${rangeBar(a, L.length ? ghost : null)}
      ${L.length ? `<p class="vnote">Fixing the ${L.length} items below points to <b>${gbp(ghost.range.indicative)}</b>, ${gbp(ghost.range.indicative - a.range.indicative)} higher, and a <b>${ghost.profile.level.toLowerCase()}</b> risk profile.</p>` : `<p class="vnote ok">${ico(I.check)} Every fix done. Your evidence points to the top end of your adviser's range.</p>`}
    <h3 class="vh3">Fix first</h3>${L.length ? `<ul class="levers">${L.map((l, i) => `<li><span class="n">${i + 1}</span><span class="t">${esc(l.label)}<small>${l.kind === 'dependency' ? esc(l.removes.replace(' contracted revenue no longer at risk', ' contracted revenue protected')) : `Buyer would ask for: ${esc(l.removes.toLowerCase())}${l.protects ? ` · protects ${gbp(l.protects)} a year` : ''}`}</small></span><b class="up">+${gbp(l.valueMove)}</b><button class="btn sm" data-lever="${esc(l.key)}">Fix</button></li>`).join('')}</ul>` : '<p class="vnote ok">Nothing left to fix.</p>'}
      <p class="tiny">Value moves are indicative, on your adviser's range. A buyer would usually handle an open item through the treatment shown.</p></section>
    <section class="card vrisk"><div class="row sp"><div><small class="muted">Deal risk profile</small><div class="vlvl ${LVL[a.profile.level]}" id="vlvl">${a.profile.level}</div></div>
      <div class="vscore"><b>${BIZ.score.band}</b><span>iMS Score ${BIZ.score.value}<small>Tier ${BIZ.score.tier} · system-verified</small></span></div></div>
      <ul class="factors">${factorRows(a.profile.factors)}</ul><div class="treat"><small class="muted">If a buyer started due diligence today</small><div>${['condition', 'price', 'indemnity', 'fix'].map(k => { const n = dd.findings.filter(f => f.deal === k).length; return `<span class="${n ? 'on' : ''}"><b>${n}</b>${esc(NS_value.DEAL[k])}</span>`; }).join('')}</div></div>
      <p class="tiny">Bars show what supports (right) or weighs on (left) your position. Published weights, ${esc(NS_value.MODEL.replace('iMS OS ', ''))}.</p></section>
  </div><div class="vgrid3">
    <section class="card"><h2>Revenue quality</h2><div class="vstats">
      <div><b>${gbp(q.ttm)}</b><span>Revenue ${esc(q.years.at(-1).year)}<em class="up">+${q.growthPct}%</em></span></div><div><b>${q.margin}%</b><span>EBITDA margin</span></div>
      <div><b>${q.recurringPct}%</b><span>Recurring revenue</span></div><div><b>${gbp(q.backlog.m12)}</b><span>Under contract, next 12 months (${q.contractedPct}%)</span></div>
      <div><b>${q.topCustomer.pct}%</b><span>Largest customer${q.topCustomer.pct > 20 ? '<em class="dn">above 20%</em>' : ''}</span></div><div><b>${gbp(q.fromGrowthEngine.annualValue)}</b><span>A year from ${q.fromGrowthEngine.contracts} contracts won in Growth</span></div></div>
      ${revChart(q)}</section>
    <section class="card"><h2>Revenue resting on your compliance</h2>${q.atRisk.length ? `<p class="vwarn">${gbp(q.atRiskValue)} a year of contracted revenue depends on evidence that has expired, is missing, or lapses within 90 days.</p>` : `<p class="vnote ok">${ico(I.check)} All contracted revenue rests on current evidence.</p>`}
      <ul class="deps">${q.depends.slice(0, 7).map(x => { const r = q.atRisk.find(y => y.key === x.key); return `<li class="${r ? 'bad' : ''}"><span>${esc(x.label)}<small>${r ? esc(r.why) : 'Current'} · ${x.contracts.length} contract${x.contracts.length > 1 ? 's' : ''}</small></span><b>${gbp(x.annualValue)}</b></li>`; }).join('')}</ul></section>
    <section class="card"><h2>Due diligence readiness</h2><div class="row" style="gap:18px;align-items:center"><div class="ring sm">${ringSVG(dd.readiness, 120, 12, dd.readiness >= 90 ? 'var(--won)' : 'var(--alice)')}<div class="c"><div><b id="vdd">${dd.readiness}%</b><span>ready</span></div></div></div>
      <div class="muted" style="font-size:13.5px">${dd.counts.ready} of ${dd.counts.items} items a buyer's lawyers and accountants ask for are answered from live iMS OS records.</div></div>
      <ul class="areas">${dd.areas.map(x => `<li><span>${esc(x.label)}</span><i><b style="width:${x.readiness}%;background:${x.readiness === 100 ? 'var(--won)' : x.readiness >= 70 ? 'var(--alice)' : 'var(--play)'}"></b></i><em>${x.readiness}%</em></li>`).join('')}</ul></section>

  </div><p class="disc">${esc(NS_value.DISCLAIMER)} Sample data.</p>`;
};
function revChart(q) {
  const ys = q.years, max = Math.max(...ys.map(y => y.revenue)) * 1.22, W = 360, H = 120, bw = 56, gap = (W - bw * ys.length) / (ys.length + 1);
  return `<svg class="rchart" viewBox="0 0 ${W} ${H + 34}" role="img" aria-label="Revenue and EBITDA by year">${ys.map((y, i) => { const x = gap + i * (bw + gap), h = y.revenue / max * H, he = y.ebitda / max * H;
    return `<rect x="${x}" y="${H - h}" width="${bw}" height="${h}" rx="7" fill="#dfe6fb"/><rect x="${x + 10}" y="${H - he}" width="${bw - 20}" height="${he}" rx="5" fill="var(--alice)"/><text x="${x + bw / 2}" y="${H - h - 6}" text-anchor="middle" class="rv">${gbp(y.revenue)}</text><text x="${x + bw / 2}" y="${H + 16}" text-anchor="middle" class="ry">${esc(y.year)}</text><text x="${x + bw / 2}" y="${H + 30}" text-anchor="middle" class="re">EBITDA ${gbp(y.ebitda)}</text>`; }).join('')}</svg>`;
}
function dataRoom(dd) {
  return `<div class="room">${dd.dataroom.map(f => { const ok = f.items.filter(i => i.status === 'ready').length; return `<section class="card"><div class="row sp"><h2>${esc(f.folder)}</h2><span class="st-chip ${ok === f.items.length ? 'ok' : 'warn'}">${ok} of ${f.items.length}</span></div>
    <ul class="ritems">${f.items.map(i => `<li class="${i.status}"><span class="ref">${i.ref}</span><span>${esc(i.label)}<small>${i.record ? `${esc(i.record.label)} · ${esc(i.record.module)}` : 'Not in iMS OS yet'}</small></span><span class="st-chip ${i.status === 'ready' ? 'ok' : i.status === 'self' ? 'warn' : 'bad'}">${{ ready: 'Ready', self: 'Self-declared', stale: 'Out of date', gap: 'Missing', issue: 'Open issue' }[i.status]}</span></li>`).join('')}</ul></section>`; }).join('')}</div>
    <p class="disc">Built and kept up to date from your iMS OS records. Buyers see each item's status and a proof link, never the files, until you grant access.</p>`;
}
function investorPage(a) {
  const v = NS_value.investorView(a, { org: { name: 'Blue Manufacturing Ltd', score: BIZ.score }, share: BV.share || { financials: true, range: false }, proofUrl: x => `trust.ims-os.com/proof/${x.rev}`, now: BNOW });
  return `<div class="inv"><div class="bbar"><i></i><i></i><i></i><span>trust.ims-os.com/value/${BV.share?.code || '8f3a…'} · shared with ${esc(BV.share?.recipient || 'an investor')} · expires in 30 days</span></div>
    <div class="ipage"><div class="row sp"><div><small class="muted">Investor readiness report</small><h2>${esc(v.organisation)}</h2></div><div class="vscore"><b>${v.compliance.band}</b><span>iMS Score ${v.compliance.value}<small>Tier ${v.compliance.tier} · live</small></span></div></div>
    <div class="istats"><div><small>Deal risk profile</small><b class="vlvl ${LVL[v.risk.level]}">${v.risk.level}</b></div><div><small>Due diligence ready</small><b>${v.diligence.readiness}%</b></div>
      ${v.revenue ? `<div><small>Revenue</small><b>${gbp(v.revenue.ttm)} <em class="up">+${v.revenue.growthPct}%</em></b></div><div><small>Under contract, 12 months</small><b>${v.revenue.contractedPct}%</b></div>` : ''}</div>
    <h3>What supports and weighs on the profile</h3><ul class="ifac">${v.risk.factors.map(f => `<li class="${f.direction === 'supports' ? 'p' : f.direction === 'weighs on' ? 'n' : ''}"><span>${esc(f.label)}</span><b>${esc(f.value)}</b><em>${f.direction}</em></li>`).join('')}</ul>
    <h3>Data room</h3><div class="iroom">${v.dataroom.map(f => `<div><b>${esc(f.folder)}</b><span>${f.items.filter(i => i.status === 'ready').length}/${f.items.length} ready · proof links</span></div>`).join('')}</div>
    <p class="disc">${esc(v.disclaimer)} No customer names, files or certificate numbers are shown. ${v.range ? '' : 'Revenue figures shown because the owner chose to share them; the value range is not shared.'}</p></div></div>`;
}
function applyLever(key) {
  const l = blevers().find(x => x.key === key); if (!l) return; const before = bassess();
  BV.evidence = BV.evidence.some(e => e.key === key) ? BV.evidence.map(e => e.key === key ? { ...e, verified: true, renewalBooked: true, validTo: e.validTo ? '2027-12-31' : e.validTo, reviewDate: e.reviewDate && e.reviewDate < '2026-12-06' ? '2027-10-01' : e.reviewDate } : e) : [...BV.evidence, { key, id: 'new-' + key, label: l.label.replace(/^(Add|Renew|Verify):? /, ''), module: 'Trust Centre', verified: true }];
  const after = bassess(); render();
  const big = $('#vbig'); if (big) tween(before.range.indicative, after.range.indicative, 900, v => big.textContent = gbp(v));
  toast(`${l.label.replace(/^(Add|Renew|Verify):? /, '')} done`, `Indicative value ${gbp(before.range.indicative)} → ${gbp(after.range.indicative)}${after.profile.level !== before.profile.level ? ` · risk ${before.profile.level} → ${after.profile.level}` : ''}`);
}
function openFigures() {
  const f = BV.financials; const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="mbox" novalidate><h2>Your figures</h2><p class="muted" style="margin-top:-6px">Only you see these unless you choose to share them. Connect your accounts to verify them.</p>
    <table class="ftab"><thead><tr><th>Year</th><th>Revenue (£)</th><th>EBITDA (£)</th></tr></thead><tbody>${f.years.map((y, i) => `<tr><td>${esc(y.year)}</td><td><input name="r${i}" inputmode="numeric" value="${y.revenue}"></td><td><input name="e${i}" inputmode="numeric" value="${y.ebitda}"></td></tr>`).join('')}</tbody></table>
    <div class="two"><label class="fld"><span>Multiple range, low</span><input name="ml" inputmode="decimal" value="${f.multiple.low}"></label><label class="fld"><span>High</span><input name="mh" inputmode="decimal" value="${f.multiple.high}"></label></div>
    <small class="muted">Ask your accountant or corporate finance adviser for the range buyers pay in your sector. iMS OS never sets it.</small>
    <div class="conn"><button type="button" class="btn sm">Connect Xero</button><button type="button" class="btn sm">Connect QuickBooks</button><span class="muted">Verified figures count as ready in due diligence</span></div>
    <p class="perr" role="alert"></p><div class="row end"><button type="button" class="btn" data-x>Cancel</button><button class="btn pri">Save figures</button></div></form>`;
  document.body.append(m); const fm = m.querySelector('form'); m.querySelector('[data-x]').onclick = () => m.remove();
  fm.onsubmit = ev => { ev.preventDefault(); const v = Object.fromEntries(new FormData(fm)); const n = x => +String(x).replace(/[^\d.]/g, '');
    const lo = n(v.ml), hi = n(v.mh); if (!(lo > 0) || !(hi >= lo)) { fm.querySelector('.perr').textContent = 'Enter a low and a high multiple, low first'; return; }
    const before = bassess(); BV.financials = { ...f, years: f.years.map((y, i) => ({ ...y, revenue: n(v['r' + i]) || y.revenue, ebitda: n(v['e' + i]) || y.ebitda })), multiple: { ...f.multiple, low: lo, high: hi } };
    m.remove(); render(); const after = bassess(); tToast('Figures saved', [`Indicative value ${gbp(before.range.indicative)} → ${gbp(after.range.indicative)}`]); };
}
function openShare() {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="mbox" novalidate><h2>Share with an investor or buyer</h2><label class="fld"><span>Who is it for?</span><input name="who" placeholder="e.g. Midlands Growth Capital"></label>
    <label class="chk"><input type="checkbox" name="fin" checked> Include revenue, margin and contracted revenue</label><label class="chk"><input type="checkbox" name="rng"> Include the indicative value range</label>
    <label class="fld"><span>Link expires after</span><select name="days"><option value="14">14 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label>
    <small class="muted">Read-only. You can withdraw it at any time and you'll see when it's opened. Customer names and files are never shown.</small>
    <p class="perr" role="alert"></p><div class="row end"><button type="button" class="btn" data-x>Cancel</button><button class="btn al">Create link</button></div></form>`;
  document.body.append(m); const fm = m.querySelector('form'); m.querySelector('[data-x]').onclick = () => m.remove(); fm.who.focus();
  fm.onsubmit = ev => { ev.preventDefault(); const v = Object.fromEntries(new FormData(fm)); if (!v.who) { fm.querySelector('.perr').textContent = 'Name the investor, buyer or adviser'; return; }
    BV.share = { recipient: v.who, financials: !!v.fin, range: !!v.rng, code: Math.random().toString(16).slice(2, 10) }; m.remove(); BV.tab = 'investor'; render(); tToast('Investor link created', [`Shared with ${v.who} · expires in ${v.days} days`]); };
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-vtab]'); if (t) { BV.tab = t.dataset.vtab; return render(); }
  const l = e.target.closest('[data-lever]'); if (l) return applyLever(l.dataset.lever);
  if (e.target.closest('#vfig')) return openFigures(); if (e.target.closest('#vshare')) return openShare();
});
Object.assign(window.demo, { applyLever, openFigures, openShare, vtab: t => { BV.tab = t; render(); } });
