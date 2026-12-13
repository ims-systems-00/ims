// Activity Log server: records every write in iMS OS into one tamper-evident trail per organisation.
// Two ways in: (1) middleware catches every successful POST/PUT/PATCH/DELETE under /api/v1 automatically, so nothing
// is missed when a new endpoint is added; (2) logActivity() for richer entries (what changed, from -> to) and for
// things that are not HTTP writes (sign-in, ALICE actions, scheduled jobs). Express + MongoDB, like tender/server.
import { randomUUID } from 'node:crypto';
import { chain, verifyLog, filterEvents, toCsv, summary, describe, MODULES } from '../activity.js';

// URL -> module + action. Order matters: first match wins.
export const ROUTES = [
  [/^\/risks\/[^/]+\/close$/, 'risks', 'resolved'], [/^\/risks\/?$/, 'risks', 'raised', 'POST'], [/^\/risks\//, 'risks', 'updated'],
  [/^\/incidents\/?$/, 'incidents', 'raised', 'POST'], [/^\/incidents\/[^/]+\/investigat/, 'incidents', 'investigated'], [/^\/incidents\//, 'incidents', 'updated'],
  [/^\/inventory\/assets\/[^/]+\/checks/, 'inventory', 'recorded'], [/^\/inventory\//, 'inventory', 'updated'],
  [/^\/training\/sessions/, 'training', 'booked'], [/^\/training\/records/, 'training', 'recorded'], [/^\/training\//, 'training', 'updated'],
  [/^\/audits\/?$/, 'audits', 'scheduled', 'POST'], [/^\/audits\/[^/]+\/complete/, 'audits', 'completed'], [/^\/audits\//, 'audits', 'updated'],
  [/^\/management-reviews/, 'reviews', 'updated'], [/^\/supplier\/[^/]+\/evaluat/, 'suppliers', 'evaluated'], [/^\/supplier/, 'suppliers', 'updated'],
  [/^\/tasks\/[^/]+\/accept/, 'tasks', 'accepted'], [/^\/tasks\/[^/]+\/complete/, 'tasks', 'completed'], [/^\/tasks\/?$/, 'tasks', 'created', 'POST'], [/^\/tasks/, 'tasks', 'updated'],
  [/^\/ofi/, 'ofi', 'updated'], [/^\/document-repositories\/[^/]+\/nodes\/[^/]+\/new-version/, 'documents', 'uploaded'],
  [/^\/document-repositories\/[^/]+\/nodes\/[^/]+\/signatures/, 'documents', 'signed'], [/^\/document-repositories\/[^/]+\/nodes\/[^/]+\/approv/, 'documents', 'approved'],
  [/^\/document-repositories/, 'documents', 'updated'], [/^\/compliance/, 'compliance', 'updated'], [/^\/tender/, 'tender', 'updated'],
  [/^\/users|^\/roles|^\/permissions/, 'users', 'permission'], [/^\/settings|^\/organisation/, 'organisation', 'settings'],
];
const NOT_LOGGED = [/^\/notifications\/.*read/, /^\/live-compliance/, /^\/activity-log/, /^\/files\/signed-url/, /^\/auth\/refresh/];

export function classify(method, path) {
  if (NOT_LOGGED.some(r => r.test(path))) return null;
  for (const [re, module, action, only] of ROUTES) if (re.test(path) && (!only || only === method)) return { module, action: method === 'DELETE' ? 'deleted' : action };
  return { module: 'system', action: method === 'DELETE' ? 'deleted' : 'updated' };
}
const pick = b => b && typeof b === 'object' ? (b.data && typeof b.data === 'object' ? b.data : b) : {};
export function recordFrom(body, path) {
  const d = pick(body); const id = d._id || d.id || (path.match(/\/([a-f0-9]{24})(?:\/|$)/) || [])[1] || null;
  return { id: id ? String(id) : null, ref: d.reference || d.tag || d.ref || null, title: d.title || d.name || d.subject || null };
}
// Fields that changed, without secrets
const SECRET = /pass|token|secret|signature(Image|Data)|otp|apiKey/i;
export function diff(before = {}, after = {}, max = 12) {
  const out = []; for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (SECRET.test(k) || /^(_id|__v|updatedAt|createdAt|activity|history)$/.test(k)) continue;
    const a = before?.[k], b = after?.[k]; const s = v => v == null ? null : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v).slice(0, 120);
    if (s(a) !== s(b)) out.push({ field: k, from: s(a), to: s(b) }); if (out.length >= max) break;
  } return out;
}

export function activityLog({ db, bus }) {
  const col = db.collection('activity_log');
  // One writer per organisation at a time so the chain never forks (single instance: in-process queue; several
  // instances: the unique index on {orgId, seq} rejects a fork and we retry once with the new head).
  const queues = new Map();
  async function append(orgId, e) {
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const prev = await col.find({ orgId }).sort({ seq: -1 }).limit(1).next();
        const entry = chain(prev, { id: randomUUID(), at: new Date().toISOString(), source: 'web', changes: [], ...e });
        try { await col.insertOne({ orgId, ...entry }); bus?.emit?.('activity', { orgId, entry }); return entry; }
        catch (err) { if (err?.code !== 11000) throw err; }
      } throw new Error('Activity log busy, please retry');
    };
    const p = (queues.get(orgId) || Promise.resolve()).then(run, run); queues.set(orgId, p.catch(() => {})); return p;
  }

  // (2) explicit entries: await logActivity(req, { module:'risks', action:'raised', record, detail, changes })
  async function logActivity(req, e) {
    const u = req.user || {}; return append(String(u.orgId || req.orgId), { actor: u.id ? { id: String(u.id), name: u.name || u.email } : null,
      source: req.headers?.['x-ims-source'] || (u.id ? 'web' : 'system'), ip: req.ip, ...e });
  }

  // (1) automatic capture. Mount before the routers: app.use('/api/v1', log.middleware)
  function middleware(req, res, next) {
    if (!/^(POST|PUT|PATCH|DELETE)$/.test(req.method)) return next();
    const c = classify(req.method, req.path); if (!c) return next();
    const json = res.json.bind(res); let body;
    res.json = b => { body = b; return json(b); };
    res.on('finish', () => {
      if (res.statusCode >= 400 || req.activityLogged) return;               // failures are not activity; explicit entries win
      logActivity(req, { ...c, record: recordFrom(body, req.path), detail: req.activityDetail || null, changes: req.activityChanges || [] })
        .catch(err => console.error('[activity-log]', err.message));
    });
    next();
  }

  const router = (express) => {
    const r = express.Router();
    // GET /activity-log?module=&actor=&action=&q=&from=&to=&before=<seq>&limit=50
    r.get('/', async (req, res) => {
      const orgId = String(req.user.orgId); const q = { orgId };
      for (const k of ['module', 'action']) if (req.query[k]) q[k] = String(req.query[k]);
      if (req.query.actor) q[req.query.actor === 'system' ? 'actor' : 'actor.id'] = req.query.actor === 'system' ? null : String(req.query.actor);
      if (req.query.from || req.query.to) q.at = { ...(req.query.from && { $gte: String(req.query.from) }), ...(req.query.to && { $lte: String(req.query.to) }) };
      if (req.query.before) q.seq = { $lt: +req.query.before };
      const limit = Math.min(+req.query.limit || 50, 500);
      let items = await col.find(q, { projection: { _id: 0, orgId: 0, ip: 0 } }).sort({ seq: -1 }).limit(req.query.q ? 2000 : limit).toArray();
      if (req.query.q) items = filterEvents(items, { q: String(req.query.q) }).slice(0, limit);
      res.json({ data: items.map(e => ({ ...e, text: describe(e) })), next: items.length === limit ? items[items.length - 1].seq : null });
    });
    r.get('/summary', async (req, res) => {
      const since = new Date(Date.now() - 864e5).toISOString();
      res.json({ data: summary(await col.find({ orgId: String(req.user.orgId), at: { $gte: since } }).toArray()) });
    });
    // Re-checks the whole chain: "Chain verified · 1,284 entries intact" or where it broke
    r.get('/verify', async (req, res) => res.json({ data: verifyLog(await col.find({ orgId: String(req.user.orgId) }, { projection: { _id: 0, orgId: 0 } }).sort({ seq: 1 }).toArray()) }));
    r.get('/export.csv', async (req, res) => {
      if (!req.user.permissions?.includes?.('activity.export') && !req.user.isAdmin) return res.status(403).json({ error: 'You need permission to export the activity log' });
      const items = await col.find({ orgId: String(req.user.orgId) }, { projection: { _id: 0 } }).sort({ seq: 1 }).toArray();
      await logActivity(req, { module: 'system', action: 'exported', detail: 'Activity log (CSV)' });
      res.type('text/csv').attachment(`activity-log-${new Date().toISOString().slice(0, 10)}.csv`).send(toCsv(items));
    });
    // Live: the page adds new entries as they happen (same SSE rules as fixes/realtime.js: connected event, heartbeat)
    r.get('/stream', (req, res) => {
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.flushHeaders?.();
      res.write(`event: connected\ndata: {}\n\n`);
      const orgId = String(req.user.orgId); const on = ({ orgId: o, entry }) => { if (o === orgId) res.write(`event: activity\ndata: ${JSON.stringify({ ...entry, text: describe(entry) })}\n\n`); };
      bus?.on?.('activity', on); const hb = setInterval(() => res.write(': hb\n\n'), 15000);
      req.on('close', () => { clearInterval(hb); bus?.off?.('activity', on); });
    });
    return r;
  };

  async function ensureIndexes() {
    await col.createIndex({ orgId: 1, seq: -1 }, { unique: true });
    await col.createIndex({ orgId: 1, module: 1, seq: -1 }); await col.createIndex({ orgId: 1, 'actor.id': 1, seq: -1 }); await col.createIndex({ orgId: 1, 'record.id': 1 });
  }
  return { middleware, logActivity, router, ensureIndexes, append, MODULES };
}

/* Mount (server/index.js):
   import { activityLog } from './fixes/server/activity-log.js';
   const log = activityLog({ db, bus });  await log.ensureIndexes();
   app.use('/api/v1', authenticate, log.middleware);           // before the module routers
   app.use('/api/v1/activity-log', authenticate, log.router(express));
   // Richer entry in a handler (wins over the automatic one):
   req.activityLogged = true; await log.logActivity(req, { module:'risks', action:'raised', record:{ id, ref, title }, changes: diff({}, risk) });
   // Sign-in: await log.logActivity(req, { module:'system', action:'signed_in' });
   // Backfill once: for each module's records, fromModuleHistory(...) then append in time order (oldest first).
   Retention: never delete or update rows (insert-only user for this collection); archive >7 years to S3 Glacier with the chain head hash.
*/
