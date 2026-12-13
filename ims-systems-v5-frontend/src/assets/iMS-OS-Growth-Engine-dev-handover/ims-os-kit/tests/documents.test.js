// Run: node --test tests/documents.test.js   Fixture = live Document Management records, 2 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as D from '../fixes/documents.js';
const F = JSON.parse(readFileSync(new URL('./fixture-documents.json', import.meta.url)));
const actor = { id: 'u1', name: 'Nuraz Zamal' };

test('sha256 matches Node crypto', () => { for (const s of ['', 'abc', 'iMS OS ✓ documents']) assert.equal(D.sha256(s), createHash('sha256').update(s).digest('hex')); });
test('DM1 orphaned live signatures link to the right documents', () => {
  const l = D.linkOrphanSignatures(F.requests, F.nodes);
  assert.equal(l[0].documentReference, 'DOC-10045'); assert.equal(l[1].documentReference, 'DOC-10044');
  assert.equal(l[2].linkedBy, null); assert.match(l[2].needsReview, /pending request/);
});
test('DM1 a signature without signer or document is refused', () => {
  assert.throws(() => D.signatureRecord({ documentNodeId: 'd', versionId: 1, documentHash: 'h' }), /signer/);
  assert.equal(D.signatureRecord({ documentNodeId: 'd', versionId: 1, documentHash: 'h', signer: { userId: 'u', name: 'A' } }).status, 'Signed');
});
test('DM2 conformance is not 100% when nobody was invited', () => {
  assert.deepEqual(D.signatureConformance(F.nodeSignatures), { value: null, text: 'No signatures requested' });
  assert.equal(D.signatureConformance([{ status: 'Signed' }, { status: 'Pending' }]).value, 50);
});
test('DM12 old pending requests expire, reminders on day 3 and 7', () => {
  assert.equal(D.signatureRequestStatus(F.requests[2], new Date('2026-12-02')).status, 'Expired');
  assert.equal(D.signatureRequestStatus({ status: 'Pending', createdAt: '2026-11-29T09:00:00Z' }, new Date('2026-12-02T10:00:00Z')).remind, true);
});
test('DM3 policy published without approval is flagged and blocked', () => {
  assert.deepEqual(D.publishedWithoutApproval(F.nodes), ['DOC-10045', 'DOC-10044']);
  assert.equal(D.canPublish(F.nodes[1]).allowed, false);
  assert.equal(D.canPublish(F.nodes[1], [{ decision: 'Approved', userId: 'u1', at: '2026-12-02', versionId: 1 }]).allowed, true);
});
test('DM4 audit trail is named, readable and tamper-evident', () => {
  const e1 = D.auditEvent(null, { nodeId: 'd', event: 'uploaded', actor, versionId: 1 });
  const e2 = D.auditEvent(e1, { nodeId: 'd', event: 'signature_requested', actor, versionId: 1, detail: { signer: 'Zain Mirza' } });
  const e3 = D.auditEvent(e2, { nodeId: 'd', event: 'signed', actor: { id: 'u2', name: 'Zain Mirza' }, versionId: 1 });
  assert.equal(D.verifyAuditChain([e1, e2, e3]).valid, true);
  assert.equal(D.verifyAuditChain([e1, { ...e2, actor: { id: 'x', name: 'Someone else' } }, e3]).valid, false);
  assert.equal(D.verifyAuditChain([e1, e3]).valid, false);
  assert.equal(D.verifyAuditChain([e2, e3]).valid, false);
  assert.equal(D.describeEvent(e2), 'Nuraz Zamal asked Zain Mirza to sign (v1)');
  assert.throws(() => D.auditEvent(e3, { nodeId: 'd', event: 'comment', actor: { id: null, name: 'Unknown' } }), /named actor/);
});
test('DM5 new versions keep the old one, need a reason and a new file', () => {
  let v = D.nextVersion([], { storageKey: 'a.pdf', fileText: 'v1', changeNote: 'First issue', user: 'u1' });
  v = D.nextVersion(v, { storageKey: 'b.pdf', fileText: 'v2', changeNote: 'Updated section 4', user: 'u1' });
  assert.equal(v.length, 2); assert.equal(v[1].dvID, 2); assert.equal(v[0].current, false); assert.ok(v[0].supersededAt);
  assert.throws(() => D.nextVersion(v, { storageKey: 'c.pdf', fileText: 'v2', changeNote: 'same', user: 'u1' }), /identical/);
  assert.throws(() => D.nextVersion(v, { storageKey: 'c.pdf', fileText: 'v3', changeNote: ' ', user: 'u1' }), /what changed/);
});
test('DM6 review date inherited from the yearly repository interval', () => {
  assert.deepEqual(D.computeReviewDate(F.nodes[1], null, F.repo), { date: '2026-08-14', source: 'repository interval' });
});
test('DM8 purpose suggestions never default to "Document"', () => {
  assert.equal(D.suggestPurpose('Health & Safety Policy v3.pdf'), 'Policy');
  assert.equal(D.suggestPurpose('Lecture 4_Disasters of Bangladesh (Flood).pdf'), null);
});
test('DM11 no bucket names or storage keys reach the browser', () => {
  const p = D.publicDocument(F.nodes[0], 'https://signed.example/x');
  assert.ok(!JSON.stringify(p).includes('Bucket')); assert.ok(!JSON.stringify(p).includes('4f33b3e0'));
  assert.equal(p.documentData.fileName, 'Lecture 3_Disaster and National Development.pdf');
});
test('DM7 modified by comes from the audit trail', () => {
  const e1 = D.auditEvent(null, { nodeId: 'd', event: 'uploaded', actor, versionId: 1, at: '2025-08-14T06:37:29Z' });
  const e2 = D.auditEvent(e1, { nodeId: 'd', event: 'published', actor: { id: 'u2', name: 'Bishwojit Malo' }, versionId: 1, at: '2025-08-14T06:40:05Z' });
  assert.equal(D.lastModified([e1, e2]).by, 'Bishwojit Malo');
});
test('DM9 page views stop writing on every visit', () => {
  const now = new Date('2026-12-02T22:00:00Z');
  assert.equal(D.shouldRunModuleSync('2026-12-02T21:58:00Z', now), false);
  assert.equal(D.shouldRunModuleSync('2026-12-02T21:58:00Z', now, 60, 'module_event'), true);
});
test('DM10 binned documents are restorable for 30 days', () => {
  const b = D.binEntry(F.nodes[0], actor, new Date('2026-12-02T00:00:00Z'));
  assert.equal(b.purgeAt.slice(0, 10), '2027-01-01'); assert.equal(b.restorable, true);
});
