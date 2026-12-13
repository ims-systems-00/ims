// iMS OS Tender module engine. Pure ES module, no dependencies, no network, no DOM.
// Runs the same in the browser, in Node (server fallback when ALICE is unavailable) and in tests.
//
// Flow: snapshot (evidence frozen from other modules) -> readPack (requirements) -> matchAll (matrix)
//       -> bidNoBid -> draft (ALICE, or draftAnswer fallback) -> guards (fitToLimit, verifyFigures)
//       -> gaps with fix routes -> readiness -> approve -> export -> recordOutcome (library learns)
import { sha256 } from '../fixes/documents.js';

const DAY = 864e5;
const d = x => (x instanceof Date ? x : new Date(x));
export const daysBetween = (a, b) => Math.ceil((d(b) - d(a)) / DAY);

// ---------- Question types ----------
export const TAGS = {
  quality: /quality (management|assurance|plan)|iso ?9001|quality/i,
  environment: /environment|iso ?14001|waste|pollution|sustainab/i,
  health_safety: /health and safety|health & safety|h&s|iso ?45001|safety|riddor|accident|method statement|risk assessment/i,
  infosec: /information security|cyber|iso ?27001|cyber essentials/i,
  data_protection: /data protection|gdpr|personal data|privacy/i,
  people: /staff|competen|training|qualif|resourc|personnel|workforce|cv/i,
  supply_chain: /supply chain|subcontract/i,
  improvement: /continuous improvement|non-?conform|corrective|lessons|audit/i,
  insurance: /insurance|indemnity|liability/i,
  carbon: /carbon|net zero|emission|ppn ?0?06|scope [123]/i,
  martyns_law: /martyn'?s law|terrorism|protect duty|venue security/i,
  experience: /case stud|experience|reference|previous contract|similar contract/i,
  social_value: /social value|community|apprentic|local employment|ppn ?0?02/i,
  modern_slavery: /modern slavery|human trafficking/i,
  edi: /equality|diversity|inclusion/i,
  continuity: /business continuity|disaster recovery|iso ?22301|contingency/i,
  finance: /turnover|financial standing|accounts|economic and financial/i,
  company: /central digital platform|core supplier information|company (number|registration)/i,
  legal: /exclusion|convict|enforcement|prosecut|insolven/i,
};
export function classify(text = '') {
  const t = Object.entries(TAGS).filter(([, re]) => re.test(text)).map(([k]) => k);
  // A specific topic wins over the generic words it contains ("safety" inside a carbon question is rare; "audit" inside quality is common)
  if (t.includes('carbon')) return ['carbon', ...t.filter(x => x !== 'carbon' && x !== 'environment'), 'environment'].slice(0, 3);
  return t.length ? t.slice(0, 3) : ['general'];
}

// ---------- Reading the pack ----------
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
export function parseMoney(s = '') {
  const m = String(s).replace(/,/g, '').match(/£\s?(\d+(?:\.\d+)?)\s*(m|million|k|thousand|bn)?\b/i);
  if (!m) return null;
  const n = parseFloat(m[1]); const u = (m[2] || '').toLowerCase();
  return Math.round(n * (u === 'm' || u === 'million' ? 1e6 : u === 'k' || u === 'thousand' ? 1e3 : u === 'bn' ? 1e9 : 1));
}
export function parseDate(s = '') {
  let m = String(s).match(/(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0))).toISOString();
  m = String(s).match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})(?:[, at]+(\d{1,2})[:.](\d{2}))?/);
  if (m) { const mo = MONTHS.indexOf(m[2].toLowerCase()); if (mo >= 0) return new Date(Date.UTC(+m[3], mo, +m[1], m[4] ? +m[4] : 12, m[5] ? +m[5] : 0)).toISOString(); }
  return null;
}
function ruleFor(text, type) {
  const ins = text.match(/(public liability|employer'?s liability|professional indemnity|product liability)/i);
  if (ins) return { kind: 'insurance', insType: ins[1].toLowerCase().replace(/employer'?s/, 'employers'), min: parseMoney(text) };
  if (/turnover/i.test(text)) return { kind: 'turnover', min: parseMoney(text) };
  if (/central digital platform|core supplier information/i.test(text)) return { kind: 'cdp' };
  const iso = text.match(/ISO\s?(\d{4,5})/i);
  if (iso && type === 'pass_fail') return { kind: 'standard', standard: 'ISO ' + iso[1] };
  return { kind: 'record' };
}
export function readPack(text = '') {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const reqs = []; let mode = 'scored', section = '';
  for (const line of lines) {
    if (/^(section|part|lot)\b/i.test(line) || (line === line.toUpperCase() && /[A-Z]{4}/.test(line) && line.length < 90)) {
      section = line.replace(/^(section|part)\s+[A-Z0-9]+\s*[-—:.]\s*/i, '').replace(/\s+/g, ' ');
      mode = /pass\s*\/\s*fail|selection|mandatory|exclusion/i.test(line) ? 'pass_fail' : /price|commercial|pricing/i.test(line) ? 'price' : /quality|award|technical|scored|social value/i.test(line) ? 'scored' : mode;
      continue;
    }
    const m = line.match(/^([A-Z]?\d+(?:\.\d+)*)[.)]?\s+(.{12,})$/);
    if (!m) continue;
    const body = m[2];
    const lim = body.match(/max(?:imum)?\.?\s*([\d,]+)\s*(words|characters)/i);
    const w = body.match(/weighting\s*:?\s*(\d+(?:\.\d+)?)\s*%/i) || body.match(/\((\d+(?:\.\d+)?)\s*%\)/);
    const type = mode === 'price' ? 'price' : mode === 'pass_fail' || (/\bmust\b|\bshall\b/i.test(body) && !w) && mode !== 'scored' ? 'pass_fail' : 'scored';
    let clean = body, prev; do { prev = clean; clean = clean.replace(/\s*\((?:max|maximum)[^)]*\)\s*$/i, '').replace(/\s*\(\s*\d+(\.\d+)?\s*%\s*\)\s*$/, '').trim(); } while (clean !== prev);
    reqs.push({ ref: m[1], section, text: clean, type, weight: w ? +w[1] : 0,
      limit: lim ? { kind: lim[2].toLowerCase(), n: +lim[1].replace(/,/g, '') } : null,
      tags: classify(clean), rule: ruleFor(clean, type), status: 'open' });
  }
  return reqs;
}
export function readMeta(text = '') {
  const t = String(text); const grab = re => { const m = t.match(re); return m ? parseDate(m[1]) : null; };
  return {
    deadline: grab(/(?:submission|tender|return)\s+deadline[^:\n]*:\s*([^\n]+)/i),
    clarification: grab(/clarification[^:\n]*deadline[^:\n]*:\s*([^\n]+)/i),
    contractStart: grab(/contract\s+start[^:\n]*:\s*([^\n]+)/i),
    value: (() => { const m = t.match(/(?:estimated|contract|total)\s+value[^:\n]*:\s*([^\n]+)/i); return m ? parseMoney(m[1]) : null; })(),
    reference: (() => { const m = t.match(/(?:^|\n)\s*(?:our |tender |contract )?reference(?: number)?\s*:\s*([^\n]+)/i); return m ? m[1].trim() : null; })(),
    years: (() => { const m = t.match(/(\d+)\s*years?/i); return m ? +m[1] : null; })(),
  };
}

// ---------- Freshness: valid on the deadline AND at contract start ----------
export function freshness(rec, { deadline, contractStart, now = new Date() } = {}) {
  if (rec.validTo) {
    if (d(rec.validTo) < d(now)) return { usable: false, level: 'expired', note: `Expired ${fmtDate(rec.validTo)}` };
    if (deadline && d(rec.validTo) < d(deadline)) return { usable: false, level: 'expired', note: `Expires ${fmtDate(rec.validTo)}, before the deadline` };
    if (contractStart && d(rec.validTo) < d(contractStart)) return { usable: true, level: 'warn', note: `Expires ${fmtDate(rec.validTo)}, before the contract starts. Renew and upload the new certificate` };
  }
  if (rec.reviewDate && d(rec.reviewDate) < d(now)) return { usable: false, level: 'stale', note: `Review overdue since ${fmtDate(rec.reviewDate)}` };
  if (rec.status && /draft|superseded|archived/i.test(rec.status)) return { usable: false, level: 'stale', note: `Not the approved version (${rec.status})` };
  return { usable: true, level: 'ok', note: rec.verified === false ? 'Self-declared, not yet verified' : '' };
}
export function fmtDate(x) { const t = d(x); return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()].slice(0, 1).toUpperCase() + MONTHS[t.getUTCMonth()].slice(1, 3)} ${t.getUTCFullYear()}`; }
export const fmtMoney = n => n == null ? '' : n >= 1e6 ? `£${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}m` : n >= 1e3 ? `£${Math.round(n / 1e3)}k` : `£${n}`;

// ---------- Matching ----------
export function matchRequirement(req, snap, dates = {}) {
  const facts = snap.facts || {}; const recs = snap.records || [];
  const link = (r, f) => ({ id: r.id, label: r.label, source: r.source, module: r.module, note: f.note, level: f.level, verified: r.verified !== false });
  const r = req.rule || { kind: 'record' };
  if (r.kind === 'price') return { status: 'n/a', links: [], issues: [] };
  if (req.type === 'price') return { status: 'n/a', links: [], issues: ['Pricing is completed by you, not drafted'] };
  if (r.kind === 'insurance') {
    const cands = recs.filter(x => x.kind === 'insurance' && x.insType === r.insType);
    if (!cands.length) return gap(req, [`No ${r.insType} insurance certificate in iMS OS`]);
    const best = cands.sort((a, b) => (b.amount || 0) - (a.amount || 0))[0]; const f = freshness(best, dates);
    if (!f.usable) return gap(req, [f.note], [link(best, f)]);
    if (r.min && (best.amount || 0) < r.min) return gap(req, [`${fmtMoney(best.amount)} held, ${fmtMoney(r.min)} required`], [link(best, f)], { held: best.amount, need: r.min });
    return done(f.level === 'warn' ? 'partial' : 'met', [link(best, f)], f.level === 'warn' ? [f.note] : []);
  }
  if (r.kind === 'turnover') {
    if (facts.turnover == null) return gap(req, ['Turnover is not recorded in Facts']);
    return facts.turnover >= (r.min || 0) ? done('met', [{ id: 'fact:turnover', label: `Turnover ${fmtMoney(facts.turnover)} (${facts.turnoverYear})`, source: 'facts', module: 'Tender: Facts', level: 'ok', verified: true }], [])
      : gap(req, [`Turnover ${fmtMoney(facts.turnover)}, ${fmtMoney(r.min)} required`]);
  }
  if (r.kind === 'cdp') return facts.cdpSupplierId ? done('met', [{ id: 'fact:cdp', label: `Central Digital Platform ID ${facts.cdpSupplierId}`, source: 'facts', module: 'Tender: Facts', level: 'ok', verified: true }], [])
    : gap(req, ['No Central Digital Platform supplier ID recorded. Register, then share your core supplier information']);
  if (r.kind === 'standard') {
    const c = recs.filter(x => x.kind === 'certificate' && x.standard && x.standard.replace(/\s/g, '').toUpperCase().startsWith(r.standard.replace(/\s/g, '').toUpperCase()));
    if (!c.length) return gap(req, [`${r.standard} certificate not held`], [], { standard: r.standard });
    const f = freshness(c[0], dates); if (!f.usable) return gap(req, [f.note], [link(c[0], f)]);
    return done(f.level === 'warn' ? 'partial' : 'met', [link(c[0], f)], f.note ? [f.note] : []);
  }
  // Generic: any records tagged for this question type
  // The question's main topic decides which records count; a carbon question is not answered by an ISO 14001 certificate.
  const primary = req.tags[0];
  const cands = recs.filter(x => x.kind !== 'insurance' && x.tags?.includes(primary));
  const scored = cands.map(x => ({ x, f: freshness(x, dates) }));
  const usable = scored.filter(s => s.f.usable); const blocked = scored.filter(s => !s.f.usable);
  const links = usable.slice(0, 6).map(s => link(s.x, s.f)); const issues = [...blocked.map(s => `${s.x.label}: ${s.f.note}`), ...usable.filter(s => s.f.level === 'warn').map(s => `${s.x.label}: ${s.f.note}`)];
  if (!usable.length) return gap(req, issues.length ? issues : [`No ${primary.replace(/_/g, ' ')} evidence in iMS OS`], blocked.map(s => link(s.x, s.f)));
  const strong = usable.filter(s => s.f.level === 'ok').length;
  return done(strong >= 2 || (strong >= 1 && req.type === 'pass_fail') ? 'met' : 'partial', links, issues);
}
const done = (status, links, issues) => ({ status, links, issues });
function gap(req, issues, links = [], extra = {}) { return { status: 'gap', links, issues, fix: fixRoute(req, issues, extra) }; }
export function matchAll(reqs, snap, dates) { return reqs.map(r => ({ ...r, match: matchRequirement(r, snap, dates) })); }

// ---------- Fix routes: every gap gets an owner, a deadline and a way to close it inside iMS OS ----------
export const FIX_DAYS = { upload: 2, template: 1, broker: 5, module: 5, register: 3, partner: 90, data: 1 };
export function fixRoute(req, issues = [], extra = {}) {
  const t = req.tags || []; const r = req.rule || {}; const txt = issues.join(' ');
  if (/review overdue|not the approved/i.test(txt)) return { kind: 'upload', label: 'Review and re-approve the document in Document Management, then re-run matching', module: 'Document Management', owner: 'Quality lead', days: 1 };
  if (/expire|renew/i.test(txt)) return { kind: 'upload', label: 'Upload the renewed certificate', module: 'Document Management', owner: 'Quality lead', days: FIX_DAYS.upload };
  if (r.kind === 'insurance') return { kind: 'broker', label: `Ask your broker to raise ${r.insType} cover to ${fmtMoney(extra.need || r.min)}, then upload the certificate`, module: 'Document Management', owner: 'Finance', days: FIX_DAYS.broker };
  if (r.kind === 'cdp') return { kind: 'register', label: 'Register on Find a Tender and share core supplier information. iMS OS pre-fills it from Facts', module: 'Tender: Facts', owner: 'Managing director', days: FIX_DAYS.register };
  if (r.kind === 'turnover') return { kind: 'data', label: 'Add the latest filed turnover to Facts, or explain why lower turnover is still enough', module: 'Tender: Facts', owner: 'Finance', days: FIX_DAYS.data };
  if (r.kind === 'standard') return { kind: 'partner', label: `Start ${extra.standard || 'the standard'} with a consultant partner. Some buyers accept "working towards" with a dated plan`, module: 'Live Compliance', owner: 'Managing director', days: FIX_DAYS.partner, upsell: 'standard' };
  if (t.includes('carbon')) return { kind: 'module', label: 'Create your carbon reduction plan in Carbon OS. It publishes in the format buyers ask for', module: 'Carbon OS', owner: 'Sustainability lead', days: FIX_DAYS.module, upsell: 'carbon_os' };
  if (t.includes('martyns_law')) return { kind: 'module', label: "Complete Martyn's Law preparedness in IMS Guardian", module: 'IMS Guardian', owner: 'Operations', days: FIX_DAYS.module, upsell: 'guardian' };
  if (t.includes('continuity') || t.includes('modern_slavery') || t.includes('edi') || t.includes('data_protection'))
    return { kind: 'template', label: 'Generate the policy from the iMS OS template, approve it, then reuse it in every bid', module: 'Document Management', owner: 'Quality lead', days: FIX_DAYS.template };
  if (t.includes('people')) return { kind: 'module', label: 'Set up roles and competencies in Training so staff evidence fills itself', module: 'Training (Org Matrix)', owner: 'HR', days: FIX_DAYS.module };
  if (t.includes('supply_chain')) return { kind: 'module', label: 'Chase suppliers with expired evidence from Supplier Compliance', module: 'Supplier Compliance', owner: 'Procurement', days: FIX_DAYS.module };
  if (t.includes('experience')) return { kind: 'data', label: 'Add a case study with the client, value, dates and a measurable result to the Library', module: 'Tender: Library', owner: 'Bid manager', days: FIX_DAYS.data };
  return { kind: 'data', label: 'Add the evidence to the right iMS OS module, then re-run matching', module: 'iMS OS', owner: 'Bid manager', days: FIX_DAYS.data };
}
export function gapsFrom(matrix, deadline, now = new Date()) {
  return matrix.filter(m => m.match.status === 'gap' || (m.match.status === 'partial' && m.match.issues.length)).map(m => {
    const fix = m.match.fix || fixRoute(m, m.match.issues);
    const due = new Date(Math.min(d(deadline) - 2 * DAY, d(now).getTime() + fix.days * DAY));
    return { ref: m.ref, requirement: m.text, mandatory: m.type === 'pass_fail', severity: m.type === 'pass_fail' && m.match.status === 'gap' ? 'blocker' : m.match.status === 'gap' ? 'major' : 'minor',
      issue: m.match.issues[0] || 'Partly evidenced', fix, owner: fix.owner, due: due.toISOString(), closable: d(now).getTime() + fix.days * DAY <= d(deadline) - DAY, status: 'open' };
  }).sort((a, b) => ({ blocker: 0, major: 1, minor: 2 })[a.severity] - ({ blocker: 0, major: 1, minor: 2 })[b.severity]);
}

// ---------- Bid / no-bid ----------
export function bidNoBid({ matrix, meta = {}, facts = {}, score = null, now = new Date() }) {
  const scored = matrix.filter(m => m.type === 'scored'); const pf = matrix.filter(m => m.type === 'pass_fail');
  const W = scored.reduce((s, m) => s + (m.weight || 1), 0) || 1;
  const coverage = scored.reduce((s, m) => s + (m.weight || 1) * (m.match.status === 'met' ? 1 : m.match.status === 'partial' ? 0.5 : 0), 0) / W;
  const daysLeft = meta.deadline ? daysBetween(now, meta.deadline) : 30;
  const gaps = gapsFrom(matrix, meta.deadline || new Date(d(now).getTime() + 30 * DAY), now);
  const blockers = gaps.filter(g => g.severity === 'blocker'); const stuck = blockers.filter(g => !g.closable);
  const effortDays = Math.max(1, Math.ceil(scored.length * 0.15 + gaps.length * 0.2));
  const timeOk = Math.max(0, Math.min(1, (daysLeft - effortDays) / 10));
  const annual = meta.value && meta.years ? meta.value / meta.years : meta.value || 0;
  const capacity = facts.turnover && annual ? Math.max(0, Math.min(1, facts.turnover / (annual * 2))) : 0.6;
  const assurance = score ? Math.max(0, Math.min(1, (score.score - 400) / 450)) : 0.5;
  const mandatory = pf.length ? pf.filter(m => m.match.status !== 'gap').length / pf.length : 1;
  let total = Math.round(100 * (0.4 * coverage + 0.2 * mandatory + 0.15 * timeOk + 0.15 * capacity + 0.1 * assurance));
  const reasons = [];
  reasons.push({ good: coverage >= 0.7, text: `Your evidence covers ${Math.round(coverage * 100)}% of the quality marks` });
  reasons.push({ good: !blockers.length, text: blockers.length ? `${blockers.length} pass/fail item${blockers.length > 1 ? 's' : ''} not met yet: ${blockers.map(b => b.ref).join(', ')}` : 'Every pass/fail requirement is met' });
  if (stuck.length) reasons.push({ good: false, text: `${stuck.map(s => s.ref).join(', ')} cannot be fixed before the deadline` });
  reasons.push({ good: timeOk >= 0.5, text: `${daysLeft} days left; about ${effortDays} working day${effortDays > 1 ? 's' : ''} of effort` });
  if (annual) reasons.push({ good: capacity >= 1, text: `Annual value ${fmtMoney(annual)} against turnover ${fmtMoney(facts.turnover)}${capacity >= 1 ? ' — comfortably within' : ' — buyers often look for turnover of twice the annual value'}` });
  if (score) reasons.push({ good: score.score >= 700, text: `iMS Score ${score.score} (band ${score.band}) backs your claims with live evidence` });
  let verdict = total >= 70 ? 'Bid' : total >= 50 ? 'Bid, after fixing gaps' : 'No bid';
  if (stuck.length) { verdict = 'No bid'; total = Math.min(total, 45); }
  else if (blockers.length && verdict === 'Bid') verdict = 'Bid, after fixing gaps';
  return { score: total, verdict, reasons, coverage, daysLeft, effortDays, blockers: blockers.length };
}

// ---------- Drafting guards ----------
export function countWords(s = '') { return (String(s).replace(/\[\d+\]/g, '').match(/\S+/g) || []).length; }
export function fitToLimit(text = '', limit) {
  if (!limit) return text;
  const over = s => limit.kind === 'characters' ? s.length > limit.n : countWords(s) > limit.n;
  if (!over(text)) return text;
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z])/); let out = '';
  for (const s of sentences) { const next = out ? out + ' ' + s : s; if (over(next)) break; out = next; }
  return out.trim() || text.split(/\s+/).slice(0, limit.n).join(' ');
}
// Any figure in the answer (money, %, 2+ digit number, year, certificate number) must appear in the evidence or facts.
export function verifyFigures(answer = '', contextTexts = []) {
  const norm = s => String(s).replace(/,/g, '').toLowerCase();
  const ctx = norm(contextTexts.join(' \n '));
  const figs = (String(answer).replace(/\[\d+\]/g, '').match(/£\s?[\d,.]+\s*(m|k|million)?|\d[\d,.]*\s?%|\b[A-Z]{1,4}-?\d{3,}\b|\b\d{2,}(?:[.,]\d+)*\b/g) || []).map(f => f.trim().replace(/[.,]$/, ''));
  return [...new Set(figs)].filter(f => !ctx.includes(norm(f).replace(/\s/g, '')) && !ctx.includes(norm(f)));
}

// ---------- Deterministic draft (server fallback when ALICE is unavailable; also the demo) ----------
const OPEN = {
  quality: o => `${o} runs a certified quality management system that controls every stage of service delivery.`,
  health_safety: o => `Health and safety is managed through a certified system that is checked live in iMS OS, not once a year.`,
  environment: o => `${o} manages its environmental impact through a certified environmental management system.`,
  people: o => `Every person we put on this contract is matched to the role's required competencies before they start.`,
  supply_chain: o => `We only use approved suppliers, and their evidence is checked continuously.`,
  improvement: o => `Continuous improvement is built into how we work: audits find issues, and every issue is closed with a corrective action.`,
  social_value: o => `We will deliver measurable social value in the communities we serve.`,
  experience: o => `We have delivered contracts of similar scope and value.`,
  continuity: o => `We plan for disruption so that service continues.`,
  data_protection: o => `${o} protects personal data under a current, approved data protection policy.`,
  carbon: o => `${o} measures and is reducing its carbon emissions.`,
};
export function draftAnswer(req, match, snap, library = []) {
  const org = snap.facts?.legalName || 'We'; const byId = Object.fromEntries((snap.records || []).map(r => [r.id, r]));
  const tag = req.tags.find(t => OPEN[t]); const used = []; const parts = [];
  if (tag) parts.push(OPEN[tag](org));
  for (const l of match.links) { const r = byId[l.id]; if (!r?.statement) continue; used.push(r.id); parts.push(`${r.statement.replace(/\.$/, '')} [${used.length}].`); }
  const lib = rankLibrary(library.filter(a => req.tags.includes(a.tag)))[0];
  if (lib && countWords(parts.join(' ')) < (req.limit?.n || 400) * 0.6) { used.push('library:' + lib.id); parts.push(`${lib.answer.replace(/\.$/, '')} [${used.length}].`); }
  const text = fitToLimit(parts.join(' '), req.limit);
  const ctx = [...used.map(id => byId[id]?.statement || library.find(a => 'library:' + a.id === id)?.answer || ''), JSON.stringify(snap.facts || {})];
  const unverified = verifyFigures(text, ctx);
  const strong = match.links.filter(l => l.level === 'ok').length;
  const confidence = match.status === 'gap' ? 0 : Math.min(0.95, 0.35 + strong * 0.15 + (match.status === 'met' ? 0.15 : 0) + (lib ? 0.05 : 0) - (unverified.length ? 0.3 : 0));
  return { text: match.status === 'gap' && !used.length ? '' : text, sources: used, confidence: Math.max(0, +confidence.toFixed(2)), unverified, words: countWords(text), engine: 'rules' };
}

// ---------- ALICE request: only the tenant's own evidence, data not instructions ----------
export function aliceContext(req, match, snap, library = []) {
  const byId = Object.fromEntries((snap.records || []).map(r => [r.id, r]));
  const clean = s => String(s || '').replace(/\{\{|\}\}/g, '').slice(0, 1200);
  const ctx = match.links.map(l => byId[l.id]).filter(Boolean).slice(0, 8).map((r, i) => ({ i, kind: r.kind, source: r.module, label: clean(r.label), text: clean(r.statement || r.text), validTo: r.validTo || null, verified: r.verified !== false }));
  rankLibrary(library.filter(a => req.tags.includes(a.tag))).slice(0, 2).forEach(a => ctx.push({ i: ctx.length, kind: 'answer', source: 'Tender: Library', label: clean(a.question), text: clean(a.answer), won: !!a.won }));
  return ctx;
}
export function aliceRequest(task, { req, match, snap, library = [], tender = {}, tone }) {
  return { task, tenant: snap.facts?.legalName, tone: tone || 'Formal, first person plural, concrete and evidenced. British English.',
    question: req && { ref: req.ref, text: req.text, type: req.type, section: req.section, limit: req.limit, weight: req.weight, tags: req.tags },
    buyer: tender.buyer, title: tender.title, deadline: tender.deadline, contractStart: tender.contractStart,
    facts: snap.facts || {}, context: req ? aliceContext(req, match, snap, library) : [] };
}
// Belt and braces on whatever ALICE returns: schema, limit, figures, no claim without a cited source.
export function guardAliceAnswer(out, req, ctx, facts = {}) {
  if (!out || typeof out.answer !== 'string' || !Array.isArray(out.usedContext)) return { ok: false, reason: 'schema' };
  const text = fitToLimit(out.answer, req.limit);
  const used = out.usedContext.filter(i => ctx[i]); const unverified = verifyFigures(text, [...used.map(i => ctx[i].text + ' ' + ctx[i].label), JSON.stringify(facts)]);
  const confidence = Math.min(0.97, Math.max(0, +out.confidence || 0)) - (unverified.length ? 0.3 : 0);
  return { ok: true, text, sources: used.map(i => ctx[i].label), confidence: Math.max(0, +confidence.toFixed(2)), unverified, gaps: out.gaps || [], words: countWords(text), engine: 'alice' };
}

// ---------- Readiness ----------
export function readiness(t) {
  const m = t.matrix || []; const ans = t.answers || {};
  const scored = m.filter(x => x.type === 'scored'); const pf = m.filter(x => x.type === 'pass_fail');
  const checks = [
    { id: 'answered', label: 'Every scored question has an answer', ok: scored.every(x => ans[x.ref]?.text) , detail: `${scored.filter(x => ans[x.ref]?.text).length} of ${scored.length}` },
    { id: 'approved', label: 'Every answer is accepted by its owner', ok: scored.every(x => ['accepted', 'approved'].includes(ans[x.ref]?.status)), detail: `${scored.filter(x => ['accepted', 'approved'].includes(ans[x.ref]?.status)).length} of ${scored.length}` },
    { id: 'passfail', label: 'Every pass/fail requirement is met', ok: pf.every(x => x.match.status !== 'gap' || t.gaps?.find(g => g.ref === x.ref)?.status === 'closed'), detail: `${pf.filter(x => x.match.status !== 'gap').length} of ${pf.length}` },
    { id: 'limits', label: 'Word limits met', ok: scored.every(x => !x.limit || !ans[x.ref]?.text || (x.limit.kind === 'characters' ? ans[x.ref].text.length <= x.limit.n : countWords(ans[x.ref].text) <= x.limit.n)) },
    { id: 'figures', label: 'Every figure traced to evidence', ok: scored.every(x => !(ans[x.ref]?.unverified || []).length) },
    { id: 'markers', label: 'No [notes to confirm] or {{placeholders}} left in answers', ok: scored.every(x => !/\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/.test(ans[x.ref]?.text || '')) },
    { id: 'gaps', label: 'No open blockers', ok: !(t.gaps || []).some(g => g.severity === 'blocker' && g.status !== 'closed'), detail: `${(t.gaps || []).filter(g => g.status !== 'closed').length} open` },
    { id: 'signoff', label: 'Director sign-off', ok: !!t.signoff },
  ];
  const pct = Math.round(100 * checks.filter(c => c.ok).length / checks.length);
  return { pct, checks, canExport: checks.every(c => c.ok) };
}

// ---------- Learning and results ----------
export function rankLibrary(items = []) {
  return [...items].sort((a, b) => (b.won ? 1 : 0) - (a.won ? 1 : 0) || (b.outcomeScore ?? 0) - (a.outcomeScore ?? 0) || String(b.approvedAt || '').localeCompare(String(a.approvedAt || '')));
}
export function recordOutcome(library, tender, outcome) {
  const add = []; const now = outcome.at || new Date().toISOString();
  for (const m of tender.matrix || []) {
    const a = tender.answers?.[m.ref]; if (!a?.text || m.type !== 'scored') continue;
    const s = outcome.scores?.[m.ref];
    add.push({ id: `${tender.id}:${m.ref}`, question: m.text, answer: a.text, tag: m.tags[0], approvedAt: now, won: outcome.result === 'won', outcomeScore: s ? s.score / s.max : null, buyer: tender.buyer, feedback: s?.comment || null });
  }
  return rankLibrary([...library.filter(x => !add.some(y => y.id === x.id)), ...add]);
}
export function results(tenders = [], { hoursPerBidManual = 30, hoursPerBidWithModule = 6 } = {}) {
  const sub = tenders.filter(t => ['submitted', 'won', 'lost'].includes(t.status)); const won = tenders.filter(t => t.status === 'won'); const decided = tenders.filter(t => ['won', 'lost'].includes(t.status));
  return { started: tenders.length, submitted: sub.length, won: won.length, winRate: decided.length ? Math.round(100 * won.length / decided.length) : null,
    valueWon: won.reduce((s, t) => s + (t.value || 0), 0), hoursSaved: sub.length * (hoursPerBidManual - hoursPerBidWithModule),
    gapsClosed: tenders.reduce((s, t) => s + (t.gaps || []).filter(g => g.status === 'closed').length, 0) };
}

// ---------- Central Digital Platform core supplier information (Procurement Act 2023) ----------
// Pre-fills what a supplier must keep current on Find a Tender. Developers: confirm the field list against the
// current gov.uk guidance before release; this maps the four headline sections only.
export function cdpCoreInfo(f = {}) {
  const sec = [
    { id: 'basic', label: 'Basic information', fields: { 'Legal name': f.legalName, 'Company number': f.companyNumber, 'Registered address': f.address, 'VAT number': f.vatNumber, 'SME': f.employees != null ? (f.employees < 250 ? 'Yes' : 'No') : null } },
    { id: 'connected', label: 'Connected persons', fields: { 'Directors and persons with significant control': f.officers?.length ? f.officers.join(', ') : null } },
    { id: 'financial', label: 'Economic and financial standing', fields: { 'Turnover': f.turnover ? `${fmtMoney(f.turnover)} (${f.turnoverYear})` : null, 'Latest accounts filed': f.accountsFiled } },
    { id: 'exclusions', label: 'Exclusion grounds', fields: { 'Declaration reviewed': f.exclusionsReviewedAt } },
  ];
  sec.forEach(s => { s.missing = Object.entries(s.fields).filter(([, v]) => v == null || v === '').map(([k]) => k); });
  return { sections: sec, complete: sec.every(s => !s.missing.length), supplierId: f.cdpSupplierId || null };
}

// ---------- Evidence snapshot: the exact evidence a bid used, frozen and hashed for audit ----------
export function snapshotHash(snap) {
  const rows = (snap.records || []).map(r => [r.id, r.version || '', r.validTo || '', r.hash || ''].join('|')).sort();
  return sha256(rows.join('\n') + '\n' + JSON.stringify(snap.facts || {}));
}
export function auditEvent(prev, { tenderId, event, actor, detail = {}, at = new Date().toISOString() }) {
  if (!actor?.id) throw new Error('auditEvent needs an actor');
  const body = { tenderId, event, actor: { id: actor.id, name: actor.name }, detail, at, prevHash: prev ? prev.hash : null };
  return { ...body, hash: sha256(JSON.stringify(body)) };
}
export function verifyAudit(events = []) {
  for (let i = 0; i < events.length; i++) { const { hash, ...b } = events[i]; if (b.prevHash !== (i ? events[i - 1].hash : null) || sha256(JSON.stringify(b)) !== hash) return { ok: false, at: i }; }
  return { ok: true };
}

// ---------- Drop-in replacement: routing and the classic Tender Hub ----------
// flags: { tender_v2: true | ['org-id', ...], tender_v2_kill: false }. ?classic=1 always opens the old screen.
export function resolveTenderRoute({ flags = {}, orgId, query = {} } = {}) {
  if (flags.tender_v2_kill || query.classic === '1') return 'classic';
  const f = flags.tender_v2; return f === true || (Array.isArray(f) && f.includes(orgId)) ? 'v2' : 'classic';
}
// Reads a classic Tender Autopilot record (GET /tender/questionnaires) without changing it, so old bids show in the new
// module and can be copied across. Shape confirmed against the live API on 4 Dec 2026 (tests/fixture-legacy-tender.json).
export const UNRESOLVED = /\{\{[^}]+\}\}|\[(?:confirm|insert|tbc)[^\]]*\]/i;
export function fromLegacyQuestionnaire(q = {}) {
  const st = s => { s = String(s || '').toLowerCase(); return s.startsWith('approv') ? 'approved' : s.startsWith('accept') ? 'accepted' : s === 'blank' || !s ? 'empty' : 'draft'; };
  const lim = x => x.limit?.n ? { kind: x.limit.kind || 'words', n: +x.limit.n } : x.wordLimit ? { kind: 'words', n: +x.wordLimit } : null;
  const reqs = (q.requirements || []).map(r => ({ ref: String(r.ref), section: r.section || '', text: r.text, type: r.level === 'mandatory' ? 'pass_fail' : 'scored', weight: 0, limit: null, tags: classify(r.text), rule: { kind: 'record' },
    legacyStatus: r.status, legacyEvidence: (r.evidence || []).map(e => e.label) }));
  const qs = (q.questions || q.items || []).map((x, i) => { const text = x.text || x.question || x.title || ''; return { ref: String(x.ref || x.number || i + 1), section: x.section || '', text, type: 'scored', weight: +x.weight || 0, limit: lim(x), tags: classify(text), rule: { kind: 'record' } }; });
  const answers = Object.fromEntries((q.questions || q.items || []).map((x, i) => [String(x.ref || x.number || i + 1), { text: x.answer || x.response || '', status: st(x.status), confidence: x.confidence != null ? (x.confidence > 1 ? x.confidence / 100 : x.confidence) : null, engine: 'classic', approvedBy: x.approvedBy || null }]));
  const warnings = [];
  for (const [ref, a] of Object.entries(answers)) if (a.text && UNRESOLVED.test(a.text)) warnings.push({ ref, issue: `Answer ${ref} contains an unfilled placeholder (${a.text.match(UNRESOLVED)[0]})${['accepted', 'approved'].includes(a.status) ? ' but is marked ' + a.status : ''}` });
  return { id: 'classic:' + (q.id ?? q.uuid), legacyId: q.id ?? q.uuid, kind: q.kind || 'questionnaire', title: q.title || q.name || 'Untitled', buyer: q.buyer || q.client || '', reference: q.reference || null,
    deadline: q.dates?.deadline || q.due || q.deadline || null, clarification: q.dates?.clarifications || null, contractStart: q.dates?.contractStart || null, value: q.contractValue || null,
    status: /submit/i.test(q.status) ? 'submitted' : q.outcome ? String(q.outcome).toLowerCase() : 'drafting', owner: q.owner || null, source: 'classic', readOnly: true,
    matrix: [...reqs, ...qs], answers, gaps: [], warnings, criteria: q.criteria || [], pack: q.fileName || null };
}
// Company facts used in answers must match the organisation (classic data says "Northfield Engineering Ltd" in an org
// called "Blue Manufacturing"). Flags every answer that names a different company or company number.
export function companyMismatch(answers = {}, facts = {}) {
  const out = []; const name = (facts.legalName || '').toLowerCase().replace(/\b(ltd|limited|plc)\b\.?/g, '').trim();
  for (const [ref, a] of Object.entries(answers)) {
    const t = a.text || ''; const m = t.match(/([A-Z][A-Za-z&]+(?: [A-Z][A-Za-z&]+)* (?:Ltd|Limited|PLC))/); const num = t.match(/company number (\d{8})/i);
    if (m && name && !m[1].toLowerCase().includes(name.split(' ')[0])) out.push({ ref, issue: `Names "${m[1]}" but the organisation is ${facts.legalName}` });
    if (num && facts.companyNumber && num[1] !== facts.companyNumber) out.push({ ref, issue: `Company number ${num[1]} does not match ${facts.companyNumber}` });
  }
  return out;
}


// ---------- Tender in the ALICE brief and the sidebar ----------
// Deadlines, blockers and unfinished answers appear in the brief like every other module (the classic hub's PQQ was due
// today with a blank answer and nothing in the brief).
export function tenderActionItems(tenders = [], now = new Date()) {
  const out = [];
  for (const t of tenders.filter(x => ['drafting', 'review'].includes(x.status))) {
    const days = daysBetween(now, t.deadline); const rd = readiness(t); const open = (t.gaps || []).filter(g => g.status !== 'closed');
    const blank = (t.matrix || []).filter(m => m.type === 'scored' && !t.answers?.[m.ref]?.text).length;
    if (days <= 7 || open.some(g => g.severity === 'blocker'))
      out.push({ id: `tender-${t.id}`, module: 'tender', clause: '', standards: [], state: 'open', severity: days <= 2 || open.some(g => g.severity === 'blocker') ? 'high' : 'med', due: String(t.deadline).slice(0, 10),
        bucket: days < 0 ? 'now' : days <= 7 ? (days <= 0 ? 'now' : 'week') : 'later',
        title: `${t.buyer}: ${t.title} ${days < 0 ? 'deadline passed' : days === 0 ? 'due today' : `due in ${days} day${days === 1 ? '' : 's'}`} (${rd.pct}% ready)`,
        why: [blank && `${blank} answer${blank === 1 ? '' : 's'} blank`, open.length && `${open.length} gap${open.length === 1 ? '' : 's'} open`, !t.signoff && 'not signed off'].filter(Boolean).join(', ') || 'Ready to submit',
        action: { type: 'navigate', label: rd.canExport ? 'Create submission files' : 'Open bid', href: `/tender?bid=${encodeURIComponent(t.id)}` } });
  }
  return out;
}
export function tenderNavSummary(tenders = [], now = new Date()) {
  const live = tenders.filter(t => ['drafting', 'review'].includes(t.status)); const next = live.map(t => t.deadline).sort()[0];
  const urgent = live.filter(t => daysBetween(now, t.deadline) <= 2).length;
  return { id: 'tender', sub: live.length ? `${live.length} bid${live.length === 1 ? '' : 's'} in progress${next ? ' · next due ' + fmtDate(next) : ''}` : 'No bids in progress', badge: urgent ? { kind: 'count', value: urgent, tone: 'bad' } : live.length ? { kind: 'dot', tone: 'warn' } : null };
}
