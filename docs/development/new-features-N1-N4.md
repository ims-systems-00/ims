# New in this release N1–N4 (release 4 Dec 2026): build tracker

Source: `ims-systems-v5-frontend/src/assets/iMS-OS-Growth-Engine-dev-handover/ims-os-kit/release/defects.js` (round N). Kit references: `fixes/activity.js`, `fixes/server/activity-log.js`, `components/ims-activity-log.js`, `fixes/confirm.js`, `fixes/ui.js`, `tender/`.

Plan:
- Phase 1: Activity Log backend (N1)
- Phase 2: Activity Log page (N1)
- Phase 3: confirm, feedback, go and highlight (N2)
- Phase 4: raise animations (N3)
- Phase 5: Tender v2 additions behind a per-org flag (N4)

Decisions (2026-12-08):
- N4 extends the existing Tender module behind a `tender_v2` flag; there is no parallel v2 stack.
- Only admins (Super Admin, Auditor) can view and export the Activity Log.

| Code | Feature | Phase | Status | Notes |
|---|---|---|---|---|
| N1 | Activity Log (backend) | 1 | Done | New `activity-log` module. **Capture:** every successful POST/PUT/PATCH/DELETE in an organisation is logged by middleware (`classify` maps the URL to module and action: raised, updated, completed, approved, versioned, deleted, …). The saved record's id, reference and title come from the response. **What changed:** a Mongoose plugin reads each updated record before and after the change inside the request (`findOneAndUpdate`, `updateOne`, `save`; up to 6 records a request; bulk `updateMany` isn't diffed). Secrets and housekeeping fields are left out, at most 12 fields. **Explicit entries:** sign-in (written to each organisation the user belongs to), ALICE task runs (source `alice`), and the nightly Relyable snapshot (source `system`). Not logged: notifications read, auth, presigned URLs, previews, the log itself. Idempotent replays (L7) never reach the router, so a double save is logged once. **Chain:** one per organisation, using the shared `shared/audit-chain` (the document audit trail now uses it too, with unchanged hashes). Append-only model hooks, a head pointer, a per-org write queue plus unique seq with retry (20 concurrent writes give one chain). **API** `/api/v1/activity-log`: list (filters module/actor/"automatic"/action/q/from/to, seq cursor), `/summary` (24 h), `/verify`, `/export.csv` (the export is itself logged). **Access:** Super Admin and Auditor roles, by membership role check (dev stub: everyone). **Live:** `activity.logged {seq}` on the existing stream; it carries only the number, the entries stay behind the admin API. **Backfill:** `pnpm backfill:activity-log` (dry run; `--apply`) turns record timelines and document audit events into "earlier history" entries; it skips organisations whose log isn't empty (unless `--force`), so run it right after deploy. Not run yet. Tests: `tests/activity-log.test.ts`, `tests/activity-log.http.test.ts` (27). |
| N1 | Activity Log (page) | 2 | Done | `/activity-log` (sidebar: Manage › Activity Log). It shows only with the `activity-log:read` capability, which `/security/capabilities` now returns for Super Admins and Auditors via the same role check as the API. **Header:** "Entries can't be edited or deleted", a Live dot (from the stream status), Export CSV (needs `activity-log:export`) and the chain check ("Chain verified: all N entries are intact" or "Tampering detected …", with Check again). **Tiles (24 h):** actions (with a per-module bar), people active, records changed, automatic. **Filters:** search, person (including "Automatic only"), range (all / today / 7 days), module chips. **List:** grouped by day; a row shows time, initials (A for ALICE, ⚙ for system), the sentence, module, source, "N fields changed", "Saved twice within 30 s", "From earlier history" and #seq. Expanding a row shows the before/after table, when, a record link (risks, incidents, tasks, internal audits, OFI), fingerprint and "Links to". "Show older entries" pages through the log. **Live:** `activity.logged` refetches the log; new rows slide in (reduced-motion safe). **Shared:** `IntegrityBanner` moved to `shared/components/integrity-banner.tsx`; the document audit trail uses it too. **Dashboard:** "Recent activity" card (last 5 entries), shown to admins only. Tests: `tests/activity-log-page.test.tsx` (7); the capabilities check was added to `tests/activity-log.http.test.ts`. |
| N2 | Confirm, feedback, go and highlight | 3 | Done (2026-12-08) | See "N2 notes" below |
| N3 | Raise animations | 4 | Done (2026-12-08) | See "N3 notes" below |
| N4 | Tender v2 behind a flag | 5 | Done (2026-12-08) | See "N4 notes" below |

## N2 notes (Phase 3)

**What was built**
- `useSheetAction().run()` (FE `shared/hooks/use-sheet-action.ts`) follows this flow:
  1. Confirm (registry text), unless `confirmed: true` because the page's own ConfirmDialog already asked.
  2. Read the "before" numbers.
  3. Save, then close.
  4. Read the "after" numbers again.
  5. Show a toast with "Open 30 → 31" lines.
  6. Then one of: highlight in place when already on the page; go to `page?changed=…` after 650 ms (with "See what changed" in the toast); or go back to `/` when the user came from the brief.
  - Option `stay: true` keeps edit flows on the record.
- **Metric sources** (`shared/lib/metrics`): each module registers its stats query.
  - Covered: risks, incidents, OFI, internal audits, management reviews.
  - Tiles carry `data-metric` / `data-value`.
- **Highlight** (`shared/lib/highlight` and `ChangedHighlighter` in the shell): outline and a "+1" pill for 9 s, with `aria-description`; safe under reduced motion. `?changed` is dropped once applied, and keys are validated before they go into a selector.
- **Flows moved to `run()`:**
  - risk: update, mitigate (`risk.close`), escalate (sheet and row action)
  - incident: update, investigate, close, escalate
  - task: update, complete, accept
  - audit: schedule, update, complete
  - management review: schedule, update, complete
  - OFI: raise, update, implement
  - document: approve (this adds a confirm unless the publish dialog has just asked)
- **Fixed on the way:** audits, reviews and OFI used to show their own separate success toasts; these were removed, so `run()` now gives one toast each. The celebrate stamps stay, without their duplicate toasts.

**Left as they are (they already confirm and say what changed; no stat tiles to move)**
- training result (inline form, L20 message)
- inventory check (inline form, L20 message)
- document sign (own SignDocumentDialog)
- document delete (own ConfirmDialog)
- document request signature
- tender accept
- tender sign-off: it moves to the server in Phase 5 (N4) and will use `tender.signoff` there.
- Not covered by metric sources: inventory, training, tasks, documents, suppliers, compliance. Their actions confirm in words only.

**Tests:** `tests/n2-feedback.test.tsx` (8):
- `?changed` round-trip and key validation
- deltas and tone
- the highlight is applied and cleaned up
- the full flow: toast lines, then navigate, then the tile is outlined with "+1"
- in-place highlight
- confirm-cancel saves nothing
- on error the panel stays open
- no numbers means no navigation

FE full run: 38 failures, all baseline or load flakes. Checked file by file:
- Empty-state copy in the list-page tests.
- Inventory breadcrumbs in `navigation.test`.
- `application-shell` gives the same 3 failures with the highlighter removed.

## N3 notes (Phase 4)

- **Moment code:** FE `shared/celebrate/raise/` holds:
  - `raise.css`: the kit's RAISE_CSS: row slide-in with an orange (risk) or red (incident) tint, tile pop, "+1", shield draw, bell ring. All of it is off under reduced motion.
  - `animateRaise`, `waitForElement`, `playRaise`.
  - `RaiseIcon` (`raise-icon.tsx`).
- **Trigger:** the registry `anim` on `risk.raise` and `incident.raise`. `useSheetAction` then:
  - puts the animated icon in the toast instead of the tick;
  - on the list page, highlights (N2), pops the tiles that went up, then slides the new row in once the refetched list shows it (waits up to 4 s);
  - from anywhere else, goes to `/risks?changed=…&raised=risk:<id>`, where `ChangedHighlighter` plays the same moment and drops both parameters.
- **Rows:** risk and incident list rows carry `data-celebrate-id` (`EntityTableRow celebrateId`).
- **"+1" pill:** tiles show the N2 pill only, never two.
- **Tests:** `tests/n3-raise.test.tsx` (6) covers:
  - row and tile classes;
  - no double "+1";
  - reduced motion;
  - the in-page flow (icon, Open and Total pop but Mitigated doesn't, the new row slides in and the old one doesn't);
  - the cross-page `?raised` flow;
  - the reduced-motion flow, which still outlines the tiles.
- **FE full run:** 33 failures, all in the baseline files listed under N2.

## N4 notes (Phase 5)

**Flag**
- `resolveTenderRoute` (BE `modules/tender/lib/tender-v2.ts`) is a port of the kit's. An organisation gets v2 when:
  - it is in `TENDER_V2_ORGS` (comma list of organisation ids, or `*`); or
  - its own Tender setting **Use Tender v2** is on. This is stored in `tender_settings.v2`, the module's per-organisation settings, instead of a new organisation `features` field.
- `TENDER_V2_KILL=true` turns v2 off everywhere. `?classic=1` turns it off for one view.
- The new env vars are in `.env.example`, `.env.docker.example` and `docker-compose.yml`.
- `GET /tender/flags` returns the flag. The FE uses `useTenderFlags()`; if the call fails, the page shows the classic Tender Hub.

**v2 additions** (only for organisations on the flag; classic organisations are unchanged, and the v2 routes refuse them with 403)
1. **Director sign-off, recorded by the server.**
   - `POST /tender/questionnaires/:id/sign-off` and `DELETE` (withdraw).
   - Who may sign: an approver; if no approvers are set, anyone who can edit tenders.
   - It is refused with a 422 and plain reasons while answers are blank, contain text to fill in, are unapproved, or the gate has blockers.
   - Once signed off, answers, drafting, assessment and pricing are locked (422) until the sign-off is withdrawn.
   - Export, the bid pack and email send are refused (422) without a sign-off; forced sends too.
   - FE: the sign-off button runs through the N2 runner (`tender.signoff`, with confirm). Export and Email submit are disabled with a reason until sign-off.
2. **Gaps as owned tasks.**
   - `GET /questionnaires/:id/gaps` lists mandatory requirements marked cannot comply or unassessed, blank or needs-input answers, answers with text to fill in, and certificates expiring before the deadline.
   - `POST /questionnaires/:id/gaps/task` creates a task through `TenderTasksPort`: source `tender`, assigned to the caller, due 2 working days before the deadline, with the fix link in its description.
   - The task id is stored on the bid (`gapTasks`), so a gap never gets two tasks.
3. **ALICE on the whole bid.**
   - `POST /questionnaires/:id/alice/{decision|review|summary}`.
   - `decision` uses a new `explain` prompt; ALICE may word the verdict but not overturn the rules' verdict. `review` and `summary` reuse the existing prompts, which had no call site.
   - The rules answer instead after a 20 s timeout, an error, or unusable JSON. Each fallback is logged as a warning ("Tender ALICE fell back to the rules"), and the UI says when the rules answered.
4. **Sidebar and brief.**
   - The nav-summary tender facts get an "N bids awaiting sign-off" line.
   - A new brief module `tender` (BE and FE `LIVE_MODULES`) lists bids due within 7 days and finished bids waiting for sign-off. It comes from `createTendersSnapshotCollector`, which leaves classic organisations untracked.
5. **Export record.**
   - Each exported file's SHA-256 and name are stored on the bid's export record and shown under "Files handed out".
   - Each export is logged to the N1 Activity Log (module `tender`, action `exported`, with the hash).

**Not done / out of scope**
- Calendar entries for deadlines: the brief covers them.
- Email-sent attachments are not hashed; exports are.
- As planned, these are also out: the separate `/tender/v2` stack, the frozen 15-source snapshot, filling the buyer's own template, LibreOffice PDF, and "Copy into Tender".

**Tests**
- BE `tests/tender-v2.test.ts` (15) covers:
  - flag resolution: org list, `*`, setting, kill switch, classic
  - classic organisations unchanged
  - export, bid pack and send refused without a sign-off; the sign-off recorded from the session; the hash stored and sent to the Activity Log hook
  - the lock and its withdrawal
  - an unfinished bid refused with reasons
  - a gap gives exactly one task
  - ALICE: timeout, bad JSON and verdict mismatch fall back to the rules; good answers are used
  - the sidebar count
  - the HTTP routes refuse organisations without the flag
  - brief items and the sidebar line
- FE `tests/tender-v2.test.tsx` (8) covers:
  - the flags hook, including `?classic=1` and a failed call meaning classic
  - sign-off: confirm, then the call, then the toast; cancelling saves nothing
  - the locked view with file hashes
  - make a task, then the "Task created" link
  - the ALICE fallback note
  - the read-only view
- BE full run: 7 failures, the same count as the baseline. They are in contact-ims, functional-unit, organisation, prod-preflight, register-public-interest, tasks and time-machine, outside this phase.
- FE full run: 89 failures, because the machine was under heavy load. Every file that was not already a known failure was re-run on its own and passes, except the baseline ones (live-compliance overview, dashboard Todo list).

