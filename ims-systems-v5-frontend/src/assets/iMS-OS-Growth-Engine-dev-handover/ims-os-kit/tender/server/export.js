// Reference backend for POST /api/v1/tender/v2/tenders/{id}/export. Node 18+.
// 1. Refuses unless readiness(t).canExport (every check green AND director sign-off) -> 422.
// 2. Fills the buyer's uploaded template (.docx / .xlsx) and builds the Word response document (export/index.js).
// 3. Converts the completed Word file to PDF with LibreOffice, so the PDF matches the Word file exactly.
//    If LibreOffice is not installed, falls back to the built-in PDF writer (export/pdf.js).
// 4. Stores the files privately (UK bucket), writes an audit event with each file's SHA-256, returns signed URLs.
//
//   app.post('/api/v1/tender/v2/tenders/:id/export', auth, async (req, res) => {
//     const t = await tenders.get(req.tenant, req.params.id);
//     const pack = t.pack_key ? { name: t.pack, bytes: await storage.get(t.pack_key) } : null;
//     try { res.json(await exportForPortal(t, { pack, supplier: req.tenant.legalName, byId: snapshotById(t), store: storage.putPrivate, audit: a => tenders.audit(t.id, a), actor: req.user })); }
//     catch (e) { res.status(e.code === 'not_ready' ? 422 : 500).json({ error: e.message }); }
//   });
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { exportBundle, MIME } from '../export/index.js';

const inflateRaw = async b => new Uint8Array(zlib.inflateRawSync(b));
const deflateRaw = async b => new Uint8Array(zlib.deflateRawSync(b));

export async function toPdf(docxBytes, { soffice = process.env.SOFFICE || 'soffice', timeoutMs = 60000 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tender-')); const src = join(dir, 'response.docx');
  try {
    await writeFile(src, docxBytes);
    await new Promise((ok, fail) => execFile(soffice, ['--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, src], { timeout: timeoutMs }, e => (e ? fail(e) : ok())));
    return new Uint8Array(await readFile(join(dir, 'response.pdf')));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function exportForPortal(t, { pack, supplier, byId, store, audit, actor }) {
  const { files, report } = await exportBundle(t, { pack, supplier, byId, inflateRaw, deflateRaw });
  // PDF of the file the buyer will read: the completed template when there is one, otherwise the response document
  const base = files.find(f => f.kind === 'original' && /\.docx$/i.test(f.filename)) || files.find(f => f.kind === 'docx');
  const pdf = files.find(f => f.kind === 'pdf');
  try { pdf.bytes = await toPdf(base.bytes); pdf.engine = 'libreoffice'; } catch { pdf.engine = 'built-in'; }
  const out = [];
  for (const f of files) {
    const sha256 = createHash('sha256').update(f.bytes).digest('hex');
    const url = store ? await store(`tenders/${t.id}/export/${f.filename}`, f.bytes, f.mime || MIME[f.kind]) : null;
    out.push({ kind: f.kind, filename: f.filename, mime: f.mime, size: f.bytes.length, sha256, url });
  }
  await audit?.({ event: 'files_created', actor: { id: actor?.id, name: actor?.name }, detail: { files: out.map(({ filename, sha256 }) => ({ filename, sha256 })), report } });
  return { files: out, report };
}
