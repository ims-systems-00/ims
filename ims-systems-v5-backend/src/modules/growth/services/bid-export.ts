/**
 * Signed-off bid as Word (.docx) and PDF: every answer under its question,
 * then the evidence references and the sign-off line. Citation markers stay
 * in the text so each claim still points at its reference.
 */
import { crc32, deflateRawSync } from "node:zlib";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { ReviewModel } from "../engine/review";

export type ExportInput = {
  supplier: string;
  model: ReviewModel;
  appendix: Array<{ key: number; label: string; status: string; verified: string; proof?: string | null; answers: string[] }>;
};

type Block = { kind: "title" | "sub" | "h1" | "h2" | "p" | "muted"; text: string };

function blocks({ supplier, model: m, appendix }: ExportInput): Block[] {
  const out: Block[] = [
    { kind: "title", text: m.title || "Bid response" },
    { kind: "sub", text: [m.buyer ? `Response to ${m.buyer}` : null, `submitted by ${supplier}`, m.deadline ? `due ${m.deadline}` : null].filter(Boolean).join(" · ") },
  ];
  for (const s of m.sections) {
    out.push({ kind: "h1", text: s.title });
    for (const i of s.items) {
      out.push({ kind: "h2", text: `${i.ref}  ${i.question}` });
      if (i.status === "n/a") out.push({ kind: "muted", text: i.why || "Completed separately" });
      else for (const para of (i.text || "Not answered").split(/\n{2,}/)) out.push({ kind: "p", text: para.replace(/\n/g, " ") });
    }
  }
  if (appendix.length) {
    out.push({ kind: "h1", text: "Evidence references" });
    for (const r of appendix)
      out.push({ kind: "p", text: `[${r.key}] ${r.label} · ${r.status} · ${r.verified}${r.proof ? ` · ${r.proof}` : ""} (answers ${r.answers.join(", ")})` });
  }
  if (m.signoff?.valid) out.push({ kind: "muted", text: `Signed off by ${m.signoff.by} on ${String(m.signoff.at).slice(0, 10)} · content ${m.contentHash}` });
  return out;
}

/* ------------------------------------------------------------------- docx */

const x = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const STYLE: Record<Block["kind"], string> = { title: "Title", sub: "Subtitle", h1: "Heading1", h2: "Heading2", p: "Normal", muted: "Muted" };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="002D72"/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="5D6785"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="002D72"/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Muted"><w:name w:val="Muted"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:color w:val="5D6785"/></w:rPr></w:style>
</w:styles>`;

function documentXml(bs: Block[]) {
  const body = bs
    .map((b) => `<w:p><w:pPr><w:pStyle w:val="${STYLE[b.kind]}"/></w:pPr><w:r><w:t xml:space="preserve">${x(b.text)}</w:t></w:r></w:p>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

/** A minimal zip (deflate) writer: enough for a .docx. */
export function zip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const packed = deflateRawSync(f.data);
    const crc = crc32(f.data) >>> 0;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(0, 10);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(f.data.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    locals.push(head, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(0, 12);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(f.data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += head.length + name.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function renderBidDocx(input: ExportInput): Buffer {
  const b = (s: string) => Buffer.from(s, "utf8");
  return zip([
    {
      name: "[Content_Types].xml",
      data: b(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`),
    },
    {
      name: "_rels/.rels",
      data: b(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    },
    {
      name: "word/_rels/document.xml.rels",
      data: b(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    },
    { name: "word/styles.xml", data: b(STYLES) },
    { name: "word/document.xml", data: b(documentXml(blocks(input))) },
  ]);
}

/* -------------------------------------------------------------------- pdf */

/** Standard PDF fonts only cover Windows-1252: swap the rest for plain look-alikes. */
const pdfSafe = (s: string) =>
  s
    .replace(/[‐-―]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/→/g, "->")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/✓/g, "v")
    .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff€£·•…–—]/g, "");

export async function renderBidPdf(input: ExportInput): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(input.model.title || "Bid response");
  pdf.setAuthor(input.supplier);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const W = 595;
  const H = 842;
  const L = 56;
  const maxW = W - 2 * L;
  const navy = rgb(0, 0.176, 0.447);
  const ink = rgb(0.055, 0.1, 0.24);
  const mute = rgb(0.36, 0.4, 0.52);
  let page = pdf.addPage([W, H]);
  let y = H - 64;
  let n = 1;
  const footer = () =>
    page.drawText(pdfSafe(`${input.supplier} · ${input.model.buyer} · page ${n}`).slice(0, 110), { x: L, y: 30, size: 8, font, color: mute });
  const style: Record<Block["kind"], { f: typeof font; size: number; color: ReturnType<typeof rgb>; before: number; after: number }> = {
    title: { f: bold, size: 22, color: navy, before: 0, after: 6 },
    sub: { f: font, size: 11, color: mute, before: 0, after: 18 },
    h1: { f: bold, size: 15, color: navy, before: 16, after: 6 },
    h2: { f: bold, size: 11, color: ink, before: 10, after: 4 },
    p: { f: font, size: 10, color: ink, before: 0, after: 6 },
    muted: { f: italic, size: 9.5, color: mute, before: 2, after: 6 },
  };
  const wrap = (text: string, f: typeof font, size: number) => {
    const lines: string[] = [];
    let cur = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) <= maxW) cur = next;
      else {
        if (cur) lines.push(cur);
        // A single word wider than the line is cut into pieces.
        let w = word;
        while (f.widthOfTextAtSize(w, size) > maxW) {
          let k = w.length - 1;
          while (k > 1 && f.widthOfTextAtSize(w.slice(0, k), size) > maxW) k--;
          lines.push(w.slice(0, k));
          w = w.slice(k);
        }
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  };
  for (const b of blocks(input)) {
    const s = style[b.kind];
    const lines = wrap(pdfSafe(b.text), s.f, s.size);
    y -= s.before;
    // Keep a heading with at least two lines of what follows.
    const need = (s.size + 4) * Math.min(lines.length, b.kind.startsWith("h") ? 3 : 1);
    if (y - need < 56) {
      footer();
      page = pdf.addPage([W, H]);
      n += 1;
      y = H - 56;
    }
    for (const line of lines) {
      if (y < 56) {
        footer();
        page = pdf.addPage([W, H]);
        n += 1;
        y = H - 56;
      }
      page.drawText(line, { x: L, y, size: s.size, font: s.f, color: s.color });
      y -= s.size + 4;
    }
    y -= s.after;
  }
  footer();
  return Buffer.from(await pdf.save());
}
