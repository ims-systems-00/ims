// SAM.gov (US federal). Get Opportunities Public API v2: GET https://api.sam.gov/opportunities/v2/search
// Needs a free public API key (SAM.gov → Account Details → Public API Key), sent as api_key. postedFrom and postedTo
// are required, MM/dd/yyyy, at most one year apart. limit ≤ 1000, offset is the page index. Daily request limits
// depend on the account's role, so the default schedule is every 6 hours. US federal data is public domain.
import { fetchJson } from './http.js';
import { SOURCES } from '../ocds.js';

export const SAM_URL = 'https://api.sam.gov/opportunities/v2/search';
export const mdy = d => { const x = new Date(d); return `${String(x.getUTCMonth() + 1).padStart(2, '0')}/${String(x.getUTCDate()).padStart(2, '0')}/${x.getUTCFullYear()}`; };
// ptype: o solicitation, k combined synopsis/solicitation, p presolicitation, r sources sought, a award notice
export function samUrl({ key, from, to, limit = 1000, offset = 0, ptype, ncode }) {
  const u = new URL(SAM_URL); const p = u.searchParams;
  p.set('api_key', key); p.set('postedFrom', mdy(from)); p.set('postedTo', mdy(to)); p.set('limit', String(Math.min(1000, Math.max(1, limit)))); p.set('offset', String(offset));
  if (ptype) p.set('ptype', ptype); if (ncode) p.set('ncode', String(ncode).slice(0, 6));
  return u.toString();
}
export const redact = url => String(url).replace(/api_key=[^&]+/, 'api_key=REDACTED');

// responseDeadLine carries an offset ("2027-02-03T17:00:00-05:00"): honour it. postedDate is "YYYY-MM-DD HH:MM:SS" with
// no zone; it is read as UTC (it only orders notices and moves the checkpoint, never shown as a deadline).
const samDate = s => {
  if (!s) return null; const t = String(s).trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(t)) { const d = Date.parse(t); return Number.isNaN(d) ? null : new Date(d).toISOString(); }
  const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/); if (m) return `${m[1]}T${m[2] ? (m[2].length === 5 ? m[2] + ':00' : m[2]) : '12:00:00'}Z`;
  const d = Date.parse(t); return Number.isNaN(d) ? null : new Date(d).toISOString();
};
export function stageOfSam(type) {
  const t = String(type || '').toLowerCase();
  if (/award/.test(t)) return 'award';
  if (/presolicitation|sources sought|special notice|intent to bundle/.test(t)) return 'pipeline';
  if (/justification|sale of surplus/.test(t)) return 'other';
  return 'tender';
}
export function normaliseSam(x) {
  if (!x?.noticeId) return null;
  const agency = String(x.fullParentPathName || '').split('.').map(s => s.trim()).filter(Boolean);
  const pop = x.placeOfPerformance || {};
  const award = x.award && (x.award.amount || x.award.awardee) ? { date: x.award.date || null, value: x.award.amount != null ? +x.award.amount : null, suppliers: [x.award.awardee?.name].filter(Boolean), endDate: null, startDate: null } : null;
  const stage = stageOfSam(x.type || x.baseType);
  return {
    id: `sam:${x.noticeId}`, source: 'sam', sourceName: SOURCES.sam.name, ocid: null, externalId: x.noticeId, solicitationNumber: x.solicitationNumber || null, releaseId: x.noticeId,
    releaseDate: samDate(x.postedDate), stage, status: x.active === 'No' ? 'inactive' : 'active',
    title: String(x.title || 'Untitled notice').replace(/\s+/g, ' ').trim(),
    description: '', descriptionUrl: x.description || null,                    // the API gives a link, fetched only on demand (needs the key)
    buyer: { id: x.fullParentPathCode || null, name: agency.at(-1) || agency[0] || 'Unknown agency', department: agency[0] || null, region: pop.state?.code ? `US-${pop.state.code}` : null, postcode: pop.zip || null },
    value: award?.value != null ? { amount: award.value, currency: 'USD' } : null, valueMin: null, valueMax: award?.value ?? null,
    deadline: samDate(x.responseDeadLine), published: samDate(x.postedDate), futureNoticeDate: null,
    category: x.type || null, cpv: [], naics: x.naicsCode ? [String(x.naicsCode)] : [], psc: x.classificationCode ? [String(x.classificationCode)] : [], setAside: x.typeOfSetAsideDescription || x.setAside || null,
    regions: [pop.state?.code && `US-${pop.state.code}`, pop.country?.code].filter(Boolean), lots: [],
    documents: (x.resourceLinks || []).map((url, i) => ({ title: `Attachment ${i + 1}`, url, format: null })),
    award, url: x.uiLink || SOURCES.sam.web(x.noticeId), text: [x.title, x.solicitationNumber, x.naicsCode && `NAICS ${x.naicsCode}`].filter(Boolean).join('\n'),
  };
}

export const sam = {
  id: 'sam', name: 'SAM.gov (US)', kind: 'search', needsKey: true, keyEnv: 'SAM_API_KEY', defaultIntervalMin: 360, firstLookbackDays: 14,
  attribution: 'Source: SAM.gov, U.S. General Services Administration.', licence: 'US federal government data (public domain)',
  async fetchSince({ from, to = new Date(), key, settings = {}, fetchImpl, sleep, gapMs = 1000, maxPages = 20 }) {
    if (!key) return { source: 'sam', opportunities: [], raw: [], pages: 0, errors: [{ message: 'No SAM.gov API key configured' }], rateLimited: false, checkpoint: from ? new Date(from).toISOString() : null, skipped: true };
    const start = new Date(Math.max(+new Date(from || +new Date(to) - 864e5), +new Date(to) - 364 * 864e5));   // the API allows one year at most
    const seen = new Map(), raw = [], errors = []; let pages = 0, offset = 0, latest = from ? new Date(from).toISOString() : null, total = null, rateLimited = false;
    do {
      const url = samUrl({ key, from: start, to, offset, ptype: settings.samPtype, ncode: settings.samNaics });
      try {
        const res = await fetchJson(url, {}, { fetchImpl, sleep }); pages++; raw.push({ url: redact(url), body: res });
        total = +res.totalRecords || 0; const list = res.opportunitiesData || [];
        for (const x of list) { const o = normaliseSam(x); if (!o) continue; seen.set(o.id, o); if (o.releaseDate && (!latest || o.releaseDate > latest)) latest = o.releaseDate; }
        offset += settings.samOffsetMode === 'record' ? 1000 : 1; if (!list.length) break;   // official docs: offset is the page index
      } catch (err) { errors.push({ url: redact(url), status: err.status ?? null, message: err.message }); rateLimited = !!err.rateLimited; break; }
      if (gapMs) await sleep(gapMs);
    } while (pages * 1000 < total && pages < maxPages);
    // postedFrom/To are whole days: the next run asks again from the start of today, duplicates are merged.
    return { source: 'sam', opportunities: [...seen.values()], raw, pages, errors, rateLimited, checkpoint: errors.length ? (from ? new Date(from).toISOString() : null) : new Date(new Date(to).toISOString().slice(0, 10)).toISOString() };
  },
};
