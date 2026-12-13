# Tender v2: go live in iMS OS

Matched to the live system as tested on 4 Dec 2026: React and React Query front end, an Express API under `/api/v1`, MongoDB (ObjectId keys), and the classic Tender Autopilot at `/tender`.

## 1. Front end (about half a day)

1. Copy these into the web app:
   - `tender/engine.js`, `sources.js`, `provider.js`, `ims-tender.js`;
   - the `export/` folder;
   - `fixes/documents.js`, which provides the SHA-256 used by the audit chain.

   None of them need a build step or a new package.
2. Add `integration/TenderPage.jsx` and point the `/tender` route at it. Pass in the existing classic hub component as `ClassicTenderHub`, plus `api`, `auth`, `currentUser`, `currentOrg` and `queryClient`.
3. Leave the sidebar entry as it is ("Tender"). Its subtitle should come from `GET /tender/v2/nav` (`tenderNavSummary`), for example "2 bids in progress · next due 13 Dec 2026", with a red count when a bid is due within two days.
4. The element emits `ims-tender:changed` after every save. `TenderPage` refreshes the brief, sidebar and notifications on that event, so a tender action updates them straight away.

## 2. API (about 2 days)

1. Mount `server/routes.js`: `app.use('/api/v1/tender/v2', auth, tenantScope, tenderV2Router({ db, internalGet, storage, bus, flags, pdfToText }))`.
   - `internalGet(req)` calls your own services for that tenant, and is used to build the evidence snapshot.
   - `storage` must provide `putPrivate`, `putPrivateSigned` and `get`, using the UK bucket.
   - `bus` is the same event bus as the live stream (see `fixes/realtime.js`).
   - `pdfToText` can be poppler's `pdftotext`.
2. Run `ensureIndexes(db)` once. It only creates new `tender_v2_*` collections and does not touch existing collections. (`server/migration.sql` is for a SQL deployment and isn't needed on MongoDB.)
3. Check the snapshot mappers marked `CONFIRM` in `server/snapshot.js` against your real responses. Live shapes already seen:
   - Training uses `/training/people`, `/training/records`, `/training/overview` and `/training/readiness`.
   - Inventory uses `/inventory/assets` (with `checks` keyed by check name, plus `issues` and `nextDue`).
   - Suppliers use `/supplier/{id}` (with `docs[]`, `evals[]` and `evalDue`).
   - Audits use `/audits` (with `type`, `startDate` and `completed`).
   - Risks use `/risks` (with `currentScore`, `nextReviewDate` and `accepted`).
4. Register the ALICE tasks `tender_*` on the existing runner using `alice/PROMPTS.md` and `alice/schemas.json`.
5. Install LibreOffice on the API image so submission PDFs match the Word files (`server/export.js`). Without it, the built-in PDF writer is used instead.

## 3. Put Tender into the brief, the calendar and notifications (about half a day)

1. **Brief.** In the action-centre builder, add `tenderActionItems(tenders)`. A bid due within 7 days, or with a blocker, then appears in the ALICE brief.

   Example: "West Midlands Combined Authority: PQQ — Lifting equipment framework 2027 due today (25% ready). 1 answer blank, not signed off".
2. **Calendar.** Add calendar entries for each bid's submission, clarification and contract-start dates.
3. **Notifications.** Send notifications on these events:
   - bid created;
   - gap assigned to someone;
   - signed off;
   - files created;
   - result logged.

## 4. Data to fix before switching on (found in the live demo organisation)

- **Wrong company in the facts.** The classic hub's facts and answers say "Northfield Engineering Ltd, company number 04871234", but the organisation is "Blue Manufacturing". Correct the Facts. Tender v2 flags any answer that names a different company or company number (`companyMismatch`).
- **Unfilled placeholder in an accepted answer.** PQQ answer 3.1 is marked accepted but still contains `{{hsLead}}`. Tender v2 refuses export while any `{{…}}` or `[confirm…]` is left in an answer.
- **PQQ due today.** The WMCA PQQ is due today (4 Dec 2026) and is still a draft, with answer 4.1 (insurance) blank.

## 5. Switch on

1. Turn on `tender_v2: ['<your org id>']` and test in your own organisation using the checklist in the report.
2. Turn it on for the pilot organisations, then set `tender_v2: true`.
3. If anything goes wrong, set `tender_v2_kill: true`. That sends every user back to the classic hub at once; `/tender?classic=1` also always opens it.
4. Classic bids show read-only in v2, and "Copy into Tender" brings one across with its placeholders and company mismatches flagged as gaps.
