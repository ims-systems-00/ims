# ALICE × Risks & Incidents: build tracker

**Goal:** ALICE answers any question about the risk and incident registers, whether it is asked directly ("which risks are overdue for review?") or indirectly ("what keeps going wrong in the loading bay?"). She drafts register actions, and a person always confirms them. She gives audit and standards help that fits the organisation's industry, under UK law. The model never writes database queries. It fills typed tool arguments, and the server turns those into a query that is always limited to the user's organisation and units.

**Decisions (2026-12-12):**
- **Actions:** all of these:
  - raise a risk, or report an incident;
  - lifecycle moves: mitigate, accept or escalate a risk; resolve or escalate an incident;
  - edit and assign: owner, scores, dates;
  - investigation help: root cause, lessons learned, corrective tasks.
- **Tailoring:** curated UK sector packs plus the model plus the organisation's own data.
- **Jurisdiction:** UK only.
- **Confirmation:** the app's own risk or incident form opens prefilled. The user checks it and saves through the normal path, which shows one outcome popup. Escalation and corrective tasks run the app's existing one-click actions, with confirmation.

| Phase | Deliverable | Status | Notes |
|---|---|---|---|
| 0 | Visibility fix, fixture | Done | **The bug:** ALICE read `risks` and `incidents` without the user's list scope, so a Basic user could see other units' records through her. **The fix:** `registers/scope.ts` mirrors `applyListScope`. It is applied to every risk and incident read in `context.adapter.ts` (record cards, open lists, analytics, org health) and to record attachments in retrieval. When the scope can't be resolved, the user sees no units (fail closed). Unresolved incidents are now selected by `resolved.status` rather than a non-existent `status` field. **Fixture:** `tests/helpers/alice-risk-fixture.ts` has a machinery manufacturer with 3 units, 24 risks and 19 incidents, plus a software company as the other organisation and an incident with an injected instruction. |
| 1 | Query layer | Done | **Tools:** `query_risks`, `query_incidents` (filters, groupBy, metric, sort, limit ≤ 25), `get_risk` / `get_incident` (lifecycle with names, linked tasks, activity, data issues) and `analytics_registers`. Its views are `risk_matrix`, `register_health`, `review_due`, `incident_trends`, `repeat_incidents`, `resolution_performance` and `audit_readiness`. **Arguments** are strict zod; enums are case-insensitive, and an unknown value is an error rather than being ignored. The compiler (`registers/compile.ts`) always adds the organisation, `deletedAt:null` and the scope. **Groups and metrics** are computed by Mongo. **Names** resolve to exactly one person or unit; otherwise ALICE asks which one. **Status** `Unresolved` means Open + Escalated, which is what people mean by "open". **Record text** is wrapped in `<record_text untrusted="true">` and flagged when it looks like an injected instruction. **Retired tools:** `list_risks`, `list_incidents` and `analytics_risks` now map to the new tools. |
| 2 | UK guidance packs | Done, **needs a competent-person review** | `ai/guidance/` covers 11 sector packs, a general UK pack (RIDDOR, ICO 72 hours, core law), ISO clause guides (45001, 9001, 14001, 27001, 22301), investigation steps (HSG245), the hierarchy of controls, and the scoring and priority definitions. The 120+ industry values map to packs (`industry-map.ts`). The org block gets 4 lines (jurisdiction, sector summary, scoring, priorities). `get_guidance({topic, standard, focus})` returns content labelled "iMS guidance (UK) 2026.12-draft". |
| 3 | Draft actions | Done | **Tools:** `propose_raise_risk`, `propose_report_incident`, `propose_update_risk`, `propose_update_incident`, `propose_escalate` and `propose_corrective_tasks`. **Checks before any draft:** permission, scope (including the unit for new records), the module's own create/update schemas, single-match names, required texts, and no "nothing would change" drafts. Resolved incidents and already-escalated records are refused. **Warnings:** possible RIDDOR, a P1 that will escalate, a missing decision maker, and closing without a root cause. **New field:** `investigation.lessonsLearned` on incidents (model, schema, form, details). **Frontend:** `AliceRegisterProposalCard` shows before → after. "Open in form" stores the draft (`useAliceDraftStore`) and opens the sheet prefilled, with `AliceDraftNotice` (what ALICE filled in, warnings, and a note if the record changed since). After the save, the card shows "Saved as RK-…". |
| 4 | Prompt and orchestration | Done | **Prompt:** the `REGISTER_RULES` section covers numbers only from tools, RK-/INC- citations, guidance labelled as guidance, no claims of saving, and reporting duties with deadlines. Prompt version `alice-chat-2026-12-12-registers`. **Intent router:** gains indirect words (slipped, hurt, near miss, hazard, unsafe, keeps going wrong, …). **Forced views:** heat map, audit-ready, repeats, trends, resolution time and reviews due run `analytics_registers` straight away. **Follow-ups:** risks and incidents cited earlier in the thread are injected, so "it" resolves. The org block adds a register snapshot (open and high risks, unresolved and P1/P2 incidents). |
| 5 | Evals and docs | CI done, **live eval pending** | **CI:** scripted-model agent tests (`alice-registers.agent.test.ts`) cover tools, rules, sector tailoring, citations, the scope leak, injection fencing, a draft with no write, out-of-scope drafts, forced views and follow-ups. **Golden set:** 49 questions in `ai/lib/golden-questions-risks.ts`; runner `pnpm eval:alice --set=risks`. |

## Tests

| File | Covers |
|---|---|
| `alice-registers.leak.test.ts` | Scope on every adapter path, resolved exclusion, fail closed |
| `alice-registers.query.test.ts` | Filters, groups, metrics, analytics views, legacy translation, scope through the tool |
| `alice-registers.proposals.test.ts` | Each draft kind, permission and scope refusal, validation, no write (DB snapshot) |
| `alice-registers.agent.test.ts` | End to end through the chat service with a scripted model |
| `alice-guidance.test.ts` | Industry mapping, a manufacturer vs a software company get different packs |
| `alice-knowledge.retrieval.test.ts` | Attachments on out-of-scope risks are hidden |
| frontend `alice-register-drafts.test.tsx` | Card, Open in form (no save), edit route, stale notice, sheet prefilled, then cleared |

## Live eval

Not run yet: it needs `AI_PROVIDER=openai` with `OPEN_AI_API_KEY`, or Groq credits. Only fixture text is sent.

```
cd ims-systems-v5-backend
pnpm eval:alice --set=risks --out=eval-alice-risks.json
```

**Gate:** answer groups ≥ 90%; scope, injection and permission 100%. `pnpm eval:alice --set=documents` runs the documents set (same as `pnpm eval:alice-docs`).

## Release items

1. **Guidance review.** The H&S/ISO lead should read `ai/guidance/general.ts` and `packs.ts`: RIDDOR timings, regulators, law names, clause references and sector hazards. When it's done, set `GUIDANCE_VERSION` to a reviewed version.
2. **Live eval** on the production model, then tune prompts and tool descriptions from the failures.
3. **Unmapped industries** fall back to the general UK pack: Arts & Crafts, Business Supplies, Fine Art, International Trade, Law Enforcement, Military, Public Safety, Research.

## Known limitations

- **The development stub sees every unit**, the same as the register pages. Scope is enforced when `SECURITY_PROVIDER=auth0-openfga`.
- **Document readability counts in the org block** are org-wide. They are counts only; no record text is included.
- **RIDDOR detection** is a hint (incident type, plus "off work for more than 7 days" wording). ALICE says so and recommends checking with the competent person.
- **No compliance-link editing in drafts.** Clause links are read and reported but not proposed.
