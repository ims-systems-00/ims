// Run: node --test tests/fixes.test.js   (Node 18+). Fixture = the live iMS Technologies score response, 2 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roundModulePoints, capsWithItems, explainRaiseIt, simulate, lastUpdatedText } from '../fixes/score.js';
import { trainingStatus, requirementsDefinedCheck } from '../fixes/training.js';
import { deriveScope, confirmScope } from '../fixes/scope.js';
import { scheduleStatus, scheduleStats, stepDone, uniqueClauses, looksLikeTest } from '../fixes/records.js';
import { suggestEvidenceType, evidenceEvent } from '../fixes/evidence.js';
const R = JSON.parse(readFileSync(new URL('./fixture-relyable.json', import.meta.url)));

test('D3 module points add up to the rating', () => {
  const m = roundModulePoints(R.modules, R.rating);
  assert.equal(m.reduce((a, x) => a + x.pointsShown, 0), 73);
});
test('D2 caps carry names, both limits kept, no codes', () => {
  const c = capsWithItems(R.caps, R.modules);
  assert.equal(c.length, 2); assert.equal(c[0].limit, 699);
  assert.deepEqual(c[0].items.map(i => i.label), ['Mandatory competencies in date', 'Fire risk assessment', 'Health and safety policy', "Employers' liability insurance", 'Public liability insurance']);
  assert.ok(!JSON.stringify(c.map(x => x.title)).includes('fin.'));
});
test('D7 every raise item explained, optional labelled', () => {
  const r = explainRaiseIt(R.raiseIt, R.modules);
  assert.equal(r.length, 5);
  assert.equal(r[0].text, '+189 if verified by the issuer or certification body (up to +222)');
  assert.ok(r[3].text.includes('optional'));
});
test('what-if matches the engine', () => {
  assert.equal(simulate(73, [189]), 262);
  assert.equal(simulate(73, [189, 142, 102]), 506);
  assert.equal(simulate(500, [400], [699, 749]), 699);
});
test('D4 last updated text', () => {
  assert.match(lastUpdatedText(null, R.computedAt, new Date('2026-12-02T21:20:35Z')), /module updates not connected/);
  assert.equal(lastUpdatedText('2026-12-02T21:18:35Z', null, new Date('2026-12-02T21:20:35Z')), 'Last updated 2 min ago');
});
test('D1 training with no roles is not set up', () => {
  const live = { peopleActive: 18, competencies: 0, roles: 0, gapsMissing: 0, gapsOver: 0, compliantPeople: 18 };
  const s = trainingStatus(live);
  assert.equal(s.state, 'not_set_up'); assert.equal(s.compliantPeople, null); assert.equal(s.clause72, 'Not started');
  assert.equal(requirementsDefinedCheck(live).pass, false);
  assert.equal(trainingStatus({ ...live, roles: 4, competencies: 12 }).state, 'compliant');
});
test('D6 scope from real counts', () => {
  const s = deriveScope({ activePeople: 18, premises: 1, businessUnits: 9 });
  assert.equal(s.attrs.employs, 18); assert.equal(s.sizeBand, 'small'); assert.equal(s.confirmed, false);
  assert.equal(confirmScope(s, { sector: 'technology' }).confirmed, true);
});
test('D8 one status rule', () => {
  const now = new Date('2026-12-02');
  assert.equal(scheduleStatus({ completed: { status: false } }, now), 'Needs a date');
  assert.equal(scheduleStatus({ startDate: '2026-11-01' }, now), 'Overdue');
  assert.equal(scheduleStatus({ startDate: '2026-12-20' }, now), 'Due in 30 days');
  assert.equal(scheduleStats([{}, {}, { startDate: '2027-06-01' }], now)['Needs a date'], 2);
});
test('D9 step state follows its clauses', () => {
  const step = { clauses: [{ standard: '9001', id: '4.3' }, { standard: '45001', id: '4.3' }] };
  assert.equal(stepDone(step, { '9001:4.3': 'Implemented', '45001:4.3': 'Not started' }, ['9001', '45001']), false);
  assert.equal(stepDone(step, { '9001:4.3': 'Implemented' }, ['9001']), true);
});
test('D10 clauses de-duplicated', () => {
  const u = uniqueClauses([{ id: '6.1.2', standard: '14001' }, { id: '6.1.2', standard: '45001' }, { id: '6.1', standard: '9001' }]);
  assert.equal(u.length, 2); assert.equal(u[0].label, 'ISO 6.1.2 (14001, 45001)');
});
test('D11 test records flagged', () => {
  for (const t of ['repository chek test', 'nnn', 'Task ONe']) assert.ok(looksLikeTest(t), t);
  assert.ok(!looksLikeTest('Internal Quality Assurance Audit'));
});
test('D5 evidence type suggestions', () => {
  assert.equal(suggestEvidenceType('Employers Liability Insurance 2026.pdf').type, 'fin.insurance.el');
  assert.equal(suggestEvidenceType('Fire Risk Assessment - Head Office.docx').type, 'fire.risk.assessment');
  assert.equal(suggestEvidenceType('Health & Safety Policy v3.pdf').type, 'policy.hs');
  assert.equal(suggestEvidenceType('Minutes.docx').type, null);
  assert.throws(() => evidenceEvent({ module: 'training' }));
});
