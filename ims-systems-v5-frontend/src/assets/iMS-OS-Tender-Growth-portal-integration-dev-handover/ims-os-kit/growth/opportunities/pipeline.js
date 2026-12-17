// The ingestion pipeline from the integration guide, one portal at a time:
//   1 poll (adapter, high-watermark, back-off) → 2 archive raw pages → 3 normalise (adapter) →
//   4 dedup + lifecycle upsert → 5 return what changed, for matching and saved-search alerts.
// Collections: growth_opportunities (the canonical tenders), growth_state (checkpoints, locks, run reports).
import { archivePages, pageFor } from './archive.js';
import { dedupHash, relatedOcids, mergeOpportunity, findExisting } from './dedup.js';
import { PORTALS, DEFAULT_SCHEDULE } from './portals/index.js';

const LOCK_MS = 20 * 60000;
const pause = ms => new Promise(r => setTimeout(r, ms));
const iso = d => new Date(d).toISOString();

// Which portals are due now. schedule: DEFAULT_SCHEDULE merged with settings; runs: { [portal]: { at, awardsAt } }
export function duePortals(schedule, runs = {}, now = new Date()) {
  const out = [];
  for (const [id, cfg] of Object.entries(schedule)) {
    if (!cfg?.on || !PORTALS[id]) continue;
    const last = runs[id]?.at ? +new Date(runs[id].at) : 0;
    if (+now - last < (cfg.intervalMin || 60) * 60000 - 30000) continue;
    let stages = cfg.stages || ['pipeline', 'tender', 'award'];
    if (cfg.awardsEveryMin && !stages.includes('award')) { const la = runs[id]?.awardsAt ? +new Date(runs[id].awardsAt) : 0; if (+now - la >= cfg.awardsEveryMin * 60000 - 30000) stages = [...stages, 'award']; }
    out.push({ id, stages });
  }
  return out;
}
export const scheduleFrom = (settings = {}) => Object.fromEntries(Object.entries(DEFAULT_SCHEDULE).map(([k, v]) => [k, { ...v, ...(settings[k] || {}) }]));

export async function runPortal(id, { opps, state, rawStore, now = () => new Date(), fetchImpl = fetch, sleep = pause, settings = {}, keys = {}, stages, log = console, firstLookbackDays } = {}) {
  const adapter = PORTALS[id]; if (!adapter) throw new Error(`Unknown portal ${id}`);
  const t0 = now();
  // A lock stops two workers polling the same portal at once (e.g. a slow run overlapping the next cron tick)
  const lock = await state.findOne({ id: `lock:${id}` });
  if (lock?.until && +new Date(lock.until) > +t0) return { portal: id, skipped: 'locked' };
  await state.updateOne({ id: `lock:${id}` }, { $set: { until: iso(+t0 + LOCK_MS) } }, { upsert: true });
  try {
    const cp = await state.findOne({ id: `checkpoint:${id}` });
    const from = cp?.at || iso(+t0 - (firstLookbackDays ?? adapter.firstLookbackDays ?? 2) * 864e5);
    const key = adapter.needsKey ? keys[adapter.keyEnv] ?? process.env[adapter.keyEnv] : undefined;
    const run = await adapter.fetchSince({ from, to: t0, stages: stages || adapter.defaultStages, key, settings, fetchImpl, sleep });
    if (run.skipped) return { portal: id, skipped: run.errors?.[0]?.message || 'skipped' };
    const archived = await archivePages(rawStore, id, run.raw || [], { now: t0, log });
    const texts = (run.raw || []).map(p => JSON.stringify(p.body));
    const report = { portal: id, notices: run.opportunities.length, created: 0, updated: 0, merged: 0, unchanged: 0, pages: run.pages, archived: archived.filter(a => a.uri).length, errors: run.errors || [], rateLimited: !!run.rateLimited };
    const changed = [];
    for (const raw of run.opportunities) {
      const o = { ...raw, relatedOcids: relatedOcids(raw) }; o.dedupHash = dedupHash(o); o.rawPayloadUri = pageFor(o, texts, archived);
      const hit = await findExisting(q => opps.findOne(q), o);
      const { record, changes } = mergeOpportunity(hit?.record, o, t0);
      // Each portal's raw page stays on its alsoOn entry; the record's own pointer follows its primary portal
      const entry = record.alsoOn.find(a => a.id === o.id); if (entry && o.rawPayloadUri) entry.rawPayloadUri = o.rawPayloadUri;
      if (record.source === o.source && o.rawPayloadUri) record.rawPayloadUri = o.rawPayloadUri; else record.rawPayloadUri = record.rawPayloadUri || null;
      record.ingestedAt = iso(t0);
      if (!hit) report.created++; else if (hit.record.source !== o.source || hit.by === 'hash' || hit.by === 'link') report.merged++; else if (changes.length) report.updated++; else report.unchanged++;
      await opps.updateOne({ id: record.id }, { $set: record }, { upsert: true });
      if (changes.length) changed.push({ record, changes, matchedBy: hit?.by || null });
    }
    // Move the high-watermark only when the run finished cleanly; otherwise the next run asks again (dedup absorbs repeats)
    const clean = !run.rateLimited && !(report.errors.length && !run.pages);
    if (clean && run.checkpoint) await state.updateOne({ id: `checkpoint:${id}` }, { $set: { at: run.checkpoint } }, { upsert: true });
    const runDoc = { at: iso(t0), finishedAt: iso(now()), ...report, errors: report.errors.slice(0, 20), stages: stages || adapter.defaultStages || null, checkpoint: clean ? run.checkpoint : cp?.at || null };
    if ((stages || adapter.defaultStages || []).includes('award')) runDoc.awardsAt = iso(t0);
    const prev = await state.findOne({ id: `run:${id}` });
    await state.updateOne({ id: `run:${id}` }, { $set: { ...runDoc, awardsAt: runDoc.awardsAt || prev?.awardsAt || null, failures: report.errors.length && !run.pages ? (prev?.failures || 0) + 1 : 0 } }, { upsert: true });
    return { ...report, changed };
  } finally {
    await state.updateOne({ id: `lock:${id}` }, { $set: { until: null } }, { upsert: true });
  }
}

// Health for the admin screen: last run, notices, errors, and a plain status per portal.
export async function portalStatus(state, schedule, now = new Date()) {
  const out = [];
  for (const [id, cfg] of Object.entries(schedule)) {
    const a = PORTALS[id]; if (!a) continue;
    const r = await state.findOne({ id: `run:${id}` }), cp = await state.findOne({ id: `checkpoint:${id}` });
    const late = r?.at && cfg.on ? +now - +new Date(r.at) > (cfg.intervalMin || 60) * 3 * 60000 : false;
    const status = !cfg.on ? 'off' : !r ? 'not run yet' : r.failures >= 3 ? 'failing' : r.rateLimited ? 'rate limited' : late ? 'late' : r.errors?.length ? 'warnings' : 'ok';
    out.push({ id, name: a.name, on: !!cfg.on, needsKey: !!a.needsKey, intervalMin: cfg.intervalMin, lastRunAt: r?.at || null, checkpoint: cp?.at || null, lastNotices: r?.notices ?? null,
      created: r?.created ?? null, merged: r?.merged ?? null, errors: r?.errors?.length || 0, status, licence: a.licence, attribution: a.attribution });
  }
  return out;
}

// The live app's Opportunities page already reads GET /api/v1/growth/overview → data.feeds:
//   [{ source: 'Find a Tender', lastSuccessAt, readUpTo, stale, failing }]
// This turns portalStatus() into that shape, so the new portals appear on the page with no UI change.
export const overviewFeeds = status => status.filter(s => s.on).map(s => ({
  source: s.name, lastSuccessAt: s.lastRunAt && s.status !== 'failing' ? s.lastRunAt : null, readUpTo: s.checkpoint,
  stale: !s.lastRunAt || s.status === 'late', failing: s.status === 'failing', rateLimited: s.status === 'rate limited', id: s.id,
}));
