// Pull notices from the two government APIs. No key needed; Open Government Licence. Polite by design: 100 per
// page, a pause between pages, Retry-After honoured (Find a Tender 429/503), and a 5-minute stop on Contracts
// Finder's 403 rate-limit reply. Returns a checkpoint so the next run only asks for what changed.
import { fromPackage } from './ocds.js';

export const ENDPOINTS = {
  fts: 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages',        // params: updatedFrom, updatedTo (YYYY-MM-DDTHH:MM:SS), stages (one), limit<=100, cursor
  cf: 'https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search',    // params: publishedFrom, publishedTo (ISO 8601), stages (comma list), limit<=100, cursor
};
const ftsTime = d => new Date(d).toISOString().slice(0, 19);       // 19 characters, no zone, as the API asks
export function buildUrl(source, { from, to, stage, stages, limit = 100, cursor } = {}) {
  const u = new URL(ENDPOINTS[source]); const p = u.searchParams;
  if (source === 'fts') { if (from) p.set('updatedFrom', ftsTime(from)); if (to) p.set('updatedTo', ftsTime(to)); if (stage) p.set('stages', stage); }
  else { if (from) p.set('publishedFrom', new Date(from).toISOString()); if (to) p.set('publishedTo', new Date(to).toISOString()); if (stages?.length) p.set('stages', stages.join(',')); }
  p.set('limit', String(Math.min(100, Math.max(1, limit)))); if (cursor) p.set('cursor', cursor);
  return u.toString();
}
// Next page: OCDS pagination extension (links.next) or a bare cursor field
export function nextCursor(pkg) {
  const next = pkg?.links?.next; if (next) { try { return new URL(next).searchParams.get('cursor') || null; } catch { return null; } }
  return pkg?.cursor || pkg?.nextCursor || null;
}
const pause = ms => new Promise(r => setTimeout(r, ms));

export async function ingest(source, { from, to = new Date(), stages = ['planning', 'tender', 'award'], fetchImpl = fetch, sleep = pause, gapMs = 1200, maxPages = 200, onPage, onRaw } = {}) {
  const passes = source === 'fts' ? stages.map(stage => ({ stage })) : [{ stages }];   // Find a Tender takes one stage per request
  const seen = new Map(); let pages = 0, latest = from ? new Date(from).toISOString() : null; const errors = [];
  for (const pass of passes) {
    let cursor = null;
    do {
      const url = buildUrl(source, { from, to, ...pass, cursor }); let res, tries = 0;
      while (true) {
        res = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'iMS-OS-Opportunities/1.0 (+https://ims-os.com)' } });
        if (res.status === 429 || res.status === 503) { if (++tries > 4) break; await sleep((+res.headers.get('Retry-After') || 30) * 1000); continue; }
        if (source === 'cf' && res.status === 403) { errors.push({ url, status: 403, retryAfterMs: 300000 }); return finish(true); }
        break;
      }
      if (!res.ok) { errors.push({ url, status: res.status }); break; }
      const pkg = await res.json(); pages++; await onRaw?.(pkg, url);
      const batch = fromPackage(pkg, { source }); for (const o of batch) { const p = seen.get(o.id); if (!p || String(o.releaseDate) >= String(p.releaseDate)) seen.set(o.id, o); if (o.releaseDate && (!latest || o.releaseDate > latest)) latest = o.releaseDate; }
      await onPage?.(batch, { source, page: pages });
      cursor = (pkg.releases || []).length ? nextCursor(pkg) : null;
      if (cursor) await sleep(gapMs);
    } while (cursor && pages < maxPages);
  }
  return finish(false);
  function finish(rateLimited) { return { source, opportunities: [...seen.values()], pages, checkpoint: latest || new Date(to).toISOString(), rateLimited, errors }; }
}
