# iMS OS Training Courses — developer handover

Course content, scored assessments, assignments and scores for the Training & competency module.
Everything runs on the live Northfield Engineering training data captured read-only from app.ims-os.com on 15 Dec 2026.

1. Watch `video/iMS-OS-Training-Courses-developer-walkthrough.mp4` (2 min 18 s).
2. Open `training/release/iMS-OS-Training-Courses-prototype.html` in a browser. It is the real engine running on the live data: adopt a course, publish, auto-assign, take the course as C. Dyer, see the score land in the matrix.
3. Read `training/docs/TRAINING-COURSES.md`: data model, rules, API, UI, phases.
4. Run the tests: `node --test tests/training-courses.test.js` (Node 22, no dependencies). 24 tests, all passing.

| Path | What |
| --- | --- |
| training/engine.js | Pure rules: status, auto-assign, versions, library adoption, attempts, scoring, insights, 7.2 check |
| training/server/routes.js | Express + MongoDB routes behind the `training.courses` flag |
| training/library/standard-courses.js | 8 iMS standard courses with modules and questions |
| training/samples/ | Live capture (matrix) and the fixture built from it |
| training/prototype/ | Prototype source, build script (esbuild) and Playwright smoke test (21 checks) |
| tests/training-courses.test.js | Engine and API tests on the live data |

Nothing was changed in the live system to build this: only reads.
