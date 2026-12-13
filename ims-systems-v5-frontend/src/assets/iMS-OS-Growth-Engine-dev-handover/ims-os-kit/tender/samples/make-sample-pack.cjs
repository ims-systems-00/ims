// Builds samples/WMCA-ITT-2026-118.docx: a realistic SAMPLE buyer template used by the demo and the tests.
const fs = require('fs');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle, AlignmentType } = require('docx');
const B = { style: BorderStyle.SINGLE, size: 4, color: '9AA3C7' }; const borders = { top: B, bottom: B, left: B, right: B };
const ph = t => new Paragraph({ children: [new TextRun({ text: t, italics: true, color: '8A8FA8' })] });
const cell = (kids, w, fill) => new TableCell({ borders, width: { size: w, type: WidthType.DXA }, shading: fill ? { fill, type: ShadingType.CLEAR, color: 'auto' } : undefined, margins: { top: 80, bottom: 80, left: 100, right: 100 }, children: kids });
const P = (t, o = {}) => new Paragraph({ spacing: { after: 120 }, ...o, children: [new TextRun({ text: t, bold: o.bold, size: o.size })] });
const H = t => new Paragraph({ spacing: { before: 360, after: 160 }, children: [new TextRun({ text: t, bold: true, size: 26, color: '1F2A5C' })] });
const A = [
  ['A1', 'The supplier must be registered on the Central Digital Platform and share its core supplier information.'],
  ['A2', "The supplier must hold employer's liability insurance of not less than £10,000,000."],
  ['A3', 'The supplier must hold public liability insurance of not less than £10,000,000.'],
  ['A4', 'The supplier must hold professional indemnity insurance of not less than £2,000,000.'],
  ['A5', 'The supplier must hold ISO 9001 certification or equivalent.'],
  ['A6', 'The supplier must hold ISO 45001 certification or equivalent.'],
  ['A7', 'The supplier must have an annual turnover of at least £800,000.'],
  ['A8', 'The supplier must publish a modern slavery statement.'],
];
const Bq = [
  ['B1', 'Describe your approach to quality management on this contract.', 500, 15],
  ['B2', 'Describe how you will manage health and safety, including risk assessments and incident reporting.', 750, 15],
  ['B3', 'Describe how you manage your environmental impact.', 400, 5],
  ['B4', 'Describe how you will make sure staff are competent and the contract is properly resourced.', 500, 10],
  ['B5', 'Describe how you manage your supply chain and subcontractors.', 300, 5],
  ['B6', 'Describe your approach to continuous improvement.', 300, 5],
  ['B7', 'Provide two case studies of similar contracts delivered in the last 3 years.', 1000, 10],
  ['B8', 'Describe the social value you will deliver, in line with PPN 002.', 750, 10],
  ['B9', 'Provide your carbon reduction plan and explain how you will reduce emissions on this contract.', 500, 5],
  ['B10', 'Describe your business continuity arrangements.', 300, 5],
  ['B11', 'Describe how you will protect personal data.', 300, 5],
];
const kids = [
  new Paragraph({ children: [new TextRun({ text: 'SAMPLE DOCUMENT FOR DEMONSTRATION ONLY', size: 16, color: 'C22A3A', bold: true })] }),
  new Paragraph({ spacing: { before: 200, after: 80 }, children: [new TextRun({ text: 'Invitation to Tender', bold: true, size: 40, color: '1F2A5C' })] }),
  P('Planned and Reactive Maintenance of Mechanical Plant (14 Sites)', { bold: true, size: 26 }),
  P('Reference: WMCA-ITT-2026-118'), P('Estimated value: £1.2m over 3 years'), P('Clarification deadline: 8 January 2027, 12:00'), P('Submission deadline: 15 January 2027, 12:00'), P('Contract start: 1 March 2027'),
  P('Complete every response box in this document and upload it to the procurement portal. Do not change the questions or the order. Responses over the word limit will not be read beyond the limit.'),
  H('SECTION A — SELECTION (PASS/FAIL)'),
  new Table({ width: { size: 9638, type: WidthType.DXA }, columnWidths: [800, 5038, 1500, 2300], rows: [
    new TableRow({ tableHeader: true, children: [['Ref', 800], ['Requirement', 5038], ['Response (Yes/No)', 1500], ['Evidence reference', 2300]].map(([t, w]) => cell([P(t, { bold: true })], w, 'E8EBF6')) }),
    ...A.map(([r, t]) => new TableRow({ children: [cell([P(r, { bold: true })], 800), cell([P(t)], 5038), cell([ph('[Yes/No]')], 1500), cell([new Paragraph('')], 2300)] })),
  ] }),
  H('SECTION B — QUALITY (60%)'),
  ...Bq.flatMap(([r, t, w, p]) => [
    new Paragraph({ spacing: { before: 240, after: 100 }, keepNext: true, children: [new TextRun({ text: `${r} ${t} (Max ${w} words) (${p}%)`, bold: true })] }),
    new Table({ width: { size: 9638, type: WidthType.DXA }, columnWidths: [9638], rows: [new TableRow({ height: { value: 1400, rule: 'atLeast' }, children: [cell([ph('[Insert your response here]')], 9638)] })] }),
  ]),
  H('SECTION C — PRICE (40%)'), P('C1 Complete the pricing schedule.'),
  H('SECTION D — DECLARATION'), P('I confirm that the information in this tender is accurate and complete, and that I am authorised to submit it on behalf of the supplier.'),
  new Table({ width: { size: 9638, type: WidthType.DXA }, columnWidths: [2400, 7238], rows: ['Signed', 'Name', 'Position', 'Date'].map(l => new TableRow({ children: [cell([P(l, { bold: true })], 2400, 'E8EBF6'), cell([new Paragraph('')], 7238)] })) }),
];
const doc = new Document({ styles: { default: { document: { run: { font: 'Arial', size: 21 } } } }, sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children: kids }] });
Packer.toBuffer(doc).then(b => { fs.writeFileSync(__dirname + '/WMCA-ITT-2026-118.docx', b); console.log('written', b.length); });
