# ALICE chat cost: tracker

Goal: cut what ALICE chat costs without making her answers worse, and move off
`gpt-4o` before OpenAI shuts it down on **14 January 2027**.

> 🚨 Never bulk-run paid AI calls (see `CLAUDE.md`). Every check here is free:
> fake models only. The quality check is done by hand, by the owner.

| Phase | What | Status |
|---|---|---|
| 0 | Owner: dashboard limits, new keys, check production's model | **Open** |
| 1 | Record real usage, daily limits | Built 2026-12-17 |
| 2 | Prompt order that the provider can cache | Next |
| 3 | Chat on `gpt-6.2-sol`, other features on `gpt-6-luna` | Next |
| 4 | Check by hand, roll out (target: live by 5 January) | Open |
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
