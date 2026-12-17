// Raw payload archive: every page a portal returns is stored as fetched, keyed by portal and fetch date, so the
// mapping can be re-run if it changes. Uses any object store with put(key, bytes, meta) → uri (S3, GCS, Azure Blob,
// or the app's own storage service). Keys: tenders/raw/<portal>/<yyyy>/<mm>/<dd>/<HHmmss>-<n>-<sha12>.json
import { createHash } from 'node:crypto';

export function rawKey(portal, at, n, bytes) {
  const d = new Date(at), p = x => String(x).padStart(2, '0');
  const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return `tenders/raw/${String(portal).replace(/[^a-z0-9:_-]/gi, '_')}/${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${n}-${sha}.json`;
}

// pages: [{ url, request?, body }]. Returns [{ uri, key, url, sha256 }]. A store failure never stops ingestion:
// the page is still processed and the failure is reported, so the run's report shows "archive: 0 of 3".
export async function archivePages(store, portal, pages, { now = new Date(), log } = {}) {
  if (!store?.put) return [];
  const out = [];
  for (const [i, pg] of pages.entries()) {
    const bytes = Buffer.from(JSON.stringify({ fetchedAt: now.toISOString(), portal, url: pg.url, request: pg.request || null, body: pg.body }));
    const key = rawKey(portal, now, i, bytes);
    try { const uri = await store.put(key, bytes, { contentType: 'application/json', portal }); out.push({ uri: uri || key, key, url: pg.url, sha256: createHash('sha256').update(bytes).digest('hex') }); }
    catch (err) { log?.warn?.('tenders: archive failed', key, err?.message); out.push({ uri: null, key, url: pg.url, error: err?.message || 'failed' }); }
  }
  return out;
}

// Which archived page a notice came from: the first page whose body contains its release id or ocid.
// `texts` is pages.map(p => JSON.stringify(p.body)), built once per run.
export function pageFor(o, texts, archived) {
  const needle = [o.releaseId, o.ocid, o.externalId].filter(Boolean).map(String);
  const i = texts.findIndex(s => needle.some(n => s.includes(n)));
  return i >= 0 ? archived[i]?.uri || null : null;
}
