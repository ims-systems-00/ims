// Run: node --test tests/*.test.js     Tender module v2 engine, guards, drop-in safety and the reference snapshot builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../tender/engine.js';
import { SAMPLE_SNAPSHOT as SNAP, SAMPLE_PACK, SAMPLE_LIBRARY, SAMPLE_LEGACY } from '../tender/sample-data.js';
import { SOURCES } from '../tender/sources.js';
import { buildSnapshot } from '../tender/server/snapshot.js';
import { readFileSync as rfs } from 'node:fs';

const now = new Date('2026-12-03T10:00:00Z');
const meta = E.readMeta(SAMPLE_PACK);
const reqs = E.readPack(SAMPLE_PACK);
const dates = { deadline: meta.deadline, contractStart: meta.contractStart, now };
const M = E.matchAll(reqs, SNAP, dates);
const by = ref => M.find(m => m.ref === ref);

test('T1 reads the pack: every requirement, type, weight, limit and the key dates', () => {
  assert.equal(reqs.length, 20);
  assert.equal(reqs.filter(r => r.type === 'pass_fail').length, 8);
  assert.equal(reqs.filter(r => r.type === 'scored').length, 11);
  assert.deepEqual(by('B2').limit, { kind: 'words', n: 750 }); assert.equal(by('B2').weight, 15);
  assert.equal(meta.deadline, '2027-01-15T12:00:00.000Z'); assert.equal(meta.contractStart, '2027-03-01T12:00:00.000Z'); assert.equal(meta.value, 1200000);
  assert.deepEqual(by('A3').rule, { kind: 'insurance', insType: 'public liability', min: 10000000 });
});
test('T2 pass/fail decided by rules: insurance level, standard, turnover, Central Digital Platform', () => {
  assert.equal(by('A2').match.status, 'met');
  assert.equal(by('A3').match.status, 'gap'); assert.match(by('A3').match.issues[0], /£5m held, £10m required/);
  assert.equal(by('A5').match.status, 'met'); assert.equal(by('A7').match.status, 'met'); assert.equal(by('A1').match.status, 'met');
});
test('T3 freshness: valid on the deadline AND at contract start; overdue reviews are never used', () => {
  assert.equal(by('A6').match.status, 'partial'); assert.match(by('A6').match.issues[0], /before the contract starts/);
  assert.equal(by('A8').match.status, 'gap'); assert.match(by('A8').match.issues[0], /Review overdue/);
  assert.equal(E.freshness({ validTo: '2027-01-10' }, dates).usable, false);
});
test('T4 the main topic decides the evidence: an ISO 14001 certificate does not answer a carbon question', () => {
  assert.equal(by('B9').tags[0], 'carbon'); assert.equal(by('B9').match.status, 'gap'); assert.equal(by('B9').match.fix.module, 'Carbon OS');
  assert.equal(by('B10').match.fix.kind, 'template');
});
test('T5 every gap has an owner, a due date before the deadline and a route inside iMS OS', () => {
  const g = E.gapsFrom(M, meta.deadline, now);
  assert.deepEqual(g.map(x => x.ref), ['A3', 'A8', 'B9', 'B10', 'A6']);
  for (const x of g) { assert.ok(x.owner && x.fix.module); assert.ok(new Date(x.due) < new Date(meta.deadline)); }
  assert.equal(g[0].severity, 'blocker'); assert.equal(g[0].fix.kind, 'broker');
});
test('T6 bid/no-bid explains itself and cannot say "Bid" with an open pass/fail gap', () => {
  const b = E.bidNoBid({ matrix: M, meta, facts: SNAP.facts, score: { score: 742, band: 'B' }, now });
  assert.equal(b.verdict, 'Bid, after fixing gaps'); assert.ok(b.reasons.some(r => !r.good && /A3/.test(r.text)));
  const late = E.bidNoBid({ matrix: E.matchAll(E.readPack('SECTION A — SELECTION (PASS/FAIL)\nA1 The supplier must hold ISO 27001 certification.'), SNAP, dates), meta: { deadline: '2026-12-10T12:00:00Z' }, facts: SNAP.facts, now });
  assert.equal(late.verdict, 'No bid');
});
test('T7 drafts cite their evidence, stay within the limit and contain no untraceable figures', () => {
  for (const q of M.filter(m => m.type === 'scored')) {
    const a = E.draftAnswer(q, q.match, SNAP, SAMPLE_LIBRARY);
    if (q.match.status === 'gap') { assert.equal(a.text, ''); assert.equal(a.confidence, 0); continue; }
    assert.ok(E.countWords(a.text) <= q.limit.n, q.ref); assert.deepEqual(a.unverified, [], q.ref); assert.match(a.text, /\[1\]/);
  }
});
test('T8 figure guard flags numbers that are not in the evidence', () => {
  assert.deepEqual(E.verifyFigures('We have 12 sites and a 0.18 AFR [1].', ['accident frequency rate is 0.18']), ['12']);
  assert.deepEqual(E.verifyFigures('Turnover £6.4m', ['"turnover":6400000', '£6.4m']), []);
});
test('T9 fitToLimit cuts on sentence boundaries and never splits a decimal', () => {
  const s = 'Our rate is 0.18 per 100,000 hours. We train everyone. We audit monthly.';
  assert.equal(E.fitToLimit(s, { kind: 'words', n: 8 }), 'Our rate is 0.18 per 100,000 hours.');
});
test('T10 ALICE output is guarded: schema, limit, figures, confidence cap', () => {
  const q = by('B2'); const ctx = E.aliceContext(q, q.match, SNAP, SAMPLE_LIBRARY);
  assert.ok(ctx.length > 0 && ctx.length <= 10); assert.ok(ctx.every(c => !/\{\{/.test(c.text)));
  assert.equal(E.guardAliceAnswer({ text: 'x' }, q, ctx).ok, false);
  const g = E.guardAliceAnswer({ answer: 'We hold ISO 45001 and had 99 incidents [0].', usedContext: [0], confidence: 1.4 }, q, ctx, SNAP.facts);
  assert.equal(g.ok, true); assert.deepEqual(g.unverified, ['99']); assert.ok(g.confidence <= 0.67);
});
test('T11 readiness blocks export until answers, pass/fail, limits, figures, gaps and sign-off are all clear', () => {
  const t = { matrix: M, answers: {}, gaps: E.gapsFrom(M, meta.deadline, now) };
  let r = E.readiness(t); assert.equal(r.canExport, false); assert.equal(r.checks.find(c => c.id === 'signoff').ok, false);
  const fixed = M.map(m => ({ ...m, match: m.match.status === 'gap' ? { ...m.match, status: 'met' } : m.match }));
  const answers = Object.fromEntries(fixed.filter(m => m.type === 'scored').map(m => [m.ref, { text: 'We do this [1].', status: 'accepted', unverified: [] }]));
  r = E.readiness({ matrix: fixed, answers, gaps: [], signoff: { by: 'A. Khan' } }); assert.equal(r.canExport, true); assert.equal(r.pct, 100);
});
test('T12 learning: winning answers rank first; results count value won and hours saved', () => {
  const t = { id: 't9', buyer: 'WMCA', matrix: M, answers: { B1: { text: 'Won answer' } } };
  const lib = E.recordOutcome(SAMPLE_LIBRARY, t, { result: 'won', scores: { B1: { score: 9, max: 10 } } });
  assert.equal(lib[0].id, 't9:B1'); assert.equal(lib[0].outcomeScore, 0.9);
  const r = E.results([{ status: 'won', value: 860000 }, { status: 'lost' }, { status: 'submitted' }, { status: 'drafting' }]);
  assert.deepEqual([r.submitted, r.won, r.winRate, r.valueWon, r.hoursSaved], [3, 1, 50, 860000, 72]);
});
test('T13 audit trail is hash-chained and tamper-evident; the evidence snapshot has a stable fingerprint', () => {
  const a1 = E.auditEvent(null, { tenderId: 't', event: 'created', actor: { id: 'u', name: 'A' }, at: '2026-12-03T10:00:00Z' });
  const a2 = E.auditEvent(a1, { tenderId: 't', event: 'signed_off', actor: { id: 'u', name: 'A' }, at: '2026-12-03T11:00:00Z' });
  assert.deepEqual(E.verifyAudit([a1, a2]), { ok: true }); assert.equal(E.verifyAudit([a1, { ...a2, event: 'exported' }]).ok, false);
  assert.throws(() => E.auditEvent(null, { tenderId: 't', event: 'x' }), /actor/);
  assert.equal(E.snapshotHash(SNAP), E.snapshotHash(structuredClone(SNAP)));
  assert.notEqual(E.snapshotHash(SNAP), E.snapshotHash({ ...SNAP, records: SNAP.records.slice(1) }));
});
test('T14 drop-in safety: off by default, per-org rollout, kill switch, ?classic=1 always works', () => {
  assert.equal(E.resolveTenderRoute({}), 'classic');
  assert.equal(E.resolveTenderRoute({ flags: { tender_v2: ['org-1'] }, orgId: 'org-1' }), 'v2');
  assert.equal(E.resolveTenderRoute({ flags: { tender_v2: ['org-1'] }, orgId: 'org-2' }), 'classic');
  assert.equal(E.resolveTenderRoute({ flags: { tender_v2: true, tender_v2_kill: true } }), 'classic');
  assert.equal(E.resolveTenderRoute({ flags: { tender_v2: true }, query: { classic: '1' } }), 'classic');
});
test('T15 classic Tender Hub records (real API shape) are read without being changed, with their risks flagged', () => {
  const live = JSON.parse(rfs(new URL('./fixture-legacy-tender.json', import.meta.url)));
  const before = JSON.stringify(live); const [itt, pqq] = live.map(E.fromLegacyQuestionnaire);
  assert.equal(JSON.stringify(live), before); assert.equal(pqq.readOnly, true);
  assert.equal(itt.matrix.filter(m => m.type === 'pass_fail').length, 3); assert.equal(itt.deadline, '2026-12-13'); assert.equal(itt.contractStart, '2027-03-25'); assert.deepEqual(itt.matrix.find(m => m.ref === 'MS1').limit, { kind: 'words', n: 500 });
  assert.equal(pqq.answers['2.1'].status, 'approved'); assert.equal(pqq.answers['4.1'].status, 'empty'); assert.equal(pqq.answers['1.1'].confidence, 0.8);
  assert.match(pqq.warnings[0].issue, /hsLead.*marked accepted/);
  const mm = E.companyMismatch(pqq.answers, { legalName: 'Blue Manufacturing Ltd', companyNumber: '08123456' });
  assert.ok(mm.some(x => /Northfield Engineering Ltd/.test(x.issue))); assert.ok(mm.some(x => /04871234/.test(x.issue)));
  assert.equal(E.fromLegacyQuestionnaire(SAMPLE_LEGACY).answers['1.1'].status, 'accepted');
});
test('T16 Central Digital Platform core information lists exactly what is missing', () => {
  const c = E.cdpCoreInfo(SNAP.facts); assert.equal(c.complete, false);
  assert.deepEqual(c.sections.find(s => s.id === 'exclusions').missing, ['Declaration reviewed']);
});
test('T17 snapshot builder is read only, maps live shapes, and survives a failing module', async () => {
  const calls = []; const get = async path => { calls.push(path);
    if (path.includes('Certificate')) return [{ id: 1, name: 'ISO 9001:2015 certificate', currentVersion: 3, documentData: { expiryDate: '2027-11-30', verified: true, certificateNumber: 'QMS-1' } }];
    if (path === '/training/overview') return { headcount: 64, roles: 0, compliantPct: 100 };   // 0 roles: must make no claim
    if (path === '/incidents/stats') throw Object.assign(new Error('x'), { status: 404 });
    if (path === '/tender/facts') return { legalName: 'Blue Manufacturing Ltd' };
    return [];
  };
  const s = await buildSnapshot({ get, now });
  assert.equal(calls.length, SOURCES.length); assert.ok(s.records.find(r => r.id === 'doc:1' && r.standard === 'ISO 9001'));
  assert.equal(s.records.some(r => r.source === 'training'), false); assert.deepEqual(s.missing.map(m => m.source), ['incidents']);
  assert.equal(s.facts.legalName, 'Blue Manufacturing Ltd');
});

// ---------- Submission: buyer's template, Word and PDF ----------
import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';
import { readZip, writeZip, text as u8 } from '../tender/export/zip.js';
import { docxText } from '../tender/export/docx.js';
import { packText, exportBundle, exportText } from '../tender/export/index.js';
import { exportForPortal } from '../tender/server/export.js';
const inflate = async b => new Uint8Array(zlib.inflateRawSync(b)); const deflate = async b => new Uint8Array(zlib.deflateRawSync(b));
const PACK = new Uint8Array(readFileSync(new URL('../tender/samples/WMCA-ITT-2026-118.docx', import.meta.url)));
async function signedTender() {
  const txt = await packText('WMCA-ITT-2026-118.docx', PACK, inflate); const m = E.readMeta(txt);
  const matrix = E.matchAll(E.readPack(txt), SNAP, { deadline: m.deadline, contractStart: m.contractStart, now }).map(x => ({ ...x, match: x.match.status === 'gap' ? { ...x.match, status: 'met' } : x.match }));
  const answers = Object.fromEntries(matrix.filter(x => x.type === 'scored').map(x => [x.ref, { text: `Answer to ${x.ref} with evidence [1].`, status: 'accepted', unverified: [] }]));
  return { id: 't1', title: 'Planned maintenance', buyer: 'WMCA', reference: m.reference, deadline: m.deadline, matrix, answers, gaps: [], signoff: { by: 'Aisha Khan', position: 'Managing Director', at: '2026-12-10T10:00:00Z' } };
}
const byId = Object.fromEntries(SNAP.records.map(r => [r.id, r]));

test('T18 reads a Word tender pack: every requirement, limits, weightings, dates and reference', async () => {
  const txt = await packText('WMCA-ITT-2026-118.docx', PACK, inflate); const r = E.readPack(txt); const m = E.readMeta(txt);
  assert.equal(r.length, 20); assert.equal(r.filter(x => x.type === 'pass_fail').length, 8);
  assert.equal(r.find(x => x.ref === 'B2').text, 'Describe how you will manage health and safety, including risk assessments and incident reporting.');
  assert.deepEqual(r.find(x => x.ref === 'B7').limit, { kind: 'words', n: 1000 }); assert.equal(r.find(x => x.ref === 'B7').weight, 10);
  assert.equal(m.reference, 'WMCA-ITT-2026-118'); assert.equal(m.deadline, '2027-01-15T12:00:00.000Z'); assert.doesNotMatch(txt, /\[Yes\/No\]|\[Insert/);
});
test('T19 export is refused until every check is green and a director has signed off', async () => {
  const t = await signedTender(); t.signoff = null;
  await assert.rejects(exportBundle(t, { pack: { name: 'p.docx', bytes: PACK }, supplier: 'Blue Manufacturing Ltd', inflateRaw: inflate }), e => e.code === 'not_ready' && /Director sign-off/.test(e.message));
});
test('T20 fills the buyer\'s own Word template: every answer in its box, yes/no, evidence, declaration; no source numbers', async () => {
  const t = await signedTender(); const { files, report } = await exportBundle(t, { pack: { name: 'WMCA-ITT-2026-118.docx', bytes: PACK }, supplier: 'Blue Manufacturing Ltd', byId, inflateRaw: inflate, deflateRaw: deflate });
  assert.deepEqual([report.placed.length, report.added, report.missing], [19, [], []]);
  const orig = files.find(f => f.kind === 'original'); assert.equal(orig.filename, 'WMCA-ITT-2026-118 - completed.docx');
  const z = await readZip(orig.bytes, inflate); const txt = docxText(z); const xml = u8(z['word/document.xml']);
  assert.match(txt, /Answer to B11 with evidence\./); assert.doesNotMatch(txt, /\[1\]/); assert.doesNotMatch(xml, /\[Insert your response here\]|\[Yes\/No\]/);
  assert.match(txt, /A3 The supplier must hold public liability insurance of not less than £10,000,000\. Yes Public liability insurance £5m/);
  assert.match(txt, /Name Aisha Khan/); assert.match(txt, /Position Managing Director/); assert.match(txt, /Date 10 Dec 2026/);
  assert.equal(Object.keys(z).length, Object.keys(await readZip(PACK, inflate)).length, 'every part of the buyer\'s file is kept');
});
test('T21 fills an Excel questionnaire\'s response column and leaves the rest of the workbook alone', async () => {
  const ss = '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Ref</t></si><si><t>Question</t></si><si><t>Supplier response</t></si><si><t>Q1</t></si><si><t>Describe your approach to quality management on this contract.</t></si></sst>';
  const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c></row><row r="3"><c r="A3"><v>42</v></c></row></sheetData></worksheet>';
  const xl = await writeZip({ '[Content_Types].xml': '<Types/>', 'xl/sharedStrings.xml': ss, 'xl/worksheets/sheet1.xml': sheet });
  const { fillXlsx } = await import('../tender/export/xlsx.js');
  const r = fillXlsx(await readZip(xl, inflate), [{ ref: 'B1', kind: 'answer', question: 'Describe your approach to quality management on this contract.', text: 'We run a certified QMS & audit it.' }]);
  assert.deepEqual(r.placed, ['B1']); const out = u8(r.files['xl/worksheets/sheet1.xml']);
  assert.match(out, /<c r="C2" t="inlineStr"><is><t xml:space="preserve">We run a certified QMS &amp; audit it\.<\/t><\/is><\/c>/); assert.match(out, /<c r="A3"><v>42<\/v><\/c>/);
});
test('T22 Word response document and PDF are valid and follow the buyer\'s numbering', async () => {
  const t = await signedTender(); const { files } = await exportBundle(t, { pack: null, supplier: 'Blue Manufacturing Ltd', byId, inflateRaw: inflate });
  assert.deepEqual(files.map(f => f.kind), ['docx', 'pdf']);
  const z = await readZip(files[0].bytes, inflate); const doc = u8(z['word/document.xml']);
  for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/styles.xml', 'word/footer1.xml']) assert.ok(z[p], p);
  const order = ['A1', 'A8', 'B1', 'B2', 'B10', 'B11', 'C1'].map(r => doc.indexOf(`>${r}`)); assert.ok(order.every((x, i) => x > 0 && (!i || x > order[i - 1])), 'buyer order kept');
  const pdf = Buffer.from(files[1].bytes).toString('latin1'); assert.ok(pdf.startsWith('%PDF-1.4'));
  const sx = +pdf.match(/startxref\n(\d+)/)[1]; assert.equal(pdf.slice(sx, sx + 4), 'xref'); assert.match(pdf, /\/Count [2-9]/);
  assert.equal(exportText('We do it [1]. Also this [2] .'), 'We do it. Also this.');
});
test('T23 server export: hashes every file, audits it, and falls back to the built-in PDF without LibreOffice', async () => {
  process.env.SOFFICE = '/nonexistent/soffice'; const t = await signedTender(); const events = [];
  const r = await exportForPortal(t, { pack: { name: 'WMCA-ITT-2026-118.docx', bytes: PACK }, supplier: 'Blue Manufacturing Ltd', byId, audit: e => events.push(e), actor: { id: 'u1', name: 'Aisha Khan' } });
  assert.deepEqual(r.files.map(f => f.kind), ['original', 'docx', 'pdf']); assert.ok(r.files.every(f => /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 1000));
  assert.equal(events[0].event, 'files_created'); assert.equal(events[0].detail.files.length, 3);
});
