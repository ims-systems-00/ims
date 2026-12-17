# iMS OS Tender Growth: portal integration, developer handover

Built from *IMS_OS_Tender_Portal_API_Integration_Guide.docx* into the existing Growth module.

1. Read `ims-os-kit/docs/TENDER-PORTALS.md`. Section 11 shows where it sits in the live app. Section 2 lists where the guide needed correcting for the Procurement Act, and section 10 is the go-live checklist.
2. Code: `ims-os-kit/growth/opportunities/`:
   - `portals/`: one adapter per portal (Find a Tender, Contracts Finder, Public Contracts Scotland, Sell2Wales, TED, SAM.gov, aggregator);
   - `pipeline.js`: scheduler, checkpoints, lock, archive, dedup and upsert;
   - `dedup.js`, `alerts.js`, `archive.js`, `canonical.js`, `schema.sql`;
   - `server/routes.js`: the ingest job, saved searches, alerts, `/sources` and the aggregator webhook.
3. `cd ims-os-kit && node --test tests/*.test.js`. 41 tests: 18 for the existing Growth module and 23 for the portals. The full kit has 163, all passing.
4. The connectors have not yet been run against the live portal APIs. Do section 10 from your own servers before switching portals on.
