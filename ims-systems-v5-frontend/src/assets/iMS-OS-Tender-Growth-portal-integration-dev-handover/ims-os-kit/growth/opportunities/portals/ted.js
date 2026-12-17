// TED (Tenders Electronic Daily, EU). Search API v3: POST https://api.ted.europa.eu/v3/notices/search
// No key for search. Body: { query (expert syntax), fields[], limit (<=250), paginationMode: 'ITERATION', iterationNextToken }.
// Response: { notices[], totalNoticeCount, iterationNextToken }. Values are often language maps ({eng: …}) or arrays.
// Field names below are from the TED field list; an unknown field fails the whole request, so check any new one in
// TED Expert Search first. TED data reuse: see https://ted.europa.eu/en/legal-notice (attribution required).
import { fetchJson } from './http.js';
import { SOURCES } from '../ocds.js';

export const TED_URL = 'https://api.ted.europa.eu/v3/notices/search';
export const TED_FIELDS = ['publication-number', 'notice-title', 'buyer-name', 'buyer-country', 'buyer-city', 'publication-date', 'deadline-receipt-tender-date-lot',
  'classification-cpv', 'place-of-performance', 'notice-type', 'contract-nature', 'description-proc', 'procedure-identifier', 'estimated-value-proc', 'total-value', 'total-value-cur'];
const ymd = d => new Date(d).toISOString().slice(0, 10).replace(/-/g, '');

// Expert query for a publication window, plus an optional filter from settings (e.g. 'buyer-country IN (IRL)').
export const tedQuery = ({ from, to, extra }) => [`publication-date>=${ymd(from)}`, `publication-date<=${ymd(to)}`, extra ? `(${extra})` : null].filter(Boolean).join(' AND ');

// Language maps and arrays → one value, English first.
export function pick(v, langs = ['eng', 'ENG', 'en']) {
  if (v == null) return null;
  if (Array.isArray(v)) return pick(v[0], langs);
  if (typeof v === 'object') { for (const l of langs) if (v[l] != null) return pick(v[l], langs); const k = Object.keys(v)[0]; return k ? pick(v[k], langs) : null; }
  return String(v);
}
const all = v => (v == null ? [] : Array.isArray(v) ? v.flatMap(all) : typeof v === 'object' ? Object.values(v).flatMap(all) : [String(v)]);
const num = v => { const x = pick(v); return x == null || Number.isNaN(+x) ? null : +x; };
// '2025-02-14+01:00' or '2025-02-14Z' → ISO date-time at noon UTC if no time is given
const tedDate = v => { const s = pick(v); if (!s) return null; const m = String(s).match(/^(\d{4}-\d{2}-\d{2})(T[\d:.]+)?/); return m ? `${m[1]}${m[2] || 'T12:00:00'}Z` : null; };

export function stageOfTed(type) {
  const t = String(pick(type) || '').toLowerCase();
  if (/^can|veat|^mod/.test(t)) return 'award';
  if (/^pin|^pmc|^ve-/.test(t)) return 'pipeline';
  return 'tender';
}

export function normaliseTed(n) {
  const pub = pick(n['publication-number']); if (!pub) return null;
  const links = n.links || {};
  const html = pick(links.html) || pick(links.htmlDirect) || SOURCES.ted.web(pub);
  const cpv = [...new Set(all(n['classification-cpv']).map(c => c.replace(/-\d$/, '')).filter(c => /^\d{8}$/.test(c)))];
  const value = num(n['estimated-value-proc']) ?? num(n['total-value']);
  const title = pick(n['notice-title']) || 'Untitled notice', buyer = pick(n['buyer-name']) || 'Unknown buyer';
  return {
    id: `ted:${pub}`, source: 'ted', sourceName: SOURCES.ted.name, ocid: null, externalId: pub, procedureId: pick(n['procedure-identifier']), releaseId: pub,
    releaseDate: tedDate(n['publication-date']), stage: stageOfTed(n['notice-type']), status: null,
    title: String(title).replace(/\s+/g, ' ').trim(), description: String(pick(n['description-proc']) || '').replace(/\s+/g, ' ').trim().slice(0, 4000),
    buyer: { id: null, name: String(buyer).trim(), region: pick(n['buyer-country']), city: pick(n['buyer-city']), postcode: null },
    value: value == null ? null : { amount: value, currency: pick(n['total-value-cur']) || 'EUR' }, valueMin: null, valueMax: value,
    deadline: tedDate(n['deadline-receipt-tender-date-lot']), published: tedDate(n['publication-date']), futureNoticeDate: null,
    category: pick(n['contract-nature']), cpv, regions: [...new Set(all(n['place-of-performance']))], lots: [],
    documents: [pick(links.pdf) && { title: 'Notice (PDF)', url: pick(links.pdf), format: 'pdf' }, pick(links.xml) && { title: 'Notice (XML)', url: pick(links.xml), format: 'xml' }].filter(Boolean),
    award: null, url: html, text: [title, pick(n['description-proc'])].filter(Boolean).join('\n'),
  };
}

export const ted = {
  id: 'ted', name: 'TED (EU)', kind: 'search', needsKey: false, defaultIntervalMin: 360, firstLookbackDays: 7,
  attribution: 'Source: TED, Tenders Electronic Daily, © European Union.', licence: 'TED reuse terms (https://ted.europa.eu/en/legal-notice)',
  async fetchSince({ from, to = new Date(), settings = {}, fetchImpl, sleep, gapMs = 1000, maxPages = 40 }) {
    const start = from || new Date(+new Date(to) - 864e5);
    const body = { query: tedQuery({ from: start, to, extra: settings.tedQuery }), fields: settings.tedFields || TED_FIELDS, limit: 250, paginationMode: 'ITERATION' };
    const seen = new Map(), raw = [], errors = []; let pages = 0, token = null, latest = from ? new Date(from).toISOString() : null, rateLimited = false;
    do {
      const req = token ? { ...body, iterationNextToken: token } : body;
      try {
        const res = await fetchJson(TED_URL, { method: 'POST', body: JSON.stringify(req) }, { fetchImpl, sleep }); pages++; raw.push({ url: TED_URL, request: req, body: res });
        for (const n of res.notices || []) { const o = normaliseTed(n); if (!o) continue; seen.set(o.id, o); if (o.releaseDate && (!latest || o.releaseDate > latest)) latest = o.releaseDate; }
        token = (res.notices || []).length ? res.iterationNextToken || null : null;
      } catch (err) { errors.push({ url: TED_URL, status: err.status ?? null, message: err.message }); rateLimited = !!err.rateLimited; token = null; }
      if (token && gapMs) await sleep(gapMs);
    } while (token && pages < maxPages);
    // TED publishes by day, so the next run starts from the end of this window, not the newest notice.
    return { source: 'ted', opportunities: [...seen.values()], raw, pages, errors, rateLimited, checkpoint: errors.length ? (from ? new Date(from).toISOString() : null) : new Date(to).toISOString() };
  },
};
