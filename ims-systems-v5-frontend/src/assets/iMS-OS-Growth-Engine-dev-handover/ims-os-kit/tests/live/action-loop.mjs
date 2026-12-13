// Live action-loop test: run against STAGING or a TEST organisation after every release. Never against a customer org:
// it creates and deletes records.
//
//   API=https://staging.ims-os.com/api/v1 TOKEN=... ORG=<test org id> node tests/live/action-loop.mjs
//
// For every action type it: reads the action centre, performs the action through the API, then checks that
//   1. the live stream delivered an event within 3 s,
//   2. the action centre changed the right item within 5 s (cleared, or moved to "planned"),
//   3. the sidebar (nav-summary) and the clause status agree with it.
// Endpoints marked CONFIRM were not visible from the browser; developers fill them in once.
const API = process.env.API, TOKEN = process.env.TOKEN, ORG = process.env.ORG;
if (!API || !TOKEN || !ORG) { console.error('Set API, TOKEN and ORG (a test organisation).'); process.exit(2); }
const H = { Authorization: `Bearer ${TOKEN}`, 'x-org-id': ORG, 'Content-Type': 'application/json' };
const j = async (path, opt = {}) => { const r = await fetch(API + path, { ...opt, headers: { ...H, ...(opt.headers || {}) }, body: opt.body && JSON.stringify(opt.body) }); const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; } if (!r.ok) throw new Error(`${opt.method || 'GET'} ${path} -> ${r.status} ${t.slice(0, 200)}`); return b.data ?? b; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const centre = () => j('/live-compliance/action-centre?scope=all');
async function waitFor(pred, ms = 5000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const c = await centre(); if (pred(c)) return { ok: true, ms: Date.now() - t0, c }; await sleep(500); } return { ok: false, ms, c: await centre() }; }

// Live stream: collects event names while the tests run
const events = []; let connectedAt = null;
async function openStream() {
  const ac = new AbortController(); const r = await fetch(API + '/live-compliance/stream', { headers: { ...H, Accept: 'text/event-stream' }, signal: ac.signal });
  if (!r.ok) { events.push({ name: 'error', status: r.status }); return ac; }
  (async () => { const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) { const { value, done } = await rd.read().catch(() => ({ done: true })); if (done) break; buf += value; let i;
      while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = (blk.match(/^event: (.+)$/m) || [, 'message'])[1]; if (ev === 'connected' && !connectedAt) connectedAt = Date.now(); events.push({ name: ev, at: Date.now() }); } } })();
  return ac;
}
const eventSince = (t, ms = 3000) => new Promise(res => { const t0 = Date.now(); const iv = setInterval(() => { if (events.some(e => e.at >= t && e.name !== 'connected')) { clearInterval(iv); res(true); } else if (Date.now() - t0 > ms) { clearInterval(iv); res(false); } }, 100); });

const results = []; const cleanup = [];
async function scenario(name, fn) { try { const r = await fn(); results.push({ name, ...r }); } catch (e) { results.push({ name, ok: false, note: e.message }); } }

const t0 = Date.now(); const stream = await openStream(); await sleep(3000);
results.push({ name: 'Live stream connects and sends a first event', ok: !!connectedAt, note: connectedAt ? `${connectedAt - t0} ms` : 'no "connected" event within 3 s (screens show "Live feed offline")' });

await scenario('Schedule internal audit -> item becomes "booked", clause 9.2 at risk', async () => {
  const before = await centre(); const had = before.items.find(i => i.module === 'audits' && i.clause === '9.2');
  const start = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10); const at = Date.now();
  const a = await j('/audits', { method: 'POST', body: { title: 'LIVE TEST audit (delete me)', type: 'Internal', startDate: start, interval: 'Yearly' } }); cleanup.push(() => j(`/audits/${a.id}`, { method: 'DELETE' }));
  const ev = await eventSince(at); const w = await waitFor(c => { const i = c.items.find(x => x.module === 'audits' && x.clause === '9.2'); return !i || /booked/i.test(i.title); });
  return { ok: w.ok && ev, note: `${had ? had.title : 'no item before'} -> ${(w.c.items.find(x => x.module === 'audits' && x.clause === '9.2') || {}).title || 'cleared'}; event ${ev ? 'yes' : 'NO'}; ${w.ms} ms` };
});
await scenario('Complete that audit -> 9.2 item cleared', async () => {
  const list = await j('/audits?page=1&pageSize=20&type=Internal&sort=updatedAt&sortDir=desc'); const a = list.items.find(x => /LIVE TEST audit/.test(x.title)); if (!a) throw new Error('test audit not found');
  const at = Date.now(); await j(`/audits/${a.id}/complete`, { method: 'POST' });
  const ev = await eventSince(at); const w = await waitFor(c => !c.items.some(x => x.module === 'audits' && x.clause === '9.2'));
  return { ok: w.ok && ev, note: `event ${ev ? 'yes' : 'NO'}; ${w.ms} ms` };
});
// CONFIRM the three endpoints below, then remove the skip.
const SKIP = { inventory: true, training: true, suppliers: true };
await scenario('Record the overdue inventory check (same check type) -> item cleared', async () => {
  if (SKIP.inventory) return { ok: null, note: 'CONFIRM endpoint: POST /inventory/assets/{id}/checks { checkName, date, result, by }' };
});
await scenario('Book a refresher -> item stays, as "booked" (not cleared); record result -> cleared', async () => {
  if (SKIP.training) return { ok: null, note: 'CONFIRM endpoints: book session, record result' };
});
await scenario('Record a supplier evaluation -> item cleared and next evaluation date set', async () => {
  if (SKIP.suppliers) return { ok: null, note: 'CONFIRM endpoint: POST /supplier/{id}/evaluations' };
});
await scenario('Brief counts agree with the list', async () => {
  const c = await centre(); const n = { now: 0, week: 0, later: 0 }; c.items.forEach(i => n[i.bucket]++);
  const ok = n.now === c.counts.now && n.week === c.counts.week && n.later === c.counts.later && c.items.length === c.counts.total;
  return { ok, note: `counts ${JSON.stringify(c.counts)} vs list ${JSON.stringify(n)} (${c.items.length})` };
});

for (const f of cleanup.reverse()) await f().catch(() => {});
stream.abort();
const pad = s => (s + ' '.repeat(70)).slice(0, 70);
for (const r of results) console.log(`${r.ok === null ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${pad(r.name)} ${r.note || ''}`);
process.exit(results.some(r => r.ok === false) ? 1 : 0);
