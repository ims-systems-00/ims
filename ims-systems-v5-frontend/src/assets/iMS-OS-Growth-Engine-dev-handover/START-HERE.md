# iMS OS Growth Engine: developer handover

The Growth Engine is an additive module for IMS OS. It adds new API routes, new database collections and a sidebar group, and touches no existing file, collection or route. It stays off until the `growth_v1` flag is switched on for an organisation.

Watch `videos/iMS-OS-Growth-Engine-full-walkthrough.mp4` (4 min 26 s) first. Then open `prototype/iMS-OS-Growth-Engine.html` in a browser; it is the exact UI and behaviour to build, running on sample data.

## What's in this zip

| Folder | What it is | Ready? |
|---|---|---|
| `ims-os-kit/growth/` | The Growth Engine: engine modules, Express routers, ALICE tasks | Ready to integrate. 140 tests pass |
| `ims-os-kit/growth/README.md` | Every module, function and endpoint | Reference |
| `ims-os-kit/growth/alice/` | ALICE: shared rules, 10 tasks with prompts, schemas, guards and fallbacks, and a safe runner | Ready to wire to the live ALICE runner |
| `ims-os-kit/tender/` | Tender v2, which the Growth Engine's bid features build on | Already handed over |
| `ims-os-kit/fixes/`, `components/`, `integration/` | Earlier live-data fixes (sidebar numbers, Activity Log, confirmations) | Already handed over |
| `ims-os-kit/release/growth/` | Source of the prototype (`page.html`, `value-view.js`, `review-view.js`, `celebrate.js`, `build.py`) | UI reference, sample data |
| `prototype/` | The built prototype, one HTML file | Open in a browser |
| `docs/ALICE-developer-guide.md` | What ALICE does, its rules, each task, wiring and the release gate | Reference |
| `videos/` | Full walkthrough with voiceover | Reference |

Run the tests: `cd ims-os-kit && node --test tests/*.test.js` (Node 20 or later, no dependencies).

## What is ready and what you build

**Ready**
- Engine logic for:
  - Opportunities (Find a Tender and Contracts Finder ingestion, the bids inbox, requirement reading, matching, renewals);
  - Trust Centre (35 document types, readiness, reminders, public page, buyer requests);
  - answers linked to their source record (citations, re-check, proof links);
  - full bid review (approve, edit, sign off, export, portal copy);
  - the won work register;
  - Business value.
- API routers with validation. Public endpoints are rate limited. Errors are contained so a failure never reaches other modules. The feature switch fails closed (off) if it errors.
- ALICE tasks with guards and no-AI fallbacks.
- Tests for all of the above, including that Growth only touches its own collections.

**You build**
1. **The production screens** in the IMS OS front end, matching the prototype. Use the prototype's CSS values and layout. `celebrate.js` can be copied in as it is.
2. **The hooks into IMS OS:** small functions passed to `growthRouter({ internal })`. They are listed below.
3. **The ALICE adapter:** one `call` function that posts to the live ALICE runner. See `docs/ALICE-developer-guide.md`.
4. **Cron jobs and the inbound email webhook.**
5. **A staging run** against real data, with the flag on for one test organisation, before any customer.

## Mounting (no existing route changes)

```js
import { growthRouter } from './growth/server/routes.js';

const growth = growthRouter({ db, storage, flags, bus, internal, log });
app.use('/api/v1/growth', authenticate, growth.router(express));   // signed-in users
app.use('/api/v1/public', growth.publicRouter(express));           // trust page, proof links, investor links, buyer requests
app.post('/api/v1/inbound/email', express.json({ limit: '25mb' }), growth.inboundEmail);
await growth.ensureIndexes();

// cron
// */15 * * * *   growth.jobs.ingest()
// 30 7 * * 1-5   growth.jobs.digest()
// 0 6 * * *      growth.jobs.reminders()
```

If `/api/v1/public` is already used, mount the public router under any free path. It has no fixed prefix.

## Environment

| Variable | Used for |
|---|---|
| `INBOUND_EMAIL_SECRET` | Shared secret on the inbound email webhook (`X-Inbound-Secret`) |
| `PROOF_LINK_SECRET` | Signs buyer proof links. Proof links stay off until it is set |

## Collections created (all new)

`growth_opportunities`, `growth_matches`, `growth_profiles`, `growth_state`, `growth_feedback`, `growth_citations`, `growth_value`, `growth_value_shares`, `growth_contracts`, `trust_documents`, `trust_settings`, `trust_views`, `trust_requests`

## Hooks to implement (`internal`)

Every hook is optional. A missing hook switches its feature off; it never causes a crash.

| Hook | Returns | Used by |
|---|---|---|
| `getOrg(orgId)` | `{ name, slug, score: { value, band, tier } }` or `{ rating }` | Trust page, Business value, investor view |
| `evidenceSnapshot(orgId)` | Tender v2 snapshot `{ records }` | Citations, bid review |
| `valueEvidence(orgId)` | Module records keyed as in `value/value.js` `AREAS` | Business value due diligence |
| `wonContracts(orgId)` | Contracts won in Tender v2 | Won work, Business value |
| `getTender(orgId, id)` / `saveTender(orgId, t, user)` | Tender v2 tender object | Bid review |
| `tenderChecks(t)` | Tender v2 `readiness(t).checks` | Bid review sign-off |
| `audit(orgId, tenderId, event, detail)` | Appends to the Tender v2 audit chain | Bid review |
| `exportTender(orgId, id, user, { appendix })` | Files from Tender v2 `exportForPortal` | Export |
| `library(orgId)` | Approved answers | Citations |
| `createTender(orgId, draft)` | `{ id }` | "Start bid" from an opportunity |
| `notify(orgId, { title, href })` | Uses the existing notifications | Matches, requests, reminders |
| `logActivity(req, event)` | Uses the existing Activity Log | All writes |
| `growthOrgs()` | Organisation ids with the flag on | Cron jobs |
| `resolveRef(orgId, ref)`, `moduleEvidence(orgId)`, `recordKey(link)` | Optional enrichments | Trust page views, matching |

## Sidebar

Add a **Growth** group with these items:
- Won work
- Opportunities
- Tenders
- Bid review
- Buyer questionnaires
- Trust Centre
- Business value

Keep the existing `/tender` route as it is. The sidebar numbers come from the same summary endpoint pattern as the sidebar fix in `fixes/navsummary.js`.

## Before go-live

- [ ] Production screens built and matched against the prototype at 1440 px and 390 px wide
- [ ] Every hook implemented and tested against staging data
- [ ] `PROOF_LINK_SECRET` and `INBOUND_EMAIL_SECRET` set
- [ ] Existing IMS OS test suite passes with the module mounted and the flag off, and again with it on for one organisation
- [ ] ALICE release gate passed (`docs/ALICE-developer-guide.md`)
- [ ] Business value wording reviewed by a regulatory adviser (it must not read as a valuation, a credit rating or investment advice)
- [ ] Sample data and the demo user's name removed from anything customer-facing
