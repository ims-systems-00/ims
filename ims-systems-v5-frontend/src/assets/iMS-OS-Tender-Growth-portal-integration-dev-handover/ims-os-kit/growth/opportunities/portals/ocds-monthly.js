// Public Contracts Scotland and Sell2Wales: the same API design (one supplier built both).
//   GET {base}/v1/Notices?dateFrom=MM-YYYY&noticeType=N&outputType=0[&locale=2057]
// dateFrom is a whole calendar month; noticeType is one type per call (default 2, contract notice);
// outputType 0 = OCDS, 1 = TED/custom. No key. There is no paging parameter: a call returns the month.
// So a run asks for each month between the checkpoint and now, for each notice type we want, and keeps only
// releases newer than the checkpoint (minus a one-hour overlap for late-arriving releases).
import { fromPackage, releasesOf } from '../ocds.js';
import { fetchJson } from './http.js';

export const MONTH_MS = 31 * 864e5;
export const mmYYYY = d => { const x = new Date(d); return `${String(x.getUTCMonth() + 1).padStart(2, '0')}-${x.getUTCFullYear()}`; };
// Every month from `from` to `to`, oldest first, at most `max` months (the first run looks back no further).
export function monthsBetween(from, to, max = 3) {
  const end = new Date(to); const start = new Date(Math.max(+new Date(from), +end - max * MONTH_MS));
  const out = []; const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (d <= end && out.length < max + 1) { out.push(mmYYYY(d)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return out;
}

// Notice types per stage. Numbers as listed on each API's own help page.
export const PCS_TYPES = {
  pipeline: [1, 4, 101],                     // F1 PIN, F4 PIN (utilities), site PIN
  tender: [2, 5, 7, 21, 22, 23, 24, 102],    // F2/F5 contract notices, F7 qualification, F21–F23 light touch, F24 concession, site contract notice
  award: [3, 6, 25, 103, 104],               // F3/F6 award, F25 concession award, site award, quick quote award
};
export const S2W_TYPES = {
  pipeline: [1, 4, 52],                      // F1, F4, site PIN
  tender: [2, 5, 7, 21, 22, 23, 24, 51],     // as above, site invitation to tender
  award: [3, 6, 25, 53],                     // F3, F6, F25, site award
};

export function monthlyOcdsAdapter({ id, name, base, types, locale = null, attribution, licence }) {
  const url = (month, noticeType) => {
    const u = new URL(`${base}/v1/Notices`); u.searchParams.set('dateFrom', month); u.searchParams.set('noticeType', String(noticeType)); u.searchParams.set('outputType', '0');
    if (locale) u.searchParams.set('locale', String(locale)); return u.toString();
  };
  return {
    id, name, kind: 'ocds', needsKey: false, attribution, licence, defaultIntervalMin: 30, firstLookbackDays: 31,   // first run: this month's open notices
    url,
    // One run. Returns { opportunities, raw: [{url, body}], checkpoint, pages, errors, rateLimited }.
    async fetchSince({ from, to = new Date(), stages = ['pipeline', 'tender', 'award'], fetchImpl, sleep, gapMs = 1500, maxMonths = 3 }) {
      const since = from ? +new Date(from) - 36e5 : 0;           // one-hour overlap
      const months = monthsBetween(from || +new Date(to) - 30 * 864e5, to, maxMonths);
      const seen = new Map(), raw = [], errors = []; let pages = 0, latest = from ? new Date(from).toISOString() : null, rateLimited = false;
      for (const month of months) for (const st of stages) for (const nt of types[st] || []) {
        const u = url(month, nt);
        try {
          const body = await fetchJson(u, {}, { fetchImpl, sleep }); pages++; raw.push({ url: u, body });
          const fresh = releasesOf(body).filter(r => !since || !r.date || +new Date(r.date) > since);
          for (const o of fromPackage(fresh, { source: id })) {
            const p = seen.get(o.id); if (!p || String(o.releaseDate) >= String(p.releaseDate)) seen.set(o.id, o);
            if (o.releaseDate && (!latest || o.releaseDate > latest)) latest = o.releaseDate;
          }
        } catch (err) { errors.push({ url: u, status: err.status ?? null, message: err.message }); if (err.rateLimited) { rateLimited = true; return done(); } }
        if (gapMs) await sleep(gapMs);
      }
      return done();
      function done() { return { source: id, opportunities: [...seen.values()], raw, pages, errors, rateLimited, checkpoint: latest || new Date(to).toISOString() }; }
    },
  };
}

const OGL = 'Contains public sector information licensed under the Open Government Licence v3.0.';
export const pcs = monthlyOcdsAdapter({ id: 'pcs', name: 'Public Contracts Scotland', base: 'https://api.publiccontractsscotland.gov.uk', types: PCS_TYPES, attribution: OGL, licence: 'OGL-UK-3.0 (confirm with the Scottish Government before commercial launch)' });
export const s2w = monthlyOcdsAdapter({ id: 's2w', name: 'Sell2Wales', base: 'https://api.sell2wales.gov.wales', types: S2W_TYPES, locale: 2057, attribution: OGL, licence: 'OGL-UK-3.0' });
