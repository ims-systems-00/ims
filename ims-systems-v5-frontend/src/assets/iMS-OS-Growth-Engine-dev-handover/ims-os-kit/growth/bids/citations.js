// Answers linked to their source record. Every factual sentence in a bid answer points to the live iMS OS record
// behind it; the link is re-checked when the bid is signed off and again when it is exported; buyers can check
// each reference on a public proof page without seeing the file.
//
// Pure ES module, no dependencies: runs in Node, the browser and the prototype bundle.
// Works on Tender v2 output: an answer's text carries [n] markers and `sources` lists the record ids in order
// (tender/engine.js draftAnswer and guardAliceAnswer), records come from the evidence snapshot (tender/sample-data.js shape).
//
//   cite(answer, records, { deadline, contractStart, now, proofUrl })  -> claims, citations, coverage, issues
//   recheck(citations, records, dates)                                 -> what changed since the answer was written
//   gate(results)                                                      -> may this bid be signed off / exported?
//   appendix(citations)                                                -> "Evidence references" rows for the export
//   proofPayload / readProof                                           -> signed token for the buyer's proof link
//   publicProof(record, dates)                                         -> the safe fields a buyer sees

const DAY = 864e5;
const d = x => (x instanceof Date ? x : new Date(x));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDay = x => { const t = d(x); return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };

// Same rules as tender/engine.js freshness(): valid on the deadline, warned if it lapses before the contract starts,
// policies past review and drafts are not usable. (Kept here so this module has no imports; a test checks they agree.)
export function validity(rec, { deadline, contractStart, now = new Date() } = {}) {
  if (rec.validTo) {
    if (d(rec.validTo) < d(now)) return { usable: false, level: 'expired', note: `Expired ${fmtDay(rec.validTo)}` };
    if (deadline && d(rec.validTo) < d(deadline)) return { usable: false, level: 'expired', note: `Expires ${fmtDay(rec.validTo)}, before the deadline` };
    if (contractStart && d(rec.validTo) < d(contractStart)) return { usable: true, level: 'warn', note: `Expires ${fmtDay(rec.validTo)}, before the contract starts` };
  }
  if (rec.reviewDate && d(rec.reviewDate) < d(now)) return { usable: false, level: 'stale', note: `Review overdue since ${fmtDay(rec.reviewDate)}` };
  if (rec.status && /draft|superseded|archived/i.test(rec.status)) return { usable: false, level: 'stale', note: `Not the approved version (${rec.status})` };
  return { usable: true, level: 'ok', note: rec.verified === false ? 'Self-declared, not yet verified' : '' };
}

// A record's revision: changes whenever anything a buyer relies on changes (dates, version, cover, wording).
export function recordRev(rec = {}) {
  const s = [rec.hash, rec.version, rec.validTo, rec.reviewDate, rec.status, rec.amount, rec.label, rec.statement].map(v => v ?? '').join('|');
  let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

// Where a record lives in iMS OS (the in-app link on every citation)
const HREF = { certificates: r => `/documents?node=${r.id}`, policies: r => `/documents?node=${r.id}`, insurances: r => `/documents?node=${r.id}`, trust: r => `/growth/trust?doc=${r.id}`,
  training: () => '/training/org-matrix', audits: () => '/audits', incidents: () => '/incidents', risks: () => '/risks', suppliers: () => '/suppliers', inventory: () => '/inventory',
  clauses: () => '/live-compliance', score: () => '/relyable', carbon: () => '/carbon/passport', facts: () => '/tender/facts', library: r => `/tender/library?answer=${String(r.id).replace(/^library:/, '')}` };
export const hrefFor = r => (HREF[r.source] || (() => null))(r);

// ---------- Claims ----------
const FIG = /£\s?[\d,.]+\s*(?:m|k|million)?|\d[\d,.]*\s?%|\b\d+\.\d+\b|\b[A-Z]{1,4}-\d{3,}\b|\b\d{2,}(?:[.,]\d+)*\b|\b\d+\b(?=\s+(?:staff|employees|engineers|people|days|years|months|sites|audits|records|suppliers|risks))/g;
const SPECIFIC = /\b(ISO\s?\d{4,5}|Cyber Essentials|SSIP|CHAS|Constructionline|SafeContractor|Gas Safe|NICEIC|NAPIT|RIDDOR|LOLER)\b/i;
const ASSERT = /\b(certified|accredited|certificate|ISO\s?\d{4,5}|insur|cover|liability|trained|competen|inspect|audit|policy|statement|register|approved|verified|RIDDOR|non-conformit|corrective|scheme|registered|Cyber Essentials|SSIP|CHAS|Constructionline|Gas Safe|NICEIC)/i;
export const figuresIn = s => [...new Set((String(s).replace(/\[\d+\]/g, '').match(FIG) || []).map(f => f.trim().replace(/[.,]$/, '')))];
const norm = s => String(s).replace(/,/g, '').replace(/\s+/g, ' ').toLowerCase();
function splitSentences(text) { return String(text).replace(/\s+/g, ' ').trim().split(/(?<=[.!?](?:\s?\[\d+\])*)\s+(?=[A-Z0-9£"'(])/).filter(Boolean); }

// A sentence states a fact when it carries a figure or names evidence (a certificate, a policy, training, an audit).
// Openers like "We plan for disruption so that service continues." are framing, not claims.
export function claimsOf(text) {
  return splitSentences(text).map((s, i) => {
    const refs = [...s.matchAll(/\[(\d+)\]/g)].map(m => +m[1]); const figures = figuresIn(s);
    const plain = s.replace(/\[\d+\]/g, '');
    // a date in a promise ("we will start on 1 March 2027") is a commitment, not a claim about evidence
    // a promise ("we will start on 1 March 2027", "we will spend 20% locally") is a commitment the buyer scores,
    // not a claim about evidence held: flagged for a person to check, never blocked
    const commitment = /\b(will|shall|commit to|undertake to)\b/i.test(plain);
    const specific = !commitment && (figures.length > 0 || SPECIFIC.test(plain));
    return { i, text: s.replace(/\s?\[\d+\]/g, '').trim(), refs, figures, specific, commitment: commitment && (figures.length > 0 || SPECIFIC.test(plain)), factual: specific || ASSERT.test(plain) };
  });
}

// ---------- cite: link every claim to its record ----------
// answer = { text, sources: [recordId | 'library:<id>', ...] }  ([1] = sources[0])
export function cite(answer = {}, records = [], { deadline, contractStart, now = new Date(), proofUrl = null, library = [] } = {}) {
  const byId = new Map(records.map(r => [r.id, r]));
  for (const a of library) byId.set('library:' + a.id, { id: 'library:' + a.id, kind: 'answer', source: 'library', module: 'Tender: Library', label: `Approved answer: ${a.question}`, statement: a.answer, reviewDate: a.reviewBy, verified: true });
  const dates = { deadline, contractStart, now };
  const citations = (answer.sources || []).map((id, k) => {
    const r = byId.get(id); const n = k + 1;
    if (!r) return { n, id, missing: true, label: 'Record not found', level: 'missing', usable: false, note: 'This record is no longer in iMS OS' };
    const v = validity(r, dates);
    return { n, id, label: r.label, module: r.module, source: r.source, kind: r.kind, issuer: r.issuer || null, validTo: r.validTo || null, reviewDate: r.reviewDate || null,
      verified: r.verified !== false, usable: v.usable, level: v.level, note: v.note, rev: recordRev(r), href: hrefFor(r),
      proof: proofUrl && r.kind !== 'answer' ? proofUrl({ recordId: r.id, rev: recordRev(r) }) : null, checkedAt: d(now).toISOString() };
  });
  const claims = claimsOf(answer.text || ''); const issues = [];
  for (const c of claims) {
    const bad = c.refs.filter(n => !citations[n - 1]);
    if (bad.length) issues.push({ kind: 'broken-ref', claim: c.i, text: c.text, message: `[${bad.join('], [')}] does not point to a record` });
    // a specific claim (a figure, a named standard or scheme) must cite; a general one ("a certified system") should
    if (c.commitment && !c.refs.length) { issues.push({ kind: 'commitment', claim: c.i, text: c.text, message: 'A commitment to the buyer. Check you can deliver it' }); continue; }
    if (c.factual && !c.refs.length) { issues.push(c.specific ? { kind: 'uncited', claim: c.i, text: c.text, message: 'States a specific fact with no source. Link a record or remove the claim' }
      : { kind: 'general', claim: c.i, text: c.text, message: 'General claim with no source. Fine as an opening line if the next sentence proves it' }); continue; }
    const cited = c.refs.map(n => citations[n - 1]).filter(Boolean);
    for (const x of cited) if (!x.missing && !x.usable) issues.push({ kind: 'unusable-source', claim: c.i, ref: x.n, text: c.text, message: `[${x.n}] ${x.label}: ${x.note}` });
    for (const x of cited) if (x.missing) issues.push({ kind: 'missing-source', claim: c.i, ref: x.n, text: c.text, message: `[${x.n}] ${x.note}` });
    // every figure in the sentence must appear in a record the sentence cites (stronger than a whole-answer check)
    const ctx = norm(cited.map(x => { const r = byId.get(x.id) || {}; return `${r.label || ''} ${r.statement || r.text || ''} ${r.amount || ''}`; }).join(' '));
    const lost = c.figures.filter(f => !ctx.includes(norm(f)) && !ctx.includes(norm(f).replace(/\s/g, '')) && !ctx.includes(String(parseMoney(f) ?? '\u0000')));
    if (cited.length && lost.length) issues.push({ kind: 'figure-not-in-source', claim: c.i, text: c.text, figures: lost, message: `${lost.join(', ')} not found in the cited record${cited.length > 1 ? 's' : ''}` });
  }
  const used = new Set(claims.flatMap(c => c.refs)); citations.forEach(x => { x.used = used.has(x.n); });
  const factual = claims.filter(c => c.specific || (c.factual && c.refs.length)); const citedClaims = factual.filter(c => c.refs.length && !issues.some(i => i.claim === c.i && i.kind !== 'uncited'));
  const live = citations.filter(x => !x.missing);
  return {
    text: answer.text || '', claims, citations, issues,
    coverage: { claims: factual.length, cited: citedClaims.length, pct: factual.length ? Math.round(citedClaims.length / factual.length * 100) : 100,
      sources: live.length, verified: live.filter(x => x.verified).length, verifiedPct: live.length ? Math.round(live.filter(x => x.verified).length / live.length * 100) : 0 },
  };
}
function parseMoney(f) { const m = String(f).match(/£\s?([\d,.]+)\s*(m|million|k)?/i); if (!m) return null; let v = parseFloat(m[1].replace(/,/g, '')); if (/^m/i.test(m[2] || '')) v *= 1e6; else if (/^k/i.test(m[2] || '')) v *= 1e3; return v; }

// ---------- recheck: has anything changed since the answer was written? ----------
// Run at sign-off and at export. changed = the record was edited (new version, new dates, new wording);
// lapsed = it no longer passes on the deadline; removed = deleted or archived.
export function recheck(citations = [], records = [], dates = {}) {
  const byId = new Map(records.map(r => [r.id, r])); const changes = [];
  for (const c of citations) {
    if (c.missing || String(c.id).startsWith('library:')) continue;
    const r = byId.get(c.id);
    if (!r || r.archived) { changes.push({ n: c.n, id: c.id, label: c.label, kind: 'removed', message: `${c.label} has been removed from iMS OS` }); continue; }
    const v = validity(r, dates);
    if (!v.usable) changes.push({ n: c.n, id: c.id, label: r.label, kind: 'lapsed', message: `${r.label}: ${v.note}` });
    else if (recordRev(r) !== c.rev) changes.push({ n: c.n, id: c.id, label: r.label, kind: 'changed', message: `${r.label} has changed since this answer was written. Check the wording still matches`, from: c.rev, to: recordRev(r) });
  }
  return { ok: !changes.some(x => x.kind !== 'changed'), changes, checkedAt: d(dates.now || new Date()).toISOString() };
}

// ---------- gate: sign-off and export rules for a whole bid ----------
// results = [{ ref, cite: cite(...), recheck?: recheck(...) }]. Blocks on anything a buyer could catch out;
// warns on what a person should look at.
export function gate(results = []) {
  const block = [], warn = [];
  for (const r of results) {
    for (const i of r.cite.issues) (['uncited', 'figure-not-in-source', 'broken-ref', 'missing-source', 'unusable-source'].includes(i.kind) ? block : warn).push({ ref: r.ref, ...i });
    for (const c of r.recheck?.changes || []) (c.kind === 'changed' ? warn : block).push({ ref: r.ref, ...c });
    for (const x of r.cite.citations) if (x.level === 'warn') warn.push({ ref: r.ref, kind: 'lapses-in-contract', n: x.n, message: `[${x.n}] ${x.label}: ${x.note}` });
  }
  const claims = results.reduce((a, r) => a + r.cite.coverage.claims, 0), cited = results.reduce((a, r) => a + r.cite.coverage.cited, 0);
  return { ok: !block.length, block, warn, coverage: { answers: results.length, claims, cited, pct: claims ? Math.round(cited / claims * 100) : 100 } };
}

// ---------- appendix: the "Evidence references" page in the exported bid ----------
export function appendix(results = []) {
  const rows = []; const seen = new Map();
  for (const r of results) for (const c of r.cite.citations) {
    if (c.missing || !c.used) continue;
    if (!seen.has(c.id)) { seen.set(c.id, rows.length + 1); rows.push({ key: rows.length + 1, id: c.id, label: c.label, module: c.module, issuer: c.issuer,
      status: c.validTo ? `Valid to ${fmtDay(c.validTo)}` : c.reviewDate ? `Next review ${fmtDay(c.reviewDate)}` : 'Current', verified: c.verified ? 'Verified' : 'Self-declared', proof: c.proof, answers: [] }); }
    rows[seen.get(c.id) - 1].answers.push(`${r.ref}[${c.n}]`);
  }
  return rows;
}

// ---------- buyer proof link ----------
// The token names the record and the revision that was cited, signed by the server (HMAC in routes.js).
// A buyer opening it sees whether that exact evidence is still current, and if it has changed since the bid.
const b64u = s => (typeof Buffer !== 'undefined' ? Buffer.from(s).toString('base64') : btoa(unescape(encodeURIComponent(s)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return typeof Buffer !== 'undefined' ? Buffer.from(t, 'base64').toString() : decodeURIComponent(escape(atob(t))); };
export function proofPayload({ orgId, recordId, rev, tenderId = null }, sign) { const body = b64u(JSON.stringify({ o: orgId, r: recordId, v: rev, t: tenderId })); return `${body}.${sign(body)}`; }
export function readProof(token = '', sign, safeEqual = (a, b) => a === b) {
  const [body, sig] = String(token).split('.'); if (!body || !sig || !/^[\w-]+$/.test(body + sig)) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try { const p = JSON.parse(unb64u(body)); return p && p.o && p.r ? { orgId: p.o, recordId: p.r, rev: p.v, tenderId: p.t || null } : null; } catch { return null; }
}
// What a buyer sees: what the evidence is, who issued it, whether it is current, verified, and unchanged since the bid.
// Never the file, the statement text, certificate numbers or internal notes.
export function publicProof(rec, citedRev, dates = {}) {
  if (!rec || rec.archived) return { status: 'withdrawn', message: 'This evidence is no longer held by the supplier' };
  const v = validity(rec, dates); const same = recordRev(rec) === citedRev;
  return { label: String(rec.label || '').replace(/\b[A-Z]{2,4}-\d{3,}\b/g, '').replace(/\s{2,}/g, ' ').trim(), kind: rec.kind, module: rec.module, issuer: rec.issuer || null,
    validTo: rec.validTo || null, reviewDate: rec.reviewDate || null, status: v.usable ? (v.level === 'warn' ? 'current, renewal due' : 'current') : v.level,
    verified: rec.verified !== false, verifiedBy: rec.verifiedBy || null, unchangedSinceBid: same, checkedAt: d(dates.now || new Date()).toISOString() };
}
