// iMS OS · Document Management fixes (DM1–DM12): signatures, approval, version control, audit trail, review dates.
// Pure functions, no dependencies (includes a small synchronous SHA-256 so it runs in Node and the browser).

/* ---------- SHA-256 (sync) ---------- */
export function sha256(str) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const bytes = new TextEncoder().encode(str), l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(bytes); m[l] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]; const w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const s0 = r(w[i-15],7) ^ r(w[i-15],18) ^ (w[i-15] >>> 3), s1 = r(w[i-2],17) ^ r(w[i-2],19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0; }
    let [a,b,c,d,e,f,g,hh] = h;
    for (let i = 0; i < 64; i++) { const t1 = (hh + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0; hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0; }
    h = h.map((x, i) => (x + [a,b,c,d,e,f,g,hh][i]) >>> 0);
  }
  return h.map(x => x.toString(16).padStart(8, '0')).join('');
}

/* ---------- DM1 · Link orphaned signature requests to the document they signed ---------- */
// Every live request has documentNodeId: null. Match each to the document in the same repository
// whose updatedAt is within toleranceMs of signedAt (the signing wrote to the document at that moment).
export function linkOrphanSignatures(requests, nodes, toleranceMs = 2000) {
  return requests.map(q => {
    if (q.documentNodeId) return { ...q, linkedBy: 'existing' };
    if (!q.signedAt) return { ...q, linkedBy: null, needsReview: 'pending request with no document: ask the requester which document, or cancel' };
    const t = new Date(q.signedAt).getTime();
    const hits = nodes.filter(n => n.repositoryId === q.repositoryId && n.type === 'document' && Math.abs(new Date(n.updatedAt).getTime() - t) <= toleranceMs);
    if (hits.length === 1) return { ...q, documentNodeId: hits[0].id, documentReference: hits[0].reference, versionId: hits[0].documentData?.dvID ?? 1, linkedBy: 'timestamp' };
    return { ...q, linkedBy: null, needsReview: hits.length ? 'several possible documents' : 'no matching document' };
  });
}

/** DM1 · What every new signature record must hold. Throws if anything that proves the signature is missing. */
export function signatureRecord({ documentNodeId, versionId, documentHash, signer, method = 'internal', ip = null, userAgent = null, signedAt = new Date().toISOString(), stampedCopyKey = null }) {
  const missing = ['documentNodeId', 'versionId', 'documentHash'].filter(k => !({ documentNodeId, versionId, documentHash })[k]);
  if (!signer || !(signer.userId || signer.email) || !signer.name) missing.push('signer');
  if (missing.length) throw new Error('Signature record missing: ' + missing.join(', '));
  return { documentNodeId, versionId, documentHash, signer, method, ip, userAgent, signedAt, stampedCopyKey, status: 'Signed' };
}

/* ---------- DM2 · Signature conformance that can't be 100% with nobody invited ---------- */
export function signatureConformance(signatures) {
  const invited = signatures.filter(s => s.status !== 'Cancelled').length, signed = signatures.filter(s => s.status === 'Signed').length;
  if (!invited) return { value: null, text: 'No signatures requested' };
  return { value: Math.round(signed / invited * 100), text: `${signed} of ${invited} invited signers have signed` };
}

/* ---------- DM12 · Signature request status with reminders and expiry ---------- */
export function signatureRequestStatus(q, now = new Date(), { remindDays = [3, 7], expireDays = 30 } = {}) {
  if (q.status === 'Signed' || q.status === 'Cancelled') return { status: q.status, remind: false };
  const age = Math.floor((now - new Date(q.createdAt)) / 864e5);
  if (age >= expireDays) return { status: 'Expired', remind: false, ageDays: age, action: 'Resend or cancel' };
  return { status: 'Pending', remind: remindDays.includes(age), ageDays: age };
}

/* ---------- DM3 · No publishing without approval for controlled purposes ---------- */
const NEEDS_APPROVAL = ['Policy', 'Standard operating procedure', 'Process', 'Legal'];
export function canPublish(node, approvals = node.documentData?.authorisation || []) {
  const purpose = node.documentData?.purpose;
  const ok = approvals.filter(a => a.decision === 'Approved' && a.userId && a.at && (a.versionId ?? 1) === (node.documentData?.dvID ?? 1));
  if (NEEDS_APPROVAL.includes(purpose) && !ok.length) return { allowed: false, reason: `A ${purpose.toLowerCase()} needs at least one approval of this version before it is published (ISO 7.5.2).` };
  return { allowed: true, approvedBy: ok.map(a => a.userId) };
}
/** Flags existing published documents with no approval on record. */
export function publishedWithoutApproval(nodes) {
  return nodes.filter(n => n.type === 'document' && n.status === 'Published' && NEEDS_APPROVAL.includes(n.documentData?.purpose) && !(n.documentData?.authorisation || []).length).map(n => n.reference);
}

/* ---------- DM4 · Append-only, hash-chained audit trail ---------- */
export const AUDIT_EVENTS = ['uploaded', 'edited', 'new_version', 'submitted_for_approval', 'approved', 'rejected', 'published', 'signature_requested', 'signature_reminded', 'signed', 'signature_declined', 'shared', 'moved', 'repository_changed', 'review_date_set', 'reviewed', 'binned', 'restored', 'deleted', 'downloaded', 'comment'];
export function auditEvent(prev, { nodeId, event, actor, versionId, detail = {}, at = new Date().toISOString(), ip = null }) {
  if (!AUDIT_EVENTS.includes(event)) throw new Error('Unknown audit event: ' + event);
  if (!actor || !actor.id || !actor.name) throw new Error('Audit event needs a named actor');   // never "Unknown"
  const body = { nodeId, event, actor, versionId, detail, at, ip, prevHash: prev ? prev.hash : null };
  return { ...body, hash: sha256(JSON.stringify(body)) };
}
export function verifyAuditChain(events) {
  for (let i = 0; i < events.length; i++) {
    const { hash, ...body } = events[i];
    if (sha256(JSON.stringify(body)) !== hash) return { valid: false, brokenAt: i, reason: 'event changed after it was written' };
    if (i === 0 && body.prevHash !== null) return { valid: false, brokenAt: 0, reason: 'earlier events are missing' };
    if (i && body.prevHash !== events[i - 1].hash) return { valid: false, brokenAt: i, reason: 'event removed or reordered' };
  }
  return { valid: true };
}
/** Plain sentence for each event, so the Audit trail and Activities tabs never show a blank "Event" or "—". */
export function describeEvent(e) {
  const v = e.versionId ? ` (v${e.versionId})` : '';
  const map = { uploaded: 'uploaded the document', edited: 'edited the details', new_version: 'added a new version', submitted_for_approval: 'sent it for approval', approved: 'approved it', rejected: 'rejected it', published: 'published it', signature_requested: `asked ${e.detail.signer || 'someone'} to sign`, signature_reminded: `reminded ${e.detail.signer || 'the signer'}`, signed: 'signed it', signature_declined: 'declined to sign', shared: 'shared it', moved: 'moved it', repository_changed: 'moved it to another repository', review_date_set: `set the review date to ${e.detail.reviewDate || ''}`, reviewed: 'reviewed it', binned: 'moved it to the bin', restored: 'restored it', deleted: 'deleted it permanently', downloaded: 'downloaded it', comment: `commented: "${e.detail.text || ''}"` };
  return `${e.actor.name} ${map[e.event]}${v}`;
}

/* ---------- DM5 · Version control that keeps every version ---------- */
export function nextVersion(versions, { storageKey, fileText = '', fileHash = null, changeNote, user }) {
  if (!changeNote || !changeNote.trim()) throw new Error('Say what changed in this version');
  const cur = versions.find(v => v.current), dvID = (cur ? cur.dvID : 0) + 1;
  const hash = fileHash || sha256(fileText);
  if (cur && cur.sha256 === hash) throw new Error('This file is identical to the current version');
  const updated = versions.map(v => v.current ? { ...v, current: false, supersededAt: new Date().toISOString() } : v);
  return [...updated, { dvID, storageKey, sha256: hash, changeNote, createdBy: user, createdAt: new Date().toISOString(), status: 'Draft', current: true, approvedBy: null }];
}

/* ---------- DM6 · Review dates inherited from folder or repository ---------- */
const MONTHS = { Monthly: 1, Quarterly: 3, 'Half yearly': 6, Yearly: 12, 'Every 2 years': 24 };
export function computeReviewDate(node, folder, repo) {
  if (node.documentData?.reviewDate) return { date: node.documentData.reviewDate.slice(0, 10), source: 'document' };
  const interval = folder?.reviewInterval || repo?.reviewInterval;
  if (!interval || !MONTHS[interval]) return { date: null, source: null };
  const base = new Date(node.publishedAt || node.updatedAt || node.createdAt);
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + MONTHS[interval], base.getUTCDate()));
  return { date: d.toISOString().slice(0, 10), source: folder?.reviewInterval ? 'folder interval' : 'repository interval' };
}

/* ---------- DM8 · Purpose suggestion (Document is not a purpose) ---------- */
export function suggestPurpose(name = '') {
  const n = name.toLowerCase();
  if (/policy/.test(n)) return 'Policy';
  if (/\bsop\b|standard operating|procedure/.test(n)) return 'Standard operating procedure';
  if (/process|flow ?chart|workflow/.test(n)) return 'Process';
  if (/contract|agreement|terms|nda|legal|licen[cs]e/.test(n)) return 'Legal';
  if (/certificate|insurance|accreditation/.test(n)) return 'Certificate';
  if (/record|minutes|log|register|report|form/.test(n)) return 'Record';
  return null;   // ask the uploader; never default to "Document"
}

/* ---------- DM11 · Safe document payload for the browser ---------- */
export function publicDocument(node, signedUrl) {
  const { storageInfo, ...data } = node.documentData || {};
  return { ...node, documentData: { ...data, fileName: storageInfo?.Name || node.name, downloadUrl: signedUrl || null } };   // no bucket names or storage keys
}

/* ---------- DM7 · "Modified by" comes from the audit trail, never "—" ---------- */
export function lastModified(events) {
  const e = [...events].reverse().find(x => x.event !== 'downloaded' && x.event !== 'comment');
  return e ? { by: e.actor.name, at: e.at, what: describeEvent(e) } : null;
}

/* ---------- DM9 · The overview reads; it doesn't write on every visit ---------- */
export function shouldRunModuleSync(lastRunAt, now = new Date(), minMinutes = 60, trigger = 'page_view') {
  if (trigger === 'module_event' || trigger === 'nightly') return true;     // the right triggers
  if (!lastRunAt) return true;                                              // first time only
  return (now - new Date(lastRunAt)) / 60000 >= minMinutes;                 // a page view never syncs more than hourly
}

/* ---------- DM10 · Binned documents are visible and restorable for a retention period ---------- */
export function binEntry(node, actor, now = new Date(), retentionDays = 30) {
  if (!actor || !actor.name) throw new Error('Binning needs a named person');
  const purgeAt = new Date(now.getTime() + retentionDays * 864e5);
  return { nodeId: node.id, reference: node.reference, name: node.name, repositoryId: node.repositoryId, binnedBy: actor, binnedAt: now.toISOString(), purgeAt: purgeAt.toISOString(), restorable: true };
}
