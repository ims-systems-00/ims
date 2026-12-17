// Polite HTTP for the portal connectors: one place for the User-Agent, timeouts, Retry-After, exponential back-off
// with jitter on 429/503/502/504, and a hard stop on rate-limit replies a portal says to respect for longer.
export const USER_AGENT = 'iMS-OS-Opportunities/2.0 (+https://ims-os.com)';
const pause = ms => new Promise(r => setTimeout(r, ms));

// Retry-After is seconds or an HTTP date. Missing or unreadable: null.
export function retryAfterMs(res, now = Date.now()) {
  const v = res?.headers?.get?.('Retry-After'); if (v == null || v === '') return null;
  if (/^\d+$/.test(String(v).trim())) return +v * 1000;
  const t = Date.parse(v); return Number.isNaN(t) ? null : Math.max(0, t - now);
}
// 2s, 4s, 8s, 16s … capped at 5 minutes, ±20% jitter so many workers do not retry in step.
export const backoffMs = (attempt, { base = 2000, cap = 300000, rand = Math.random } = {}) => Math.round(Math.min(cap, base * 2 ** attempt) * (0.8 + rand() * 0.4));

export class PortalError extends Error {
  constructor(message, { status = null, url = null, retryAfterMs = null, rateLimited = false } = {}) { super(message); this.name = 'PortalError'; Object.assign(this, { status, url, retryAfterMs, rateLimited }); }
}

// fetchJson(url, { method, body, headers }, { fetchImpl, sleep, retries, timeoutMs, hardLimit })
// hardLimit(res) -> ms: a reply that means "stop for this long" (e.g. Contracts Finder's 403). Throws PortalError.
export async function fetchJson(url, init = {}, { fetchImpl = fetch, sleep = pause, retries = 4, timeoutMs = 30000, hardLimit = null, rand } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      res = await fetchImpl(url, { ...init, headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) }, ...(ctl ? { signal: ctl.signal } : {}) });
    } catch (err) {
      if (attempt >= retries) throw new PortalError(`Network error: ${err?.message || err}`, { url });
      await sleep(backoffMs(attempt, { rand })); continue;
    } finally { if (timer) clearTimeout(timer); }
    const stop = hardLimit?.(res);
    if (stop) throw new PortalError(`Rate limited (${res.status})`, { status: res.status, url, retryAfterMs: stop, rateLimited: true });
    if ([429, 502, 503, 504].includes(res.status)) {
      if (attempt >= retries) throw new PortalError(`Gave up after ${retries + 1} tries (${res.status})`, { status: res.status, url, retryAfterMs: retryAfterMs(res), rateLimited: res.status === 429 });
      await sleep(Math.max(retryAfterMs(res) ?? 0, backoffMs(attempt, { rand }))); continue;
    }
    if (!res.ok) throw new PortalError(`HTTP ${res.status}`, { status: res.status, url });
    try { return await res.json(); } catch { throw new PortalError('Response was not JSON', { status: res.status, url }); }
  }
}
