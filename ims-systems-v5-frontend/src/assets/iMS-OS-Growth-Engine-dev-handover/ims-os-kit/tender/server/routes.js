// Reference Express router for /api/v1/tender/v2/* on MongoDB (the live API uses MongoDB ObjectIds).
// New collections only (tender_v2_*); existing tender/questionnaires data is read, never written.
//
//   import { tenderV2Router } from './tender/server/routes.js';
//   app.use('/api/v1/tender/v2', auth, tenantScope, tenderV2Router({ db, internalGet, storage, alice, bus, flags }));
//
// Every handler is scoped to req.tenantId (set by the existing auth middleware) and to req.user.
import express from 'express';
import zlib from 'node:zlib';
import { buildSnapshot } from './snapshot.js';
import { exportForPortal } from './export.js';
import { readiness, auditEvent, tenderActionItems, tenderNavSummary } from '../engine.js';
import { packText } from '../export/index.js';

const inflateRaw = async b => new Uint8Array(zlib.inflateRawSync(b));
const SNAP_TTL = 15 * 60e3; const snapCache = new Map();

export function tenderV2Router({ db, internalGet, storage, bus, flags, pdfToText }) {
  const r = express.Router(); const T = db.collection('tender_v2_tenders'), LIB = db.collection('tender_v2_library'), FACTS = db.collection('tender_v2_facts'), AUD = db.collection('tender_v2_audit');
  const own = req => ({ tenantId: req.tenantId });
  const changed = (req, detail) => { snapCache.delete(req.tenantId); bus?.publish(req.tenantId, 'module.summary.changed', { modules: ['tender'] }); bus?.publish(req.tenantId, 'activity.created', { module: 'tender', ...detail }); };

  r.get('/flags', async (req, res) => res.json({ data: await flags(req.tenantId) }));

  r.get('/snapshot', async (req, res) => {
    const c = snapCache.get(req.tenantId); if (c && Date.now() - c.at < SNAP_TTL) return res.json({ data: c.snap });
    const snap = await buildSnapshot({ get: internalGet(req) }); const f = await FACTS.findOne(own(req)); if (f) snap.facts = { ...snap.facts, ...f.facts };
    snapCache.set(req.tenantId, { at: Date.now(), snap }); res.json({ data: snap });
  });

  r.post('/packs', express.raw({ type: '*/*', limit: '50mb' }), async (req, res) => {
    const name = String(req.headers['x-file-name'] || 'pack'); const bytes = new Uint8Array(req.body);
    let text = await packText(name, bytes, inflateRaw); if (!text && /\.pdf$/i.test(name) && pdfToText) text = await pdfToText(bytes);
    if (!text) return res.status(415).json({ error: 'Upload the pack as Word, Excel or PDF' });
    const key = await storage.putPrivate(`tenders/${req.tenantId}/packs/${Date.now()}-${name}`, bytes);
    res.json({ data: { key, name, text } });
  });

  r.get('/tenders', async (req, res) => {
    const q = { ...own(req) }; if (req.query.status === 'decided') q.status = { $in: ['won', 'lost'] }; else if (req.query.status === 'active') q.status = { $in: ['drafting', 'review', 'submitted'] };
    res.json({ data: await T.find(q, { projection: { _id: 0, tenantId: 0 } }).sort({ deadline: 1 }).toArray() });
  });
  r.get('/tenders/:id', async (req, res) => { const t = await T.findOne({ ...own(req), id: req.params.id }, { projection: { _id: 0, tenantId: 0 } }); t ? res.json({ data: t }) : res.status(404).end(); });

  r.put('/tenders/:id', express.json({ limit: '5mb' }), async (req, res) => {
    const t = req.body; if (t.id !== req.params.id) return res.status(400).json({ error: 'id mismatch' });
    const prev = await T.findOne({ ...own(req), id: t.id });
    if (prev && req.headers['if-match'] && String(prev.rev) !== req.headers['if-match']) return res.status(409).json({ error: 'Changed by someone else. Reload.' });
    if (t.status === 'submitted' && !readiness(t).canExport) return res.status(422).json({ error: 'Not ready to submit' });
    if (t.signoff && !prev?.signoff) t.signoff = { ...t.signoff, userId: req.user.id, by: req.user.name, at: new Date().toISOString() }; // sign-off identity comes from the session, not the client
    delete t.audit; // audit is append-only via /audit
    await T.updateOne({ ...own(req), id: t.id }, { $set: { ...t, tenantId: req.tenantId, updatedAt: new Date(), updatedBy: req.user.id }, $inc: { rev: 1 }, $setOnInsert: { createdAt: new Date(), createdBy: req.user.id } }, { upsert: true });
    changed(req, { tenderId: t.id }); res.json({ data: t });
  });

  r.post('/tenders/:id/export', async (req, res) => {
    const t = await T.findOne({ ...own(req), id: req.params.id }); if (!t) return res.status(404).end();
    const pack = t.packKey ? { name: t.pack, bytes: await storage.get(t.packKey) } : null;
    try {
      const snap = (snapCache.get(req.tenantId) || {}).snap || await buildSnapshot({ get: internalGet(req) });
      const out = await exportForPortal(t, { pack, supplier: snap.facts.legalName, byId: Object.fromEntries(snap.records.map(x => [x.id, x])), store: storage.putPrivateSigned, actor: req.user,
        audit: a => appendAudit(req, t.id, a.event, a.detail) });
      changed(req, { tenderId: t.id, event: 'files_created' }); res.json({ data: out });
    } catch (e) { res.status(e.code === 'not_ready' ? 422 : 500).json({ error: e.message }); }
  });

  async function appendAudit(req, tenderId, event, detail) {
    const last = await AUD.find({ tenantId: req.tenantId, tenderId }).sort({ seq: -1 }).limit(1).next();
    const ev = auditEvent(last, { tenderId, event, actor: { id: req.user.id, name: req.user.name }, detail }); // hash chain computed on the server
    await AUD.insertOne({ ...ev, tenantId: req.tenantId, seq: (last?.seq || 0) + 1 }); return ev;
  }
  r.post('/audit', express.json(), async (req, res) => res.status(201).json({ data: await appendAudit(req, req.body.tenderId, req.body.event, req.body.detail || {}) }));

  r.get('/library', async (req, res) => res.json({ data: await LIB.find(own(req), { projection: { _id: 0, tenantId: 0 } }).toArray() }));
  r.put('/library', express.json({ limit: '5mb' }), async (req, res) => {
    const ops = (req.body || []).map(a => ({ updateOne: { filter: { ...own(req), id: a.id }, update: { $set: { ...a, tenantId: req.tenantId } }, upsert: true } }));
    if (ops.length) await LIB.bulkWrite(ops); res.json({ data: { saved: ops.length } });
  });
  r.get('/facts', async (req, res) => res.json({ data: (await FACTS.findOne(own(req)))?.facts || {} }));
  r.put('/facts', express.json(), async (req, res) => { await FACTS.updateOne(own(req), { $set: { facts: req.body, updatedBy: req.user.id, updatedAt: new Date() } }, { upsert: true }); changed(req, { event: 'facts' }); res.json({ data: req.body }); });

  // For the action centre and the sidebar (call from their existing builders)
  r.get('/action-items', async (req, res) => res.json({ data: tenderActionItems(await T.find(own(req)).toArray()) }));
  r.get('/nav', async (req, res) => res.json({ data: tenderNavSummary(await T.find(own(req)).toArray()) }));
  return r;
}

// Indexes (run once): node -e "import('./routes.js').then(m => m.ensureIndexes(db))"
export async function ensureIndexes(db) {
  await db.collection('tender_v2_tenders').createIndex({ tenantId: 1, id: 1 }, { unique: true });
  await db.collection('tender_v2_tenders').createIndex({ tenantId: 1, status: 1, deadline: 1 });
  await db.collection('tender_v2_library').createIndex({ tenantId: 1, id: 1 }, { unique: true });
  await db.collection('tender_v2_library').createIndex({ tenantId: 1, tag: 1 });
  await db.collection('tender_v2_audit').createIndex({ tenantId: 1, tenderId: 1, seq: 1 }, { unique: true });
  await db.collection('tender_v2_facts').createIndex({ tenantId: 1 }, { unique: true });
}
