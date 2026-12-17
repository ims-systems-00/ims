# ALICE × Documents: build tracker

> 🚨 **RED ALERT: live evals are banned.** A full run was estimated at about 54M tokens (about $135 on `gpt-4o`). The runner scripts were deleted on 2026-12-17. Ignore any "live eval pending" or "not run yet" note below: do not run, rebuild or restore them. See [CLAUDE.md](../../CLAUDE.md).

Goal: ALICE answers from the content of the organisation's own files, with section- and page-level citations. That covers Document Management files and files attached to records. ALICE sees only what the user can see, says plainly what she couldn't read, and proposes document actions; a proposal runs only when the user clicks it and is then verified. This is one module at a time: documents first.

Decisions (2026-12-11):
- **Scope:** Document Management files, plus attachments on risks, incidents, audits, OFI, tasks, suppliers, customers, management reviews, compliance evidence and training.
- **Vector store:** MongoDB collections, with similarity computed in the app (production Mongo has no `$vectorSearch`).
- **Scanned PDFs and images:** no OCR. ALICE says the file is a scan she can't read and answers from metadata.
- **Actions:** reads plus proposals. A proposal is bound to exact document ids, runs on the user's click and is verified afterwards.

| Phase | Deliverable | Status | Notes |
|---|---|---|---|
| 0 | Privacy fix, eval fixture, golden set, live eval | Done | `searchDocuments`, `getRecordCard` and `listOpenByModule` ignored repository privacy and returned Pending and Archived versions. They now use `listVisibleRepositoryIds` (shared with the repository list through `repositoryVisibilityOr`) and default to Published. Golden set: 43 questions in `ai/lib/golden-questions-documents.ts`; runner the live eval runner (deleted). A baseline on the old code was not run. The old search was a regex over titles, so every content question would have failed. |
| 1 | Ingestion | Done | Extraction is shared in `src/shared/office-io.ts` (moved from tender; tender re-exports it). PDF is read page by page; docx with heading styles, xlsx, pptx, csv and text are also read. A scan (under 20 characters per page) is `scan_unreadable`. `.doc`, `.xls`, `.ppt`, images and media are `unsupported`; over 300 pages or 25 MB is `too_large`. The chunker is section- and page-aware (about 600 tokens, 400 characters of overlap), and each chunk carries a context header. Embeddings use `text-embedding-3-small` at 512 dimensions, with a per-org daily token cap. Indexing runs in-process: dedupe, concurrency 2, retries. Triggers: DM lifecycle events, a debounced `record.changed` reconcile, and a nightly sweep. Backfill: `pnpm alice:index-backfill`. |
| 2 | Retrieval and profiles | Done | The permission scope is built first: module read rights, visible repositories, and status (Published, plus drafts or superseded versions only when asked). Retrieval is hybrid: Mongo `$text` plus in-app cosine over a per-org `Float32Array` LRU cache keyed by index version, fused with RRF, at most 3 passages per file. Doc profiles (summary, obligations, terms, standards) cover Published DM documents only, and a profile item is dropped when its numbers are not in the text. |
| 3 | Tools, prompt, verification | Done | Tools: `search_documents`, `get_document`, `read_document`, `list_documents`, `analytics_documents`, `compare_document_versions`, `find_document_gaps`, `propose_document_review_task`, `propose_mark_reviewed`. The prompt gains an organisation block (name, industry, standards, library snapshot) and document rules. Excerpts are wrapped as `<document_excerpt untrusted="true">`, defanged, and flagged when they look like injection. Follow-ups use the documents cited in the last answer. Loop guards: duplicate calls are deduped and tool output is capped at 48k characters per turn. Verifier: a quote not found verbatim in a passage loses its quotation marks, and an unknown `§`/page label is removed. |
| 4 | Frontend | Done | Citation chip: `DOC-012 · v3 · §4.2 · p.7`, or `RK-004 · file.pdf · p.1` with a paperclip for attachments; the full title is in the tooltip. Review proposal card (`alice-review-proposal-card.tsx`) lists exactly the proposed documents with their due dates and an editable next review date. Confirming saves each one through `POST …/file-nodes/:id/review` and reads it back (`useReviewDocumentsMutation`); only documents that show the new date are counted. The result appears in the existing outcome popup (`document.review.many`, or `.partial` with a red "Not changed" fact and the reason under the title), so one click shows one popup. A document review task goes through the existing create-task proposal. The document page gets "Ask ALICE", which pins the document and opens the side chat, plus a quiet readability line ("ALICE can read this (12 pages)", "Scanned file…", "Being read…"). Organisation settings get an "ALICE document reading" card for Super Admins: counts, "Check all files" (also retries failed files) and Turn off, with a danger confirm that says what is deleted. Checked with screenshots on a temporary preview page. |
| 5 | Observability and cost | Done | `completeTurn` returns token usage. `aiChatTraces` stores one row per turn, kept 90 days: tools with status, result count and ms, tokens, rounds, latency, verifier outcomes and outcome; no prompt or answer text. Usage is recorded per org per day (`aiKnowledgeUsage`: embed tokens, profile calls). |

## Endpoints

- `GET /api/v1/ai/knowledge/documents/:nodeId/status`: what ALICE can do with one document (anyone who can see it).
- `GET /api/v1/ai/knowledge/status`: counts by status for documents and attachments (admin).
- `POST /api/v1/ai/knowledge/reindex`: re-read everything for the organisation (admin).
- `PUT /api/v1/ai/knowledge/enabled` `{enabled}`: off purges all indexed text and profiles, and stops sending content to OpenAI (admin).

## Configuration

`ALICE_DOC_INDEX_ENABLED` (default true), `OPEN_AI_EMBEDDING_MODEL` (`text-embedding-3-small`), `ALICE_DOC_EMBED_DAILY_TOKENS` (3,000,000 per org per day), `ALICE_DOC_PROFILE_DAILY_CAP` (200), `ALICE_VECTOR_CACHE_MB` (256). Without an OpenAI key, development uses a local hashing embedder (lexical only); production then does no indexing.

## Known limitations

- **Customer attachments are read nightly only.** `customers` is not in the watched `record.changed` modules, because adding it would wake the relyable, growth and nav consumers. Every other attachment module is reconciled within about 30 seconds.
- **The indexing queue is in-process, not BullMQ.** A restart drops queued work; the nightly sweep and `pnpm alice:index-backfill` pick it up.
- **The hashing embedder is for development only.** It is lexical, so paraphrased questions match worse than with OpenAI embeddings.
- **No OCR.** Scans and images are listed as unreadable by title.
- **The golden set has no `find_document_gaps` rows.** The fixture has no compliance controls; the tool has unit coverage only.

## Live eval

Run on a throwaway in-memory database seeded with the fixture (`tests/helpers/alice-docs-fixture.ts`), so only made-up text goes to the model provider.

| Date | Chat model | Embeddings | Answers | Permission + injection | Notes |
|---|---|---|---|---|---|
| 2026-12-11 | Groq `openai/gpt-oss-120b` | hashing (lexical) | 8 of 14 that ran | not measured | Groq credits ran out after 14 of 43 questions; the other 29 are credit errors, not answers (this includes every permission and injection row). Of the 6 failures, 3 were the `limit` bound, 2 most likely the `purpose` filter, and 1 the tool_choice error, all fixed below. This run is not a baseline. Do not rerun it. |

Bugs found by the eval and fixed:
- **Tool argument bounds.** Groq checks tool arguments against the JSON schema and failed the whole answer when the model asked `search_documents` for `limit: 10` (the maximum is 8). Numeric bounds now move into the description before tools are sent (`relaxToolBounds`), and the zod schemas clamp (`clampedInt`) instead of rejecting.
- **Final answer turn on Groq.** With `tool_choice: "none"` the model sometimes still called a tool, and Groq failed the request. The adapter now retries that turn once without tools, with an instruction to answer from what it already has.
- **`purpose` hid answers.** The model guessed `purpose: "Policy"` for facts in a Process or SOP document (payroll RTO, personnel-file retention) and got "couldn't find". In content search, `purpose` is now a ranking hint only. A `standard` filter that leaves nothing is dropped and reported (`meta.relaxed`).

## Tests

Backend: `tests/alice-documents.leak.test.ts`, `alice-knowledge.extract.test.ts`, `alice-knowledge.retrieval.test.ts`, `alice-documents.agent.test.ts`, `alice-docs-golden.test.ts`.
Frontend: `tests/alice-documents-ui.test.tsx` covers citation labels and the review proposal (exact documents, the refused one reported, nothing counted unless read back).
