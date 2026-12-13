// Growth: Opportunities + Trust Centre API. Express + MongoDB, behind the `growth_v1` flag per organisation.
// New collections only (growth_*, trust_*); existing data is read through `internal`, never written directly.
//
//   import { growthRouter } from './growth/server/routes.js';
//   const growth = growthRouter({ db, storage, flags, bus, internal });
//   app.use('/api/v1/growth', authenticate, growth.router(express));     // signed-in
//   app.use('/api/v1/public', growth.publicRouter(express));             // trust page + buyer requests (no sign-in)
//   app.post('/api/v1/inbound/email', express.json({ limit: '25mb' }), growth.inboundEmail);   // inbound email webhook
//   cron: */15 * * * * growth.jobs.ingest()   30 7 * * 1-5 growth.jobs.digest()   0 6 * * * growth.jobs.reminders()
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { cite, recheck, gate, appendix, proofPayload, readProof, publicProof } from '../bids/citations.js';
import { ingest as fetchNotices } from '../opportunities/ingest.js';
import { match, renewals, digest } from '../opportunities/match.js';
import { extractRequirements } from '../opportunities/requirements.js';
import { parseForwarded, orgFromAddress, inboxAddress } from '../opportunities/inbox.js';
import { OGL_ATTRIBUTION } from '../opportunities/ocds.js';
import { TYPES, TYPE, validate, status, readiness, toEvidence, publicView, reminders, suggestType } from '../trust/documents.js';

export function growthRouter({ db, storage, flags, bus, internal = {}, log = console, now = () => new Date(), inboundSecret = process.env.INBOUND_EMAIL_SECRET, fetchImpl, proofSecret = process.env.PROOF_LINK_SECRET, publicBase = 'https://trust.ims-os.com' }) {
  const opps = db.collection('growth_opportunities'), matches = db.collection('growth_matches'), profiles = db.collection('growth_profiles'), state = db.collection('growth_state');
  const docs = db.collection('trust_documents'), settingsC = db.collection('trust_settings'), views = db.collection('trust_views'), requests = db.collection('trust_requests'), feedback = db.collection('growth_feedback');
  const on = orgId => Promise.resolve(flags?.isOn?.('growth_v1', { orgId })).catch(() => false);
  const orgOf = req => String(req.user.orgId);
  const activity = (req, e) => internal.logActivity?.(req, e).catch?.(() => {});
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
    r.use(async (req, res, next) => (await on(orgOf(req))) ? next() : res.status(404).json({ error: 'Growth is not switched on for this organisation' }));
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
      res.json({ data: rows.slice(0, +req.query.limit || 50), attribution: OGL_ATTRIBUTION, inbox: inboxAddress((await settingsC.findOne({ orgId }))?.slug || orgId) });
    });
    r.get('/opportunities/:id', async (req, res) => { const o = await opps.findOne({ id: req.params.id }); if (!o || (o.orgId && o.orgId !== orgOf(req))) return res.status(404).json({ error: 'Not found' });
      res.json({ data: { opportunity: strip(o), match: await matches.findOne({ orgId: orgOf(req), oppId: o.id }) }, attribution: o.source === 'inbox' ? null : OGL_ATTRIBUTION }); });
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
  const publicRouter = express => {
    const r = express.Router();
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
    // Every 15 minutes: new and changed notices since the last run, then match for every organisation with Growth on
    async ingest({ sources = ['fts'] } = {}) {
      const out = {};
      for (const src of sources) {
        const st = (await state.findOne({ id: `checkpoint:${src}` })) || {}; const from = st.at || new Date(+now() - 2 * 864e5).toISOString();
        const run = await fetchNotices(src, { from, to: now(), fetchImpl });
        for (const o of run.opportunities) await opps.updateOne({ id: o.id }, { $set: { ...o, ingestedAt: now().toISOString() } }, { upsert: true });
        if (!run.rateLimited) await state.updateOne({ id: `checkpoint:${src}` }, { $set: { at: run.checkpoint } }, { upsert: true });
        out[src] = { notices: run.opportunities.length, pages: run.pages, rateLimited: run.rateLimited, errors: run.errors.length };
        const fresh = run.opportunities.filter(o => o.stage !== 'award');
        for (const orgId of (await internal.growthOrgs?.()) || []) { await rematch(orgId, fresh); changed(orgId); }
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
    await matches.createIndex({ orgId: 1, oppId: 1 }, { unique: true }); await matches.createIndex({ orgId: 1, score: -1 });
    await docs.createIndex({ orgId: 1, type: 1, archived: 1 }); await docs.createIndex({ orgId: 1, id: 1 }, { unique: true }); await settingsC.createIndex({ slug: 1 }, { unique: true, sparse: true });
    await views.createIndex({ orgId: 1, at: -1 }); await requests.createIndex({ orgId: 1, at: -1 }); await profiles.createIndex({ orgId: 1 }, { unique: true });
    await citesC.createIndex({ orgId: 1, tenderId: 1, ref: 1 }, { unique: true });
  }
  return { router, publicRouter, inboundEmail, jobs, ensureIndexes, rematch, evidenceFor, citable };
}
// Never send the full notice text or internal fields to the browser list
function strip(o) { if (!o) return o; const { text, _id, ...rest } = o; return rest; }
