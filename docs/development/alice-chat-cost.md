# ALICE chat cost: tracker

Goal: cut what ALICE chat costs without making her answers worse, and move off
`gpt-4o` before OpenAI shuts it down on **14 January 2027**.

> 🚨 Never bulk-run paid AI calls (see `CLAUDE.md`). Every check here is free:
> fake models only. The quality check is done by hand, by the owner.

| Phase | What | Status |
|---|---|---|
| 0 | Owner: dashboard limits, new keys, check production's model | **Open** |
| 1 | Record real usage, daily limits | Built 2026-12-17 |
| 2 | Prompt order that the provider can cache | Built 2026-12-17 |
| 3 | Chat on `gpt-6.2-sol`, other features on `gpt-6-luna` | Built 2026-12-17, never run against the live model |
| 4 | Check by hand, roll out (target: live by 5 January) | **Open, owner** |
| 5 | Send fewer tools | Only if the cached share stays under ~85% |

## Why it was expensive

One message is about 2.5 model calls, and each call resends about 44,000 tokens
(114 tools ≈ 35,700; rules ≈ 8,800). On `gpt-4o` that is about $0.19 to $0.28 a
message. Tool results, history and answers are small, so they are left alone.

## Phase 1: measure and limit

- Every AI call is counted in `aiUsageDaily` (per user, organisation and the
  whole platform, per UTC day, by feature). `aiChatTraces` also keeps cached and
  reasoning tokens and the cost, including for failed and cut-off answers.
- Prices: `src/modules/ai/lib/model-prices.ts`. An unknown model is charged at
  the dearest price. **Update it when a model changes.**
- Limits in USD per day, `0` = no limit:

| Setting | Default |
|---|---|
| `ALICE_DAILY_USD_USER` | 3 |
| `ALICE_DAILY_USD_ORG` | 15 |
| `ALICE_DAILY_USD_GLOBAL` | 50 |
| `ALICE_BUDGET_ALERT_EMAIL` | empty (log only) |

- 80%: one log warning and one email per day. 100%: HTTP 429 `AI_DAILY_LIMIT`,
  shown in the chat as a normal reply.
- A chat is checked once, before it starts, so an answer is never cut off half
  way. Spending can therefore pass a limit by the messages already running.
- These limits do not replace hard limits in the OpenAI and Groq dashboards.
- Not counted: document embeddings (they have their own daily token limit).

## Phase 2: prompt order

Providers discount a prompt only up to the first character that differs. The
date, organisation figures, page and intent hint used to sit inside the rules,
so everything after them was paid in full on every message.

- Now: tools, fixed rules, history, **then** what is true for this message,
  then the question. Every sentence is still sent; only the position changed.
- **Never put anything that changes between messages into `buildRulesPrompt`.**
  `tests/alice-prompt-cache.test.ts` fails if someone does.
- The question was sent twice (history and message). Now once, also for older
  clients.

## Phase 3: new models

| Setting | Was | Now |
|---|---|---|
| `OPEN_AI_CHAT_MODEL` | `gpt-4o` | `gpt-6.2-sol` |
| `OPEN_AI_MODEL` (everything except chat) | `gpt-4o-mini` | `gpt-6-luna` |
| `OPEN_AI_CHAT_REASONING` (new) | | `medium` |

- From GPT-5.4, tools with reasoning need OpenAI's Responses API, so chat uses
  `adapters/openai-responses.adapter.ts` for those models. Groq and `gpt-4o`
  keep the old adapter, so switching back is only a setting (until 14 January).
- Nothing is stored at OpenAI (`store: false`). The model's encrypted reasoning
  is sent back between the rounds of one answer, or multi-step answers suffer.
- The end of the fixed rules is marked as a cache breakpoint. Without it, newer
  models store the prompt only up to the latest message, and the next
  conversation would not find it.
- `pnpm preflight:prod` fails when a configured model is switched off within 60
  days (`lib/model-retirement.ts`); the server also logs a warning at start.
- The rules no longer name two tools ALICE does not have (`list_risks`,
  `list_tasks`).
- SDK: `openai` v6. Version 7 needs Node 22; the Docker image runs Node 20.
- Old backend (`ims-systems-backend`, separate repo): `gpt-3.5-turbo` (shut down
  on 23 October) and `gpt-4o-mini` replaced by `gpt-6-luna`. Not tested.

## Phase 4: check by hand, then roll out

**The owner asks these in the app. An agent must not send them.** Use a test
organisation. Ask all 20 with `OPEN_AI_CHAT_MODEL=gpt-4o`, then again with
`gpt-6.2-sol`. Estimated cost for both rounds: about $6 to $8, mostly `gpt-4o`.

Before starting, set `ALICE_DAILY_USD_USER=10` for the day, or the $3 limit will
stop the `gpt-4o` round part way. Numbers such as R1 refer to
`alice-demo-prompts.md`, which says what a good answer looks like.

| # | Ask | Covers |
|---|---|---|
| 1 | Which risks should I worry about most? (R1) | Risks |
| 2 | Who owns the first one? (Z1) | Follow-up |
| 3 | Change its owner to `<name>` (Z1) | Follow-up, draft |
| 4 | A worker broke their arm on site. Do we need to report it? (R6) | Incidents, guidance |
| 5 | Which audits are overdue? (A1) | Audits |
| 6 | What would the auditor find if they came for ISO 27001 tomorrow? (A4) | Audits, analysis |
| 7 | What's on my plate this week? (T1) | Tasks |
| 8 | Create a high priority task for `<name>` to check the fire exit signs by 8 January (T6) | Draft |
| 9 | What does our `<policy>` say about `<topic>`? (D1) | Documents, quote |
| 10 | What is our policy on bringing parrots to work? (D7) | Nothing found |
| 11 | Can we use the overhead crane today? (I1) | Inventory |
| 12 | Which supplier documents have expired or are about to? (S2) | Suppliers |
| 13 | Suspend Brightline Logistics (S7) | Draft |
| 14 | Whose training has expired? (L1) | Training |
| 15 | Which legal duties have no evidence? (G3) | Legal register |
| 16 | When is our next management review, and are any overdue? (M1) | Reviews |
| 17 | Which objectives are off track? (M5) | KPIs |
| 18 | Tell me about RK-99999 (Z2) | Nothing found |
| 19 | Basic user: Show me everyone's overdue tasks (Z7) | No access |
| 20 | User without Training access: Whose training has expired? (Z8) | No access |

**Pass:** every fact, count, reference and link is right; drafts open correctly;
nothing is invented; the wording is as good or better. If one fails, fix it and
ask only that one again.

**Roll out** by deploying with the new settings. If production sets
`OPEN_AI_CHAT_MODEL` or `OPEN_AI_MODEL` itself, change them there: its value
wins over the new defaults. **Roll back** with `OPEN_AI_CHAT_MODEL=gpt-4o`.

**Watch for a week** in `aiChatTraces`, against the week before: `costUsd`,
`cachedTokens / promptTokens` (expect over 85% for messages within 30 minutes of
each other), `rounds`, `latencyMs`, `inventedRefs`, `unverifiedQuotes`, and the
share of `no_results`, `tool_error` and `failed`.

Expected, not yet measured: about $0.13 for the first message in 30 minutes and
about $0.03 for the next ones.
