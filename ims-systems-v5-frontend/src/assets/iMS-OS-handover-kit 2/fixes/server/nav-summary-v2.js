// /api/v1/nav-summary, v2: same URL, same response shape, clearer numbers, plus the hover-card breakdown.
// Sits ON TOP of the existing handler: behind the `nav_summary_v2` flag, per organisation, and it falls back to the
// existing handler's answer for any module whose counts fail, so the sidebar can never break.
import { summarise, toLegacyItem, MODULE_ORDER } from '../navsummary.js';

// countsFor: { inventory: async (orgId) => ({ overdueChecks, quarantined, dueSoon }), ... }
//   Each must be the SAME function the module's own tiles use (one count, two places).
// clauseFor (optional): async (orgId, moduleId) => ({ ref, status, text }) | null
export function navSummaryV2({ legacyHandler, countsFor, clauseFor, flags, log = console, ttlMs = 15000, now = () => Date.now() }) {
  // Per-organisation, per-module cache: the 13 counts are not recomputed for every user and every poll. A write
  // clears the modules it touched (invalidate), so a refresh straight after a save is always fresh.
  const cache = new Map();   // `${orgId}|${id}` -> { at, item }
  const fresh = (k) => { const c = cache.get(k); return c && now() - c.at < ttlMs ? c.item : null; };
  async function handler(req, res, next) {
    const orgId = String(req.user?.orgId || req.orgId);
    const on = await Promise.resolve(flags?.isOn?.('nav_summary_v2', { orgId })).catch(() => false);
    if (!on) return legacyHandler(req, res, next);
    const want = req.query.modules ? String(req.query.modules).split(',') : null;
    const ids = MODULE_ORDER.filter(id => countsFor[id] && (!want || want.includes(id)));
    const stamp = new Date(now()).toISOString(); stats.requests++;
    // The legacy builder still runs for modules v2 doesn't cover (and as the per-module fallback), but only when needed
    const needLegacy = !want || want.some(id => !countsFor[id]);
    let legacy = { items: [] };
    const v2 = await Promise.all(ids.map(async id => {
      const k = `${orgId}|${id}`; const hit = fresh(k); if (hit) return hit;
      try {
        const counts = await countsFor[id](orgId); const clause = clauseFor ? await clauseFor(orgId, id).catch(() => null) : null;
        const item = toLegacyItem(summarise(id, counts, { clause, updatedAt: stamp })); cache.set(k, { at: now(), item }); return item;
      } catch (err) { log.warn?.(`[nav-summary] ${id} fell back to legacy`, err.message); stats.fallbacks++; return null; }
    }));
    if (needLegacy || v2.some(x => !x)) { try { legacy = await captureJson(legacyHandler, req); } catch (err) { log.warn?.('[nav-summary] legacy failed', err.message); } }
    const byId = new Map((legacy.items || []).map(x => [x.id, x]));
    for (const x of v2) if (x) byId.set(x.id, x);
    const items = [...byId.values()].filter(x => !want || want.includes(x.id));
    res.json({ success: true, data: { items, generatedAt: stamp, v: 2 } });
  }
  const stats = { requests: 0, fallbacks: 0 };
  // Call after a write commits, with modulesTouched(path), before publishing module.summary.changed
  handler.invalidate = (orgId, modules = MODULE_ORDER) => { for (const id of modules) cache.delete(`${orgId}|${id}`); };
  handler.stats = stats;   // expose on /metrics: a rising fallback count means a module's counts are failing
  return handler;
}
// Calls an Express handler and returns the `data` it would have sent
function captureJson(h, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, set() { return this; }, setHeader() {}, json(b) { this.statusCode < 400 ? resolve(b?.data ?? b) : reject(new Error('legacy ' + this.statusCode)); return this; } };
    Promise.resolve(h(req, res, reject)).catch(reject);
  });
}

/* Mount (replace nothing; wrap the existing route):
   import { navSummaryV2 } from './fixes/server/nav-summary-v2.js';
   router.get('/nav-summary', authenticate, navSummaryV2({ legacyHandler: existingNavSummaryHandler, countsFor, clauseFor, flags }));
   const nav = navSummaryV2({ ... }); router.get('/nav-summary', authenticate, nav);
   After each write commits:  const m = modulesTouched(req.path); nav.invalidate(orgId, m); bus.publish(orgId, 'module.summary.changed', { modules: m });
*/
