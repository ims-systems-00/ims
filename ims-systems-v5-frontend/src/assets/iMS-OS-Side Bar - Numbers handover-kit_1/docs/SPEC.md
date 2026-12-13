# iMS OS · Learn layer — developer specification

Version 3 · 2 December 2026 · iMS Tech Global. Prototype: "iMS OS Learn Layer" artifact (ims-os-learn.html), rebuilt from a walk through the live system (iMS Technologies organisation) and the system's own API responses. Replaces the Relyable rating card's codes, weights and "What would raise it" list, every module's "Explain these clauses" button and "Overview ↗" link, and adds help where there is none. Build the data fixes first: no guide can explain a number that isn't true.

## 0. Review of the live system (2 Dec 2026)
Working well: Get ready for ISO (12 steps, What it asks / Good evidence / Explain with ALICE / Mark step done), ALICE (brief, gap analysis, 5 whys), Data import (Configure → Map → Validate → Migrate), Tender Autopilot inbox ("Show me an example").
Partly there: Explain these clauses (AI-drafted clause document, not module help), clause banner + "Overview ↗" (destination unclear; 7 modules have no banner/guide: Documents, Suppliers, Tender, KPI, OFI, Tasks, Users), score card, tooltips (59 on dashboard, 0–13 on modules), empty pages (Suppliers/Inventory show zeros and "Nothing outstanding").
Missing: first-run welcome/onboarding, in-app help centre (only Report Bug), guide videos in the app or per module (12 existing videos mostly show concept screens), role-based start.

## Data fixes (from the live system's own responses, 2 Dec 2026, iMS Technologies)
Fix first
- D1 Training shows "Fully compliant 18", readiness 9/10 and clause 7.2 Sustained while training/overview has roles 0, competencies 0. With no roles/competencies show "Not set up"; readiness check fails; 7.2 cannot be Sustained. (Score's Training 0/167 is correct.)
- D2 Cap reason is a joined string of type codes (training.competence, fin.insurance.el…) and the card shows only caps[0]; caps[1] (749, verified < 50%) is hidden. Return caps[].items[{type,label,module,state}]; show every limit.
- D3 Module points rounded separately (43.6 + 29.8 shown 44 + 30 = 74) vs rating 73. Round once (largest remainder) or show one decimal.
- D4 lastSyncedAt null, weekDelta null: module events ("emits") not reaching the score; nightly job not run. Emit on save + nightly, backfill all orgs, replace "Not synced yet" with "Last updated".
- D5 401 published documents but policy.hs, fire.risk.assessment, fin.insurance.el/pl, policy.review, policy.ack all count 0: documents not tagged with evidence types. Ask type on publish; ALICE-suggested tags for existing docs with admin review queue.
Fix next
- D6 Scope family "other", sizeBand "unknown", employs 1, sites 0, confirmed false (18 active people, 15 users, 9 units). Derive from People/Premises, confirm in Start here, recalculate required evidence.
- D7 raiseIt returns 5 items, card shows 3; all counterfactuals assume level 2 (ISO 45001 +189 of 222.2); optional certs (9001 +78, 14001 +62) show max 0 in module list. Show all with assumption and "optional" label; return reason string.
- D8 Audits have no startDate (all created 2024, updated 26 Nov 2026 by migration) so Upcoming 0; Reviews sidebar "4 overdue" vs page "Upcoming 0". Restore dates, "Needs a date" state, one overdue rule.
- D9 Get ready for ISO: step done is a manual flag separate from clause state; done steps lose numbers. Derive from clauses; keep numbering.
Tidy up
- D10 Explain these clauses sends duplicate clause ids (6.1.2 for 14001 and 45001). De-duplicate by clause+standard; cache.
- D11 Test records in a live organisation (audits "repository chek test", tasks "nnn", "Task ONe"). Move to a test org; use Blue Manufacturing for demos.
Correction to v2 prototype: the Training quick win is "Set up roles and competencies", not "Sync" — syncing cannot add points while nothing is required.

## 1. Start here (new, after SSO sign-up)
- Shown once to the organisation's first admin; skippable; reopens from sidebar "Get started" ring.
- Steps: Welcome (goal) → Your organisation (standards, sector → score scope, size; sets scope.confirmed, see D6) → Your plan (quick wins ranked by points per minute from what-if, then the 12 Get ready for ISO steps) → First win (fires on first positive `score.changed`).
- Quick wins tick themselves from events: `evidence.added`, `user.invited`, `import.completed`.
- Live example (iMS Technologies): certificates & insurance (ISO 45001 +189), set up roles and competencies then record them (+102), import assets then PUWER (+142), invite managers.

## 2. Why is my score?
- Gauge, band (A 850+ Assured · B 700 Strong · C 550 Developing · D 400 At risk · E <400 Unverified), tier, verified %, sector, points to next band, last updated.
- Every active limit in plain names (D2). Raise it shows every item with its assumption (D7). score = min(raw, limits, 1000). Self-test on live figures: 73 → 262 (ISO 45001) → 506 (+ PUWER + competencies).
- Areas: points earned / available and weight shown apart; points sum to the score (D3).

## 3. Module guides (all 16 modules)
- First visit per user per module: 4-step card (What it does · Standards it covers · How it scores · Start here) + 1-minute video; `POST /learn/progress`. "?" reopens.
- "Explain this module": written, cached content (statuses, tabs, how it scores, clauses) plus ALICE's live "where you are" line (D10 for de-duplication).
- Content in `/learn/modules/{id}.json`; prototype holds real content for 16 modules.

## 4. Help centre (new)
- Top-bar "?" or the ? key over any page; "On this page", search over `/learn/index.json`, then ALICE with the question filled in, then hello@imssystems.tech. Log searches with no result.

## 5. ALICE "Show me"
- Replies with actions `{type:"showme", route, target, text}`; stable `data-learn` ids; ALICE points, never clicks.

## 6. Small things
- One `<Metric>` component with definition/source/clause on every KPI tile; real empty states; plain words (codes → names, weights apart, "Last updated" instead of "Not synced yet", "Needs a date", "Overview ↗" names its destination).

## Guide video library (26)
Keep: Tender Autopilot, ALICE Growth. Re-record on live system: the other 10. New: Start here, Why is my score?, Get ready for ISO, Live compliance & legal register, Documents & certificates, Risks, Incidents & 5 whys, Training & competency, Inventory & inspections, Suppliers, Audits & management reviews, KPI/OFI/Tasks, Users & roles, Data import. Record after the data fixes ship, in the Blue Manufacturing demo.

## Phasing
0: data fixes D1–D5 · 1: Start here, score page, module guide cards, tooltips, D6–D9 · 2: help centre, Explain this module, empty states, ALICE Show me, D10–D11 · 3: role paths, what's new, video library, adoption analytics.

## Document Management (tested 2 Dec 2026, view only)
Fix first
- DM1 All 28 signature requests have documentNodeId null, no signer identity, no signature locations, lastOpenedAt null; list shows blank Invitee and "Open document". Store document, version, SHA-256 hash, signer {userId,email,name}, IP, user agent and stamped copy; backfill by matching signedAt to the document's updatedAt in the same repository (DOC-10044 and DOC-10045 link within 25 ms).
- DM2 "100% of invited signers have signed" on a document with 0 signatures, while "Signed document" says nothing signed. Conformance = signed ÷ invited; none → "No signatures requested".
- DM3 Policies/processes Published with authorisation []. Require approval of the current version for Policy, SOP, Process, Legal; report existing.
- DM4 Audit trail: every row "Comment", blank Event, one "Unknown" actor; upload, publish, signature request, signing not recorded. Append-only, hash-chained events with named actors and plain descriptions.
Fix next
- DM5 Versions endpoint returns only the current record. Keep every version: storage key, SHA-256, change note, author, approver, superseded date; refuse identical file or empty note.
- DM6 Document review date "Not set" though repository interval Yearly. Inherit folder/repository interval.
- DM7 "Modified by —" (updatedBy null). Derive from audit trail.
- DM8 Purpose "Document" for 333 of 401 (83%); lecture PDFs marked Policy. Require purpose; suggest; never default.
- DM9 Overview POSTs module-documents/sync on every visit (4 in one session); scanned 0. Sync on events/nightly.
- DM10 Recycle Bin lists repositories only; binned documents can't be restored. Add document bin, 30-day retention.
Tidy up
- DM11 Payloads expose storage bucket name and file keys. Signed URL only.
- DM12 9 requests pending since 2024; no reminders or expiry. Remind day 3/7, expire day 30, resend/cancel; show signer and document.
Also: test repositories in the live organisation ("Testing" ×2, "Test", "Test Prject", "for testing …", "demo testing org check email template" ×3, "[test] testing multiple signature functionality").
