# iMS OS Tender module v2

A drop-in replacement for the current Tender Hub at `/tender`. Users give three answers and upload the pack. iMS OS then:

1. reads every requirement;
2. checks the evidence the business already holds, across 15 sources (13 iMS OS modules plus the Tender Facts and Library);
3. decides whether to bid;
4. drafts every answer with numbered sources;
5. turns gaps into owned tasks with a fix route;
6. blocks export until a director signs off, then gives the buyer's own template filled in, plus a Word document and a PDF for the portal;
7. learns from the result.

Open `index.html` in a browser for the working module, with sample data, and the developer handover. Start with **For developers**.

| File | What it is |
|---|---|
| `engine.js` | All rules: pack reading, matching, freshness, bid/no-bid, gaps, guards, readiness, learning, audit chain, routing. Pure, no dependencies. |
| `sources.js` | The registry of data sources: what each module supplies, its path, freshness rule and the question types it answers. |
| `ims-tender.js` | `<ims-tender>` custom element: the whole UI, including the first-run step-by-step guide. |
| `provider.js` | `DemoProvider` (sample data) and `LiveProvider` (calls only `/api/v1/tender/v2/*` and the existing ALICE runner). |
| `alice/PROMPTS.md`, `alice/schemas.json` | ALICE system prompt, 10 task prompts, output schemas, guards and the release gate. |
| `server/snapshot.js` | Reference backend: builds the evidence snapshot from the other modules, read only. |
| `server/migration.sql` | Additive tables `tender_v2_*` only. Nothing existing is altered. |
| `server/openapi.yaml` | The new endpoints. Existing tender endpoints are unchanged. |
| `export/` | Submission files after sign-off: fills the buyer's own Word or Excel template (`docx.js`, `xlsx.js`), builds the Word response document and the PDF (`pdf.js`), and a ZIP reader/writer (`zip.js`). No dependencies. |
| `server/export.js` | Reference endpoint for `POST /tender/v2/tenders/{id}/export`: refuses before sign-off, makes the PDF with LibreOffice (falls back to `pdf.js`), hashes and audits each file. |
| `samples/` | `WMCA-ITT-2026-118.docx`, a sample buyer template, and the script that makes it. |
| `sample-data.js` | Sample organisation, pack, library and history used by the demo and tests. |
| `../tests/tender.test.js` | 23 tests (run with `node --test tests/*.test.js` from the kit folder). |
| `build.py`, `page.html` | Rebuild `index.html` after any change: `python3 tender/build.py`. |

How to deploy safely:
- Flag `tender_v2` is off by default.
- Roll out per organisation.
- `tender_v2_kill` sends everyone back to the classic hub.
- `?classic=1` always opens the classic hub.
- Rollback = flag off.
