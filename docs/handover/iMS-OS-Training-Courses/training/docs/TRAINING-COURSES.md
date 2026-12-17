# iMS OS Training Courses — developer specification

Adds course content, scored assessments, assignments and scores to the existing Training & competency module.
Built and tested against the live Northfield Engineering training data (captured read-only from app.ims-os.com on 15 Dec 2026).

## 1. What exists today (live system, checked 15 Dec 2026)

| Area | Today | Gap |
| --- | --- | --- |
| Courses tab | Catalogue of 23 competencies: name, renewal months, evidence type, basis | No materials, no versions |
| Quizzes | `quiz[]` only on the 3 policy items (pol-hs, pol-infosec, pol-quality) | Not scored, no pass mark, answers sent to browser |
| Records | `{personId, cid, date, result, provider, verifiedBy …}` | No score field |
| Matrix | In date / due soon / expired / missing, compliance % per person | No scores, no assignments |
| Sessions | Invite has a `{{materials}}` placeholder | Session form has no materials field |
| ISO 7.2 check | Competence based on records being in date | Nothing proves understanding |

## 2. Data model (MongoDB, every document carries `organizationId`)

```
training_content       { id, cid, version, status: draft|published|superseded-draft, source: library|org,
                         libraryKey, libraryVersion, title, basis,
                         modules: [{ id, type: document|video|slides|link|toolbox-talk|checklist, title, body?, url?, items?, minutes, locked, org }],
                         assessment: { passMark, attempts, shuffle, timeLimitMin, questions: [{ id, q, opts[], a, why, locked }] },
                         publishedBy, publishedAt }
training_assignments   { id, personId, cid, reason: role|renewal|new-starter|manual|session, sessionId?, status, due,
                         kind: course|evidence, contentVersion, attemptsUsed, bestScore, lastScore, scores[], completedAt, assignedBy, supportNote }
training_attempts      { id, assignmentId, personId, cid, contentVersion, n, order[], optOrder{}, startedAt,
                         status: open|submitted, submittedAt, items[{id, chosen, correct}], score, passed, late }
training_records       + score, passMark, attemptId, contentVersion, certificateFileId, checklist
training_settings      + defaultPassMark (80), defaultAttempts (3), missingDueDays (30), quizUnlock
training_competencies  + contentId; evidence becomes "Assessment" once a scored course is attached
training_self_tokens   { token, organizationId, personId, expires }   (existing self-service link, selfTokenDays 90)
```

Indexes: `training_content {organizationId, cid, status, version}`, `training_assignments {organizationId, personId, status}` and `{organizationId, cid}`, `training_attempts {organizationId, cid, contentVersion}`.

Status rules: open = assigned | in-progress | failed. Closed = passed | needs-support | cancelled.
`OPEN` items block a duplicate assignment for the same person and course.

## 3. Rules the engine enforces (`training/engine.js`)

- **Cell status** matches the live matrix exactly: expiry = record date + months (month-end safe), due soon within `leadDays` (60), due soon still counts as in date. Desirable items show but never count. Test TC1 checks all 195 live cells; TC2 checks the live percentages (A. Novak 100%, C. Dyer 22%, D. Brooks 93%, E. Wood 8%).
- **Auto-assign** (nightly, and the "Run auto-assign now" button): mandatory items only. Renewal → due on expiry. Gap → today + `missingDueDays`. New starter (started within `inductionDays`) → start + 14 days. `kind` is `course` when published content exists, otherwise `evidence` (upload a certificate or book a session). On publish, open evidence assignments for that course switch to `course`.
- **Library adoption** locks iMS modules and questions (policy documents stay editable so each organisation attaches its own policy). Organisations add their own modules and questions; the pass mark can go up, never down.
- **Versions**: publishing creates version n+1. Attempts and records keep `contentVersion`, so an old score still means what it meant. Insights only use attempts on the current version.
- **Attempts are scored on the server.** The paper sent to the browser has shuffled questions and options and never contains `a` or `why` (`learnerView`, `paperFor`). `timeLimitMin` is enforced on submit (1 minute grace, late = 0).
- **Pass** → assignment `passed` + training record with `score`, `passMark`, `contentVersion`, `verifiedBy: "iMS OS (scored assessment)"`, no manual verification needed.
- **Fail** → `failed` while attempts remain; correct answers are not revealed. Out of attempts → `needs-support`, event `training.needs-support` to the manager, answers and explanations revealed. Admin can grant another attempt with a note (`PATCH /training/assignments/:id {grantAttempts:1, note}`).
- **7.2 live check** "Mandatory assessments passed with a score": for every mandatory item whose course has a scored assessment, the in-date record must carry a score ≥ pass mark. ≥95% pass, ≥70% partial. Gaps carry a reason: not done, expired, no score on record, below pass mark. Today it is 0 of 36 for GDPR + information security, because every live record is attendance or acknowledgement only.

## 4. API (mounted under `/api/v1`, feature flag `training.courses`)

| Method | Path | Who | Does |
| --- | --- | --- | --- |
| GET | /training/library | any | 8 standard courses, summary only, `adopted` flag |
| POST | /training/library/:key/adopt | admin | `{orgSection[], passMark?, cid?}` attaches to the matching live column (by key) or creates one; 409 if content exists |
| GET | /training/competencies/:id/content | any | admin: full content + draft; learner: no answers |
| PUT | /training/competencies/:id/content | admin | save draft; locked edits on library content → 400 |
| POST | /training/competencies/:id/content/publish | admin | validates, publishes next version |
| GET | /training/assignments | admin | filter by `status`, `cid` |
| POST | /training/assignments | admin | `{personIds[], cid, due?, sessionId?}` skips people who already have it open |
| POST | /training/assignments/auto | admin | runs auto-assign, returns counts by reason |
| PATCH | /training/assignments/:id | admin | due date, cancel, grant attempts |
| GET | /training/me | learner | my assignments with learner-safe content |
| POST | /training/attempts | learner | `{assignmentId}` → `{attemptId, n, of, passMark, paper}` |
| POST | /training/attempts/:id/submit | learner | `{answers: {questionId: shownIndex}}` → score, pass, review |
| GET | /training/scores | admin | matrix with scores, averages per person and per course, failed counts |
| GET | /training/insights/:competencyId | admin | attempts, first-time pass rate, average, most-missed questions with the common wrong answer |
| GET | /training/checks/7.2 | admin | the live check above |
| * | /training/self/:token/… | link | resolves the person from the self-service token, then the learner routes |

Events on the bus: `training.content.published`, `training.assigned`, `training.record.created`, `training.needs-support`. Wire `needs-support` to the person's manager (people.manager) and to the Action Centre; `record.created` refreshes the matrix and the Relyable rating input for 7.2.

## 5. UI (see the prototype)

- **Courses tab**: new Content and Assessment columns, "Standard library (8)" drawer, "Create your own course", editor with locked iMS items (🔒), "Add your own section", quiz builder (tick the correct answer), pass mark and attempts, Publish version n.
- **Assignments tab** (new): status filter chips with counts, Run auto-assign now, Assign a course (people picker), Give 1 more attempt on needs-support rows.
- **My training** (new, also the self-service link page): cards for each assignment; a course opens with a launch screen (what's ahead, modules, a loading bar, Begin), then one module per screen, then the check with questions staggering in. Result: the ring fills to the score with a count-up; a pass gets a drawn tick, confetti and "Training record updated"; a fail gets a red ring, a drawn cross, a gentle shake, what was missed and Try again. All motion is CSS and switches off under `prefers-reduced-motion`.
- **Matrix**: Status | Scores switch, dashed outline on assigned cells, average score column, course average footer, "Failed attempts only" filter.
- **Insights tab** (new): per course stats and most-missed questions; the 7.2 live check with its gaps.
- Header tile: "New live check · 7.2 Assessments passed with a score".

## 6. Standard library (`training/library/standard-courses.js`)

Data protection (UK GDPR), Fire safety and evacuation, Health and safety awareness, Manual handling (theory + practical checklist), COSHH awareness, Information security awareness, Quality policy and ISO 9001 awareness, Health and safety policy. Written by iMS for awareness level, linking to ICO, GOV.UK, HSE and NCSC rather than copying them. Each lines up with a live competency key (`matches`). The live policy quiz questions carry over word for word. Content should be reviewed by a competent person before release.

## 7. Phases

1. Content, versions and server scoring (about 3 weeks) — engine, content routes, attempts, records gain score.
2. Assignments and My training (about 2 weeks) — auto-assign job, learner pages, self-service link, manager alert.
3. Matrix scores and insights (about 2 weeks) — Scores switch, Insights tab, 7.2 check into Clause Health and the rating.
4. Standard library (about 4 weeks for the first 12 courses) — content review, video, translations.
5. Later — ALICE drafts questions from an uploaded document (`/training/content/:id/draft-questions`), session materials (`{{materials}}`), certificates as PDF.

## 8. Run it

```
node --test tests/training-courses.test.js      # 24 tests on the live Northfield capture
cd training/prototype && node build.mjs          # needs esbuild; writes training/release/iMS-OS-Training-Courses-prototype.html
python3 training/prototype/smoke.py <url>        # 21 browser checks (Playwright)
```
