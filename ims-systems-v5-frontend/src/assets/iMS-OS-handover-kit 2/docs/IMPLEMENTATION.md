# Implementation plan

Each item: what to change, the file that does it, and how to know it's done. Run `node --test tests/*.test.js` after porting.

## Phase 0 · Fix the numbers and the documents (first)
| # | Change | File | Done when |
|---|---|---|---|
| D1 | Training "Not set up" with no roles/competencies; clause 7.2 not Sustained | fixes/training.js | An org with no roles shows Not set up, 7.2 Not started |
| D2 | Score limits as named items; show every limit | fixes/score.js | No evidence code in the UI; 699 and 749 both listed |
| D3 | Module points sum to the score | fixes/score.js | Points on screen add up exactly |
| D4 | Modules emit evidence on save + nightly; backfill; "Last updated" | fixes/evidence.js | lastSyncedAt set for every org |
| D5 | Evidence type on publish/upload; tag existing documents | fixes/evidence.js | A tagged H&S policy counts within a minute |
| DM1 | Signature = document + version + hash + signer; backfill orphaned requests | fixes/documents.js | No signature without documentNodeId and signer; 28 requests linked or flagged |
| DM2 | Conformance from real signatures | fixes/documents.js | "No signatures requested" when none |
| DM3 | Approval required to publish controlled documents | fixes/documents.js | Policy can't be published unapproved; report of existing ones |
| DM4 | Append-only hash-chained audit trail, named actors, plain sentences | fixes/documents.js | Every action appears; editing/removing an event breaks the chain |
| DM5 | Keep every version with hash, note, author, approver | fixes/documents.js | v1 still downloadable after v2 |

## Phase 1 · Make it self-explanatory
| # | Change | File | Done when |
|---|---|---|---|
| D6 | Scope from people/premises, confirmed in Start here | fixes/scope.js, `<ims-start-here>` | Scope shows real sector and size |
| D7 | Every raise item with its assumption | fixes/score.js, `<ims-score-page>` | Optional items labelled |
| D8/D9 | One status rule; journey from clauses | fixes/records.js | Sidebar and page match |
| DM6–DM8 | Review dates inherited; Modified by from audit; purpose required | fixes/documents.js | No "Not set" or "—" |
| Screens | `<ims-start-here>` after sign-up; `<ims-score-page>` at /score; `<ims-metric>` on KPI tiles; `<ims-module-guide>` in module headers | components/ | First-time user reaches a first win without help |

## Phase 2 · Help everywhere
| # | Change | File | Done when |
|---|---|---|---|
| Help | `<ims-help-centre>` in the shell; `?` key | components/ims-learn.js | Search finds every guide and term |
| Show me | `data-learn` ids on actionable elements; ALICE returns showme actions | components/ims-learn.js | ALICE can point at Add certificate |
| Empty | `<ims-empty-state>` on every list module | components/ims-learn-screens.js | No module shows only zeros |
| DM9–DM12 | Sync on events; document bin; no storage details; signature reminders/expiry | fixes/documents.js | Overview makes no writes on view |
| D10/D11 | De-duplicate Explain; remove test records | fixes/records.js | No duplicates; no test data in live orgs |

## Phase 3 · Grow
What's new (`<ims-whats-new>`), role paths, adoption tracking, and record the 26 guide videos in the Blue Manufacturing demo once Phase 0 is live.

## Wiring the components
```html
<script type="module">
  import { IMSLearn } from '/components/ims-learn.js';
  import '/components/ims-learn-screens.js';
  IMSLearn.configure({
    baseUrl: '/learn',
    isSeen: id => user.learnProgress.includes(id),          // GET /learn/progress
    markSeen: id => api.post('/learn/progress', { moduleId: id, seen: true }),
    askAlice: q => alice.open(q)
  });
  document.querySelector('ims-score-page').data = (await api.get('/relyable/dashboard')).data;
</script>
<ims-help-centre context="risks"></ims-help-centre>
<ims-module-guide module="risks"></ims-module-guide>
```
Events the screens raise: `ims-start`, `ims-scope-confirmed`, `ims-open-evidence`, `ims-open-guide`, `ims-ask-alice`, `ims-confirm-scope`, `ims-tour`, `ims-start-finished`, `ims-start-skipped`.
