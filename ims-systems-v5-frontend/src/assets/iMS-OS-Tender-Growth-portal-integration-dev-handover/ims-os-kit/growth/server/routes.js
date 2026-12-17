// Growth: Opportunities + Trust Centre API. Express + MongoDB, behind the `growth_v1` flag per organisation.
// New collections only (growth_*, trust_*); existing data is read through `internal`, never written directly.
//
//   import { growthRouter } from './growth/server/routes.js';
//   const growth = growthRouter({ db, storage, flags, bus, internal });
//   app.use('/api/v1/growth', authenticate, growth.router(express));     // signed-in
//   app.use('/api/v1/public', growth.publicRouter(express));             // trust page + buyer requests (no sign-in)
//   app.post('/api/v1/inbound/email', express.json({ limit: '25mb' }), growth.inboundEmail);   // inbound email webhook
//   app.post('/api/v1/inbound/tenders/:provider', express.raw({ type: '*/*', limit: '5mb' }), growth.providerWebhook);   // optional aggregator push
//   cron: */5 * * * * growth.jobs.ingest()   (runs only the portals that are due)   30 7 * * 1-5 growth.jobs.digest()   0 6 * * * growth.jobs.reminders()
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { cite, recheck, gate, appendix, proofPayload, readProof, publicProof } from '../bids/citations.js';
import { assess, levers, investorView } from '../value/value.js';
import { normaliseContract, suggestRequirements, wonSummary, fromTender, toValueContracts, HOW } from '../won/contracts.js';
import { reviewModel, act, portalCopy, fullText } from '../bids/review.js';
import { ingest as fetchNotices } from '../opportunities/ingest.js';
import { match, renewals, digest } from '../opportunities/match.js';
import { extractRequirements } from '../opportunities/requirements.js';
import { parseForwarded, orgFromAddress, inboxAddress } from '../opportunities/inbox.js';
import { OGL_ATTRIBUTION } from '../opportunities/ocds.js';
import { runPortal, duePortals, scheduleFrom, portalStatus } from '../opportunities/pipeline.js';
import { validateSearch, alertsFor } from '../opportunities/alerts.js';
import { mergeOpportunity, findExisting, dedupHash } from '../opportunities/dedup.js';
import { PORTALS } from '../opportunities/portals/index.js';
import { aggregatorAdapter } from '../opportunities/portals/aggregator.js';
import { TYPES, TYPE, validate, status, readiness, toEvidence, publicView, reminders, suggestType } from '../trust/documents.js';

export function growthRouter({ db, storage, flags, bus, internal = {}, log = console, now = () => new Date(), inboundSecret = process.env.INBOUND_EMAIL_SECRET, fetchImpl, proofSecret = process.env.PROOF_LINK_SECRET, publicBase = 'https://trust.ims-os.com', rawStore = null, portalKeys = {}, portalSettings = {}, providers = [], sleep }) {
  const opps = db.collection('growth_opportunities'), matches = db.collection('growth_matches'), profiles = db.collection('growth_profiles'), state = db.collection('growth_state');
  const savedC = db.collection('growth_saved_searches'), alertsC = db.collection('growth_alerts');
  // Optional commercial aggregators: each provider becomes one more portal (off until switched on in portalSettings)
  for (const p of providers) PORTALS[`agg:${p.id}`] = aggregatorAdapter(p);
  const schedule = () => { const s = scheduleFrom(portalSettings); for (const p of providers) s[`agg:${p.id}`] = { on: false, intervalMin: p.intervalMin || 60, ...(portalSettings[`agg:${p.id}`] || {}) }; return s; };
  // Attribution for whatever portals a list contains (OGL for UK portals; TED and SAM.gov have their own lines)
  const attributionFor = rows => { const lines = new Set([OGL_ATTRIBUTION]); for (const x of rows) { const a = PORTALS[String(x?.source || '')]?.attribution; if (a && x.source !== 'inbox') lines.add(a); } return [...lines].join(' '); };
  const docs = db.collection('trust_documents'), settingsC = db.collection('trust_settings'), views = db.collection('trust_views'), requests = db.collection('trust_requests'), feedback = db.collection('growth_feedback');
  // Fail closed: a flag service error means "off", never a crash
  const on = async orgId => { try { return !!(orgId && await flags?.isOn?.('growth_v1', { orgId })); } catch { return false; } };
  const orgOf = req => String(req.user?.orgId ?? '');
  // Logging to the existing Activity Log must never break a request
  const activity = async (req, e) => { try { await internal.logActivity?.(req, e); } catch (err) { log?.warn?.('growth: activity log failed', err?.message); } };
  // Public endpoints (trust page, buyer requests, proof and investor links) are rate limited per IP. Pass your own
  // limiter (e.g. the app's Redis one) as `publicLimiter`; the default is in-memory, per process.
  const hits = new Map();
  const limit = (max, windowMs) => (req, res, next) => { const k = `${max}:${req.ip}`; const t = Date.now(); const h = (hits.get(k) || []).filter(x => t - x < windowMs); h.push(t); hits.set(k, h); if (hits.size > 5e4) hits.clear(); return h.length > max ? res.status(429).json({ error: 'Too many requests. Try again in a minute.' }) : next(); };
  const changed = (orgId, modules = ['growth']) => bus?.publish?.(orgId, 'module.summary.changed', { modules });

  const citesC = db.collection('growth_citations');
  // Records an answer can cite: the Tender evidence snapshot (other modules, read only) plus Trust Centre documents
  const docRecord = x => ({ id: 'trust:' + x.id, kind: TYPE[x.type]?.amount ? 'insurance' : TYPE[x.type]?.group === 'policy' ? 'policy' : 'certificate', source: 'trust', module: 'Trust Centre',
    label: TYPE[x.type]?.label || x.type, issuer: x.issuer || null, validTo: x.validTo || null, reviewDate: x.reviewedAt && TYPE[x.type]?.review ? new Date(new Date(x.reviewedAt).setUTCMonth(new Date(x.reviewedAt).getUTCMonth() + TYPE[x.type].review)).toISOString().slice(0, 10) : null,
    amount: x.amount || null, verified: !!x.verifiedAt, verifiedBy: x.verifiedBy || null, hash: x.sha256 || x.id, archived: !!x.archived, statement: [TYPE[x.type]?.label, x.issuer, x.amount ? `£${x.amount}` : '', x.validTo ? `valid to ${x.validTo}` : ''].filter(Boolean).join(' ') });
  async function citable(orgId) { const snap = (await internal.evidenceSnapshot?.(orgId).catch?.(() => null)) || {}; const d = await docs.find({ orgId }).toArray(); return [...(snap.records || []), ...d.map(docRecord)]; }
  const sign = body => createHmac('sha256', String(proofSecret)).update(body).digest('base64url');
  const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
  const proofUrlFor = (orgId, tenderId) => proofSecret ? ({ recordId, rev }) => `${publicBase}/proof/${proofPayload({ orgId, recordId, rev, tenderId }, sign)}` : null;
  const datesOf = b => ({ deadline: b.deadline || null, contractStart: b.contractStart || null, now: now() });

  // ---------- Business value ----------
  const contractsC = db.collection('growth_contracts');
  const valueC = db.collection('growth_value'), sharesC = db.collection('growth_value_shares');
  const num = (x, max = 1e12) => (Number.isFinite(+x) && +x >= 0 && +x <= max ? +x : null);
  function cleanFinancials(b = {}) {
    const e = {}; const out = { years: [], customers: [], contracts: [], multiple: null };
    for (const y of [].concat(b.years || []).slice(0, 6)) { const r = num(y.revenue), eb = Number.isFinite(+y.ebitda) && Math.abs(+y.ebitda) < 1e12 ? +y.ebitda : null; if (!y.year || r == null) { e.years = 'Each year needs a label and revenue'; break; } out.years.push({ year: String(y.year).slice(0, 12), revenue: r, ebitda: eb }); }
    for (const c of [].concat(b.customers || []).slice(0, 300)) { const r = num(c.revenue); if (!c.name || r == null) { e.customers = 'Each customer needs a name and revenue'; break; } out.customers.push({ name: String(c.name).slice(0, 120), revenue: r, recurring: !!c.recurring, aggregate: !!c.aggregate, count: num(c.count, 1e5) || 0 }); }
    for (const c of [].concat(b.contracts || []).slice(0, 500)) { if (!c.title || num(c.annualValue) == null || isNaN(Date.parse(c.start)) || isNaN(Date.parse(c.end)) || c.end < c.start) { e.contracts = 'Each contract needs a title, an annual value and start and end dates'; break; } out.contracts.push({ id: String(c.id || randomUUID()), buyer: String(c.buyer || '').slice(0, 120), title: String(c.title).slice(0, 200), annualValue: +c.annualValue, start: c.start, end: c.end, requires: [].concat(c.requires || []).filter(k => TYPE[k] || ['training', 'incidents', 'risks', 'loler'].includes(k)).slice(0, 20), source: 'manual' }); }
    if (b.multiple) { const lo = num(b.multiple.low, 50), hi = num(b.multiple.high, 50); if (!lo || !hi || hi < lo) e.multiple = 'Multiple range: a low and a high between 0 and 50, low first'; else out.multiple = { low: lo, high: hi, source: String(b.multiple.source || 'Set by the owner').slice(0, 120) }; }
    return { out, errors: Object.keys(e).length ? e : null };
  }
  // Evidence for the checklist: Trust Centre documents (keyed by type) + other modules (internal.valueEvidence) + the financials themselves
  async function valueInputs(orgId) {
    const v = (await valueC.findOne({ orgId })) || {}; const d = await docs.find({ orgId, archived: { $ne: true } }).toArray();
    const ev = d.map(x => ({ ...docRecord(x), key: x.type })); for (const e of (await internal.valueEvidence?.(orgId).catch?.(() => [])) || []) ev.push(e);
    const f = v.financials || { years: [], customers: [], contracts: [] }; if (f.years?.length) ev.push({ key: 'financials', id: 'value:financials', label: `Revenue and EBITDA, ${f.years.length} years`, module: 'Growth › Business value', verified: v.source === 'accounting' });
    const manual = toValueContracts(await contractsC.find({ orgId, archived: { $ne: true } }).toArray());
    const won = [...((await internal.wonContracts?.(orgId).catch?.(() => [])) || []), ...manual.filter(c => c.source === 'growth')]; f.contracts = [...(f.contracts || []), ...manual.filter(c => c.source !== 'growth')]; if (won.length || f.contracts?.length) ev.push({ key: 'contracts', id: 'growth:contracts', label: `Contract register · ${won.length + (f.contracts?.length || 0)} contracts`, module: 'Growth › Won work', verified: true });
    const org = (await internal.getOrg?.(orgId)) || {};
    return { financials: { ...f, contracts: [...won.map(c => ({ ...c, source: 'growth' })), ...(f.contracts || [])] }, evidence: ev, score: org.score || (org.rating ? { value: org.rating, band: org.rating >= 850 ? 'A' : org.rating >= 700 ? 'B' : org.rating >= 550 ? 'C' : org.rating >= 400 ? 'D' : 'E', tier: org.tier ?? null } : null), applies: v.applies || [], org };
  }

  async function evidenceFor(orgId) { const d = await docs.find({ orgId, archived: { $ne: true } }).toArray(); return toEvidence(d, now(), (await internal.moduleEvidence?.(orgId)) || {}); }
  async function orgCtx(orgId) { const p = (await profiles.findOne({ orgId })) || { orgId, cpv: [], keywords: [], regions: [] }; return { id: orgId, profile: p, evidence: await evidenceFor(orgId) }; }
  async function rematch(orgId, list) {
    const ctx = await orgCtx(orgId); const out = [];
    for (const o of list) { if (o.orgId && o.orgId !== orgId) continue; const m = match(o, ctx, now()); const prev = await matches.findOne({ orgId, oppId: o.id });
      await matches.updateOne({ orgId, oppId: o.id }, { $set: { ...m, state: prev?.state || 'new', updatedAt: now().toISOString(), firstSeen: prev?.firstSeen || now().toISOString() } }, { upsert: true }); out.push(m); }
    return out;
  }

  const router = express => {
    const r = express.Router();
    r.use(async (req, res, next) => { if (!req.user?.orgId) return res.status(401).json({ error: 'Sign in' }); return (await on(orgOf(req))) ? next() : res.status(404).json({ error: 'Growth is not switched on for this organisation' }); });
    // Any unexpected error inside a Growth route returns a clean 500 and is logged; it never reaches other modules
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) { const orig = r[m].bind(r); r[m] = (path, ...hs) => orig(path, ...hs.map(h => typeof h === 'function' && h.length < 4 ? (req, res, next) => Promise.resolve(h(req, res, next)).catch(err => { log?.error?.('growth route failed', req.path, err?.message); if (!res.headersSent) res.status(500).json({ error: 'Something went wrong in Growth. Try again.' }); }) : h)); }
    // Opportunities, best first, with the reasons. ?action=bid|close-gap|prepare|track &min=60 &q=crane &sort=score|deadline|value
    r.get('/opportunities', async (req, res) => {
      const orgId = orgOf(req); const ms = await matches.find({ orgId, state: { $ne: 'dismissed' } }).toArray(); const ids = ms.map(m => m.oppId);
      const os = new Map((await opps.find({ id: { $in: ids } }).toArray()).map(o => [o.id, o]));
      let rows = ms.map(m => ({ ...m, opportunity: strip(os.get(m.oppId)) })).filter(x => x.opportunity);
      if (req.query.action) rows = rows.filter(x => x.action === req.query.action);
      if (req.query.min) rows = rows.filter(x => x.score >= +req.query.min);
      if (req.query.q) { const q = String(req.query.q).toLowerCase(); rows = rows.filter(x => `${x.opportunity.title} ${x.opportunity.buyer.name}`.toLowerCase().includes(q)); }
      const sort = { deadline: (a, b) => String(a.opportunity.deadline || '9').localeCompare(String(b.opportunity.deadline || '9')), value: (a, b) => (b.opportunity.value?.amount || 0) - (a.opportunity.value?.amount || 0) }[req.query.sort] || ((a, b) => b.score - a.score);
      rows.sort(sort);
      res.json({ data: rows.slice(0, +req.query.limit || 50), attribution: attributionFor(rows.map(x => x.opportunity)), inbox: inboxAddress((await settingsC.findOne({ orgId }))?.slug || orgId) });
    });
    r.get('/opportunities/:id', async (req, res) => { const o = await opps.findOne({ id: req.params.id }); if (!o || (o.orgId && o.orgId !== orgOf(req))) return res.status(404).json({ error: 'Not found' });
      res.json({ data: { opportunity: strip(o), match: await matches.findOne({ orgId: orgOf(req), oppId: o.id }) }, attribution: o.source === 'inbox' ? null : attributionFor([o]) }); });
    // Start a bid: hands the notice to Tender v2 (internal.createTender) with its documents and requirements
    r.post('/opportunities/:id/start-bid', async (req, res) => {
      const orgId = orgOf(req); const o = await opps.findOne({ id: req.params.id }); if (!o || (o.orgId && o.orgId !== orgId)) return res.status(404).json({ error: 'Not found' });
      const m = await matches.findOne({ orgId, oppId: o.id }); if (m?.tenderId) return res.json({ data: { tenderId: m.tenderId, existing: true } });
      const tender = await internal.createTender?.({ orgId, userId: req.user.id, title: o.title, buyer: o.buyer.name, deadline: o.deadline, value: o.value?.amount ?? null, sourceUrl: o.url, documents: o.documents, requirements: m?.requirements || extractRequirements(o.text || ''), opportunityId: o.id });
      if (!tender?.id) return res.status(502).json({ error: 'Could not create the bid. Please try again.' });
      await matches.updateOne({ orgId, oppId: o.id }, { $set: { state: 'bidding', tenderId: tender.id, startedBy: req.user.id, startedAt: now().toISOString() } }, { upsert: true });
      await activity(req, { module: 'tender', action: 'created', record: { id: tender.id, title: o.title }, detail: `From ${o.sourceName}` }); changed(orgId, ['growth', 'tender', 'dashboard']);
      res.status(201).json({ data: { tenderId: tender.id } });
    });
    // "Not relevant" teaches the matcher: a reason of buyer|too-big|too-small|wrong-work|region adjusts the profile
    r.post('/opportunities/:id/feedback', async (req, res) => {
      const orgId = orgOf(req), { relevant = false, reason = null } = req.body || {}; const o = await opps.findOne({ id: req.params.id }); if (!o) return res.status(404).json({ error: 'Not found' });
      await feedback.insertOne({ orgId, oppId: o.id, relevant: !!relevant, reason, by: req.user.id, at: now().toISOString() });
      if (!relevant) { await matches.updateOne({ orgId, oppId: o.id }, { $set: { state: 'dismissed' } }); if (reason === 'buyer') await profiles.updateOne({ orgId }, { $addToSet: { excludeBuyers: o.buyer.name } }, { upsert: true }); }
      res.json({ data: { ok: true } });
    });
    r.get('/renewals', async (req, res) => { const ctx = await orgCtx(orgOf(req)); res.json({ data: renewals(await opps.find({ stage: 'award' }).toArray(), ctx, now()), attribution: OGL_ATTRIBUTION }); });
    // Saved searches and alerts (per user). Alerts are raised by the ingest job as notices arrive or change.
    r.get('/saved-searches', async (req, res) => res.json({ data: (await savedC.find({ orgId: orgOf(req), userId: String(req.user.id) }).toArray()).filter(x => x.active !== false) }));
    r.post('/saved-searches', async (req, res) => {
      const v = validateSearch(req.body || {}); if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
      const n = (await savedC.find({ orgId: orgOf(req), userId: String(req.user.id), active: true }).toArray()).length; if (n >= 25) return res.status(400).json({ error: 'You can keep up to 25 saved searches' });
      const doc = { id: randomUUID(), orgId: orgOf(req), userId: String(req.user.id), ...v.search, createdAt: now().toISOString() }; await savedC.insertOne(doc);
      await activity(req, { module: 'growth', action: 'saved-search.created', label: doc.name }); res.status(201).json({ data: doc });
    });
    r.patch('/saved-searches/:id', async (req, res) => {
      const cur = await savedC.findOne({ id: req.params.id, orgId: orgOf(req), userId: String(req.user.id) }); if (!cur) return res.status(404).json({ error: 'Not found' });
      const { id, orgId, userId, createdAt, ...keep } = cur;
      const v = validateSearch({ ...keep, ...(req.body || {}) }); if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
      await savedC.updateOne({ id: cur.id }, { $set: { ...v.search, updatedAt: now().toISOString() } }); res.json({ data: { ...cur, ...v.search } });
    });
    r.delete('/saved-searches/:id', async (req, res) => {
      const cur = await savedC.findOne({ id: req.params.id, orgId: orgOf(req), userId: String(req.user.id) }); if (!cur) return res.status(404).json({ error: 'Not found' });
      await savedC.updateOne({ id: cur.id }, { $set: { active: false, deletedAt: now().toISOString() } }); res.json({ data: { ok: true } });
    });
    r.get('/alerts', async (req, res) => res.json({ data: (await alertsC.find({ orgId: orgOf(req), userId: String(req.user.id) }).sort({ at: -1 }).limit(100).toArray()) }));
    // Where notices come from, and whether each feed is healthy (read only)
    r.get('/sources', async (req, res) => res.json({ data: await portalStatus(state, schedule(), now()) }));
    // Match profile: what the business does and where. Keywords and CPV codes; ALICE suggests them from the website and past bids
    r.get('/profile', async (req, res) => res.json({ data: (await profiles.findOne({ orgId: orgOf(req) })) || { cpv: [], keywords: [], regions: [] } }));
    r.put('/profile', async (req, res) => {
      const b = req.body || {}; const e = {};
      const cpv = [].concat(b.cpv || []).map(String); if (cpv.some(c => !/^\d{2,8}$/.test(c))) e.cpv = 'CPV codes are 2–8 digits, e.g. 50532 for repair of lifting equipment';
      const regions = [].concat(b.regions || []).map(x => String(x).toUpperCase()); if (regions.some(x => !/^UK[C-N]?\w{0,3}$/.test(x))) e.regions = 'Use UK region codes such as UKG (West Midlands)';
      if (b.minValue != null && b.maxValue != null && +b.minValue > +b.maxValue) e.maxValue = 'Maximum is below minimum';
      if (Object.keys(e).length) return res.status(400).json({ error: 'Check the highlighted fields', fields: e });
      const p = { orgId: orgOf(req), cpv, regions, keywords: [].concat(b.keywords || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30), minValue: b.minValue ?? null, maxValue: b.maxValue ?? null, threshold: b.threshold ?? 60, updatedAt: now().toISOString() };
      await profiles.updateOne({ orgId: p.orgId }, { $set: p }, { upsert: true }); await rematch(p.orgId, await opps.find({ stage: { $in: ['tender', 'pipeline'] } }).toArray()); changed(p.orgId);
      res.json({ data: p });
    });

    // ---------- Trust Centre ----------
    // Answers linked to their source record (growth/bids/citations.js). Tender v2 calls cite when a draft is saved,
    // and recheck at sign-off and again at export; a blocked gate stops both.
    r.post('/bids/cite', express.json({ limit: '2mb' }), async (req, res) => {
      const orgId = orgOf(req); const b = req.body || {}; const answers = [].concat(b.answers || []).slice(0, 400);
      if (!b.tenderId || !answers.length) return res.status(400).json({ error: 'Send tenderId and at least one answer { ref, text, sources }' });
      const recs = await citable(orgId); const dates = datesOf(b); const proofUrl = proofUrlFor(orgId, String(b.tenderId));
      const results = answers.map(a => ({ ref: String(a.ref || ''), cite: cite({ text: String(a.text || ''), sources: [].concat(a.sources || []).map(String) }, recs, { ...dates, proofUrl, library: b.library || [] }) }));
      for (const x of results) await citesC.updateOne({ orgId, tenderId: String(b.tenderId), ref: x.ref }, { $set: { citations: x.cite.citations, coverage: x.cite.coverage, at: now().toISOString() } }, { upsert: true });
      res.json({ data: { results, gate: gate(results), appendix: appendix(results) } });
    });
    r.post('/bids/:tenderId/recheck', express.json({ limit: '20kb' }), async (req, res) => {
      const orgId = orgOf(req); const saved = await citesC.find({ orgId, tenderId: req.params.tenderId }).toArray(); if (!saved.length) return res.status(404).json({ error: 'No cited answers for this tender yet' });
      const recs = await citable(orgId); const dates = datesOf(req.body || {});
      const results = saved.map(s => ({ ref: s.ref, cite: { citations: s.citations, coverage: s.coverage, issues: [] }, recheck: recheck(s.citations, recs, dates) }));
      const g = gate(results); await activity(req, { module: 'Tender', action: g.ok ? 'evidence re-checked' : 'evidence check blocked', target: req.params.tenderId, detail: { block: g.block.length, warn: g.warn.length } });
      res.json({ data: { ...g, checkedAt: now().toISOString(), changes: results.flatMap(r => r.recheck.changes.map(c => ({ ref: r.ref, ...c }))) } });
    });
    // Business value (growth/value/value.js): readiness for investment or sale, from live evidence and the owner's figures
    r.get('/value', async (req, res) => { const i = await valueInputs(orgOf(req)); const a = assess({ ...i, now: now() }); res.json({ data: { ...a, levers: levers({ ...i, now: now() }) } }); });
    r.put('/value/financials', express.json({ limit: '1mb' }), async (req, res) => {
      const orgId = orgOf(req); const { out, errors } = cleanFinancials(req.body || {}); if (errors) return res.status(400).json({ error: 'Check the highlighted fields', fields: errors });
      const applies = [].concat(req.body?.applies || []).filter(k => typeof k === 'string').slice(0, 30);
      await valueC.updateOne({ orgId }, { $set: { orgId, financials: out, applies, source: 'manual', updatedAt: now().toISOString(), updatedBy: req.user.id } }, { upsert: true });
      await activity(req, { module: 'Growth', action: 'business figures updated', detail: { years: out.years.length, customers: out.customers.length, contracts: out.contracts.length } }); changed(orgId);
      const i = await valueInputs(orgId); res.json({ data: assess({ ...i, now: now() }) });
    });
    // Investor or buyer link: read-only, expires, can be revoked; revenue and the range only if the owner ticks them
    r.post('/value/share', express.json({ limit: '10kb' }), async (req, res) => {
      const orgId = orgOf(req); const b = req.body || {}; const days = Math.min(90, Math.max(1, parseInt(b.days, 10) || 30));
      if (!b.recipient) return res.status(400).json({ error: 'Who is this for?', fields: { recipient: 'Name the investor, buyer or adviser' } });
      const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 8); const sh = { id: randomUUID(), orgId, tokenHash: createHash('sha256').update(token).digest('hex'), recipient: String(b.recipient).slice(0, 120), financials: !!b.financials, range: !!b.range, expiresAt: new Date(+now() + days * 864e5).toISOString(), createdAt: now().toISOString(), createdBy: req.user.id, revoked: false };
      await sharesC.insertOne(sh); await activity(req, { module: 'Growth', action: 'investor link created', detail: { recipient: sh.recipient, financials: sh.financials, range: sh.range, days } });
      res.status(201).json({ data: { id: sh.id, url: `${publicBase}/value/${token}`, expiresAt: sh.expiresAt } });
    });
    r.delete('/value/share/:id', async (req, res) => { await sharesC.updateOne({ orgId: orgOf(req), id: req.params.id }, { $set: { revoked: true, revokedAt: now().toISOString() } }); res.json({ data: { ok: true } }); });
    r.get('/value/shares', async (req, res) => { const l = await sharesC.find({ orgId: orgOf(req) }).toArray(); const v = await views.find({ kind: 'investor', orgId: orgOf(req) }).toArray(); res.json({ data: l.map(({ tokenHash, ...x }) => ({ ...x, views: v.filter(y => y.shareId === x.id).length })) }); });
    // Won work register: contracts won through iMS OS plus work added by hand, with what each buyer asked for
    r.get('/contracts', async (req, res) => { const l = await contractsC.find({ orgId: orgOf(req), archived: { $ne: true } }).toArray(); res.json({ data: { contracts: l.map(({ _id, ...c }) => c).sort((a, b) => String(b.wonOn).localeCompare(String(a.wonOn))), summary: wonSummary(l, { now: now() }), how: HOW } }); });
    r.post('/contracts/suggest', express.json({ limit: '50kb' }), async (req, res) => res.json({ data: suggestRequirements(String(req.body?.text || '').slice(0, 20000)) }));
    r.post('/contracts', express.json({ limit: '50kb' }), async (req, res) => {
      const orgId = orgOf(req); const { contract, errors } = normaliseContract({ ...req.body, source: 'manual' }, { now: now(), id: randomUUID() });
      if (errors) return res.status(400).json({ error: 'Check the highlighted fields', fields: errors });
      await contractsC.insertOne({ ...contract, orgId, addedBy: req.user.id }); await activity(req, { module: 'Growth', action: 'won work added', record: { id: contract.id, title: `${contract.buyer}: ${contract.title}` }, detail: { totalValue: contract.totalValue, requires: contract.requires } }); changed(orgId);
      res.status(201).json({ data: contract });
    });
    r.patch('/contracts/:id', express.json({ limit: '50kb' }), async (req, res) => {
      const orgId = orgOf(req); const cur = await contractsC.findOne({ orgId, id: req.params.id }); if (!cur || cur.archived) return res.status(404).json({ error: 'Not found' });
      const { contract, errors } = normaliseContract({ ...cur, ...req.body, source: cur.source }, { now: new Date(cur.addedAt), id: cur.id }); if (errors) return res.status(400).json({ error: 'Check the highlighted fields', fields: errors });
      await contractsC.updateOne({ orgId, id: cur.id }, { $set: { ...contract, updatedAt: now().toISOString(), updatedBy: req.user.id } }); changed(orgId); res.json({ data: contract });
    });
    r.delete('/contracts/:id', async (req, res) => { await contractsC.updateOne({ orgId: orgOf(req), id: req.params.id }, { $set: { archived: true, archivedAt: now().toISOString(), archivedBy: req.user.id } }); changed(orgOf(req)); res.json({ data: { ok: true } }); });
    // Tender v2 calls this when a tender is marked won (or the user clicks "Add to Won work")
    r.post('/contracts/from-tender/:tenderId', async (req, res) => {
      const orgId = orgOf(req); const t = await internal.getTender?.(orgId, req.params.tenderId); if (!t) return res.status(404).json({ error: 'Not found' });
      if (t.status !== 'won') return res.status(422).json({ error: 'Mark the tender as won first' });
      const { contract, errors } = fromTender(t, { now: now(), recordKey: internal.recordKey || (x => x) }); if (errors) return res.status(400).json({ error: 'Add the contract value and dates to the tender first', fields: errors });
      await contractsC.updateOne({ orgId, id: contract.id }, { $set: { ...contract, orgId } }, { upsert: true }); changed(orgId); res.status(201).json({ data: contract });
    });

    // Full bid review: read the whole response, edit, approve per answer, sign off, export
    async function reviewInputs(orgId, tenderId) {
      const t = await internal.getTender?.(orgId, tenderId); if (!t) return null;
      const recs = await citable(orgId); const dates = { deadline: t.deadline, contractStart: t.contractStart, now: now() }; const proofUrl = proofUrlFor(orgId, tenderId); const cites = {};
      for (const m of t.matrix || []) { const a = t.answers?.[m.ref]; if (a?.text) cites[m.ref] = cite({ text: a.text, sources: a.sources || [] }, recs, { ...dates, proofUrl, library: (await internal.library?.(orgId).catch?.(() => [])) || [] }); }
      return { t, cites, checks: (await internal.tenderChecks?.(t)) || [] };
    }
    r.get('/bids/:tenderId/review', async (req, res) => {
      const i = await reviewInputs(orgOf(req), req.params.tenderId); if (!i) return res.status(404).json({ error: 'Not found' });
      const model = reviewModel(i.t, { cites: i.cites, checks: i.checks, now: now() });
      res.json({ data: { ...model, appendix: appendix(Object.entries(i.cites).map(([ref, c]) => ({ ref, cite: c }))) } });
    });
    r.post('/bids/:tenderId/review', express.json({ limit: '200kb' }), async (req, res) => {
      const orgId = orgOf(req); const i = await reviewInputs(orgId, req.params.tenderId); if (!i) return res.status(404).json({ error: 'Not found' });
      const b = req.body || {}; const out = act(i.t, { action: b.action, ref: b.ref, text: b.text, actor: { id: req.user.id, name: req.user.name }, now: now(), cites: i.cites, checks: i.checks });
      if (out.error) return res.status(out.code || 400).json({ error: out.error, blockers: out.blockers });
      if (out.event) { await internal.saveTender?.(orgId, out.tender, req.user); await internal.audit?.(orgId, i.t.id, out.event.event, out.event.detail); changed(orgId, ['growth', 'tender']); }
      const fresh = await reviewInputs(orgId, req.params.tenderId) || { t: out.tender, cites: i.cites, checks: i.checks };
      res.json({ data: { ...reviewModel(fresh.t, { cites: fresh.cites, checks: fresh.checks, now: now() }), approved: out.approved, skipped: out.skipped } });
    });
    r.get('/bids/:tenderId/portal-copy', async (req, res) => { const t = await internal.getTender?.(orgOf(req), req.params.tenderId); if (!t) return res.status(404).json({ error: 'Not found' }); res.json({ data: portalCopy(t) }); });
    r.post('/bids/:tenderId/export', async (req, res) => {
      const orgId = orgOf(req); const i = await reviewInputs(orgId, req.params.tenderId); if (!i) return res.status(404).json({ error: 'Not found' });
      const model = reviewModel(i.t, { cites: i.cites, checks: i.checks, now: now() }); if (!model.signoff?.valid) return res.status(422).json({ error: 'Sign off the bid before exporting', status: model.status });
      const rows = appendix(Object.entries(i.cites).map(([ref, c]) => ({ ref, cite: c }))); const files = (await internal.exportTender?.(orgId, i.t.id, req.user, { appendix: rows })) || [];
      await activity(req, { module: 'Tender', action: 'bid exported', target: i.t.id, detail: { files: files.length, contentHash: model.contentHash } });
      res.json({ data: { files, appendix: rows, markdown: fullText(model, { appendix: rows }), contentHash: model.contentHash } });
    });
    r.get('/trust/types', (req, res) => res.json({ data: TYPES }));
    // Step 1: upload the file (raw bytes, X-File-Name). Stored as a controlled document; returns a suggested type
    r.post('/trust/files', express.raw({ type: '*/*', limit: '25mb' }), async (req, res) => {
      const name = decodeURIComponent(String(req.get('X-File-Name') || 'document')); const buf = req.body; if (!buf?.length) return res.status(400).json({ error: 'The file is empty' });
      if (!/\.(pdf|png|jpe?g|docx?|xlsx?)$/i.test(name)) return res.status(415).json({ error: 'Upload a PDF, Word, Excel or image file' });
      const sha256 = createHash('sha256').update(buf).digest('hex'); const fileId = await storage.put({ orgId: orgOf(req), name, bytes: buf, sha256 });
      const text = await internal.extractText?.(buf, name).catch?.(() => '') || '';
      res.status(201).json({ data: { fileId, name, size: buf.length, sha256, suggested: suggestType(name, text), extracted: await internal.aliceReadDocument?.(text).catch?.(() => null) || null } });
    });
    // Step 2: save what it is (type, issuer, cover, dates). Replaces the previous one of that type, which is kept in history
    r.post('/trust/documents', async (req, res) => {
      const orgId = orgOf(req), b = req.body || {}; const d = { id: randomUUID(), orgId, type: b.type, fileId: b.fileId, fileName: b.fileName || null, sha256: b.sha256 || null, issuer: b.issuer || null, number: b.number || null,
        amount: b.amount != null ? +b.amount : null, validFrom: b.validFrom || null, validTo: b.validTo || null, scope: b.scope || null, uploadedAt: now().toISOString(), uploadedBy: req.user.id, reviewedAt: b.reviewedAt || null, verifiedAt: null };
      const e = validate(d); if (Object.keys(e).length) return res.status(400).json({ error: 'Check the highlighted fields', fields: e });
      await docs.updateMany({ orgId, type: d.type, archived: { $ne: true } }, { $set: { archived: true, replacedBy: d.id, archivedAt: now().toISOString() } });
      await docs.insertOne(d); await internal.verifyDocument?.(d).catch?.(() => {});           // e.g. check an ISO certificate with the certification body's register
      await activity(req, { module: 'documents', action: 'uploaded', record: { id: d.id, title: TYPE[d.type].label }, detail: d.validTo ? `valid to ${d.validTo}` : null });
      await rematch(orgId, await opps.find({ stage: { $in: ['tender', 'pipeline'] } }).toArray()); changed(orgId, ['growth', 'documents']);
      res.status(201).json({ data: { ...d, status: status(d, now()) } });
    });
    r.get('/trust/documents', async (req, res) => { const d = await docs.find({ orgId: orgOf(req), archived: { $ne: true } }).toArray(); res.json({ data: d.map(x => ({ ...x, status: status(x, now()), label: TYPE[x.type]?.label })) }); });
    r.patch('/trust/documents/:id', async (req, res) => {
      const orgId = orgOf(req); const d = await docs.findOne({ orgId, id: req.params.id }); if (!d) return res.status(404).json({ error: 'Not found' });
      const allowed = ['issuer', 'number', 'amount', 'validFrom', 'validTo', 'scope', 'reviewedAt']; const next = { ...d }; for (const k of allowed) if (k in (req.body || {})) next[k] = k === 'amount' ? +req.body[k] : req.body[k];
      const e = validate(next); if (Object.keys(e).length) return res.status(400).json({ error: 'Check the highlighted fields', fields: e });
      await docs.updateOne({ orgId, id: d.id }, { $set: Object.fromEntries(allowed.filter(k => k in req.body).map(k => [k, next[k]])) }); changed(orgId, ['growth', 'documents']);
      res.json({ data: { ...next, status: status(next, now()) } });
    });
    r.delete('/trust/documents/:id', async (req, res) => { const orgId = orgOf(req); await docs.updateOne({ orgId, id: req.params.id }, { $set: { archived: true, archivedAt: now().toISOString() } }); changed(orgId, ['growth', 'documents']); res.json({ data: { archived: true } }); });
    r.get('/trust/readiness', async (req, res) => res.json({ data: readiness(await docs.find({ orgId: orgOf(req), archived: { $ne: true } }).toArray(), now()) }));
    r.get('/trust/settings', async (req, res) => res.json({ data: (await settingsC.findOne({ orgId: orgOf(req) })) || { share: {}, downloads: {}, requestAccess: true } }));
    r.put('/trust/settings', async (req, res) => {
      const orgId = orgOf(req), b = req.body || {}; const slug = b.slug ? String(b.slug).toLowerCase() : undefined;
      if (slug && !/^[a-z0-9][a-z0-9-]{2,40}$/.test(slug)) return res.status(400).json({ error: 'Use 3–40 letters, numbers or dashes', fields: { slug: 'Invalid' } });
      if (slug) { const taken = await settingsC.findOne({ slug }); if (taken && taken.orgId !== orgId) return res.status(409).json({ error: 'That address is taken', fields: { slug: 'Taken' } }); }
      const s = { orgId, share: b.share || {}, downloads: b.downloads || {}, requestAccess: b.requestAccess !== false, showRating: b.showRating !== false, ...(slug && { slug }) };
      await settingsC.updateOne({ orgId }, { $set: s }, { upsert: true }); res.json({ data: s });
    });
    r.get('/trust/views', async (req, res) => res.json({ data: await views.find({ orgId: orgOf(req) }).sort({ at: -1 }).limit(50).toArray() }));
    r.get('/trust/requests', async (req, res) => res.json({ data: await requests.find({ orgId: orgOf(req) }).sort({ at: -1 }).limit(50).toArray() }));
    return r;
  };

  // Public trust page: no sign-in. ?ref=<token> on links inside bids tells the owner which buyer looked.
  const publicRouter = (express, { publicLimiter = limit(60, 60000), requestLimiter = limit(5, 600000) } = {}) => {
    const r = express.Router(); r.use(publicLimiter);
    for (const m of ['get', 'post']) { const orig = r[m].bind(r); r[m] = (path, ...hs) => orig(path, ...(m === 'post' ? [requestLimiter] : []), ...hs.map(h => typeof h === 'function' && h.length < 4 ? (req, res, next) => Promise.resolve(h(req, res, next)).catch(err => { log?.error?.('growth public route failed', req.path, err?.message); if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' }); }) : h)); }
    r.get('/trust/:slug', async (req, res) => {
      const s = await settingsC.findOne({ slug: String(req.params.slug).toLowerCase() }); if (!s || !(await on(s.orgId))) return res.status(404).json({ error: 'Not found' });
      const org = (await internal.getOrg?.(s.orgId)) || { name: 'Organisation', slug: s.slug };
      const page = publicView({ ...org, slug: s.slug }, await docs.find({ orgId: s.orgId, archived: { $ne: true } }).toArray(), s, now());
      const ref = req.query.ref ? String(req.query.ref).slice(0, 64) : null; const viewer = ref ? await internal.resolveRef?.(s.orgId, ref).catch?.(() => null) : null;
      await views.insertOne({ orgId: s.orgId, at: now().toISOString(), ref, viewer: viewer || null, ipHash: createHash('sha256').update(String(req.ip || '')).digest('hex').slice(0, 16) });
      res.set('Cache-Control', 'no-store').json({ data: page });
    });
    // Buyer proof link from a bid's evidence references: is the cited record still current, and unchanged since the bid?
    r.get('/proof/:token', async (req, res) => {
      if (!proofSecret) return res.status(404).json({ error: 'Not found' });
      const p = readProof(req.params.token, sign, safeEq); if (!p || !(await on(p.orgId))) return res.status(404).json({ error: 'This proof link is not valid' });
      const rec = (await citable(p.orgId)).find(x => x.id === p.recordId); const org = (await internal.getOrg?.(p.orgId)) || { name: 'Supplier' };
      await views.insertOne({ orgId: p.orgId, at: now().toISOString(), kind: 'proof', recordId: p.recordId, tenderId: p.tenderId, ipHash: createHash('sha256').update(String(req.ip || '')).digest('hex').slice(0, 16) });
      res.set('Cache-Control', 'no-store').json({ data: { supplier: org.name, ...publicProof(rec, p.rev, { now: now() }) } });
    });
    // Investor or buyer view of Business value
    r.get('/value/:token', async (req, res) => {
      const sh = await sharesC.findOne({ tokenHash: createHash('sha256').update(String(req.params.token)).digest('hex') });
      if (!sh || sh.revoked || sh.expiresAt < now().toISOString() || !(await on(sh.orgId))) return res.status(404).json({ error: 'This link has expired or been withdrawn' });
      const i = await valueInputs(sh.orgId); const a = assess({ ...i, now: now() });
      await views.insertOne({ orgId: sh.orgId, at: now().toISOString(), kind: 'investor', shareId: sh.id, ipHash: createHash('sha256').update(String(req.ip || '')).digest('hex').slice(0, 16) });
      res.set('Cache-Control', 'no-store').json({ data: investorView(a, { org: { name: i.org.name, score: i.score }, share: sh, proofUrl: proofUrlFor(sh.orgId, null), now: now() }) });
    });
    // A buyer asks for copies (e.g. the insurance certificate). The owner approves in the app; nothing is sent automatically
    r.post('/trust/:slug/request', express.json({ limit: '20kb' }), async (req, res) => {
      const s = await settingsC.findOne({ slug: String(req.params.slug).toLowerCase() }); if (!s || s.requestAccess === false) return res.status(404).json({ error: 'Not found' });
      const b = req.body || {}; const e = {}; if (!b.name) e.name = 'Your name'; if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email || '')) e.email = 'A work email'; if (!b.organisation) e.organisation = 'Your organisation';
      if (Object.keys(e).length) return res.status(400).json({ error: 'Check the highlighted fields', fields: e });
      const rq = { id: randomUUID(), orgId: s.orgId, name: String(b.name).slice(0, 120), email: String(b.email).slice(0, 200), organisation: String(b.organisation).slice(0, 160), documents: [].concat(b.documents || []).filter(k => TYPE[k]).slice(0, 20), message: String(b.message || '').slice(0, 1000), at: now().toISOString(), state: 'pending' };
      await requests.insertOne(rq); await internal.notify?.(s.orgId, { title: `${rq.organisation} asked for ${rq.documents.length || 'your'} documents`, href: '/growth/trust?tab=requests' }); changed(s.orgId, ['growth']);
      res.status(201).json({ data: { ok: true } });
    });
    return r;
  };

  // Inbound email webhook (shared secret header). Creates a private opportunity for that organisation and matches it.
  async function inboundEmail(req, res) {
    const got = Buffer.from(String(req.get('X-Inbound-Secret') || '')), want = Buffer.from(String(inboundSecret || ''));
    if (!want.length || got.length !== want.length || !timingSafeEqual(got, want)) return res.status(401).json({ error: 'Unauthorised' });
    const slug = orgFromAddress([].concat(req.body?.to || []).join(',')); const s = slug && await settingsC.findOne({ slug }); if (!s) return res.status(202).json({ data: { ignored: true } });
    if (!(await on(s.orgId))) return res.status(202).json({ data: { ignored: true } });
    const o = { ...parseForwarded(req.body), orgId: s.orgId, receivedAt: now().toISOString() };
    await opps.updateOne({ id: o.id }, { $set: o }, { upsert: true }); const [m] = await rematch(s.orgId, [o]);
    await internal.notify?.(s.orgId, { title: `New ${o.kind === 'questionnaire' ? 'questionnaire' : 'opportunity'} from ${o.buyer.name}`, href: `/growth/opportunities/${encodeURIComponent(o.id)}` }); changed(s.orgId);
    res.status(201).json({ data: { id: o.id, score: m?.score ?? null } });
  }

  const jobs = {
    // Every 5 minutes: run each portal that is due (or the ones named), then match for every organisation with
    // Growth on and raise saved-search alerts. Portals: fts, cf, pcs, s2w, ted, sam, agg:<provider>.
    async ingest({ sources } = {}) {
      const out = {}; const sched = schedule();
      const runs = {}; for (const id of Object.keys(sched)) { const r = await state.findOne({ id: `run:${id}` }); if (r) runs[id] = r; }
      const todo = sources ? sources.map(id => ({ id, stages: undefined })) : duePortals(sched, runs, now());
      const orgs = (await internal.growthOrgs?.()) || [];
      const searches = (await savedC.find({ active: true }).toArray()).filter(x => orgs.includes(x.orgId));
      for (const { id, stages } of todo) {
        let rep; try { rep = await runPortal(id, { opps, state, rawStore, now, ...(fetchImpl ? { fetchImpl } : {}), ...(sleep ? { sleep } : {}), settings: portalSettings[id] || {}, keys: portalKeys, stages, log }); }
        catch (err) { log?.error?.('growth: portal run failed', id, err?.message); out[id] = { error: err?.message || 'failed' }; continue; }
        if (rep.skipped) { out[id] = { skipped: rep.skipped }; continue; }
        const fresh = rep.changed.map(c => c.record).filter(o => o.stage !== 'award' && o.stage !== 'cancelled');
        for (const orgId of orgs) { await rematch(orgId, fresh); changed(orgId); }
        let alerts = 0;
        for (const { record, changes } of rep.changed) for (const a of alertsFor(searches, record, changes, now())) {
          if (await alertsC.findOne({ key: a.key })) continue; await alertsC.insertOne(a); alerts++;
          if (a.frequency === 'instant') await internal.notify?.(a.orgId, { userId: a.userId, title: a.headline, body: a.why.join(' · '), href: `/growth/opportunities/${encodeURIComponent(a.oppId)}` });
        }
        out[id] = { notices: rep.notices, created: rep.created, updated: rep.updated, merged: rep.merged, pages: rep.pages, archived: rep.archived, rateLimited: rep.rateLimited, errors: rep.errors.length, alerts };
      }
      return out;
    },
    // One-off: load the Contracts Finder back catalogue (Nov 2016 to Feb 2025) for award history and renewal dates
    async backfill({ from = '2022-01-01', to = '2025-02-24' } = {}) { const run = await fetchNotices('cf', { from, to, stages: ['award'], fetchImpl }); for (const o of run.opportunities) await opps.updateOne({ id: o.id }, { $set: o }, { upsert: true }); return { notices: run.opportunities.length, rateLimited: run.rateLimited }; },
    // Weekdays 07:30: "Tenders you qualify for" email per organisation
    async digest() {
      const sent = []; for (const orgId of (await internal.growthOrgs?.()) || []) {
        const p = (await profiles.findOne({ orgId })) || {}; const since = new Date(+now() - 864e5).toISOString();
        const ms = (await matches.find({ orgId }).toArray()).filter(m => m.firstSeen >= since); if (!ms.length) continue;
        const list = digest(ms, await opps.find({ id: { $in: ms.map(m => m.oppId) } }).toArray(), { threshold: p.threshold ?? 60 }); if (!list.length) continue;
        await internal.sendDigest?.(orgId, list, OGL_ATTRIBUTION); sent.push({ orgId, count: list.length });
      } return sent;
    },
    // Daily: expiry reminders (60, 30, 7 days) as notifications and brief items
    async reminders() { const today = now().toISOString().slice(0, 10); const due = []; for (const orgId of (await internal.growthOrgs?.()) || []) { const list = reminders(await docs.find({ orgId, archived: { $ne: true } }).toArray(), new Date(today)).filter(x => x.at === today); for (const x of list) { await internal.notify?.(orgId, { title: `${TYPE[x.type].label} expires in ${x.daysBefore} days`, href: '/growth/trust' }); due.push({ orgId, ...x }); } } return due; },
  };
  async function ensureIndexes() {
    await opps.createIndex({ id: 1 }, { unique: true }); await opps.createIndex({ stage: 1, deadline: 1 }); await opps.createIndex({ orgId: 1 }, { sparse: true });
    await opps.createIndex({ ocid: 1 }, { sparse: true }); await opps.createIndex({ dedupHash: 1 }, { sparse: true }); await state.createIndex({ id: 1 }, { unique: true });
    await savedC.createIndex({ orgId: 1, userId: 1, active: 1 }); await alertsC.createIndex({ key: 1 }, { unique: true }); await alertsC.createIndex({ orgId: 1, userId: 1, at: -1 });
    await matches.createIndex({ orgId: 1, oppId: 1 }, { unique: true }); await matches.createIndex({ orgId: 1, score: -1 });
    await docs.createIndex({ orgId: 1, type: 1, archived: 1 }); await docs.createIndex({ orgId: 1, id: 1 }, { unique: true }); await settingsC.createIndex({ slug: 1 }, { unique: true, sparse: true });
    await views.createIndex({ orgId: 1, at: -1 }); await requests.createIndex({ orgId: 1, at: -1 }); await profiles.createIndex({ orgId: 1 }, { unique: true });
    await citesC.createIndex({ orgId: 1, tenderId: 1, ref: 1 }, { unique: true });
    await valueC.createIndex({ orgId: 1 }, { unique: true }); await contractsC.createIndex({ orgId: 1, id: 1 }, { unique: true }); await contractsC.createIndex({ orgId: 1, wonOn: -1 }); await sharesC.createIndex({ tokenHash: 1 }, { unique: true }); await sharesC.createIndex({ orgId: 1 });
  }
  // POST /api/v1/inbound/tenders/:provider with express.raw(): HMAC-verified aggregator push
  async function providerWebhook(req, res) {
    const p = providers.find(x => x.id === req.params.provider); const a = p && PORTALS[`agg:${p.id}`]; if (!a) return res.status(404).json({ error: 'Unknown provider' });
    const out = a.fromWebhook(req.body, req.get(p.signatureHeader || 'X-Signature'), (p.webhookSecretEnv && process.env[p.webhookSecretEnv]) || p.webhookSecret);
    if (!out.ok) return res.status(401).json({ error: 'Signature check failed' });
    for (const o0 of out.opportunities) { const o = { ...o0, dedupHash: dedupHash(o0) }; const hit = await findExisting(q => opps.findOne(q), o); const { record } = mergeOpportunity(hit?.record, o, now()); await opps.updateOne({ id: record.id }, { $set: { ...record, ingestedAt: now().toISOString() } }, { upsert: true }); }
    res.status(202).json({ data: { received: out.opportunities.length } });
  }
  return { router, publicRouter, inboundEmail, providerWebhook, jobs, ensureIndexes, rematch, evidenceFor, citable };
}
// Never send the full notice text or internal fields to the browser list
function strip(o) { if (!o) return o; const { text, _id, rawPayloadUri, ...rest } = o; return rest; }
