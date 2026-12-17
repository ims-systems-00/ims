# Tender portal integration: Growth module (Tender Growth)

**What this is:** the *Tender & Bid Portal API Integration Guide for IMS OS*, built into the existing Growth module
(`growth/opportunities/`). Same stack as the rest of the kit: plain ES modules, Express and MongoDB, new collections
only, behind the `growth_v1` flag.

**Status:** built and unit tested (163 tests across the kit, 23 of them for the portals). **Not yet run against the
live portal APIs**: outbound calls to the portals were blocked from the environment this was built in, so every
connector was written from each portal's published API documentation and tested with sample responses in the
documented shapes (`growth/samples/portals/`). Do the live checks in section 10 from your own servers before switching
anything on in production.

## 1. What was added

| Guide section | Built as | File |
|---|---|---|
| 2.1 UK portals | Find a Tender and Contracts Finder (existing, now wrapped as adapters), **Public Contracts Scotland**, **Sell2Wales** | `portals/index.js`, `portals/ocds-monthly.js` |
| 2.2 International | **TED** (EU) and **SAM.gov** (US) | `portals/ted.js`, `portals/sam.js` |
| 3 Aggregators | A configurable provider adapter, plus HMAC-SHA256 webhook verification | `portals/aggregator.js` |
| 4 Phases | `PHASES` and a per-portal schedule you switch on in settings | `portals/index.js` |
| 5 Adapter pattern | One adapter shape for every portal: `fetchSince({ from, to, stages, key, settings })` | `portals/*.js` |
| 5.1 step 1 Polling | Due-portal scheduler, high-watermark checkpoints, a lock per portal, Retry-After and exponential back-off with jitter | `pipeline.js`, `portals/http.js` |
| 5.1 step 2 Raw archive | Every page stored as fetched: `tenders/raw/<portal>/<yyyy>/<mm>/<dd>/<HHmmss>-<n>-<sha12>.json` | `archive.js` |
| 5.1 step 3 OCDS mapping | One mapper for all four UK portals; TED and SAM.gov have their own | `ocds.js`, `portals/ted.js`, `portals/sam.js` |
| 5.1 step 4 Dedup and lifecycle | ocid → linked ocid → SHA-256(buyer \| title \| deadline day); stages only move forward | `dedup.js` |
| 5.1 step 5 Matching and alerts | Existing org matching, plus saved searches and alerts per user | `alerts.js`, `server/routes.js` |
| 5.2 Canonical table | The guide's `tenders` columns, plus saved searches and alerts tables | `schema.sql`, `canonical.js` (`toRow`) |

## 2. Where the guide needed correcting

The guide is right about the architecture. Five portal facts have changed or were not quite right, and the build
follows the portals as they are now:

| Guide says | What is true now | What the build does |
|---|---|---|
| Phase 1 is Find a Tender **and Contracts Finder**, with lower-value notices on Contracts Finder | Since 24 Feb 2025 Find a Tender carries above- and below-threshold notices for new UK procurements, except below-threshold in Scotland. Contracts Finder still gets awards for procurements started under the 2015 regulations ([Find a Tender](https://www.find-tender.service.gov.uk/), [PPN 019 update](https://gov.uk/government/publications/ppn-019-requirements-to-publish-on-contracts-finder/update-to-legal-requirements-to-publish-procurement-information-on-contracts-finder)) | Find a Tender every 15 minutes, all stages. Contracts Finder once a day, awards only, for renewal tracking |
| Sell2Wales is a separate source of Welsh notices | Under the Act, Welsh authorities publish on the central platform and Sell2Wales. Dual-published notices carry the **Find a Tender ocid** (`ocds-h6vhtk-…`). Sell2Wales still has its own below-threshold "site notices" (`ocds-kuma6s-…`) ([Welsh Government guidance](https://www.gov.wales/procurement-act-2023-welsh-digital-platform-html)) | The adapter labels everything as Sell2Wales but keeps the ocid, so dual posts merge with the Find a Tender record |
| PCS and Sell2Wales: REST endpoints with date filtering | Both take `dateFrom` as a **whole month** (`MM-YYYY`), **one** `noticeType` per call, and have no paging parameter. Their OCDS is converted from the old EU (TED) forms, so some fields (such as value) are often missing ([PCS API](https://api.publiccontractsscotland.gov.uk/v1), [Sell2Wales API](https://api.sell2wales.gov.wales/v1)) | Ask for each month since the checkpoint, for each notice type wanted, then keep only releases newer than the checkpoint (with one hour of overlap). Awards are asked for once a day |
| TED needs a developer API key | The TED **Search API needs no key**. Keys are for submitting and rendering notices ([TED API docs](https://docs.ted.europa.eu/api/latest/search.html)) | No key. `POST /v3/notices/search` with an expert query and `ITERATION` paging |
| Dedup on SHA-256 of buyer + title + deadline | Right, but without a deadline that key merges different procurements (for example yearly PINs from one buyer with one title) | The hash is only used when there is a deadline. Names are normalised (case, accents, punctuation, "Council", "Ltd"…), and the deadline is compared by day |

## 3. The pipeline (one run of one portal)

1. **Lock** `lock:<portal>` (20 minutes), so a slow run never overlaps the next tick.
2. **Checkpoint** `checkpoint:<portal>`: where the last clean run finished. The first run looks back 2 days (Find a Tender), 31 days (Scotland, Wales: this month's open notices), 7 days (TED) or 14 days (SAM.gov).
3. **Fetch** through the adapter. `portals/http.js` adds the User-Agent and a 30-second timeout. On 429, 502, 503 and 504 it waits for `Retry-After`, or 2 s, 4 s, 8 s … (±20 %, capped at 5 minutes). Contracts Finder's 403 stops the run for 5 minutes.
4. **Archive** every page to `rawStore.put(key, bytes, meta)` (S3 or similar). If the store fails, ingestion carries on and the run report says how many pages were archived.
5. **Normalise** each notice to the Opportunity shape (below), then find its record:
   1. same `ocid`;
   2. an ocid in the notice's own links (`relatedOcids`: Find a Tender records of Scottish notices point at the PCS notice). Related processes and free text are never used, because they name other procurements such as parent frameworks;
   3. same `id`;
   4. same `dedupHash`.
6. **Merge** (`mergeOpportunity`, pure):
   - The first portal to report a procurement keeps the record id, so matches and bids keep pointing at it. Every portal is listed in `alsoOn`, with its own link and raw page.
   - Stage only moves forward: planning → tender → award → contract. A cancellation sticks.
   - Fields from a higher-priority portal win when newer: Find a Tender, then PCS, Sell2Wales, Contracts Finder, TED, SAM.gov, aggregators.
   - Another portal's text never replaces text much longer than it. Cross-posts are often a stub ("To register your interest … visit Public Contracts Scotland").
   - Changes are reported for alerts: `new`, `stage:<x>`, `deadline`, `value`, `award`, `cancelled`, `also:<portal>`.
7. **Save** to `growth_opportunities`, then move the checkpoint, but only if the run was clean (no rate limit, and at least one page fetched). Write the run report `run:<portal>`. Release the lock.
8. **Then, in `jobs.ingest`:**
   - re-match changed, still-open notices for every organisation with Growth on;
   - raise saved-search alerts, each at most once per search, notice and change;
   - notify instant alerts through `internal.notify`.

## 4. Canonical record

The Growth module stores the Opportunity document (used by matching, bids and the UI). `toRow()` gives the guide's
columns for a relational copy, and `schema.sql` creates them in PostgreSQL.

| Guide column | Opportunity field | Notes |
|---|---|---|
| `id` | DB-generated UUID | `opportunity_id` keeps the Growth id (`fts:ocds-h6vhtk-…`) |
| `ocid` | `ocid` | null for TED, SAM.gov and some aggregators |
| `source_portal` | `source` | `fts`, `contracts_finder`, `pcs`, `sell2wales`, `ted`, `sam`, `aggregator` |
| `external_notice_id` | `releaseId` / `externalId` | release id, TED publication number, SAM.gov noticeId |
| `dedup_hash` | `dedupHash` | null without a deadline (see section 2) |
| `notice_stage` | `stage` | `pipeline`→`planning`, `cancelled`→`cancellation` |
| `title`, `description` | `title`, `description` | description capped at 4,000 characters; full text kept for matching |
| `buyer_name`, `buyer_region` | `buyer.name`, `buyer.region` / `regions[0]` | ITL codes read as their NUTS-style UK equivalents |
| `cpv_codes` | `cpv` | 8-digit, check digit removed. SAM.gov uses `naics` and `psc` instead |
| `value_min`, `value_max`, `currency` | `valueMin`, `valueMax`, `value.currency` | TED values default to EUR when no currency is given |
| `published_at`, `deadline_at` | `published`, `deadline` | ISO 8601 UTC. SAM.gov deadlines keep their offset (17:00 Eastern = 22:00 UTC) |
| `source_url` | `url` | the portal's notice page where known, else the portal's API "notice family" link |
| `raw_payload_uri` | `rawPayloadUri` | never sent to the browser |

## 5. Portals

| Portal | Endpoint and parameters | Licence and attribution | Notes |
|---|---|---|---|
| Find a Tender | `GET https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom&updatedTo&stages&limit&cursor` | OGL v3.0 | unchanged from the existing module |
| Contracts Finder | `GET https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom&publishedTo&stages&limit&cursor` | OGL v3.0 | awards only, daily; the `backfill()` job loads 2022–Feb 2025 awards |
| Public Contracts Scotland | `GET https://api.publiccontractsscotland.gov.uk/v1/Notices?dateFrom=MM-YYYY&noticeType=N&outputType=0` | **Not stated on the API page: confirm with the Scottish Government before commercial launch** | types: pipeline 1, 4, 101; tender 2, 5, 7, 21–24, 102; award 3, 6, 25, 103, 104 |
| Sell2Wales | `GET https://api.sell2wales.gov.wales/v1/Notices?dateFrom=MM-YYYY&noticeType=N&outputType=0&locale=2057` | OGL (Welsh Government) | types: pipeline 1, 4, 52; tender 2, 5, 7, 21–24, 51; award 3, 6, 25, 53 |
| TED | `POST https://api.ted.europa.eu/v3/notices/search` `{ query, fields, limit: 250, paginationMode: 'ITERATION', iterationNextToken }` | TED reuse terms, credit "© European Union" | query: `publication-date>=YYYYMMDD AND publication-date<=YYYYMMDD AND (<settings.tedQuery>)`; an unknown field fails the whole request |
| SAM.gov | `GET https://api.sam.gov/opportunities/v2/search?api_key&postedFrom=MM/dd/yyyy&postedTo&limit≤1000&offset` | US federal data | key in `SAM_API_KEY`; the key is removed from archived URLs; `samOffsetMode` setting covers the offset question in section 10 |
| Aggregator | provider config | per contract | `providers: [{ id, name, keyEnv, url(), headers(), items(), next(), map(), webhookSecretEnv, signatureHeader }]` |

## 6. Saved searches and alerts

- **Criteria:** `cpv` prefixes, `keywords`, `excludeKeywords`, `regions` (ITL/NUTS prefixes or country codes), `valueMin` and `valueMax`, `sources`, `stages`, `buyers`, `minDaysLeft`, and `frequency` (instant or daily).
- **Rules:** a search needs at least one CPV code, keyword or buyer. Each user can have up to 25.
- **When alerts fire:** for a new notice; when a notice opens for bids; when the deadline or value changes; and when a notice is cancelled or awarded (awards only for searches that watch awards).
- **When they don't:** a notice turning up on a second portal is not news.
- **Idempotency key:** `search:notice:kind[:deadline]`. A second deadline change raises a second alert; a repeat run raises nothing.

## 7. Configuration

```js
const growth = growthRouter({
  db, storage, flags, bus, internal,
  rawStore: { put: (key, bytes, meta) => s3.putObject({ Bucket: 'ims-os-tenders-raw', Key: key, Body: bytes, ContentType: meta.contentType }).then(() => `s3://ims-os-tenders-raw/${key}`) },
  portalKeys: { SAM_API_KEY: process.env.SAM_API_KEY },
  portalSettings: {                       // merged over DEFAULT_SCHEDULE
    ted: { on: true, intervalMin: 360, tedQuery: 'buyer-country IN (IRL)' },
    sam: { on: false },
  },
  providers: [],                          // optional aggregators
});
app.post('/api/v1/inbound/tenders/:provider', express.raw({ type: '*/*', limit: '5mb' }), growth.providerWebhook);
// cron: */5 * * * *  growth.jobs.ingest()   — runs only the portals that are due
```

- **Raw bucket:** private; server-side encryption on; a lifecycle rule moving pages to infrequent access after 30 days, and deleting them after 2 years unless you need them longer.
- **Indexes:** `ensureIndexes()` adds `ocid`, `dedupHash`, `growth_state.id`, saved searches and alerts. The MongoDB and PostgreSQL versions are in `schema.sql`.
- **API:**
  - `GET /saved-searches`, `POST /saved-searches`, `PATCH /saved-searches/:id`, `DELETE /saved-searches/:id`;
  - `GET /alerts`;
  - `GET /sources`: portal health, which goes to `failing` after 3 failed runs in a row, and `late` after three intervals with no run.

## 8. Rollout

| Phase | Switch on | Check first |
|---|---|---|
| 1 | `fts` (already live in Growth), `cf` awards daily | `GET /sources` shows ok; checkpoints moving |
| 2 | `pcs`, `s2w` | PCS licence confirmed; dual-posted Welsh notices merge (check `alsoOn`) |
| 3 | `ted` with a narrow `tedQuery` per market; `sam` with a key | TED fields accepted by Expert Search; SAM.gov offset behaviour; daily request limits |
| Option | an aggregator | contract, licence for display to customers, webhook secret |

## 9. Tests

`tests/tender-portals.test.js` (TP1–TP23, including the live app's `feeds` shape):
- **Portal requests:** Scottish and Welsh URLs and month windows; TED query and paging; SAM.gov parameters, key redaction and the one-year limit.
- **Mapping:** each portal's notices mapped, including cancellations, award incumbents, language maps and time-zone offsets.
- **Polite HTTP:** Retry-After, back-off, the hard stop and non-JSON replies.
- **Dedup:** hash normalisation; lifecycle and the rule against cross-post stubs; the end-to-end case where Scotland, then Find a Tender, then Wales give 5 records from 8 notices.
- **Pipeline:** locks; the checkpoint not moving on failure; the scheduler.
- **Saved searches and alerts:** validation, matching and idempotent alerts.
- **Aggregator and output:** the provider adapter and HMAC; the canonical row.
- **API:** saved searches per user, an alert raised once, health, attribution, and the webhook.

Run with `node --test tests/*.test.js`.

## 10. Before go-live (from your servers; these could not be done from the build environment)

1. **Smoke-test each API live:** one call each to Find a Tender, PCS, Sell2Wales, TED and SAM.gov. Save the responses as fixtures and run the mappers over them: `fromPackage(body, { source: 'pcs' })`, `normaliseTed(notice)`, `normaliseSam(item)`.
2. **PCS and Sell2Wales:** confirm the list response is an OCDS release package (`releases[]`), and how large a busy month is. If responses are very large, poll the contract notice type more often than the others.
3. **TED:** paste the query and the `TED_FIELDS` list into TED Expert Search to confirm every field name. Confirm the shape of `links`.
4. **SAM.gov:** confirm whether `offset` is a page index (as the official table says) or a record offset (as some clients use). Set `portalSettings.sam.samOffsetMode` to `'record'` if needed.
5. **Licences:** get written confirmation of the PCS data licence. Have TED's reuse terms reviewed. Show the attribution line the API returns wherever notices appear.
6. Watch `GET /sources` for a week, and compare counts with each portal's own search before announcing the feature.

## 11. Where it sits in iMS OS (checked on the live app, 15 Dec 2026)

The sidebar's Growth group runs in the order of the bid process. The portals feed the top of it, **Opportunities**. Nothing
new is needed under Tenders, Bids or Tender Autopilot: they receive what the user picks.

| Step | Live page | What the portal integration adds there |
|---|---|---|
| Find | **Opportunities** `/growth/opportunities` | Notices from every switched-on portal, matched to the organisation's Growth profile. The page already reads `GET /api/v1/growth/overview` → `feeds[]` (`source`, `lastSuccessAt`, `readUpTo`, `stale`, `failing`). Return `overviewFeeds(await portalStatus(...))` there, and the page lists Scotland and Wales (and TED and SAM.gov when on) with no UI change. On each card, show "Also on Sell2Wales" from `alsoOn` |
| Profile | **Opportunities → Set up** (Growth profile panel) | The panel already has keywords, CPV codes, "hide tenders mentioning", UK regions (including Scotland, Wales and Northern Ireland), value range and days needed. Add one section, "Where to look", that writes `profile.sources`: UK portals (always), EU (TED) with countries, US (SAM.gov). Convert region names with `regionCodes()` |
| Alerts | Notifications bell, plus a "My alerts" tab on Opportunities | Saved searches per user (`/saved-searches`, `/alerts`). The organisation's profile stays the main matching; saved searches are personal watches |
| Decide | **Tenders → Bids** `/growth/tenders` | Unchanged. **Start bid** on an opportunity creates the bid with the portal's documents and requirements (existing `start-bid`) |
| Write | **Tenders → Tender Autopilot** `/tender` | Unchanged. The bid appears in its Inbox with the requirements read from the notice |
| Check | **Bid review** `/growth/review` | Unchanged |
| Renew | **Won work** `/growth/won` | Award notices from Contracts Finder, Scotland and Wales feed the renewal watch: contracts in your field ending within 12 months, with the current holder |
| Run | Admins only: the bottom of the Set up panel (`canManage` is already in the overview) | Portal health from `GET /sources`: on/off, last run, read up to, status |

**First step on the live server:** the Opportunities page shows "The tender feed is switched off on this server"
(`feedEnabled: false`), and only Find a Tender and Contracts Finder are listed. Switch the feed on, then turn on `pcs`
and `s2w` in `portalSettings`.
