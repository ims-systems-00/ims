// Data providers for <ims-tender>. The component only talks to a provider, so the same UI runs on sample data
// (DemoProvider) and on the live system (LiveProvider) with no code changes.
//
// LiveProvider calls ONLY the new /api/v1/tender/v2/* endpoints (see openapi.yaml). The backend builds the evidence
// snapshot by reading the other modules server-side (server/snapshot.js), so tokens, tenant isolation and module
// field names never reach the browser. Nothing here writes to any other module.
import { SAMPLE_SNAPSHOT, SAMPLE_LIBRARY, SAMPLE_HISTORY, SAMPLE_LEGACY, SAMPLE_PACK, SAMPLE_PACK_NAME } from './sample-data.js';
import { SAMPLE_PACK_DOCX_NAME, SAMPLE_PACK_DOCX_B64 } from './samples/sample-pack-docx.js';
import { packText, exportBundle } from './export/index.js';

const b64bytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
// Hand a generated file to the user: the claude.ai artifact downloads capability when present, else a normal download.
export async function saveFile(name, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  try { const dl = await globalThis.claude?.use?.('downloads'); if (dl) { await dl.save({ filename: name, data: blob }); return true; } } catch (e) { if (e?.code === 'declined' || e?.code === 'dismissed') return false; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return true;
}

const store = {
  get(k, f) { try { const v = localStorage.getItem('ims.tender.' + k); return v ? JSON.parse(v) : f; } catch { return f; } },
  set(k, v) { try { localStorage.setItem('ims.tender.' + k, JSON.stringify(v)); } catch { /* storage unavailable: keep in memory */ } },
};

export class DemoProvider {
  constructor({ persist = false } = {}) { this.persist = persist; this.snap = structuredClone(SAMPLE_SNAPSHOT); this.mem = {}; this.sample = { name: SAMPLE_PACK_DOCX_NAME, bytes: () => b64bytes(SAMPLE_PACK_DOCX_B64), text: SAMPLE_PACK, textName: SAMPLE_PACK_NAME }; this.packs = {}; this.user = { id: 'demo', name: 'Aisha Khan', role: 'Director' }; }
  _get(k, f) { return this.persist ? store.get(k, f) : (k in this.mem ? this.mem[k] : f); }
  _set(k, v) { this.persist ? store.set(k, v) : (this.mem[k] = v); }
  async flags() { return { tender_v2: true }; }
  async loadSnapshot() { return structuredClone(this.snap); }
  // Demo only: stands in for the user fixing the gap in the other module (uploading the new certificate, etc.).
  async simulateFix(g) {
    const R = this.snap.records, at = id => R.find(r => r.id === id), add = r => { if (!at(r.id)) R.push({ verified: true, hash: 'fix-' + r.id, ...r }); };
    if (g.ref === 'A3') Object.assign(at('ins-pl'), { amount: 10000000, label: 'Public liability insurance £10m', hash: 'i2b' });
    else if (/45001/.test(g.issue) || g.ref === 'A6') Object.assign(at('cert-45001'), { validTo: '2030-02-14', version: '3', hash: 'a3b' });
    else if (g.ref === 'A8') Object.assign(at('pol-ms'), { reviewDate: '2027-10-01', label: 'Modern Slavery Statement 2026', version: '2026', hash: 'p5b' });
    else if (g.fix.module === 'Carbon OS') add({ id: 'carbon', kind: 'record', source: 'carbon', module: 'Carbon OS', label: 'Carbon reduction plan 2026 (Carbon Passport)', tags: ['carbon'],
      statement: 'Our carbon reduction plan, published from Carbon OS, reports Scope 1 and 2 emissions of 182 tCO2e against a 2023 baseline of 236 tCO2e, and commits to net zero by 2045; on this contract we will use electric vans for all sites within 20 miles of our depot.' });
    else if (/continuity/i.test(g.requirement)) add({ id: 'pol-bc', kind: 'policy', source: 'policies', module: 'Document Management', label: 'Business Continuity Plan POL-11 v1', status: 'Approved', reviewDate: '2027-12-01', version: '1', tags: ['continuity'],
      statement: 'Our Business Continuity Plan (POL-11, version 1) names a deputy for every critical role, keeps spares for critical plant at two depots and is tested every year.' });
  }
  async listTenders() { return this._get('tenders', []); }
  async saveTender(t) { const all = (await this.listTenders()).filter(x => x.id !== t.id); this._set('tenders', [t, ...all]); return t; }
  async history() { return SAMPLE_HISTORY; }
  async legacy() { return [SAMPLE_LEGACY]; }
  async library() { return this._get('library', SAMPLE_LIBRARY); }
  async saveLibrary(l) { this._set('library', l); }
  async readPackFile(file) {
    if (/\.(txt|md|csv)$/i.test(file.name)) return { text: await file.text() };
    if (/\.(docx|xlsx)$/i.test(file.name)) { const bytes = new Uint8Array(await file.arrayBuffer()); return { text: await packText(file.name, bytes), bytes }; }
    return null; // PDF and zip packs: extracted server-side in production (POST /tender/v2/packs)
  }
  async readPackBytes(name, bytes) { return { text: await packText(name, bytes), bytes }; }
  keepPack(tenderId, name, bytes) { this.packs[tenderId] = { name, bytes }; }
  // Demo: export in the browser. Production: LiveProvider asks the server, which also makes the PDF with LibreOffice.
  async exportTender(t, snap) {
    const byId = Object.fromEntries(snap.records.map(r => [r.id, r]));
    return exportBundle(t, { pack: this.packs[t.id] || null, supplier: snap.facts.legalName, byId });
  }
  saveFile(name, bytes, mime) { return saveFile(name, bytes, mime); }
  async alice() { return null; } // null = use the engine's deterministic draft. LiveProvider returns ALICE output.
  async audit() { /* demo: no server log */ }
  isSeen(k) { return this._get('seen.' + k, false); }
  markSeen(k) { this._set('seen.' + k, true); }
  resetSeen(k) { this._set('seen.' + k, false); }
}

export class LiveProvider {
  // base: '/api/v1'; getToken: async () => bearer token from the host app's auth (or omit to rely on the session cookie)
  constructor({ base = '/api/v1', getToken = null, user } = {}) { this.base = base; this.getToken = getToken; this.user = user; this.sample = null; }
  async _f(path, opt = {}) {
    const h = { Accept: 'application/json', ...(opt.body && !(opt.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) };
    if (this.getToken) h.Authorization = 'Bearer ' + await this.getToken();
    const r = await fetch(this.base + path, { credentials: 'include', ...opt, headers: { ...h, ...(opt.headers || {}) }, body: opt.body && !(opt.body instanceof FormData) && !(opt.body instanceof Uint8Array) ? JSON.stringify(opt.body) : opt.body });
    if (!r.ok) { const e = new Error(`${r.status} ${path}`); e.status = r.status; throw e; }
    if (r.status === 204) return null; const j = await r.json(); return j && typeof j === 'object' && 'data' in j && !Array.isArray(j) ? j.data : j;
  }
  flags() { return this._f('/tender/v2/flags'); }
  loadSnapshot() { return this._f('/tender/v2/snapshot'); }
  listTenders() { return this._f('/tender/v2/tenders'); }
  saveTender(t) { return this._f('/tender/v2/tenders/' + encodeURIComponent(t.id), { method: 'PUT', body: t }); }
  history() { return this._f('/tender/v2/tenders?status=decided'); }
  legacy() { return this._f('/tender/questionnaires').then(r => Array.isArray(r) ? r : r.data || r.items || []).catch(() => []); } // classic Tender Hub, read only
  library() { return this._f('/tender/v2/library'); }
  saveLibrary(l) { return this._f('/tender/v2/library', { method: 'PUT', body: l }); }
  async readPackFile(file) { const body = new Uint8Array(await file.arrayBuffer()); const r = await this._f('/tender/v2/packs', { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': file.name } }); return { text: (r.data || r).text, key: (r.data || r).key }; }
  keepPack() { /* the server keeps the uploaded pack (pack_key) */ }
  // Server fills the buyer's template, builds the Word document and converts to PDF; returns { files: [{ kind, filename, mime, url }], report }
  async exportTender(t) { const r = await this._f(`/tender/v2/tenders/${encodeURIComponent(t.id)}/export`, { method: 'POST', body: {} }); return r; }
  async saveFile(name, bytesOrUrl, mime) { const bytes = typeof bytesOrUrl === 'string' ? new Uint8Array(await (await fetch(bytesOrUrl, { credentials: 'include' })).arrayBuffer()) : bytesOrUrl; return saveFile(name, bytes, mime); }
  // Same runner the live system already uses for ALICE tasks (live-compliance/alice/tasks/{task}/run)
  alice(task, payload) { return this._f(`/live-compliance/alice/tasks/tender_${task}/run`, { method: 'POST', body: payload }).catch(() => null); }
  audit(e) { return this._f('/tender/v2/audit', { method: 'POST', body: e }).catch(() => null); }
  isSeen(k) { return store.get('seen.' + k, false); }
  markSeen(k) { store.set('seen.' + k, true); }
  resetSeen(k) { store.set('seen.' + k, false); }
}
