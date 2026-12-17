/**
 * Course certificate (Training Courses, Phase 5): one A4 landscape page for a
 * scored online course passed in iMS OS. Every line comes from the training
 * record: no signature, no accreditation and no wording that claims more than
 * the record shows. The record itself (in the organisation's training records)
 * stays the evidence; the certificate is a copy of it for the person.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type CertificateInput = {
  orgName: string;
  person: string;
  course: string;
  /** Law or clause the course covers, if the course has one. */
  basis?: string;
  /** YYYY-MM-DD. */
  date: string;
  score: number;
  passMark: number;
  contentVersion: number;
  /** YYYY-MM-DD, or null when the course never expires. */
  validUntil: string | null;
  /** Short reference printed on the page, derived from the record id. */
  reference: string;
};

/** A reference a person can quote: the record's id, shortened. */
export function certificateReference(recordId: string): string {
  return `TR-${recordId.slice(-8).toUpperCase()}`;
}

/** 2026-12-16 → 16 December 2026 (UTC: dates are calendar days). */
export function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Standard fonts are WinAnsi: drop characters they cannot draw instead of failing. */
function drawable(font: PDFFont) {
  const ok = new Map<string, boolean>();
  return (text: string) =>
    [...text.normalize("NFC")]
      .map((ch) => {
        if (!ok.has(ch)) {
          try {
            font.encodeText(ch);
            ok.set(ch, true);
          } catch {
            ok.set(ch, false);
          }
        }
        return ok.get(ch) ? ch : "?";
      })
      .join("");
}

export async function renderTrainingCertificate(input: CertificateInput): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${input.course}: ${input.person}`);
  pdf.setCreator("iMS OS");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = drawable(font);
  const safeBold = drawable(bold);

  const width = 842;
  const height = 595;
  const page = pdf.addPage([width, height]);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const accent = rgb(0.06, 0.46, 0.43);
  const line = rgb(0.86, 0.89, 0.92);

  // Frame
  page.drawRectangle({ x: 28, y: 28, width: width - 56, height: height - 56, borderColor: line, borderWidth: 1 });
  page.drawRectangle({ x: 28, y: height - 34, width: width - 56, height: 6, color: accent });

  const centre = (text: string, y: number, size: number, f: PDFFont, color = ink, maxWidth = width - 160) => {
    let t = f === bold ? safeBold(text) : safe(text);
    let s = size;
    while (f.widthOfTextAtSize(t, s) > maxWidth && s > 10) s -= 1;
    while (f.widthOfTextAtSize(t, s) > maxWidth && t.length > 4) t = `${t.slice(0, -2)}…`;
    page.drawText(t, { x: (width - f.widthOfTextAtSize(t, s)) / 2, y, size: s, font: f, color });
  };

  centre(input.orgName, height - 88, 13, bold, muted);
  centre("CERTIFICATE OF COMPLETION", height - 150, 12, bold, accent);
  centre("This is to record that", height - 190, 13, font, muted);
  centre(input.person, height - 236, 32, bold);
  centre("passed the online course and its scored assessment", height - 272, 13, font, muted);
  centre(input.course, height - 312, 22, bold);
  if (input.basis?.trim()) centre(input.basis.trim(), height - 338, 11, font, muted);

  // Details: four columns
  const details: Array<[string, string]> = [
    ["Date passed", longDate(input.date)],
    ["Score", `${input.score}% (pass mark ${input.passMark}%)`],
    ["Valid until", input.validUntil ? longDate(input.validUntil) : "Does not expire"],
    ["Reference", input.reference],
  ];
  const colW = (width - 160) / details.length;
  const top = 175;
  page.drawLine({ start: { x: 80, y: top + 34 }, end: { x: width - 80, y: top + 34 }, thickness: 0.5, color: line });
  details.forEach(([label, value], i) => {
    const cx = 80 + colW * i + colW / 2;
    const l = safe(label.toUpperCase());
    const v = safeBold(value);
    page.drawText(l, { x: cx - font.widthOfTextAtSize(l, 8) / 2, y: top + 12, size: 8, font, color: muted });
    page.drawText(v, { x: cx - bold.widthOfTextAtSize(v, 11) / 2, y: top - 6, size: 11, font: bold, color: ink });
  });

  const foot = [
    `Course content version ${input.contentVersion}. Scored by iMS OS e-learning; the answers were checked on the server.`,
    `This certificate is a copy of the training record held by ${input.orgName}. The record is the evidence.`,
  ];
  foot.forEach((t, i) => centre(t, 92 - i * 14, 8.5, font, muted));

  return Buffer.from(await pdf.save());
}
