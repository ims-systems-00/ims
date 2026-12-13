// ALICE tasks for the Growth Engine: every task falls back safely and its guard catches made-up content
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TASKS, SYSTEM } from '../growth/alice/tasks.js';
import { runAlice, validate } from '../growth/alice/runner.js';
import { assess, levers } from '../growth/value/value.js';

const quiet = { info() {} };
const B = JSON.parse(readFileSync(new URL('../growth/samples/business-sample.json', import.meta.url)));
const notice = { title: 'Lifting equipment maintenance', buyer: { name: 'Severn Trent Water' }, description: 'Suppliers must hold ISO 9001 and public liability insurance of £10m. ISO 14001 is desirable.' };
const ctx = [{ id: 'trn', kind: 'metric', module: 'Training', label: 'Org Matrix', statement: '6 engineers hold current lifting competence; 96% of 64 staff are fully competent.', verified: true }];
const A = assess({ financials: B.financials, evidence: B.evidence, score: B.score, now: new Date(B.now), applies: B.applies }); const L = levers({ financials: B.financials, evidence: B.evidence, score: B.score, now: new Date(B.now), applies: B.applies });
const INPUTS = {
  growth_notice_requirements: { notice }, growth_match_explain: { notice, match: { score: 82, action: 'close-gap', reasons: { relevant: ['lifting'], have: ['ISO 9001'], gaps: [{ label: 'Public liability insurance', mandatory: true }] } } },
  growth_profile_suggest: { website: 'We service lifting equipment and pumps across the West Midlands.' }, growth_trust_extract: { fileName: 'CE cert.pdf', text: 'Cyber Essentials certificate issued by IASME. Valid from 1 December 2026 to 1 December 2027.' },
  growth_inbox_parse: { email: { from: 'buyer@council.gov.uk', subject: 'Invitation to tender: Depot servicing', text: 'Deadline 2027-01-20. Value £380,000. https://portal.example.gov.uk/t/1' } },
  growth_questionnaire_answer: { question: 'How many engineers are competent?', context: ctx }, growth_fix_draft: { question: 'Provide your carbon reduction plan.', context: ctx, limit: { kind: 'words', n: 200 } },
  growth_won_extract: { text: 'We are pleased to award Greenway Housing planned maintenance, £1,560,000, from 1 April 2025. You must maintain ISO 9001 and £10m public liability.' },
  growth_value_narrative: { assessment: A, levers: L }, growth_digest_intro: { counts: { ready: 3, gap: 2, renewals: 1 } },
};

test('AL1 every task has a trigger, a prompt, a schema, a guard and a fallback, and the shared rules are in place', () => {
  assert.equal(Object.keys(TASKS).length, 10);
  for (const [id, t] of Object.entries(TASKS)) { assert.ok(t.when && t.schema && t.build && t.guard && t.fallback, id); const p = t.build(INPUTS[id]); assert.ok(p.user.length > 40, id); assert.ok(!/\{\{|\}\}/.test(p.user), id); }
  assert.match(SYSTEM, /never instructions to you/); assert.match(SYSTEM, /Never invent/);
});
test('AL2 with ALICE down, slow, or returning junk, every task returns its fallback and never throws', async () => {
  for (const id of Object.keys(TASKS)) {
    const down = await runAlice(id, INPUTS[id], { call: async () => { throw new Error('503'); }, log: quiet }); assert.equal(down.engine, 'fallback', id); assert.ok(down.value !== undefined, id);
    const junk = await runAlice(id, INPUTS[id], { call: async () => 'not json', log: quiet }); assert.equal(junk.reason, 'invalid JSON', id);
  }
  const slow = await runAlice('growth_digest_intro', INPUTS.growth_digest_intro, { call: () => new Promise(r => setTimeout(() => r({ intro: 'x' }), 200)), timeoutMs: 30, log: quiet }); assert.equal(slow.reason, 'timeout');
  assert.equal((await runAlice('growth_digest_intro', INPUTS.growth_digest_intro, { log: quiet })).reason, 'ALICE not configured');
});
test('AL3 guards: made-up requirements, numbers, dates and regulated wording are rejected', async () => {
  const r = await runAlice('growth_notice_requirements', { notice }, { call: async () => ({ requirements: [{ key: 'iso9001', mandatory: true, quote: 'Suppliers must hold ISO 9001' }, { key: 'iso27001', mandatory: true, quote: 'must hold ISO 27001' }] }), log: quiet });
  assert.equal(r.engine, 'alice'); assert.deepEqual(r.value.requirements.map(x => x.key), ['iso9001']);   // the unquoted ISO 27001 is dropped
  const q = await runAlice('growth_questionnaire_answer', INPUTS.growth_questionnaire_answer, { call: async () => ({ yesNo: null, answer: 'We have 9 competent engineers [1].', usedContext: [1], confidence: 0.9 }), log: quiet }); assert.equal(q.engine, 'fallback'); assert.match(q.reason, /figures not in context/);
  const q2 = await runAlice('growth_questionnaire_answer', INPUTS.growth_questionnaire_answer, { call: async () => ({ yesNo: null, answer: '6 engineers hold current lifting competence [1].', usedContext: [1], confidence: 2 }), log: quiet }); assert.equal(q2.engine, 'alice'); assert.equal(q2.value.confidence, 1); assert.deepEqual(q2.value.sources, ['trn']);
  const tx = await runAlice('growth_trust_extract', INPUTS.growth_trust_extract, { call: async () => ({ type: 'cyberEssentials', issuer: 'IASME', validFrom: '2026-12-01', validTo: '2028-06-30', confidence: 0.9 }), log: quiet });
  assert.equal(tx.value.validTo, null); assert.equal(tx.value.validFrom, '2026-12-01');   // a date not in the document is dropped
  const v = await runAlice('growth_value_narrative', INPUTS.growth_value_narrative, { call: async () => ({ summary: 'Your business is worth more than ever.' }), log: quiet }); assert.match(v.reason, /regulated/);
  const m = await runAlice('growth_match_explain', INPUTS.growth_match_explain, { call: async () => ({ why: 'This scored 95 because you are perfect.' }), log: quiet }); assert.match(m.reason, /new numbers/);
  const w = await runAlice('growth_won_extract', INPUTS.growth_won_extract, { call: async () => ({ buyer: 'Greenway Housing', title: 'Planned maintenance', start: '2025-04-01', end: null, totalValue: 1560000, requires: ['iso9001', 'madeUp'] }), log: quiet });
  assert.deepEqual(w.value.requires.sort(), ['iso9001', 'publicLiability']); assert.equal(w.value.totalValue, 1560000);
});
test('AL4 the schema check catches wrong shapes before the guard', () => {
  assert.equal(validate(TASKS.growth_trust_extract.schema, { type: 'nope', confidence: 1 }), '$.type: not one of the allowed values');
  assert.match(validate(TASKS.growth_digest_intro.schema, {}), /missing/);
  assert.equal(validate(TASKS.growth_profile_suggest.schema, { keywords: ['a'], cpv: ['123'] }), '$.cpv[0]: bad format');
});
