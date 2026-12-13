# iMS OS handover kit · 4 December 2026

Open **index.html** first. It runs every fix's checks live (23 of 23 passing), shows the working screens and components, the 16 user guides, every file, and the API changes.

## In this zip
- `index.html` — the handover page (everything, live)
- `prototype.html` — clickable prototype of the full learning experience, with developer notes under each screen
- `docs/IMPLEMENTATION.md` — what to build, in order, with "done when" checks
- `docs/SPEC.md` — the full specification (review of the live system, data fixes, Document Management, learning features)
- `fixes/` — plain JavaScript fixes, no dependencies: score, training, scope, records, evidence, documents
- `tests/` — 59 tests (36 on real records from the system, including the live-update fixes A1–A10, and 23 for the Tender module). `tests/live/action-loop.mjs` checks every action updates live, on staging: `node --test tests/*.test.js`
- `components/ims-learn.js` — tooltips (`<ims-metric>`), module guide (`<ims-module-guide>`), help centre (`<ims-help-centre>`), Show me
- `components/ims-learn-screens.js` — `<ims-score-page>`, `<ims-start-here>`, `<ims-empty-state>`, `<ims-whats-new>`
- `learn/modules/*.json`, `learn/guides/*.md`, `learn/glossary.json`, `learn/index.json` — the guide content (product edits these)

## Tender module v2 (new)
- `tender/index.html` — the working module (sample data) and the developer handover: open **For developers** first
- `tender/video/iMS-OS-Tender-v2-developer-walkthrough.mp4` — 3-minute narrated walkthrough
- `tender/README.md` — every file, and how to switch it on without breaking anything (feature flag `tender_v2`, kill switch, `?classic=1`, additive tables only, read-only access to other modules)
- `tender/alice/` — ALICE system prompt, 10 task prompts and output schemas
- `tender/server/` — snapshot builder (reads the other modules), additive SQL migration, OpenAPI for `/api/v1/tender/v2/*`

## Important
The kit doesn't change iMS OS on its own: developers port the fixes into the backend and front end, place the components, and serve the content files. Everything was found and tested view-only in the live system (iMS Technologies organisation); nothing was changed there.

Questions: hello@imssystems.tech

## Release 4 Dec 2026: one file to run and hand over

`release/iMS-OS-release.html` is the whole release in one page, with no install. Rebuild it with `python3 release/build.py`.

- **Working system:** every module the fixes touch, wired the way production should be.
  - The brief is built from the records.
  - The sidebar and analytics come from one metrics source.
  - Every action runs through `runAction()`: it confirms when it matters, saves, closes the panel, shows a confirmation, goes to the analytics and highlights what moved.
  - Raising a risk or an incident plays its own animation.
  - Tender v2 and the new Activity Log run inside it.
- **Developer handover:** every defect (D, DM, L, R) with its fix and file, the table of what each action updates, the go-live plan, the test results (80 passing) and every source file.

New files:

| File | What it is |
|---|---|
| `fixes/confirm.js` | Action registry (27 actions), `runAction()`, `parseChanged()`, raise animations |
| `fixes/activity.js` | Activity Log rules: sentence, hash chain, filters, summary, CSV, backfill |
| `fixes/server/activity-log.js` | Express + MongoDB: capture middleware, `logActivity()`, query, verify, export, live stream |
| `components/ims-activity-log.js` | The Activity Log page (custom element) |
| `release/app.js`, `release/page.html`, `release/defects.js` | The reference build and handover |
| `tests/activity.test.js` | AL1–AL9, CF1–CF5 |

## Sidebar numbers (4 Dec 2026): correct, live, explained

`release/iMS-OS-sidebar-numbers.html` is a clickable prototype comparing today's sidebar with the proposed one, plus developer notes. Rebuild it with `python3 release/sidebar/build.py`. The spec is the doc "iMS OS sidebar numbers: developer spec". The walkthrough is `release/iMS-OS-sidebar-numbers-walkthrough.mp4`.

Everything sits on top of the current build:

- **Same endpoint, same shape.** New fields are optional.
- **Flags.** `nav_summary_v2` controls the server and `nav_cards` the hover card.
- **Fallback.** If a module's count fails, that module shows its old number.
- **No sidebar markup changes.**

| File | What it is |
|---|---|
| `fixes/navsummary.js` | Badge rule, per-module definitions, `summarise`, `toLegacyItem`, `changes`, `freshness`, `configure`, `modulesTouched` |
| `fixes/server/nav-summary-v2.js` | Wraps the existing `/nav-summary`: flag, per-module fallback, 15 s cache, `invalidate`, `stats` |
| `components/ims-nav-card.js` | `attachNavCards()` (hover, focus, keyboard, long-press, shadow DOM) and `flashNav()` |
| `integration/NavCards.jsx` | React drop-in |
| `tests/navsummary.test.js` | NS1–NS11 |

## Growth (5 Dec 2026): Opportunities and Trust Centre

See `growth/README.md`. In short:
- **Opportunities:** tender feeds from Find a Tender and Contracts Finder, requirements read from each notice, matching against the customer's Trust Centre documents, a re-tender watch, and the forwarding inbox.
- **Trust Centre:** upload and track insurance, certificates, policies and company documents, with a tender-ready score and a public trust page.

The prototype is `release/iMS-OS-Growth-Engine.html`.
