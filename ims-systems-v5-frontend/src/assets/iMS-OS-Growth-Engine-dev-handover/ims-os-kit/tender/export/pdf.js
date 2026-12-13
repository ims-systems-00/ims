// A small, dependency-free PDF writer for the tender response (A4, Helvetica, tables, page numbers).
// In production the server converts the completed Word file with LibreOffice so the PDF matches the Word file
// exactly (server/export.js). This writer is the fallback, and what the browser demo uses.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const WIN = { 8364: 128, 8230: 133, 8216: 145, 8217: 146, 8220: 147, 8221: 148, 8226: 149, 8211: 150, 8212: 151, 8482: 153 };
const enc = s => [...String(s)].map(ch => { const c = ch.codePointAt(0); return c < 128 || (c >= 160 && c < 256) ? ch : WIN[c] ? String.fromCharCode(WIN[c]) : '?'; }).join('');
const width = (s, size, bold) => [...enc(s)].reduce((w, ch) => { const c = ch.charCodeAt(0); return w + (c >= 32 && c <= 126 ? HELV[c - 32] : c === 163 ? 556 : c === 151 ? 1000 : 556); }, 0) * size / 1000 * (bold ? 1.07 : 1);
const esc = s => enc(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
function wrap(text, size, maxW, bold) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) { const t = line ? line + ' ' + w : w; if (width(t, size, bold) > maxW && line) { out.push(line); line = w; } else line = t; }
    out.push(line);
  }
  return out;
}
const NAVY = '0.039 0.137 0.408', INK = '0.055 0.082 0.251', MUTE = '0.357 0.384 0.565', RULE = '0.788 0.804 0.890', HEAD = '0.933 0.941 0.980';

export function buildPdf(model) {
  const W = 595.28, H = 841.89, M = 56, CW = W - 2 * M; const pages = []; let cur, y;
  const newPage = () => { cur = []; pages.push(cur); y = H - M; };
  const need = h => { if (y - h < M + 24) newPage(); };
  const text = (s, x, yy, size, font = 'F1', color = INK) => cur.push(`BT /${font} ${size} Tf ${color} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td (${esc(s)}) Tj ET`);
  const block = (s, size, font, color, before, after, lh = 1.42) => {
    const lines = wrap(s, size, CW, font === 'F2'); y -= before;
    for (const l of lines) { need(size * lh); text(l, M, y - size, size, font, color); y -= size * lh; }
    y -= after;
  };
  newPage();
  for (const b of model.blocks) {
    if (b.t === 'title') block(b.text, 20, 'F2', NAVY, 0, 8, 1.25);
    else if (b.t === 'h1') { need(60); block(b.text, 15, 'F2', NAVY, 18, 6, 1.3); }
    else if (b.t === 'h2') { need(56); block(b.text, 11.5, 'F2', INK, 12, 2, 1.35); }
    else if (b.t === 'meta') block(b.text, 9, 'F1', MUTE, 0, 6);
    else if (b.t === 'p') for (const para of String(b.text).split(/\n{2,}|\n/).filter(Boolean)) block(para, 10.5, 'F1', INK, 0, 6);
    else if (b.t === 'table') {
      const cols = b.widths.map(w => w * CW); const pad = 5, size = 9, lh = 12;
      b.rows.forEach((r, ri) => {
        const cells = r.map((c, k) => wrap(c, size, cols[k] - 2 * pad, ri === 0)); const h = Math.max(...cells.map(c => c.length)) * lh + 2 * pad;
        need(h); if (ri === 0) cur.push(`${HEAD} rg ${M} ${(y - h).toFixed(2)} ${CW} ${h.toFixed(2)} re f`);
        let x = M; cells.forEach((lines, k) => { lines.forEach((l, li) => text(l, x + pad, y - pad - size - li * lh + 1, size, ri === 0 ? 'F2' : 'F1')); x += cols[k]; });
        cur.push(`${RULE} RG 0.6 w ${M} ${(y - h).toFixed(2)} ${CW} ${h.toFixed(2)} re S`); x = M; cols.slice(0, -1).forEach(cw => { x += cw; cur.push(`${RULE} RG ${x.toFixed(2)} ${y.toFixed(2)} m ${x.toFixed(2)} ${(y - h).toFixed(2)} l S`); });
        y -= h;
      });
      y -= 10;
    }
  }
  const N = pages.length; pages.forEach((p, i) => { p.push(`BT /F1 8 Tf ${MUTE} rg ${M} 30 Td (${esc(model.footer)}) Tj ET`); const s = `Page ${i + 1} of ${N}`; p.push(`BT /F1 8 Tf ${MUTE} rg ${(W - M - width(s, 8)).toFixed(2)} 30 Td (${esc(s)}) Tj ET`); });
  // assemble objects
  const objs = []; const add = s => { objs.push(s); return objs.length; };
  const fonts = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique'].map(f => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  const pagesId = objs.length + 1 + pages.length * 2; const kids = [];
  for (const p of pages) { const body = p.join('\n'); const cid = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`); kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${cid} 0 R /Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> >>`)); }
  add(`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const info = add(`<< /Title (${esc(model.title)}) /Author (${esc(model.supplier)}) /Producer (iMS OS Tender) >>`);
  const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255; return bytes;
}
