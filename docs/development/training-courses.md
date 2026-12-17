# Training Courses: build tracker

**Goal:** add course content, scored assessments, assignments and scores to the existing Training & competency module. Today a competency is a catalogue line with a renewal period and an evidence type. After this work, a competency can carry a versioned course (modules and a quiz scored on the server). People are assigned it, take it in the app or through their self-service link, and a pass writes a training record with the score. The matrix shows scores, and a new 7.2 check shows whether mandatory training was passed with a score.

**Source:** `docs/handover/iMS-OS-Training-Courses/` (moved out of the frontend `src/` on 2026-12-15) (spec `training/docs/TRAINING-COURSES.md`, rules `training/engine.js`, API sketch `training/server/routes.js`, library `training/library/standard-courses.js`, prototype `training/release/iMS-OS-Training-Courses-prototype.html`).

**Ground rules (from the user, 2026-12-15):**
1. **The prototype's UI is not copied.** Every screen is built from our own components: `PageHeader`, the hub tab bar, sheets, `EmptyState`, `ModuleComplianceStrip`, the outcome popup (`registerOutcomeAddon`, one popup per action), and the badges in `training-badges.tsx`. The prototype only shows *what* each screen does.
2. **No dummy or sample data ships.** The Northfield fixture, the captured matrix, the sample people, the demo "simulate" button and the prototype's seeded learner (C. Dyer) never reach the app, the database or a seed script. Every screen starts empty and gets a proper empty state. Test fixtures stay in test folders.
3. **The existing UI keeps working.** Every change is additive. A competency without a course behaves exactly as it does today. Changes to existing screens (matrix, courses tab, self-service page, session sheet) are kept as small as possible.

---

## 1. How the prototype maps onto our module

| Prototype | What we already have in v5 | What changes |
| --- | --- | --- |
| `training_competencies` (id, key, name, months, evidence, quiz) | Same collection and fields (`training-competency.model.ts`), plus `description`, `provider`, `custom` | Add `contentId` (the published course). Evidence becomes `Assessment` when a scored course is attached |
| `training_records` | Same, plus R2 verification (`verifiedById`, `enteredById`, `toVerify`, `acknowledged`) | Add `score`, `passMark`, `attemptId`, `contentVersion` |
| `training_settings` | Same, plus `siteLabel`, invite template, log | Add `defaultPassMark` (80), `defaultAttempts` (3), `missingDueDays` (30), `autoAssign` (on/off) |
| `training_self_tokens` collection | **Already different:** signed JWT self links (`lib/tokens.ts`, `selfTokenDays`) | Reuse our JWT links. No token collection |
| Feature flag `training.courses` | **No feature-flag system in v5** | No flag. The feature is additive and stays empty until someone publishes a course |
| `req.user.isAdmin \|\| can('training.manage')` | OpenFGA `training` resource: `read`, `create`, `delete` at org level | Managing courses and assignments = `create`. A learner sees **only their own** assignments, found through `training_people.userId` (see §3) |
| Cell status `in-date / due-soon / expired / missing` | `cell()` in `training-rules.ts`: `ok / soon / over / none / grace / na` | **Use our rules, not the engine's.** The engine ignores exemptions (`na`), the induction grace (`grace`), `extra` courses and Pre-start people |
| Bus events (`training.assigned`, …) | `ActivityNotifier`, `TrainingNotificationPort`, `TrainingEmailPort`, the daily chase schedule | Send events through our existing ports. "Needs support" notifies the person's manager and appears in the Action Centre |
| Session materials, `{{materials}}` (prototype Phase 5) | **Already built:** `materials[]` on sessions, shared materials listed in the invite (`lib/mail.ts`) | Nothing to do. Optional: link a course to a session (`assignment.sessionId`) |
| Policy quizzes (`quiz[]` on pol-hs, pol-infosec, pol-quality) | Same. `getSelfView` sends `competencies` **with the answer index `a`** to the browser, and `acknowledgePolicyAnswers` checks the answers | Close the leak in Phase 1 (strip `a` from public and learner payloads) |

### What the prototype adds (the features to build)

1. **Course content per competency:** modules (document, video, slides, link, toolbox talk, checklist) and an assessment (questions, pass mark, attempts, shuffle, time limit). Drafts, then publishing creates **version n+1**. Old records keep the version they were scored on.
2. **Scoring on the server:** the browser gets shuffled questions with no answers. A submitted attempt is scored on the server. Time limit with 1 minute of grace. Answers are revealed only after a pass or after the last attempt.
3. **Assignments:** manual (people picker), automatic (renewal / gap / new starter, mandatory items only) and from a session. Status: assigned → in-progress → passed | failed → needs-support | cancelled. "Give 1 more attempt" with a note.
4. **My training:** the learner's assignment cards, then a course player (launch screen, one module per screen, the check, the result). In the app and on the self-service link.
5. **Pass writes the record:** `Pass` with score, pass mark and content version, verified by "iMS OS (scored assessment)", no manual verification. Failing every attempt alerts the manager.
6. **Matrix scores:** Status / Scores switch, outline on assigned cells, average score per person and per course, "Failed attempts only" filter.
7. **Insights:** per course: attempts, first-time pass rate, average, and the most-missed questions with the most common wrong answer (current version only).
8. **7.2 check, "Mandatory assessments passed with a score":** for mandatory items with a scored course, the in-date record must carry a score at or above the pass mark. Gaps give a reason.
9. **Standard library:** 8 iMS-written courses. Adopting one locks the iMS modules and questions; the organisation adds its own section, and may raise the pass mark but not lower it.
10. **Later:** ALICE drafts questions from an uploaded document; PDF certificates.

### Problems in the prototype engine we must not carry over

- `requiredFor` ignores `extra` courses and exemptions, and `autoAssign` skips Pre-start people. **Use `requirements()` / `cell()` from `training-rules.ts`** so assignments match the matrix exactly (exempt = never assigned; grace = new-starter due date).
- `startAttempt` does not check for an attempt that is already open. A learner could open several papers. **Reuse the open attempt** (or expire it) instead of creating another.
- Submitting is not atomic. Two submits at the same time could both count. **Use a conditional update** (`status: 'open'` → `submitted`) and update the assignment with `$inc` and a guard.
- The time limit is only checked on submit. Keep that (it is enough), but the player should show the time left, and an abandoned attempt should expire through the daily job.
- The routes do `find().toArray()` across every collection on each request (`load`). We already have `loadModel`. **Do not call it from learner paths**: it runs `settings.getOrCreate`, and `listPeople` / `overview` / `matrix` run `syncOrgMembers` (see the alice-training tracker, "Reads that write").
- `editContent` on library content only guards edits, not removals. A draft that **omits** a locked module or question must also be refused.
- The prototype's "simulate" and seeded learner are demo-only and are not built.

---

## 2. Data model (Mongoose, every document has `organizationId`)

New models in `training/repositories/`, written the same way as the existing models:

```
training_content     { organizationId, cid, version, status: draft|published|superseded,
                       source: org|library, libraryKey, libraryVersion, title, basis,
                       modules: [{ id, type, title, body?, url?, fileId?, items?, minutes, locked, org }],
                       assessment: { passMark, attempts, shuffle, timeLimitMin,
                                     questions: [{ id, q, opts[], a, why, locked }] } | null,
                       publishedBy, publishedAt, updatedBy }
                     idx { organizationId, cid, status, version }; one draft per cid (partial unique)
training_assignments { organizationId, personId, cid, reason: role|renewal|new-starter|manual|session,
                       sessionId?, status, due, kind: course|evidence, contentVersion,
                       attemptsUsed, attemptsGranted, bestScore, lastScore, scores[], completedAt,
                       assignedBy, supportNote, cancelledBy? }
                     idx { organizationId, personId, status }, { organizationId, cid }
                     partial unique { organizationId, personId, cid } where status ∈ open  ← blocks duplicates
training_attempts    { organizationId, assignmentId, personId, cid, contentVersion, n, order[], optOrder{},
                       startedAt, expiresAt?, status: open|submitted|expired, submittedAt,
                       items[{ id, chosen, correct }], score, passed, late }
                     idx { organizationId, cid, contentVersion }, { organizationId, assignmentId, status }
training_records     + score, passMark, attemptId, contentVersion          (all optional: old records are unchanged)
training_competencies+ contentId
training_settings    + defaultPassMark, defaultAttempts, missingDueDays, autoAssign
```

Module files (a policy PDF, slides) go through `TrainingFilesPort` and are registered in Document Management like session files (`trainingContentLibraryKey(contentId, moduleId)` in `lib/library-key.ts`), so ALICE × Documents can read them.

The pure rules go in a new **`training/lib/course-rules.ts`** (a TypeScript port of `engine.js`, built on `training-rules.ts`), so the API, the hub and ALICE all use the same functions.

---

## 3. Access

- **Admin** (`training` `create`): courses, drafts, publishing, library, assignments, scores, insights, the 7.2 check.
- **Reader** (`training` `read`): sees course content (without answers), assignments, scores and insights, read-only.
- **Learner** (any signed-in org member): `GET /training/me` and the attempt routes resolve `training_people` by `userId = identity.subjectId` and act **only on that person**. This is a new identity check, not an OpenFGA one, because today `read` sees the whole matrix. A member with no linked person gets the empty state "You're not in the training matrix yet".
- **Self-service link** (`/public/self/:token`): the same learner routes, with the person taken from the JWT claims. It goes behind `publicTokenGuard` (the org-pause check), like today.
- Answers (`a`, `why`) never leave the server on learner or public routes. A test asserts this.

---

## 4. Phases

One phase per session. Each phase ends with typecheck, lint, unit tests and screenshots of every changed screen (UI quality bar). Mark progress here.

### Phase 1: content, versions and server scoring (backend first) — ✅ 2026-12-15 (see "Phase 1 as built")

**Backend**
- `lib/course-rules.ts`: `validateContent`, `publishContent`, `editContent` (locks, also refuses removals), `learnerView`, `startAttempt`, `paperFor`, `submitAttempt`, `feedbackFor`, `applyResult`. Shuffle uses `crypto.randomInt`.
- Models and repositories: `training_content`, `training_attempts`; new fields on records, competencies and settings (all optional with defaults, so nothing needs migrating).
- Service and routes (under `/api/v1/training`, static paths before `:id`):
  - `GET /competencies/:id/content` (admin: published + draft; others: learner view)
  - `PUT /competencies/:id/content` (save draft, returns validation errors)
  - `POST /competencies/:id/content/publish` (next version, sets `contentId`, evidence becomes `Assessment` when there is an assessment)
  - `POST /content/:id/modules/:moduleId/file` (upload through `TrainingFilesPort`, then filed in Document Management)
- Recording a pass: write through `deps.records.create` with `verifiedBy: "iMS OS (scored assessment)"`, `ref: attempt id`, `enteredById` = the learner. Add the history line and notify, the same as `createRecord`. `needsVerification` stays false because `verifiedBy` is set. `validateRecord` accepts it (the ref satisfies the certificate rule).
- **Security fix:** strip the answer index from `quiz` in `getSelfView` and every learner payload. Answers are checked on the server only (`acknowledgePolicyAnswers` already does this). Also check `public-my-training-page.tsx` (it reads `comp.quiz` for the questions only).

**Frontend**
- Courses tab: a "Content" column (No content / Draft / v3 · 6 questions · pass 80%). The existing course sheet is unchanged. A new **course editor sheet** (wide sheet, in our form style): modules list (add / reorder / remove; type picker; body, link, file upload, checklist items), assessment builder (question, options, choose the correct one, explanation), pass mark, attempts, shuffle, time limit, then **Save draft** / **Publish version n** with validation messages shown in the sheet. Publishing shows the module's outcome popup.
- Empty state on a course with no content: "Add a course" (no prefilled content).

**Tests:** `course-rules.test.ts` (port of the 24 engine tests, but with **our own fixtures built in the test**: no Northfield data), service tests for publish, versioning, lock refusals and the answer-leak assertion.

### Phase 2: assignments and My training — ✅ 2026-12-16 (see "Phase 2 as built")

**Backend**
- `training_assignments` model and repository (partial unique index for open items).
- `autoAssign` in `course-rules.ts`, built on `requirements()` and `cell()`: exempt items are never assigned; `grace` gives a new-starter due date; Pre-start people are included; renewal is due on expiry; a gap is due today + `missingDueDays`. `kind` = course | evidence.
- Routes: `GET/POST /assignments`, `POST /assignments/auto`, `PATCH /assignments/:id` (due date, cancel, grant an attempt with a note); learner `GET /me`, `POST /attempts`, `POST /attempts/:id/submit`; the same under `/public/self/:token/...`.
- Publishing switches open `evidence` assignments for that course to `course`.
- Nightly: add an auto-assign step and attempt expiry to the existing daily chase (`training-chase.service.ts`), **only when `settings.autoAssign` is on (off by default)**. The "Run auto-assign now" button works either way.
- Notifications: an assignment notifies the person (in-app if they have an account, otherwise it goes into the existing reminder email with their self link). Needs support notifies the person's manager (`person.manager`) and the training admins.
- Action Centre: a new issue type, "N people need support on a course", with the guided fix "Give another attempt". The issue appears only when such an assignment exists.

**Frontend**
- New hub tab **Assignments** (`TRAINING_HUB_VIEWS` + label). Status filter chips with counts, table (person, course, reason, due, status, attempts, last score), **Assign a course** sheet (course + people picker + due date), **Run auto-assign now** (confirm, then an outcome popup with counts by reason), row actions: change due date, cancel, give 1 more attempt (note required).
- **My training**: a new signed-in route (for example `/training/my`, also linked from the hub header for anyone linked to a person) plus a "Courses" section on `public-my-training-page.tsx`. Assignment cards, then the course player built from our components: launch screen (modules and time), one module per screen with progress, then the check (one question at a time or a list, using our radio components), then the result (score against the pass mark, attempts left, what was missed without the answers until the reveal rule allows them, "Training record updated" on a pass). Motion follows the existing `celebrate` helpers and respects `prefers-reduced-motion`. No confetti unless `useMilestone` already does it.
- Session sheet: optional "Assign the course to attendees" when the course has content (`reason: session`).

**Tests:** auto-assign against our matrix rules (exempt, grace, extra, Pre-start, renewal, duplicates); attempt flow (shuffle and mapping, no answers in the paper, late = 0, attempts exhausted → needs-support, grant); concurrency (double submit counts once); learner isolation (person A cannot open or submit B's attempt).

### Phase 3: matrix scores, insights and the 7.2 check — ✅ 2026-12-16 (see "Phase 3 as built")

**Backend**
- `GET /scores` (score matrix: per cell score and assignment, average per person and per course, failed count), `GET /insights/:cid` (current version only), `GET /checks/assessments` (the 7.2 check with gaps and reasons).
- Readiness: add the check **"Mandatory assessments passed with a score"** as `id: "assessments"`, shown only when at least one mandatory course has a published assessment (otherwise not shown, so orgs without courses see no change). Note: ALICE × Training quotes "N/10 checks"; update its wording to use the live count.
- Live Compliance clause 7.2 (`clause-rules.ts`, `competence`): add assessment gaps as a risk detail after the expired and expiring checks, without changing the existing order of statuses.
- Relyable: **decision needed** (see §5). The default plan is no change to the rating in this phase.

**Frontend**
- Matrix panel: a **Status / Scores** switch (status stays the default), the score shown in cells that have one, a dashed outline on cells with an open assignment, an "Avg score" column, a course-average footer, and a "Failed attempts only" filter. The status view looks exactly as it does today.
- New hub tab **Insights**: pick a course, then the stat tiles (attempts, first-time pass rate, average) and the most-missed questions with the common wrong answer, followed by the 7.2 check with its gap list (each gap links to the person or the assignment). Empty state when no course has attempts yet.
- Overview: the new readiness line appears automatically through the existing readiness list.

**Tests:** score matrix, insights (version filtering), the check's reasons (not done / expired / no score / below pass mark), and that readiness is unchanged for orgs without content.

### Phase 4: standard library — ✅ 2026-12-16 built; content not yet offered (see "Phase 4 as built")

- `training/lib/standard-courses.ts` (or a `training_library` collection managed by iMS), versioned (`LIBRARY_VERSION`).
- `GET /library` (summary, `adopted` flag), `POST /library/:key/adopt` (attaches to the competency with the matching `key`, otherwise creates it; 409 if it already has content).
- Courses tab: a "Standard library" sheet (cards: title, basis, minutes, questions, pass mark, Adopt / Adopted), then an adopt sheet (your own section, pass mark ≥ standard), then publishing. In the editor, locked items show a lock and cannot be edited or removed.
- Library updates: when iMS publishes library v2, adopters see "Update available" and choose when to move (a new version keeps the org section).

### Phase 5: ALICE and certificates — ✅ 2026-12-16 (see "Phase 5 as built")

- ALICE drafts questions from a document (`POST /content/:id/draft-questions`): uses ALICE × Documents reading; the result is a **draft only**, shown in the editor for a person to review. Ties into ALICE × Training (new draft kind "course content").
- ALICE × Training read tools: assignments, scores, insights, the 7.2 check (worded as the hub shows them).
- PDF certificate on a pass (filed as `training:record:<id>`).

---

## 5. Decisions (user, 2026-12-15: "go with the recommendations")

1. **Standard library content.** The 8 courses are real iMS-written training content (questions, explanations, links to ICO/HSE/GOV.UK), not sample data, but the spec says a competent person must review them before release. Options: (a) build Phase 4 and ship the content once it has been reviewed (**recommended**); (b) ship without a library; organisations write their own courses; (c) ship it now marked "draft, for review".
2. **Auto-assign by default.** Nightly auto-assign creates records for every gap. Recommended: **off by default**, a switch in Settings, plus the manual "Run auto-assign now".
3. **Relyable rating.** Should the 7.2 assessment check count towards the Relyable rating (it would lower scores for organisations that adopt courses before people take them)? Recommended: **readiness and clause detail only** at first; rating input later.
4. **In-app learner access.** Recommended: any signed-in member linked to a person sees only their own assignments, without needing the `training` read permission.
5. **The handover folder.** `src/assets/iMS-OS-Training-Courses/` contains captured people and records (`samples/northfield.json`) and a 2-minute MP4 inside the frontend source tree. Recommended: move it to `docs/handover/` (or out of the repo) before release so it can never be bundled.

**Settled:** (1) library content ships only after a competent person reviews it; (2) nightly auto-assign is a Settings switch, **off by default**; (3) the 7.2 assessment check goes into readiness and clause detail only, **not the Relyable rating**; (4) a signed-in member linked to a person sees only their own assignments, without `training` read; (5) the handover folder is moved to `docs/handover/` (done).

## 6. Phase 1 as built (2026-12-15, uncommitted)

**Backend** (`ims-systems-v5-backend/src/modules/training/`)
- `lib/course-rules.ts`: `normalizeDraft` (server-made ids; `locked` and `org` come only from the published version; on library content a locked module or question can't be changed **or removed**, and the pass mark can't go down), `validateContent` (messages for the editor), `nextVersion`, `learnerView`, `courseSummaries`, plus the attempt rules for Phase 2: `startAttempt` (crypto shuffle, or a seeded one in tests), `paperFor`, `submitAttempt` (a late paper scores 0, with 1 minute of grace), `feedbackFor` (reveals answers only after a pass or the last attempt), `applyResult`.
- `repositories/training-content.{model,repository}.ts`: the `training_content` collection. Partial unique indexes allow one draft per course and one document per published version. A conflicting publish returns 409.
- `services/training-course.service.ts` + `controllers/training-course.controller.ts`, mounted in `routes/training.routes.ts`:
  - `GET /training/courses` (summary per course)
  - `GET /training/competencies/:id/content` (managers get the full content, draft, problems and versions; readers get the learner view)
  - `PUT /training/competencies/:id/content` (save the draft; returns `errors`)
  - `DELETE /training/competencies/:id/content/draft`
  - `POST /training/competencies/:id/content/publish` (next version; deletes the draft; sets `competency.contentId`; adds a log line; files module documents in DM under "Course content", keyed `training:course:<cid>:<file hash>`)
- Records gain optional `score`, `passMark`, `attemptId`, `contentVersion`; competencies gain `contentId`. Nothing needs migrating.
- **Security fix:** `getSelfView` (the public self-service page) no longer sends the policy quiz answer index, either in `competencies[].quiz` or in `cells[].req.comp.quiz`. The server still checks the answers.
- `requireOrgIdentity` and `actorName` are now exported from `training.service.ts`, so the course service can reuse them.

**Frontend** (`ims-systems-v5-frontend/src/modules/training/`)
- Courses tab: a **Content** column (`v2 · 3 modules · 2 questions, pass 80%`, plus a Draft badge).
- Course sheet (view): a **Course content** section with Add, Edit or View content. The panel closes the course sheet before it opens the editor, so only one sheet is open at a time.
- `training-course-content-sheet.tsx`: the editor (course title and basis; modules as divided rows with type, title, minutes, reorder and remove, text, link, checklist items, and "Attach a file"; the assessment toggle, pass mark, attempts, time limit, shuffle; questions as divided rows where you choose the correct option and add an explanation). "Before you can publish" lists the server's problems. Footer: **Publish version n** (primary), Save draft, Discard draft. Closing with unsaved changes asks first. People without manage rights get a read-only outline with no questions.
- `course-module-editor.tsx`, `course-question-editor.tsx`, `lib/course-editor.ts`. New items start empty: no prefilled content.
- Registry `training.course.publish`: a confirm first, then the outcome popup (version, modules, minutes, assessment, previous version kept).
- `TrainingQuizQuestion.a` is now optional (public pages no longer receive it).

**Tests:** backend `tests/training-course-rules.test.ts` (19) and `tests/training-courses.http.test.ts` (7, including the answer-leak test). The existing training and ALICE × Training tests still pass (130 in total). Frontend typecheck and lint are clean for these files. The frontend training tests pass (30). When the full frontend suite runs under load, unrelated files fail on timeouts; the same files pass when run alone. Screenshots were checked on a temporary preview page, which was then deleted.

**Changes from the plan:**
- **The competency's evidence type is not changed on publish** (the prototype set it to "Assessment"). Changing it automatically would alter existing readiness checks, such as "certificates retained". The 7.2 check in Phase 3 reads the course content instead.
- The settings fields (`defaultPassMark`, `defaultAttempts`, `missingDueDays`, `autoAssign`) move to **Phase 2**. Phase 1 uses fixed defaults of 80% and 3 attempts.
- The `training_attempts` model and the attempt routes move to Phase 2, alongside assignments. Their pure rules and tests are already in place.
- Module files open through the existing signed view URL, which works for admins. The learner file-view route comes with My training in Phase 2.

**Working alongside:** ALICE × Training Phase 2 was being built at the same time in the same files (`training-course-sheet.tsx`, `training-competencies-panel.tsx`). The edits above were applied on top of that work without touching it.

## 6b. Phase 2 as built (2026-12-16, uncommitted)

**Backend** (`ims-systems-v5-backend/src/modules/training/`)
- Settings: `autoAssign` (default **off**) and `missingDueDays` (default 30, 1–365). `defaultPassMark`/`defaultAttempts` were **not** added: the pass mark and attempts live on each course's assessment.
- `training_assignments`: status assigned / in-progress / failed / passed / needs-support / cancelled; reason role / renewal / new-starter / manual / session; kind course (published content) or evidence (certificate or session). A partial unique index allows only **one open assignment per person and course**.
- `training_attempts`: one open attempt per assignment (partial unique index). The question and option order is fixed when the attempt starts, and the paper never holds answers. A paper past its time limit (+1 min grace) scores 0.
- **Index fix:** the repositories await `Model.init()` before their first write (assignments, attempts, content). Without it the partial indexes were not built yet, and duplicates got through. `createMany` also checks first and skips duplicate-key errors.
- `lib/course-rules.ts` `autoAssignments`, from the matrix rules (`training-rules.ts`):
  - renewal (soon or over): due on the expiry date, or today if it has passed;
  - new starter in grace: due on start + inductionDays;
  - otherwise role: due on today + missingDueDays.
- **Reconcile:** before listing or auto-assigning, an open assignment closes when an in-date record dated on or after the assignment was created exists (a session, certificate or verified upload completed it).
- Scoring: a pass writes the record (`provider "iMS OS e-learning"`, `ref "Assessment N%"`, `verifiedBy "iMS OS (scored assessment)"`, score, passMark, attemptId, contentVersion) and the person's history. The last failed attempt sets needs-support and notifies the person's manager (matched by name to an org member), falling back to admins.
- **A course with no assessment:** the learner confirms they have worked through it, which writes a self-attested record (`acknowledged: true`).
- Publishing a course switches open "evidence" assignments for it to "course".
- Routes (admin): `GET/POST /training/assignments`, `POST /training/assignments/auto`, `PATCH /training/assignments/:id` (cancel / due / grantAttempt with a required note).
- Routes (learner, own assignments only, found by `people.findByUserId`):
  - `GET /training/me/courses`
  - `POST /training/me/attempts`
  - `POST /training/me/attempts/:id/submit`
  - `POST /training/me/assignments/:id/complete`
  - `GET /training/me/assignments/:id/modules/:moduleId/file`
  - the same five under `/training/public/self/:token/...` for the self-service link.
- Nightly: the chase job runs `runDailyAutoAssign` per org, and only when `autoAssign` is on.
- Brief / Action Centre: the `training-support` item ("N people need support on a course", med) links to `/training?view=assignments&status=needs-support`. It feeds readiness only, not Relyable.

**Frontend** (`ims-systems-v5-frontend/src/modules/training/`)
- Settings › **Course assignments**: days to complete, and the auto-assign checkbox (off).
- Hub tab **Assignments** (`training-assignments-panel.tsx`):
  - filter To do / Needs support / Passed / Cancelled / All, with counts; `?status=` comes from the brief;
  - columns: person + reason, course + kind, due (overdue in red), status + support note, result (score · attempts);
  - row menu: Give another attempt… (note required), Change due date…, Cancel;
  - row click opens the person.
- **Assign course** sheet (`training-assign-course-sheet.tsx`): course, optional due date (default shown), a people picker. People who already have the course open are greyed as "Already assigned".
- **Run auto-assign** with a confirm, then an outcome popup listing assignments by reason. Registry entries: `training.assign`, `.auto`, `.cancel`, `.attempt`, `.due`.
- **My training** at `/training/my` (`my-training-page.tsx`). The hub header shows a "My training" button when the signed-in user is linked to a person (the notification links point there too).
- Public self-service page: a **Courses** section, shown only when the person has assignments. It uses the same list and player, through the token.
- `course-player.tsx`, all our own components:
  - launch screen (facts, support note, "Try the assessment again" after a fail);
  - one module per screen, with the file opening through the learner file route, links, and checklists that must be ticked;
  - the assessment, with a countdown and auto-submit at 0;
  - the result: score against the pass mark, and wrong answers revealed only once passed or out of attempts;
  - the progress bar animates only under `motion-safe`.

**Tests:**
- Backend:
  - `training-auto-assign.test.ts` (8) and `training-assignments.http.test.ts` (11);
  - all training, ALICE × Training and live-compliance tests pass;
  - 7 failures elsewhere in the full suite (tasks, organisation, contact, preflight, register-interest) are in files with no uncommitted changes; the `live-compliance.http` failure passes when run alone.
- Frontend:
  - `tests/training-course-player.test.tsx` (5); the training, registry and outcome tests pass (83);
  - `tsc -p tsconfig.app.json` is clean apart from the two known unrelated test files.
  - **Note:** `tsc -p .` checks nothing (references only), so use `tsconfig.app.json` or `npm run typecheck`.
- Screenshots were checked through a temporary preview page, which was then deleted.

**Not done (optional):** assign the course to session attendees from the session sheet. The backend accepts `sessionId` and the sheet takes `initialCid`/`initialPersonIds`/`sessionId`; wiring it means sheet-on-sheet, so it was left out.

## 6c. Phase 3 as built (2026-12-16, uncommitted)

**Backend**
- `TrainingModel.assessed?` (`{cid, passMark, version}[]`) lists the courses whose newest published version has a scored assessment. It is filled by `loadAssessedCourses(org)` (`training-content.repository.ts`, one query) in:
  - the training service's `loadModel` (optional dep `assessedCourses`, wired in the routes);
  - the Live Compliance collector;
  - ALICE's `loadTrainingReadOnly`.
  
  Loaders that leave it out (Relyable, Tender) behave as before.
- `assessmentCheck(M)` in `training-rules.ts` counts mandatory, non-exempt courses with a scored assessment for active people, skipping new starters still in grace. The in-date record must carry `score >= (record.passMark ?? course passMark)`.
  - Gap reasons: not-done / expired / no-score / below-pass-mark.
  - Status: pass ≥ 95%, partial ≥ 70%, otherwise fail.
- **Readiness:** an 11th line `assessments` ("Mandatory assessments passed with a score", basis "n of m passed · ISO 9001 7.2 c)"). It appears **only when the check applies** (need > 0), so the list is unchanged for organisations without courses. The auditor pack and the overview pick it up through `readiness()`.
- `course-rules.ts`:
  - `scoreMatrix(M, assignments)`: the same cells as the matrix, with the score of the latest valid record, any open or needs-support assignment, and average/scored/failed per person and per course;
  - `courseInsights(attempts, content)`: current version only; attempts, first attempts, first-time pass rate, average, passed, and the 10 most-missed questions with the most common wrong option.
- Routes (training `read`): `GET /training/scores`, `GET /training/insights/:id`, `GET /training/checks/assessments`.
- **Live Compliance 7.2 (competence):** the snapshot gains `training.assessments` ({need, met, value, unscored, examples}).
  - The rule adds a **risk**, *after* expired / expiring / roles / missing, when in-date records have no score or are below the pass mark **and** the check is under 95%.
  - Detail: "3 of 4 mandatory assessments passed with a score (Name: Course, no score on record)".
- **Relyable is unchanged** (decision 3). Its collectors don't read readiness or clause statuses.
- ALICE × Training: `training_readiness` lists who is behind the new check. The wording "N/10" became "N/M (10, or 11 once a mandatory course has a scored assessment)" in the text note and the tool description. These were targeted edits; the ALICE session's other work was not touched.

**Frontend**
- Matrix:
  - a **Status / Scores** switch, shown only once a cell has a score or an assigned course; Status stays the default and looks exactly as before;
  - Scores view: the score tile (green at or above the pass mark, amber below), status faded where there is no score, a dashed ring on cells with an open assignment, an **Avg score** column, a **Course average** footer, and a **Failed attempts only** filter;
  - the cell dialog shows "scored N% (pass mark M%)".
- New hub tab **Insights** (`training-insights-panel.tsx`):
  - a course picker (published courses with questions), four stats in one divided strip, and the most-missed questions with the common wrong answer;
  - then the **ISO 7.2** check: badge, n of m, and a gap table with the reason (rows open the person);
  - empty states when there are no scored courses or the check doesn't apply.
- The record type gains the optional `score`, `passMark`, `attemptId` and `contentVersion`.

**Tests:**
- Backend:
  - `tests/training-scores.test.ts` (8): reasons, exclusions, readiness unchanged without courses, score matrix, insights version filter, snapshot;
  - a 7.2 clause test in `live-compliance.rules.test.ts`;
  - a Phase 3 HTTP test in `training-assignments.http.test.ts` (scores, insights, check, readiness line, 404);
  - training + ALICE × Training + Live Compliance + Relyable + Tender: 555 pass.
- Frontend:
  - `tests/training-insights-panel.test.tsx` (2); the training, registry and outcome tests pass (85).
- Screenshots of the matrix (status and scores) and Insights were checked on a temporary preview page, which was then deleted.

## 6d. Phase 4 as built (2026-12-16, uncommitted)

**The review gate (decision 1).**
- The 8 courses live in `training/lib/standard-courses.ts`, a typed port of `docs/handover/.../library/standard-courses.js`, with `LIBRARY_VERSION = "2026.12"`.
- Each course has a `review` field (`{reviewedBy, role, reviewedOn, notes?}`), and **all 8 are `review: null`**.
- `availableCourses()` returns only the reviewed courses, so **on live the library is empty and the Courses tab shows no "Standard library" button** until someone fills in `review`.
- `TRAINING_LIBRARY_PREVIEW=true` (env, default false, **ignored when `NODE_ENV=production`**) shows the unreviewed courses on staging for checking, under a "Preview: not yet reviewed" banner.
- **For the reviewer:** `npx tsx scripts/export-training-library.ts > review.md` (backend) prints every module, question, correct answer and explanation, with any validation problems and a sign-off block. Once a course is signed off, fill in its `review` in `standard-courses.ts`.

**Content changes from the handover.**
- std-hs "Near misses matter" went from video to toolbox talk: it had no video URL.
- **Flag for the reviewer:** the std-mh "Practical observation" checklist is ticked by the learner. A practical should be observed by a competent person. The course's `practical` note is shown in the adopt sheet, but nothing enforces the observation.

**Backend**
- `course-rules.ts`:
  - `libraryContent(course, {passMark?, orgSection?, keep?})` builds the content with source "library", libraryKey and libraryVersion;
  - iMS modules are locked unless `orgEditable` (the policy document stays open, and a file the organisation attached is kept on update);
  - the organisation's section is marked `org: true`, unlocked, and placed after the iMS content;
  - iMS questions are locked;
  - pass mark = max(standard, asked);
  - on update, `keep` carries over the organisation's section, its own questions, the pass mark and the attempt settings.
- `librarySummaries()` gives each course a status: available, adopted, update-available or has-own-content.
- Course service:
  - `publishBody()` is shared with `publish`;
  - `listLibrary`;
  - `adoptLibrary`:
    - target: the `cid` given, else the matching key, else a new course (evidence "Assessment"); `newCourse: true` forces a new one;
    - 409 if the course is already adopted, or if the target has content or a draft;
    - 400 if the pass mark is lower than the standard;
  - `updateLibrary`: 404 if not adopted, 400 if already current, 409 if a draft exists.
- Routes: `GET /library`, `POST /library/:key/adopt`, `POST /library/:key/update` (read / create permission).
- Adopting publishes at once, so the locks hold from version 1: `normalizeDraft` enforces them against the published version.

**Frontend**
- Courses tab: a **Standard library** button, shown only when the library has courses, opens `training-library-sheet.tsx`:
  - divided rows: title, status badge (Adopted / Update available / Own content), meta line (standard, minutes, modules, questions, pass mark, renewal), where it attaches, and the reviewer line;
  - actions: Adopt / Update to vN / Open.
- Adopt view, in the same sheet:
  - course summary and practical note;
  - "Where it goes": the matching course, any course without content, or a new course;
  - pass mark (min = standard);
  - "Your own section" with the existing module editor.
- Registry actions `training.library.adopt` and `training.library.update`: one confirm, then one outcome popup.
- The Phase 1 editor already shows lock icons and the library note.

**Tests:**
- Backend:
  - `tests/training-library.test.ts` (7): every real course validates; every `matches` key is in the default catalogue; the gate; locks and the org section; pass-mark max; normalizeDraft refuses edits to locked items; update keeps the org's parts; summaries;
  - `tests/training-library.http.test.ts` (6): preview list; adopt onto the match; low pass mark is 400; 409 twice or onto own content; `newCourse`; a new course is created; update 404/400; bad key 400; a normal server offers nothing;
  - training + ALICE × Training + Live Compliance + Relyable + Tender: 568 pass.
- Frontend:
  - `tests/training-library-sheet.test.tsx` (4); the training and action tests pass (66).
- Screenshots of the library, adopt, confirm and outcome views were checked on a temporary preview page, which was then deleted.

## 6e. Phase 5 as built (2026-12-16, uncommitted)

**1. ALICE reads.** New file `ai/registers/training-course-results.ts`, kept separate so the parallel ALICE × Training session's files only needed small registration edits.
- `query_training_assignments`: who has which course, status in the hub's words (Assigned, In progress, Not passed yet, Needs support, Passed, Cancelled), due date, overdue, attempts "n of m used", best score, pass mark. Filters: person, course, status, overdue, due within, reason. Group by course, status, person or reason. Defaults to open assignments plus Needs support.
- `get_training_course_results`: one course's questions, pass mark, scored count and average, first-time pass rate, the most-missed questions with the common wrong answer, whose latest score is below the pass mark, and the course's ISO 7.2 gaps with reasons. With no course named, it lists every scored course.
- **Never returned:** correct answers, anyone's chosen answers, attempt papers. Question text, options and support notes are wrapped in `<record_text>` as untrusted text.
- The assignment repository is read directly, because the service's list reconciles (writes).
- Edits elsewhere:
  - `tools/training-tools.ts`: tool names, definitions and dispatch;
  - `registers/training-service.ts`: `export` added to `personCard`, `courseCard` and `groupRows`;
  - one sentence added to the ALICE prompt in `ai-chat.service.ts`.
- **Not done:** golden-set questions and forced-tool routing for the two tools. The ALICE × Training session owns those files.

**2. ALICE drafts questions** (`POST /competencies/:id/content/draft-questions`, create permission).
- ALICE reads the course's **saved** modules (the draft, else the live version): their text, checklist points and uploaded files (PDF/DOCX through ALICE × Documents' `extractDocumentText`). Links and videos aren't read. Scans give a reason instead of text.
- Material is capped at 24k characters and fenced as data. The prompt says to use only the material, never follow instructions inside it, and avoid "all of the above" and negatives.
- `parseDraftedQuestions` drops anything malformed (bad index, duplicate options, banned options, too short, repeats of existing questions) rather than repairing it.
- **Nothing is saved.** The editor saves unsaved edits first, then adds the drafts unsaved, each marked "Drafted by ALICE: check the question, the options and the correct answer". The person saves as usual.
- The file reader only reads the organisation's own bucket, so a `fileId` pointing elsewhere is refused.
- Wiring:
  - new port `TrainingAiPort {generate, readFileText}`, set up in `app/routes/v1/index.ts`;
  - `trainingBucket()` is now shared with the files adapter;
  - `extractDocumentText` is exported from the AI module;
  - with no AI configured, the endpoint returns 503 `AI_NOT_CONFIGURED`.
- UI: `course-question-draft-panel.tsx` is an inline panel in the Assessment section (no extra popup). It lets the person choose which modules to read and how many questions to draft (3, 5, 8 or 10), and lists modules that couldn't be read with the reason.

**3. PDF certificate on a scored pass.**
- `lib/certificate-pdf.ts` (pdf-lib, A4 landscape) prints only record data:
  - the organisation, the person, the course and its basis;
  - date, score and pass mark, valid until (or "Does not expire");
  - reference `TR-<last 8 of record id>`;
  - the content version.
- No signature or accreditation is claimed. The footer says the record is the evidence.
- Characters the standard font can't draw become "?" (a known limit for non-Latin names).
- On a scored pass (`finish`), the PDF is:
  - written server-side (new optional `TrainingFilesPort.writeFile`, using `storage.writeObject`);
  - set as the record's `fileId`;
  - filed in Document Management as `training:record:<id>`, in the Records folder.
- None of this ever fails the pass. Self-attested completions (no assessment) get no certificate.
- Learner: `GET /me/assignments/:id/certificate` and `GET /public/self/:token/assignments/:id/certificate`. Both check the learner owns it, and return 404 if there's no scored pass or file.
- UI:
  - "Certificate" on the passed result screen;
  - "Certificate" on completed rows with a score in My training and on the self-service page;
  - admins see it as the record's evidence file, as before.

**Tests**
- Backend:
  - `alice-training-courses.test.ts` (6): defaults, filters, groups, fencing, no answers leaked, permission, nothing written;
  - `training-question-draft.test.ts` (10): parsing, fencing, budget; service with real Mongo and a fake model: save first, files and skips, chosen modules, permission, no AI, unusable reply, nothing saved;
  - `training-certificate.http.test.ts` (3): render; no certificate before a pass or after a fail; pass stores a PDF as the record's file; learner gets a URL and a readable name. This file adds `writeObject` to the memory storage for its own tests only.
  - Training + ALICE + Live Compliance + Relyable + Tender: everything passes. In the full parallel run, `alice-documents.leak` and `alice-training.agent` timed out in setup under load; both pass on their own (50 tests).
- Frontend:
  - `training-phase5.test.tsx` (4);
  - the training, action and ALICE training tests pass (88).
- Screenshots (editor panel, drafted questions, My training) were checked on a temporary preview page, then deleted. The certificate PDF was rendered with pdftoppm and checked.

## 7. Progress log

- 2026-12-15: Discovery and plan. Decisions settled. Handover moved to `docs/handover/`. **Phase 1 built** (above). Next: Phase 2, assignments and My training.
- 2026-12-16: **Phase 2 built** (above). Next: Phase 3, matrix scores, insights and the 7.2 check.
- 2026-12-16: **Phase 3 built** (above). Next: Phase 4, the standard library (content ships only after competent-person review).
- 2026-12-16: **Phase 4 built** (above). The library stays hidden on live until a competent person reviews each course and fills in `review`. Next: Phase 5 (ALICE draft questions, read tools, PDF certificate), when asked.
- 2026-12-16: **Phase 5 built** (above): ALICE reads for assignments and results, ALICE drafts questions (draft only), PDF certificate on a scored pass. All planned phases are built. Open: library review sign-off, a live ALICE run (ask first). ALICE golden questions, routing and rules for the two tools were added 2026-12-16 (alice-training.md, row 5b).
