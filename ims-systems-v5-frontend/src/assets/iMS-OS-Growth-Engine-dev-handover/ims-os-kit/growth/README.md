# Growth: Opportunities and Trust Centre

These are drop-in modules for iMS OS, built the same way as Tender v2:
- plain ES modules, with Express and MongoDB on the server;
- new collections only;
- the `growth_v1` flag switches it on per organisation.

26 tests (`tests/growth.test.js`, `tests/citations.test.js`); the whole kit is 125 tests, all passing.

## Where opportunities come from

| Source | What | How |
|---|---|---|
| Find a Tender (the Central Digital Platform) | Every UK public notice since 24 Feb 2025: pipeline, tender and award | `GET https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages` with `updatedFrom` / `updatedTo` (`YYYY-MM-DDTHH:MM:SS`), one `stages` value per request, `limit` ≤ 100 and `cursor`. No key. On 429 or 503, wait for the `Retry-After` time |
| Contracts Finder | Back catalogue, Nov 2016 – Feb 2025, for award history and renewal dates | `GET https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search` with `publishedFrom` / `publishedTo`, `stages` (comma list), `limit` ≤ 100 and `cursor`. A 403 means rate-limited: stop for 5 minutes |
| Forwarding inbox | Private buyers' invitations, portal alerts and questionnaires | Each organisation gets `bids@<slug>.ims-os.com`. Point inbound email (SES, Postmark or SendGrid) at `POST /api/v1/inbound/email` with the `X-Inbound-Secret` header |
| Public Contracts Scotland | Scottish notices (outside the Procurement Act) | Not built: check their data access and terms first |

The data is published under the Open Government Licence v3.0. Wherever notices are shown, display `OGL_ATTRIBUTION`; the API returns it with every list.

## How it works

1. **Ingest** (`opportunities/ingest.js`). Every 15 minutes, fetch the notices changed since the last checkpoint. Requests are paced, with a back-off when the API pushes back.
2. **Normalise** (`opportunities/ocds.js`). Each notice becomes one opportunity shape:
   - buyer, value, deadline, CPV codes, regions (ITL codes are read as their UK equivalents), lots and documents;
   - for award notices, who won and when the contract ends.
3. **Read the requirements** (`opportunities/requirements.js`). Rules pick out ISO standards, Cyber Essentials, SSIP schemes, insurance levels such as "£10m public liability", carbon reduction plans, modern slavery statements and similar, noting which ones are mandatory. `enrich()` merges in ALICE's reading of the full documents.
4. **Match** (`opportunities/match.js`). The score (0–100) combines how relevant the notice is (CPV, keywords, region, size) with how ready the customer is (Trust Centre evidence). Each match lists:
   - what they have (✓);
   - what's missing (✗): insurance below the level asked, an expired certificate, or an item not on file;
   - an action: bid, close-gap, prepare or track.

   A missing mandatory item caps the score at 60. Award notices feed `renewals()`: contracts in the customer's field that end within 12 months, with the current holder.
5. **Deliver.** Matches appear on the Opportunities page, with a weekday digest at 07:30 and a sidebar count. **Start bid** hands the notice, its documents and its requirements to Tender v2 (`internal.createTender`).

## Trust Centre (`trust/documents.js`)

It holds 35 document types in five groups:
- insurance (public, employers', professional indemnity, product liability, with cover levels);
- certifications and schemes (ISO 9001, 14001, 45001 and 27001, Cyber Essentials and Cyber Essentials Plus, SSIP, Gas Safe, NICEIC);
- policies (H&S, quality, environmental, carbon reduction plan, modern slavery, EDI, GDPR, anti-bribery, safeguarding, business continuity, social value, DBS);
- company documents (incorporation, accounts, VAT, bank reference);
- capability (references, LOLER records, method statements, organisation chart).

What it does:

- **Upload in two steps.** First the file (`POST /growth/trust/files`, raw bytes): it's stored with its SHA-256 fingerprint and the type is guessed from the file name and text. Then the details (`POST /growth/trust/documents`), checked per type:
  - insurance needs a cover level and an expiry date;
  - certificates need an issuer and an expiry date;
  - policies need a review date.

  A new upload of a type replaces the previous one, which is kept in history.
- **Status:** valid, expiring (within 60 days), expired, review-due or review-soon. Reminders go out 60, 30 and 7 days before expiry.
- **Tender-ready score.** Core documents (the ones buyers almost always ask for) count double. Missing items are listed core first.
- **Evidence for everything else.** `toEvidence()` is what matching, Tender answers and questionnaires rely on. It also accepts evidence from other modules, such as LOLER records from Inventory.
- **Public trust page** (`GET /api/v1/public/trust/:slug`):
  - shows only documents that are shared and current;
  - insurance appears as "£10m cover";
  - accounts and bank references are private by default;
  - no files are downloadable unless allowed;
  - each view is recorded, with an optional `?ref=` code identifying the buyer;
  - buyers can request copies, and the owner approves before anything is sent.

## Mount

```js
import { growthRouter } from './growth/server/routes.js';
const growth = growthRouter({ db, storage, flags, bus, internal });   // internal: createTender, notify, logActivity, getOrg, growthOrgs, moduleEvidence, extractText, aliceReadDocument, verifyDocument, sendDigest, resolveRef
await growth.ensureIndexes();
app.use('/api/v1/growth', authenticate, growth.router(express));
app.use('/api/v1/public', growth.publicRouter(express));
app.post('/api/v1/inbound/email', express.json({ limit: '25mb' }), growth.inboundEmail);
// cron: */15 * * * *  growth.jobs.ingest()     30 7 * * 1-5  growth.jobs.digest()     0 6 * * *  growth.jobs.reminders()
// once:  growth.jobs.backfill()   (Contracts Finder award history)
```

Collections: `growth_opportunities`, `growth_matches`, `growth_profiles`, `growth_state`, `growth_feedback`, `trust_documents`, `trust_settings`, `trust_views` and `trust_requests`.

## API (signed in, under `/api/v1/growth`)

| Method | Path | What |
|---|---|---|
| GET | `/opportunities?action=&min=&q=&sort=` | Matches, best first, with reasons, the OGL credit and the inbox address |
| GET | `/opportunities/:id` | One opportunity and its match |
| POST | `/opportunities/:id/start-bid` | Creates the bid in Tender v2; calling it again returns the same bid |
| POST | `/opportunities/:id/feedback` | Marks a match not relevant, with a reason; `buyer` hides that buyer from now on |
| GET | `/renewals` | Contracts ending within 12 months in the customer's field |
| GET, PUT | `/profile` | CPV codes, keywords, regions, value range and threshold (validated); changing them re-matches |
| GET | `/trust/types` | The document catalogue |
| POST | `/trust/files` | Uploads a file and returns a suggested type |
| GET, POST, PATCH, DELETE | `/trust/documents` | Lists, adds, updates or archives documents. Any change re-matches opportunities and refreshes the sidebar |
| GET | `/trust/readiness` | Tender-ready score, missing items and items needing attention |
| GET, PUT | `/trust/settings` | Page address (slug), what's shared, what's downloadable, whether buyers can request copies |
| GET | `/trust/views`, `/trust/requests` | Who viewed the page; what buyers asked for |

## Prototype

`release/iMS-OS-Growth-Engine.html` runs this engine on sample notices in the official OCDS format. Upload a document in Trust Centre and the Opportunities scores and actions change immediately. For example, adding a current Cyber Essentials certificate turns two "close the gap" matches into "ready to bid". Rebuild it with `python3 release/growth/build.py`.

## Next

- Plug ALICE into `internal.aliceReadDocument`, to read requirements from tender documents and fill in certificate details from uploads.
- Verify certificates against certification-body registers (`internal.verifyDocument`).
- Add Scotland (Public Contracts Scotland).
- Consider a paid data provider for private-sector and framework coverage.


## Answers linked to their source record (`bids/citations.js`)

Each factual sentence in a bid answer points to the live iMS OS record behind it. That record is re-checked when the bid is signed off and again when it is exported. It works on Tender v2's output as it is: `[n]` markers in the text, with `sources` listing the record ids in order.

- **`cite(answer, records, { deadline, contractStart, proofUrl })`** splits the answer into claims and links each one to its record. Each link carries:
  - an in-app link and a buyer proof link;
  - whether the record is valid on the deadline and at contract start;
  - whether it is verified;
  - a revision fingerprint.

  It flags these problems:

  | Issue | What it means | Gate |
  |---|---|---|
  | `uncited` | A figure or a named standard or scheme with no source | Blocks |
  | `figure-not-in-source` | A number that isn't in the record the sentence cites (checked per sentence, not across the whole answer) | Blocks |
  | `broken-ref`, `missing-source` | `[n]` points nowhere, or the record has gone | Blocks |
  | `unusable-source` | The record is expired, past review, or a draft | Blocks |
  | `general` | A broad opening line with no source | Warns |
  | `lapses-in-contract` | Valid on the deadline but lapses before the contract starts | Warns |

- **`recheck(citations, records, dates)`**, run at sign-off and at export. If a record has changed since the answer was written, it warns. If a record has lapsed or been removed, it blocks.
- **`gate(results)`** gives the whole-bid answer (`ok`, `block[]`, `warn[]`) and the claim coverage percentage.
- **`appendix(results)`** builds the *Evidence references* page in the export: one row per record, its status, and the answers that cite it.
- **Buyer proof links.** `GET /api/v1/public/proof/:token` takes an HMAC-signed token naming the record and the revision that was cited (needs `PROOF_LINK_SECRET`).
  - The buyer sees: what the evidence is, who issued it, whether it is current, whether it is verified, and whether it is **unchanged since the bid**.
  - The buyer never sees the file, the statement text or certificate numbers.
  - Each view is logged in `trust_views` with `kind: 'proof'`, so the supplier knows the buyer checked.

### API

| Route | What it does |
|---|---|
| `POST /api/v1/growth/bids/cite` | Body `{ tenderId, deadline, contractStart, answers: [{ ref, text, sources }] }`. Returns the per-answer results, `gate` and `appendix`, and saves the links in `growth_citations` |
| `POST /api/v1/growth/bids/:tenderId/recheck` | Re-checks the saved links against today's records. Tender v2 calls it at sign-off and at export, and refuses if `ok` is false |

### Where the records come from

- `internal.evidenceSnapshot(orgId)`, the same snapshot Tender v2 uses;
- plus Trust Centre documents, with ids prefixed `trust:`.

### Wiring into Tender v2

1. Call `bids/cite` when a draft is saved, and show the issues next to the answer.
2. Disable **Sign off** until `gate.ok` is true.
3. Call `recheck` again just before export.
4. Add the `appendix` rows as the last page of the DOCX and PDF.

## Business value (`value/value.js`)

Shows how the owner's figures and the evidence iMS OS already holds look to an investor or a buyer. It is a readiness model, not a valuation, a credit rating or investment advice. The multiple range always comes from the owner or their adviser.

| Function | What it does |
|---|---|
| `revenueQuality` | Growth, margin, recurring share, customer concentration ("other customers" rows are ignored), contracted backlog over 12/24/36 months, and **revenue resting on compliance**: live contracts whose required evidence is missing, expired, or inside the 90-day renewal window with no renewal booked |
| `diligence` | 27 standard UK due-diligence items in 10 areas, answered from Trust Centre documents and module records. Each open finding carries the usual deal treatment (condition to completion, price reduction, specific indemnity, retention, or fix before completion). Builds a numbered data room index |
| `profile` | Deal risk profile (Low / Moderate / Elevated) and a position inside the adviser's range, from published, overridable `WEIGHTS`. Every factor is shown with its effect |
| `valueRange` | EBITDA × the adviser's range, and the indicative point the evidence supports |
| `levers` | Re-runs the model as if each fix were done and ranks the fixes by how far they move the position |
| `investorView` | The shared investor page: risk factors, readiness, data room with proof links. Revenue and the range appear only if the owner ticks them. Customer names, files and certificate numbers never appear |

### API

| Route | What it does |
|---|---|
| `GET /api/v1/growth/value` | The whole assessment plus levers |
| `PUT /api/v1/growth/value/financials` | `{ years, customers, contracts, multiple, applies }`, validated |
| `POST /api/v1/growth/value/share` | `{ recipient, financials, range, days }`. Creates a link that expires (stored as a hash), returns its URL |
| `DELETE /api/v1/growth/value/share/:id` | Revokes a link |
| `GET /api/v1/growth/value/shares` | Lists links with their view counts |
| `GET /api/v1/public/value/:token` | The investor view. Each view is logged as `trust_views` with `kind: 'investor'` |

### Inputs

- `internal.valueEvidence(orgId)`: module records keyed like the checklist (`training`, `incidents`, `risks`, `loler`, and so on).
- `internal.wonContracts(orgId)`: contracts won in Growth, each with `requires` taken from the tender's requirements.
- `internal.getOrg(orgId)`: name, plus the iMS Score `{ value, band, tier }` or a `rating`.

Tests: `tests/value.test.js` (VA1 to VA8). The whole kit is 125 tests (see the end of this file for the current total).

## Won work register (`won/contracts.js`)

Every contract the business has won, whether it came through iMS OS or was added by hand. Each contract records what the buyer asked for, so Won work shows which evidence won which revenue, and Business value sees which revenue rests on which evidence.

| Function | What it does |
|---|---|
| `normaliseContract(input)` | Validates and normalises a contract. Takes a total or an annual value and works out the other from whole months |
| `suggestRequirements(text)` | Paste the buyer's wording ("must hold ISO 9001, ISO 45001, CHAS, £10m public liability") and get back requirement keys |
| `fromTender(t)` | Turns a won Tender v2 tender into a contract, with its requirements |
| `wonSummary` | This year's total, which evidence won what, and renewals in the next 12 months |
| `toValueContracts` | The same contracts in the shape Business value expects |

| Route | What it does |
|---|---|
| `GET /api/v1/growth/contracts` | List, with the summary |
| `POST /api/v1/growth/contracts` | Add won work |
| `PATCH /api/v1/growth/contracts/:id` | Edit a contract |
| `DELETE /api/v1/growth/contracts/:id` | Archive a contract |
| `POST /api/v1/growth/contracts/suggest` | Requirement keys from pasted text |
| `POST /api/v1/growth/contracts/from-tender/:tenderId` | Call when a tender is marked won |

Contracts added by hand flow into Business value automatically (`valueInputs`).

## Full bid review (`bids/review.js`)

Once a bid is prepared, the whole response is shown as one document to read, edit, approve answer by answer, sign off, and export. It works on the Tender v2 tender object.

- **`reviewModel(t, { cites, checks })`** returns:
  - sections and items, each with a status: `approved`, `draft`, `edited`, `needs-you` or `n/a`;
  - the reason an item needs a person: no evidence, a `[confirm …]` placeholder, a blocking citation issue, or over the word limit;
  - progress, blockers, and `canSignOff`.
- **`act(t, { action, ref, text, actor })`** never mutates the tender and returns an audit event. Actions:
  - `approve` refuses unfinished answers.
  - `approveAll` approves every ready answer and returns the ones skipped.
  - `edit` withdraws any sign-off.
  - `unapprove`, `signoff` and `reopen`.
- **The sign-off stores `contentHash`.** Any later edit makes the sign-off invalid.
- **`portalCopy(t)`** gives the answers with `[n]` markers removed, plus word and character counts.
- **`fullText(model)`** gives the whole bid as Markdown, with the evidence references at the end.

| Route | What it does |
|---|---|
| `GET /api/v1/growth/bids/:tenderId/review` | The review model and the evidence appendix. Citations are recomputed against live records, so evidence that changed is caught |
| `POST /api/v1/growth/bids/:tenderId/review` | `{ action, ref, text }`, saved through `internal.saveTender` and audited through `internal.audit` |
| `GET /api/v1/growth/bids/:tenderId/portal-copy` | Answers ready to paste into a portal |
| `POST /api/v1/growth/bids/:tenderId/export` | Refused until the sign-off is valid. Calls `internal.exportTender` and returns the files, the appendix and the Markdown |

Internal hooks: `getTender`, `saveTender`, `audit`, `tenderChecks` (Tender v2 `readiness(t).checks`), `exportTender`, `library`, `recordKey`.

## Celebrations (prototype: `release/growth/celebrate.js`)

There are three moments, each a full-screen overlay. Click, Escape or Enter skips. With reduced motion set, it fades calmly and shows no confetti.

| Moment | Shown when | What it shows |
|---|---|---|
| Certificate added | A certificate or insurance is saved in the Trust Centre (also when a certificate is renewed from Bid review) | The certificate card drops in, a shield tick draws, the readiness ring counts up, and chips show what it unlocks |
| Bid signed off | Sign-off succeeds | The bid sheet is stamped SIGNED OFF and flies off, with the checks passed |
| Contract won / won work added | A tender is marked won, or won work is added by hand | A trophy, the amount counting up, and the evidence that won it |

For production, copy `celebrate.js` and its `.cel*` styles into the app and call `celebrate(kind, data)` after the matching API call succeeds.

Tests: `tests/won-review.test.js` (WR1 to WR7). The whole kit is 132 tests.

## ALICE (`alice/`)

ALICE reads documents and writes words. Code decides every score, status, date and amount.

| File | What it is |
|---|---|
| `alice/tasks.js` | The shared rules (system prompt) and 10 Growth tasks. Each task has: when it runs, the prompt (`build`), the output schema, a `guard` that rejects made-up requirements, numbers, dates or regulated wording, and a no-AI `fallback` |
| `alice/runner.js` | `runAlice(taskId, input, { call, tenant, timeoutMs, log })` builds the prompt, calls your adapter to the live ALICE runner, parses the reply, checks the schema, runs the guard, and falls back on any failure. It never throws, and its logs never contain document or answer text |
| `alice/PROMPTS.md` | Generated from `tasks.js`: every prompt shown with sample input |

The bid tasks (`tender_read_pack`, `tender_draft`, `tender_review` and the rest) are unchanged; see `tender/alice/PROMPTS.md`. Citations in drafted answers are checked by `bids/citations.js`.

**To wire it up:** write a `call` adapter that posts `{ system, user, schema }` to `/api/v1/live-compliance/alice/tasks/{task}/run` and returns the JSON. Register each `growth_*` task id on the runner. Then call `runAlice` at the points listed in each task's `when`.

Tests: `tests/alice.test.js` (AL1 to AL4) cover every task falling back, every guard, and the schema check. The whole kit is 140 tests.
