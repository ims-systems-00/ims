# iMS OS data fixes (D1–D11)

Plain ES modules with no dependencies. Port to the backend or front end as needed; the tests use the live iMS Technologies score response from 2 Dec 2026.

Run the tests: `node --test tests/*.test.js` (Node 18+, 26 tests).

| Fix | File | Where it applies |
|---|---|---|
| D1 Training "fully compliant" with nothing required | training.js | training/overview, readiness, live-compliance clause 7.2 |
| D2 Limits show codes, 749 hidden | score.js `capsWithItems` | relyable/dashboard caps + dashboard card |
| D3 Points don't add up | score.js `roundModulePoints` | relyable/dashboard modules |
| D4 Score never updated from modules | evidence.js `evidenceEvent`, score.js `lastUpdatedText` | every module's save handlers + nightly job |
| D5 Documents not counted as evidence | evidence.js `suggestEvidenceType` | document publish + certificate upload + one-off tagging of existing documents |
| D6 Scope wrong | scope.js | relyable scope + Start here |
| D7 Raise it cut short and unexplained | score.js `explainRaiseIt` | relyable raiseIt + card |
| D8 Audits/reviews without dates | records.js `scheduleStatus`, `scheduleStats` | audits/stats, management-reviews/stats, sidebar badges |
| D9 Journey step state | records.js `stepDone` | compliance/journey |
| D10 Explain repeats clauses | records.js `uniqueClauses` | live-compliance/alice/tasks/explain_clause |
| D11 Test records | records.js `looksLikeTest` | admin clean-up report |
| DM1 Signatures not linked to document or signer | documents.js `linkOrphanSignatures`, `signatureRecord` | signature requests, node signatures, backfill |
| DM2 100% conformance with nobody invited | documents.js `signatureConformance` | document overview |
| DM3 Published without approval | documents.js `canPublish`, `publishedWithoutApproval` | publish action, report |
| DM4 Audit trail blank | documents.js `auditEvent`, `verifyAuditChain`, `describeEvent` | new audit endpoint, Activities, Audit trail |
| DM5 Only current version kept | documents.js `nextVersion` | versions, new-version |
| DM6 Review dates not set | documents.js `computeReviewDate` | document review date |
| DM7 Modified by "—" | documents.js `lastModified` | document details |
| DM8 Purpose "Document" for 83% | documents.js `suggestPurpose` | upload |
| DM9 Overview writes on every visit | documents.js `shouldRunModuleSync` | module-documents/sync |
| DM10 Binned documents not restorable | documents.js `binEntry` | recycle bin |
| DM11 Storage details in payloads | documents.js `publicDocument` | every document response |
| DM12 Requests never chase or expire | documents.js `signatureRequestStatus` | signature requests |

## Live updates (4 Dec 2026): L1–L17

Found in the live system on 4 Dec 2026: actions taken from the ALICE brief did not update it. Full report: "iMS OS live updates: defects and fixes (4 Dec 2026)".

| Code | Fixes |
|---|---|
| `actions.js` `internalAuditItem`, `clause92Status` | L1 a booked internal audit becomes "planned"; a missed one becomes overdue; a completed one clears |
| `actions.js` `competenceItem` | L4 a booked refresher stays listed ("Record result") until a Pass is recorded |
| `actions.js` `checkLink`, `defaultCheck`, `applyCheck` | L3 the action opens the overdue check type; a recorded check only satisfies the same check |
| `actions.js` `calibration715` | L11 calibration schedules are recognised; quarantined does not count as calibrated |
| `actions.js` `afterEvaluation` | L10 next supplier evaluation date is set |
| `actions.js` `briefCounts` | L8 one count source for the header, list and "See all" |
| `actions.js` `REEVALUATE` | L2 clauses to re-check after a write in each module |
| `actions.js` `isDuplicate` | L7 duplicate saves refused within 30 s (with `Idempotency-Key`) |
| `realtime.js` `keysToRefresh`, `LIVE_KEYS` | L6 every save refreshes the brief, sidebar, rating and module |
| `realtime.js` `sseHandler`, `afterWrite`, infra notes | L5 live stream connects; events after every write |
| `realtime.js` `streamState` | honest Live / Reconnecting / Off label |

Tests: `tests/actions.test.js` (A1–A10, real records). Staging loop: `tests/live/action-loop.mjs`.
