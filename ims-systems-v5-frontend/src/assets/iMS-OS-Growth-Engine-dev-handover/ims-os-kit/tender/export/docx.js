// Word (.docx) for the Tender module: read a buyer's pack, write answers back into the buyer's own template, and
// build a fresh response document. Works on the unzipped package ({ path: Uint8Array|string }) from zip.js.
// No dependencies. Formatting of the buyer's template is kept: answers take the paragraph and run style of the box
// they go into (minus grey/italic placeholder styling).
import { text as u8text } from './zip.js';

const XMLESC = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const UNESC = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const str = v => (typeof v === 'string' ? v : u8text(v));
export const PLACEHOLDER = /^\s*(\[[^\]]*\]|\(?yes\s*\/\s*no\)?|response:?|your response:?|insert (your )?(response|answer)[^]*|enter (your )?(response|answer)[^]*|_{3,})?\s*$/i;
export const REF = /^([A-Z]{0,2}\d+(?:\.\d+)*)[.)]?(?=\s|$)/;

export function runText(xml) {
  return UNESC((xml.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) || []).map(t => t.startsWith('<w:t') && !t.startsWith('<w:tab') ? t.replace(/<[^>]+>/g, '') : ' ').join(''));
}
// Split the body into top-level paragraphs and tables, keeping everything in between, so it can be put back exactly.
export function topLevel(body) {
  const re = /<(\/?)(w:tbl|w:p)(?=[\s>\/])[^>]*?(\/?)>/g; const segs = []; let m, depthT = 0, start = -1, kind = null, last = 0;
  while ((m = re.exec(body))) {
    const [tok, close, tag, self] = m;
    if (tag === 'w:tbl') {
      if (!close) { if (depthT === 0 && kind === null) { if (m.index > last) segs.push({ type: 'other', xml: body.slice(last, m.index) }); start = m.index; kind = 'tbl'; } depthT++; }
      else { depthT--; if (depthT === 0 && kind === 'tbl') { segs.push({ type: 'tbl', xml: body.slice(start, re.lastIndex) }); last = re.lastIndex; kind = null; } }
    } else if (depthT === 0) {
      if (!close && self) { if (m.index > last) segs.push({ type: 'other', xml: body.slice(last, m.index) }); segs.push({ type: 'p', xml: tok }); last = re.lastIndex; }
      else if (!close && kind === null) { if (m.index > last) segs.push({ type: 'other', xml: body.slice(last, m.index) }); start = m.index; kind = 'p'; }
      else if (close && kind === 'p') { segs.push({ type: 'p', xml: body.slice(start, re.lastIndex) }); last = re.lastIndex; kind = null; }
    }
  }
  if (last < body.length) segs.push({ type: 'other', xml: body.slice(last) });
  return segs;
}
const rowsOf = tbl => (tbl.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || []).map(xml => ({ xml, cells: (xml.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || []).map(c => ({ xml: c, text: runText(c).trim() })) }));
const splitDoc = xml => { const a = xml.indexOf('<w:body>') + 8, b = xml.lastIndexOf('</w:body>'); return [xml.slice(0, a), xml.slice(a, b), xml.slice(b)]; };

// ---------- read ----------
export function docxText(files) {
  const [, body] = splitDoc(str(files['word/document.xml'])); const lines = [];
  for (const s of topLevel(body)) {
    if (s.type === 'p') { const t = runText(s.xml).trim(); if (t) lines.push(t); }
    if (s.type === 'tbl') for (const r of rowsOf(s.xml)) { const t = r.cells.map(c => c.text).filter(x => x && !PLACEHOLDER.test(x)).join(' ').replace(/\s+/g, ' ').trim(); if (t) lines.push(t); }
  }
  return lines.join('\n');
}

// ---------- write ----------
function paraStyle(xml) {
  const p = (xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/) || [''])[0];
  const pPr = (p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0].replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, '');
  let rPr = (p.match(/<w:r[\s>][\s\S]*?(<w:rPr>[\s\S]*?<\/w:rPr>)/) || [, ''])[1];
  rPr = rPr.replace(/<w:i\/>|<w:iCs\/>|<w:color [^>]*\/>|<w:highlight [^>]*\/>|<w:shd [^>]*\/>/g, '');
  return { pPr, rPr: rPr === '<w:rPr></w:rPr>' ? '' : rPr };
}
export function paras(text, { pPr = '', rPr = '' } = {}) {
  const blocks = String(text).split(/\n{2,}|\r?\n/).map(s => s.trim()).filter(Boolean);
  return (blocks.length ? blocks : ['']).map(b => `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${XMLESC(b)}</w:t></w:r></w:p>`).join('');
}
function fillCell(cellXml, text) {
  const tcPr = (cellXml.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/) || [''])[0]; const open = cellXml.match(/^<w:tc[^>]*>/)[0];
  return `${open}${tcPr}${paras(text, paraStyle(cellXml))}</w:tc>`;
}
const isPh = t => PLACEHOLDER.test(t);
/**
 * Put every answer into the buyer's own Word template.
 * entries: { ref, kind: 'answer'|'yesno', text, evidence? }[]; declaration: { name, position, date, signed }
 * Returns { files, placed: [ref], added: [ref] (no answer box found: inserted after the question), missing: [ref] }
 */
export function fillDocx(files, entries, declaration = {}) {
  const [head, body, tail] = splitDoc(str(files['word/document.xml'])); const segs = topLevel(body);
  const byRef = Object.fromEntries(entries.map(e => [e.ref, e])); const placed = new Set(), added = new Set();
  const refOf = t => { const m = t.match(REF); return m && byRef[m[1]] ? m[1] : null; };
  const DECL = [[/^(name|full name|print name)\b/i, 'name'], [/^(position|job title|role)\b/i, 'position'], [/^date\b/i, 'date'], [/^(signed|signature)\b/i, 'signed']];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.type === 'tbl') {
      let xml = s.xml;
      for (const r of rowsOf(s.xml)) {
        const ref = refOf(r.cells[0]?.text || '') || refOf(r.cells.map(c => c.text).join(' '));
        let rx = r.xml;
        if (ref && !placed.has(ref)) {
          const e = byRef[ref]; const empties = r.cells.map((c, k) => ({ c, k })).filter(({ c, k }) => k > 0 && (isPh(c.text)));
          if (empties.length) {
            if (e.kind === 'yesno') { rx = rx.replace(empties[0].c.xml, fillCell(empties[0].c.xml, e.text)); if (empties[1] && e.evidence) rx = rx.replace(empties[1].c.xml, fillCell(empties[1].c.xml, e.evidence)); }
            else rx = rx.replace(empties[empties.length - 1].c.xml, fillCell(empties[empties.length - 1].c.xml, e.text));
            placed.add(ref);
          }
        } else if (!ref && r.cells.length >= 2) {
          const d = DECL.find(([re]) => re.test(r.cells[0].text)); const tgt = r.cells.slice(1).find(c => isPh(c.text));
          if (d && tgt && declaration[d[1]]) rx = rx.replace(tgt.xml, fillCell(tgt.xml, declaration[d[1]]));
        }
        if (rx !== r.xml) xml = xml.replace(r.xml, rx);
      }
      s.xml = xml; continue;
    }
    if (s.type !== 'p') continue;
    const ref = refOf(runText(s.xml).trim()); if (!ref || placed.has(ref) || byRef[ref].kind !== 'answer') continue;
    // Look ahead to the answer box: the next empty/placeholder table or paragraph before the next question or heading
    let done = false;
    for (let j = i + 1; j < segs.length && j <= i + 6; j++) {
      const n = segs[j]; if (n.type === 'other') continue;
      const t = runText(n.xml).trim();
      if (n.type === 'p' && (REF.test(t) && refOf(t) !== ref || /^(section|part)\b/i.test(t))) break;
      if (n.type === 'tbl') { const rows = rowsOf(n.xml); const cell = rows.flatMap(r => r.cells).find(c => isPh(c.text)); if (cell && rows.length <= 2) { n.xml = n.xml.replace(cell.xml, fillCell(cell.xml, byRef[ref].text)); done = true; } break; }
      if (n.type === 'p' && isPh(t) && t) { const st = paraStyle(n.xml); n.xml = paras(byRef[ref].text, st); done = true; break; }
    }
    if (!done) { s.xml += paras(byRef[ref].text, { rPr: '' }); added.add(ref); }
    placed.add(ref);
  }
  const out = { ...files, 'word/document.xml': head + segs.map(s => s.xml).join('') + tail };
  return { files: out, placed: [...placed].filter(r => !added.has(r)), added: [...added], missing: entries.map(e => e.ref).filter(r => !placed.has(r)) };
}

// ---------- build a fresh response document from the response model ----------
const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
const DOCRELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`;
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="0A2368"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="0A2368"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="100"/></w:pPr><w:rPr><w:color w:val="5B6290"/><w:sz w:val="19"/></w:rPr></w:style>
</w:styles>`;
const FOOTER = (txt) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${W}><w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9638"/></w:tabs></w:pPr><w:r><w:rPr><w:color w:val="5B6290"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${XMLESC(txt)}</w:t></w:r><w:r><w:rPr><w:color w:val="5B6290"/><w:sz w:val="16"/></w:rPr><w:tab/><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:rPr><w:color w:val="5B6290"/><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="5B6290"/><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:color w:val="5B6290"/><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
const pS = (style, text, extra = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r>${extra}<w:t xml:space="preserve">${XMLESC(text)}</w:t></w:r></w:p>`;
function table(rows, widths) {
  const tw = widths.reduce((a, b) => a + b, 0); const B = 'w:val="single" w:sz="4" w:space="0" w:color="C9CDE3"';
  const cell = (t, w, hdr) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${hdr ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF0FA"/>' : ''}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/></w:tcMar></w:tcPr>${String(t).split('\n').map(l => `<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r>${hdr ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${XMLESC(l)}</w:t></w:r></w:p>`).join('')}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${tw}" w:type="dxa"/><w:tblBorders><w:top ${B}/><w:left ${B}/><w:bottom ${B}/><w:right ${B}/><w:insideH ${B}/><w:insideV ${B}/></w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((r, i) => `<w:tr>${i === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${r.map((c, k) => cell(c, widths[k], i === 0)).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`;
}
export function buildDocx(model) {
  const parts = [];
  for (const b of model.blocks) {
    if (b.t === 'title') parts.push(pS('Title', b.text));
    else if (b.t === 'h1') parts.push(pS('Heading1', b.text));
    else if (b.t === 'h2') parts.push(pS('Heading2', b.text));
    else if (b.t === 'meta') parts.push(pS('Meta', b.text));
    else if (b.t === 'p') parts.push(paras(b.text));
    else if (b.t === 'table') parts.push(table(b.rows, b.widths.map(w => Math.round(w * 9638))));
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${parts.join('')}<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${XMLESC(model.title)}</dc:title><dc:creator>${XMLESC(model.supplier)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${model.at}</dcterms:created></cp:coreProperties>`;
  return { '[Content_Types].xml': CT, '_rels/.rels': RELS, 'word/_rels/document.xml.rels': DOCRELS, 'word/document.xml': doc, 'word/styles.xml': STYLES, 'word/footer1.xml': FOOTER(model.footer), 'docProps/core.xml': core };
}
