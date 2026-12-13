# Action Centre v2: top issues, guided fixes, impact (build tracker)

Started 2026-12-10. The navbar Action centre used to be a flat to-do list whose buttons mostly navigated to module pages. v2 ranks the issues that matter most for certification, bids, the law and safety. It shows the top 3 in a dialog with what is at stake. Each one is fixed inside the dialog with iMS's help, and the user then sees the readiness change it made, verified on the server.

Decisions (2026-12-10):
- **Role-based scope.** Admins see the organisation's top issues. Everyone else sees their own (records or clauses they own). Only modules the user can update or create in are offered.
- **Where it opens.** From the navbar button, and at sign-in, where it replaces the old sign-in summary.
- **Fixes are guided and happen inside the dialog.** Kinds without a fixer yet use a *guided handoff*: the module opens at the record, a pill watches the issue, and the impact view follows once the issue is fixed.
- **Impact means audit-readiness % and clause status.** It is measured, not promised.

| Phase | Scope | Status |
|---|---|---|
| 1 | Backend engine: new detectors, fix descriptors, priority/impact, `/action-centre/top`, `/advice/:id/verify` | Done |
| 2 | Frontend shell: dialog (top / fix / impact / all), navbar + sign-in, handoff pill | Done |
| 3 | Fixers A: risk review, incident investigation, legal review/evidence, document review, training book/result/verify, inventory check/quarantine, certificate renew, OFI owner | Done |
| 4 | Fixers B: audit finding close, audit schedule, management review, suppliers, evidence/objectives, ALICE approve, tasks | Done |
| 5 | Tender bid gaps, copy review, a11y and reduced motion, docs | Done (end-to-end check pending) |

## Phase 1 notes (backend)

- **New detectors** (`live-compliance/lib/advice-rules.ts`):
  - `cal-never-` (measuring equipment never calibrated, 7.1.5)
  - `audit-none` (no internal audit held or booked, 9.2)
  - `mr-none` (no management review, 9.3)
  - `legal-review-never` (6.1.3)
  - `objectives-none` (6.2)
  - open findings with no due date
  - `inv-stalled-` (investigation open for more than 30 days)
  - `risk-noreview-` (score above 15 with no review date)
  - supplier `score` < 3.0 and `reqs` (8.4.3)
  - training expired with no expiry date
  - `task-` (overdue tasks; owners are the assignees)
  - `tender-req-` (mandatory requirement marked cannot comply)
  - `tender-cert-` (certificate expires before the bid deadline)
- **Collectors:** a new tasks collector; the tender collector now reads requirements and certificates; the supplier collector adds score/reqs; the incident collector reads `investigation.startedOn`. Task saves now trigger a recalculation (they were ignored before).
- **Links fixed:** audit findings → `/audits/internal?audit=` (the `/audits` redirect dropped the query); tender → `?q=` (the hub now also accepts `bid=`); certificates → `/tender?view=evidence`; training verify no longer uses the unread `verify=1`.
- **`fix: {kind, params}` on every advice item.** The frontend never parses ids. The kinds are listed in `FIX_KINDS` (`types/index.ts`).
- **`lib/priority.ts`:**
  - stake: certification / bid / legal / safety / supplier / housekeeping
  - score: severity + stake + lateness (+ bid deadline) + projected readiness
  - readiness projection: *gain* when the item is the last open one on a clause that is not compliant; *protect* when the clause is at risk
  - plain-English `headline` and `ifIgnored`
  - `pickTop` takes one item per family and counts the rest as `similar`
- **`GET /live-compliance/action-centre/top`:** admins get scope `all`, others `mine`. It applies a per-module `update`/`create` permission filter (`MODULE_RESOURCE`).
- **`POST /live-compliance/advice/:id/verify`** (body `{clause?}`):
  - waits for any running recalculation, then recalculates;
  - returns `outcome` (resolved / progressed / unchanged), the current clause health, readiness (`compliant`/`total` added) and the next top issue.
  - The client keeps the readiness it showed as "before".
- **Tests:** `tests/live-compliance.priority.test.ts` (8), plus top/verify in `live-compliance.action-centre.http.test.ts`. Updated: the certificate href in `live-compliance.action-centre.test.ts`, and the stream test (the never-reviewed register is new medium advice).

## Phase 2 notes (frontend shell)

- **`components/action-centre/`:**
  - `action-centre-dialog.tsx`: views top / fix / impact / all, from `useActionCentreStore`.
  - `top-issues-view.tsx`: cards with the stake chip, due text, readiness hint, headline, "If ignored", Fix it now, Snooze and "+N more like this".
  - `fix-view.tsx`: renders `fixerFor(kind)`.
  - `impact-view.tsx`: ring and number animate from before to after, clause from → to, an honest line per outcome. Confetti only when a clause turns compliant.
  - `fix-handoff-pill.tsx`
  - `fixers/kit.tsx`: steps, prefilled summary, suggestion, date field, choice cards, footer.
  - `fixers/handoff-fixer.tsx`
  - `action-centre.css`: entrance and seal animations, off under reduced motion.
- **Mounting:** `SignInActionSummary` (mounted once in the shell) now hosts the dialog and the pill and opens the dialog with a greeting at sign-in. `ActionCentreButton` opens the dialog. Its badge comes from `/top` counts.
- **Tests:** `tests/action-centre.test.tsx` (8): helpers, top issues and all view, all-clear, handoff → pill → unchanged → resolved impact, and sign-in (opens once, waits for the intro).

## Phase 3 notes (fixers A)

- **Fixers in `components/action-centre/fixers/`:**
  - risk review (still accurate? → mark reviewed, or ALICE re-assessment)
  - incident investigation (start, then ALICE 5 whys)
  - legal review (checklist + ALICE) and legal evidence
  - document review (next date from the review interval)
  - training book/result
  - inventory check/quarantine
  - certificate renew (dates + file into the tender library)
  - OFI owner
  - ALICE approve (inline run → approve)
- **Fixers call module mutation hooks directly**, not `useSheetAction`, so there is no second outcome popup and no navigation.
- **`training.verify` stays a guided handoff.** There is no list API for results that are waiting to be verified.
- **Tests:** `tests/action-centre-fixers.test.tsx`: risk review, training book, inventory quarantine, handoff fallback.

## Phase 4 notes (fixers B)

- **Audit finding close.** New `setFindingStatus` API and `useIdentificationMutations(auditId).close` call the existing `POST /audits/:id/identifications/:iid/status`. The fixer shows the finding and takes a closure note from a template (action, evidence, checked it worked).
- **Audit schedule.** Suggested date and full scope are prefilled. The auditor defaults to you, and the business unit or compliance body is picked automatically when there is only one.
- **Management review.** Schedule on the suggested date. Reschedule an overdue one, or hand off to record it as held.
- **Suppliers:**
  - request: emails the supplier through the ASL notify. The impact view says "Requested" and that the issue clears when they upload.
  - upload: updates the document if it is already on file, otherwise adds it; file goes to `supplier`.
  - evaluate: 1–5 per criterion from the ASL settings, with a weighted preview.
- **Evidence add.** A text evidence statement (how, who, where the record is kept). Linking a document or record is a handoff.
- **Objective create.** Free text with example objectives.
- **Task.** Mark it complete or move the due date.
- **Tests:** audit finding close, supplier request ("Requested" wording), task reschedule.

## Phase 5 notes

- **New fix kind `tender.requirements`** (backend `FIX_KINDS`, `tender-req-` rule, `IF_IGNORED` copy; frontend `TenderRequirementsFixer`). It lists the mandatory requirements marked cannot comply. Each can be re-answered as meets / partly / can't, with a note on how it is met. Saving uses the existing assess mutation. Deciding not to bid and director sign-off stay handoffs.
- **Reduced motion.** The CSS keyframes are off, and confetti and animated values are skipped by `shared/celebrate`. Each dialog view has a title and description (screen-reader only on fix/impact). The impact view is `role="status"`. Choice controls are radio groups.
- **Still to do:** an end-to-end check on the dev stack (sign in → top 3 → in-dialog fix → impact; basic user vs admin scope).


## Round 2 (2026-12-10): design pass and one popup per action

User feedback: the dialog looked generic, and a handoff fix showed two popups (the module's "what this did" popup, then the Action Centre impact).

- **One action, one popup:**
  - `shared/components/action-outcome` has an add-on slot (`registerOutcomeAddon`). The host renders the add-ons under "What happened". An add-on with an `.ao-hold` element pauses the countdown.
  - While a handoff is watched, `FixHandoffPill` reacts to a module outcome popup: it runs verify straight away, and `OutcomeImpactAddon` shows the readiness change inside that popup. The Action Centre opens nothing.
  - If that action did not fix the issue, the add-on renders nothing and the pill keeps watching.
  - If the popup closed before the check finished, the pill shows a quiet "Fixed · ISO x a% → b%" note with "See impact".
  - The Action Centre's own impact dialog is used only when the module has no popup (toast-only actions).
  - Module popups are unchanged when nothing is being watched.
- **Design:**
  - The dialog uses the outcome card's language: tinted header, divided issue rows with a stake tile, one solid primary action (others outline), an "If ignored" callout, and a muted footer bar.
  - Readiness is shown as meters coloured by level; lapsed clauses are named in text.
  - The fix view puts the fixer's footer in a sticky dialog footer.
  - The impact view has a tinted hero, a gain bar where the new part grows in, a clause from → to line and a "what it means" callout. It shows only the standards that moved.
  - Focus goes to the dialog on open, so there is no focus ring flash.
- **Code moves:** shared pieces are in `components/action-centre/readiness.tsx`. The impact wording helpers are in `lib/issue-copy.ts`.
- **Tests:** `tests/action-centre.test.tsx` adds "One action, one popup" (merged into the module popup; unrelated popup adds nothing and keeps watching).

## Round 3 (2026-12-11)

- **Sign-in / org switch timing.** The summary opened as soon as the Action Centre's own query returned, often before the new organisation's dashboard had loaded. `SignInActionSummaryInner` now also waits for the whole app to be quiet (`useIsFetching() + useIsMutating() === 0`, which covers the switch mutation and every refetch), then for 700 ms with nothing loading again, and still waits for the intro overlay. The shortest polling interval in the app is 20 s, so the wait always ends. Test: "waits until the new organisation's pages have finished loading".
- **Readiness meters removed from the top issues header** (the user's call: the ISO bars and percentages didn't make sense there). The `ReadinessMeters` component and the `acx-meter` CSS were deleted. Readiness is still shown where it means something: the per-issue "+x% ISO" hint and the impact after a fix.
