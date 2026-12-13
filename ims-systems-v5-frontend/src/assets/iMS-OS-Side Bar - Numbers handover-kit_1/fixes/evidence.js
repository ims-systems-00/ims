// D4 module events -> score, D5 tagging documents with evidence types.

/** D5 · Suggest an evidence type for a document from its name and folder. An admin confirms. */
const RULES = [
  [/iso\s*45001/i, 'cert.iso45001'], [/iso\s*9001/i, 'cert.iso9001'], [/iso\s*14001/i, 'cert.iso14001'], [/iso\s*27001/i, 'cert.iso27001'],
  [/cyber\s*essentials/i, 'cert.cyberessentials'], [/safecontractor|chas|constructionline|ssip/i, 'cert.ssip'],
  [/employer'?s?\s*liab|\bel\b.*insur/i, 'fin.insurance.el'], [/public\s*liab|\bpl\b.*insur/i, 'fin.insurance.pl'],
  [/fire\s*risk\s*assess|\bfra\b/i, 'fire.risk.assessment'], [/health\s*(and|&)\s*safety\s*policy|h\s*&\s*s\s*policy/i, 'policy.hs'],
  [/modern\s*slavery/i, 'supplier.modern-slavery'], [/data\s*protection\s*officer|\bdpo\b/i, 'infosec.dpo']
];
export function suggestEvidenceType(name = '', folder = '') {
  const s = `${folder} ${name}`;
  for (const [re, type] of RULES) if (re.test(s)) return { type, confidence: 'high', source: 'name' };
  return { type: null, confidence: 'none', source: 'ask-alice' };   // fall back to ALICE classification, then admin review
}

/** D4 · Payload every module sends when a qualifying record is saved (see each module's "emits"). */
export function evidenceEvent({ organisationId, module, type, recordId, state, validUntil = null, verifiedBy = null, level = 1 }) {
  if (!organisationId || !type || !recordId) throw new Error('organisationId, type and recordId are required');
  return { event: 'evidence.added', organisationId, module, type, recordId, state, validUntil, verifiedBy, level, at: new Date().toISOString() };
}
