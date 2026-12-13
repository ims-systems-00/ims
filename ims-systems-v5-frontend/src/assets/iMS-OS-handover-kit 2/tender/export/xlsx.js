// Excel (.xlsx) questionnaires: read them, and write answers into the buyer's own response column.
// Finds the header row with a "Response"/"Answer" column on each sheet, matches each row to a requirement by its
// reference (or the start of the question text), and writes the answer as an inline string. Everything else in the
// workbook (formatting, formulas, other sheets, pricing) is left byte-for-byte as it was.
import { text as u8text } from './zip.js';
import { REF } from './docx.js';

const UNESC = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const XMLESC = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = v => (typeof v === 'string' ? v : u8text(v));
export const colIndex = c => [...c.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
export const colName = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const RESP = /^(supplier'?s? |your |bidder'?s? |tenderer'?s? )?(response|answer)s?\b/i;

function shared(files) {
  const x = files['xl/sharedStrings.xml'] ? str(files['xl/sharedStrings.xml']) : '';
  return (x.match(/<si>[\s\S]*?<\/si>/g) || []).map(si => UNESC((si.match(/<t[^>]*>[^<]*<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')));
}
function sheets(files) { return Object.keys(files).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/))); }
function cellsOf(rowXml, ss) {
  return (rowXml.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []).map(c => {
    const r = (c.match(/\br="([A-Z]+\d+)"/) || [])[1]; const t = (c.match(/\bt="(\w+)"/) || [])[1];
    let v = '';
    if (t === 's') v = ss[+((c.match(/<v>(\d+)<\/v>/) || [])[1])] ?? '';
    else if (t === 'inlineStr') v = UNESC((c.match(/<t[^>]*>[^<]*<\/t>/g) || []).map(x => x.replace(/<[^>]+>/g, '')).join(''));
    else v = UNESC((c.match(/<v>([^<]*)<\/v>/) || [, ''])[1]);
    return { xml: c, ref: r, col: r ? colIndex(r) : 0, text: String(v).trim() };
  });
}
export function xlsxText(files) {
  const ss = shared(files); const out = [];
  for (const s of sheets(files)) for (const row of str(files[s]).match(/<row\b[\s\S]*?<\/row>/g) || []) { const t = cellsOf(row, ss).map(c => c.text).filter(Boolean).join(' '); if (t) out.push(t); }
  return out.join('\n');
}
/** entries: { ref, text, question }[] -> { files, placed, missing } */
export function fillXlsx(files, entries) {
  const ss = shared(files); const out = { ...files }; const placed = new Set();
  const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60);
  for (const s of sheets(files)) {
    let xml = str(files[s]); let respCol = 0;
    for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) || []) {
      const cells = cellsOf(row, ss); const rn = +(row.match(/<row\b[^>]*\br="(\d+)"/) || [])[1];
      const h = cells.find(c => RESP.test(c.text) && c.text.length < 40); if (h) { respCol = h.col; continue; }
      if (!respCol) continue;
      const refCell = cells.find(c => c.col < respCol && REF.test(c.text)); const refTxt = refCell ? refCell.text.match(REF)[1] : null;
      const e = entries.find(x => !placed.has(x.ref) && (x.ref === refTxt || cells.some(c => c.col < respCol && c.text.length > 20 && norm(c.text).startsWith(norm(x.question).slice(0, 40)))));
      if (!e) continue;
      const addr = colName(respCol) + rn; const target = cells.find(c => c.ref === addr);
      const style = target ? (target.xml.match(/\bs="(\d+)"/) || [])[0] || '' : '';
      const nc = `<c r="${addr}" ${style} t="inlineStr"><is><t xml:space="preserve">${XMLESC(e.text)}</t></is></c>`.replace('  ', ' ');
      let nrow;
      if (target) nrow = row.replace(target.xml, nc);
      else { const after = cells.filter(c => c.col < respCol).pop(); nrow = after ? row.replace(after.xml, after.xml + nc) : row.replace(/(<row\b[^>]*>)/, '$1' + nc); }
      xml = xml.replace(row, nrow); placed.add(e.ref);
    }
    out[s] = xml;
  }
  return { files: out, placed: [...placed], missing: entries.map(e => e.ref).filter(r => !placed.has(r)) };
}
