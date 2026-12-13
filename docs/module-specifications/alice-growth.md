# ALICE Growth

**Status:** Phases 0, 1 and 2 built; the feed is off by default. Phases 3 and 4 not started.

**Source:** concept prototype `ims-systems-v5-frontend/src/assets/ims-os-alice-growth.html` (sample data, simulated actions).

## Purpose

Growth turns compliance records into won work.

| Area | Outcome |
| --- | --- |
| Opportunities | Public tenders the organisation can win, scored with reasons |
| Questionnaires | Buyer forms answered from live evidence, approved by a person |
| Trust centre | One revocable link that shows chosen evidence to buyers |
| Renewal saver | Insurance renewal evidence pack for the broker |

## Rules

1. Code calculates scores. ALICE only explains them.
2. Nothing goes to an outside party without a person's approval.
3. Every claim cites a record. Unknown is shown as unknown, never as a pass.
4. The interface names only the sources that were really checked.

## Decisions

- **Start bid:** create the bid from the notice. If the pack cannot be downloaded, link to the buyer portal and ask for an upload.
- **Trust centre:** off by default, unlisted link. Documents need a verified email. Viewers are named only after verification.
- **Access:** all organisations, normal role permissions, with an on/off setting.

## Phases

| Phase | Scope |
| --- | --- |
| 0 | Tender: outcome, contract value, insurance and accreditation fields, file reading, attachment choice |
| 1 | Notice feed, pre-filter, fit score, Start bid |
| 2 | Questionnaires from live evidence |
| 3 | Trust centre |
| 4 | Renewal saver |

## Phase 0 behaviour

- **Outcome** (won, lost, withdrawn, no award) is separate from bid status, which derives from its questions.
- **`sourceNoticeId`** is set by server code only and is unique per organisation.
- **Attachments:** a person chooses the certificates to send. By default a questionnaire sends those it cites; a tender sends all stored certificates. If a chosen file cannot be read, nothing is sent.
- **Files:** up to 25 MB, read from storage by a key issued to the same organisation. Text PDFs up to 300 pages are read. Scanned PDFs, `.doc` and `.xls` are refused with a clear message.

## Phase 1 behaviour

- **Feed:** Find a Tender and Contracts Finder, once a day after 04:00 UTC, when `GROWTH_FEED_ENABLED=true`. First run reads 45 days. Contact details are not stored.
- **Never send `stages` to Find a Tender:** it silently removes every Procurement Act 2023 notice. Notices are selected by tag.
- **Match, then fit.** Match (work type, region, value, time) decides what is shown and in what order. Fit is a percentage only when at least 3 requirements could be checked. Most notices state none, so fit usually appears after the pack is uploaded.
- **Unknown:** if an organisation has recorded nothing of a kind (for example no insurance), those requirements are unknown, not failed. "Or equivalent" requirements are never failed for a missing certificate.
- **Start bid** creates one bid per notice. Contracts Finder refuses automated file downloads, and other packs sit on buyer portals, so files are linked for a person to open and upload. The import stops at the first refusal.
- **Permissions:** read for members, update to start or pass, manage to change the profile.
- **ALICE:** at most `GROWTH_AI_DAILY_CAP` calls a day for all organisations. Quotes and numbers it returns are checked against the notice.

## Phase 2 behaviour

- **Order of answers:** live records, then approved library wording, then ALICE. Live answers are written by code and ALICE is not asked.
- **Live records answer:** company number, ISO certificates, insurance, training in date, LOLER/PUWER/PSSR inspections, incident counts, published policies, single-year turnover from company facts. Each shows its record and the day it was read.
- **Never answered for a person:** enforcement and legal history, references, RIDDOR and frequency rates (until Phase 4), multi-year turnover, questions that ask several things. The gap says why.
- **Never "No", never a guessed "Yes".** A "Yes" needs a live record or approved, in-date wording. Figures ALICE was not given are rejected.
- **Organisation-wide figures** are read with the user's own permission for each module. A section that cannot be read gives a gap, not a zero.
- **Approval:** bulk approval covers accepted and edited answers. Drafts are approved only when listed. Answers marked "needs input" or with text left in brackets cannot be approved.
- **Library:** live figures are never learned, because they go out of date.
- **Sending:** preview first, then send that version only. If anything changed, or a live answer no longer matches its record, nothing is sent. One send at a time; a sent questionnaire cannot be changed or sent again.
- **Unconfirmed send:** not retried. After 10 minutes an approver may unlock it, having checked with the buyer.
- **Not marked submitted** when email is off or the organisation is paused.
- **Saving:** versioned. Drafting keeps edits that people make while it runs.

## Out of scope

Connected mailboxes, framework portals, portal auto-submission, exact distances, automatic win/loss weighting, OCR, billing.
