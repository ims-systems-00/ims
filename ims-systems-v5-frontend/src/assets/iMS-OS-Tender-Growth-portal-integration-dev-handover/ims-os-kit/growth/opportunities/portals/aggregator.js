// Optional commercial aggregator (TendersHub, TendersAPI, OpenOpps or similar). Each has its own contract, schema and
// endpoints, so nothing provider-specific is hard-coded here: you configure a provider with
//   { id, name, url(from, to, cursor) -> string, headers(key) -> object, items(body) -> [], next(body) -> cursor|null,
//     map(item) -> Opportunity fields, webhookSecretEnv }
// and the pipeline treats it like any other portal (dedup, archive, alerts). Pushed webhooks are verified with
// HMAC-SHA256 over the raw body before anything is read.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { fetchJson } from './http.js';

export function verifyWebhook(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const want = createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = String(signature).replace(/^sha256=/i, '').trim().toLowerCase();
  if (got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const REQUIRED = ['title', 'buyer'];
export function toOpportunity(provider, item) {
  const m = provider.map(item); if (!m || REQUIRED.some(k => !m[k])) return null;
  const extId = String(m.externalId ?? m.id ?? '');
  if (!extId) return null;
  return {
    id: `agg:${provider.id}:${extId}`, source: 'agg', provider: provider.id, sourceName: provider.name, ocid: m.ocid || null, externalId: extId, releaseId: extId,
    releaseDate: m.updatedAt || m.published || null, stage: m.stage || 'tender', status: m.status || null,
    title: String(m.title).replace(/\s+/g, ' ').trim(), description: String(m.description || '').slice(0, 4000),
    buyer: { id: m.buyerId || null, name: String(m.buyer).trim(), region: m.region || null, postcode: m.postcode || null },
    value: m.value != null ? { amount: +m.value, currency: m.currency || 'GBP' } : null, valueMin: m.valueMin ?? null, valueMax: m.valueMax ?? m.value ?? null,
    deadline: m.deadline || null, published: m.published || null, futureNoticeDate: null, category: m.category || null,
    cpv: (m.cpv || []).map(String), regions: m.regions || [], lots: [], documents: m.documents || [], award: m.award || null, url: m.url || null,
    text: [m.title, m.description].filter(Boolean).join('\n'),
  };
}

export function aggregatorAdapter(provider) {
  return {
    id: `agg:${provider.id}`, name: provider.name, kind: 'aggregator', needsKey: true, keyEnv: provider.keyEnv, defaultIntervalMin: provider.intervalMin || 60,
    attribution: provider.attribution || null, licence: provider.licence || 'Commercial licence (see contract)',
    async fetchSince({ from, to = new Date(), key, fetchImpl, sleep, gapMs = 500, maxPages = 50 }) {
      if (!key) return { source: `agg:${provider.id}`, opportunities: [], raw: [], pages: 0, errors: [{ message: `No key for ${provider.name}` }], rateLimited: false, checkpoint: from || null, skipped: true };
      const seen = new Map(), raw = [], errors = []; let cursor = null, pages = 0, latest = from ? new Date(from).toISOString() : null, rateLimited = false;
      do {
        const url = provider.url(from, to, cursor);
        try {
          const body = await fetchJson(url, { headers: provider.headers?.(key) || {} }, { fetchImpl, sleep }); pages++; raw.push({ url, body });
          for (const it of provider.items(body) || []) { const o = toOpportunity(provider, it); if (!o) continue; seen.set(o.id, o); if (o.releaseDate && (!latest || o.releaseDate > latest)) latest = o.releaseDate; }
          cursor = provider.next?.(body) || null;
        } catch (err) { errors.push({ url, status: err.status ?? null, message: err.message }); rateLimited = !!err.rateLimited; cursor = null; }
        if (cursor && gapMs) await sleep(gapMs);
      } while (cursor && pages < maxPages);
      return { source: `agg:${provider.id}`, opportunities: [...seen.values()], raw, pages, errors, rateLimited, checkpoint: latest || new Date(to).toISOString() };
    },
    // For providers that push: express.raw() body, the provider's signature header, then items(JSON) → opportunities
    fromWebhook(rawBody, signature, secret) {
      if (!verifyWebhook(rawBody, signature, secret)) return { ok: false, opportunities: [] };
      let body; try { body = JSON.parse(String(rawBody)); } catch { return { ok: false, opportunities: [] }; }
      return { ok: true, body, opportunities: (provider.items(body) || []).map(it => toOpportunity(provider, it)).filter(Boolean) };
    },
  };
}
