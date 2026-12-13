// Tender export: after director sign-off, produce what the user uploads to the buyer's portal.
//   1. original: the buyer's own file (.docx or .xlsx) with every answer written into its own boxes and columns
//   2. docx:     a Word response document in the buyer's numbering and order (always produced)
//   3. pdf:      a PDF of the response (server: LibreOffice conversion of the completed Word file; fallback: pdf.js)
// Same code in the browser and on the server. No dependencies.
import { readiness, fmtDate } from '../engine.js';
import { readZip, writeZip } from './zip.js';
import { docxText, fillDocx, buildDocx } from './docx.js';
import { xlsxText, fillXlsx } from './xlsx.js';
import { buildPdf } from './pdf.js';

export const MIME = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };
// Internal source markers ([1], [2]) are for reviewers in iMS OS, never for the buyer.
export const exportText = (s = '') => String(s).replace(/\s?\[\d+\]/g, '').replace(/[ \t]+([.,;:])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);

export async function packText(name, bytes, inflateRaw) {
  if (/\.docx$/i.test(name)) return docxText(await readZip(bytes, inflateRaw));
  if (/\.xlsx$/i.test(name)) return xlsxText(await readZip(bytes, inflateRaw));
  return null; // PDF and others: text extraction is server-side (pdftotext / OCR)
}

export function entries(t, byId = {}) {
  return t.matrix.filter(m => m.type !== 'price').map(m => m.type === 'pass_fail'
    ? { ref: m.ref, kind: 'yesno', question: m.text, text: m.match.status === 'gap' ? 'No' : 'Yes', evidence: m.match.links[0]?.label || '' }
    : { ref: m.ref, kind: 'answer', question: m.text, text: exportText(t.answers[m.ref]?.text) });
}
export function declaration(t) {
  return t.signoff ? { name: t.signoff.by, position: t.signoff.position || 'Director', date: fmtDate(t.signoff.at), signed: `Signed electronically by ${t.signoff.by} in iMS OS` } : {};
}
export function responseModel(t, { supplier, byId = {} } = {}) {
  const blocks = [{ t: 'title', text: t.title }, { t: 'meta', text: `Response from ${supplier} to ${t.buyer}${t.reference ? ' · ' + t.reference : ''}` }, { t: 'meta', text: `Submission deadline ${fmtDate(t.deadline)}${t.signoff ? ' · Approved by ' + t.signoff.by + ', ' + fmtDate(t.signoff.at) : ''}` }];
  const sections = []; for (const m of t.matrix) { let s = sections.find(x => x.name === m.section); if (!s) sections.push(s = { name: m.section || 'Questions', items: [] }); s.items.push(m); }
  for (const s of sections) {
    const nm = s.name === s.name.toUpperCase() ? s.name.charAt(0) + s.name.slice(1).toLowerCase().replace(/\bpass\/fail\b/, 'pass/fail') : s.name;
    blocks.push({ t: 'h1', text: nm });
    const pf = s.items.filter(m => m.type === 'pass_fail');
    if (pf.length) blocks.push({ t: 'table', widths: [0.08, 0.48, 0.13, 0.31], rows: [['Ref', 'Requirement', 'Response', 'Evidence'], ...pf.map(m => [m.ref, m.text, m.match.status === 'gap' ? 'No' : 'Yes', m.match.links[0]?.label || ''])] });
    for (const m of s.items.filter(m => m.type === 'scored')) {
      blocks.push({ t: 'h2', text: `${m.ref} ${m.text}` });
      const lim = [m.limit && `Maximum ${m.limit.n} ${m.limit.kind}`, m.weight && `${m.weight}% weighting`].filter(Boolean).join(' · ');
      if (lim) blocks.push({ t: 'meta', text: lim });
      blocks.push({ t: 'p', text: exportText(t.answers[m.ref]?.text) || '[No answer]' });
    }
    for (const m of s.items.filter(m => m.type === 'price')) { blocks.push({ t: 'h2', text: `${m.ref} ${m.text}` }); blocks.push({ t: 'p', text: 'Provided separately in the buyer\'s pricing schedule.' }); }
  }
  const ev = [...new Set(Object.values(t.answers).flatMap(a => a.sources || []))].map(id => byId[id]).filter(Boolean);
  if (ev.length) blocks.push({ t: 'h1', text: 'Supporting evidence' }, { t: 'table', widths: [0.6, 0.4], rows: [['Document', 'Valid to'], ...ev.map(r => [r.label, r.validTo ? fmtDate(r.validTo) : 'Current version'])] });
  if (t.signoff) blocks.push({ t: 'h1', text: 'Declaration' }, { t: 'p', text: `This response was reviewed and approved by ${t.signoff.by} (${t.signoff.position || 'Director'}) on ${fmtDate(t.signoff.at)} on behalf of ${supplier}.` });
  return { title: t.title, supplier, at: new Date().toISOString(), footer: `${supplier} · ${t.buyer}${t.reference ? ' · ' + t.reference : ''}`, blocks };
}

/**
 * pack: { name, bytes } of the uploaded buyer file, or null. Returns files ready to download, plus a placement report.
 * Throws unless readiness(t).canExport (all checks green AND director sign-off).
 */
export async function exportBundle(t, { pack = null, supplier, byId = {}, inflateRaw, deflateRaw = null } = {}) {
  const rd = readiness(t); if (!rd.canExport) { const e = new Error('Not ready to export: ' + rd.checks.filter(c => !c.ok).map(c => c.label).join('; ')); e.code = 'not_ready'; throw e; }
  const stem = safe(`${t.reference || t.buyer} - ${supplier}`); const files = []; const report = {};
  if (pack && /\.(docx|xlsx)$/i.test(pack.name)) {
    const ext = pack.name.match(/\.(docx|xlsx)$/i)[1].toLowerCase(); const z = await readZip(pack.bytes, inflateRaw); const E = entries(t, byId);
    const r = ext === 'docx' ? fillDocx(z, E, declaration(t)) : fillXlsx(z, E.map(e => ({ ...e, text: e.kind === 'yesno' ? e.text + (e.evidence ? ' — ' + e.evidence : '') : e.text })));
    Object.assign(report, { placed: r.placed, added: r.added || [], missing: r.missing });
    files.push({ kind: 'original', filename: `${safe(pack.name.replace(/\.(docx|xlsx)$/i, ''))} - completed.${ext}`, mime: MIME[ext], bytes: await writeZip(r.files, deflateRaw) });
  }
  const model = responseModel(t, { supplier, byId });
  files.push({ kind: 'docx', filename: `${stem} - Tender response.docx`, mime: MIME.docx, bytes: await writeZip(buildDocx(model), deflateRaw) });
  files.push({ kind: 'pdf', filename: `${stem} - Tender response.pdf`, mime: MIME.pdf, bytes: buildPdf(model) });
  return { files, report };
}
