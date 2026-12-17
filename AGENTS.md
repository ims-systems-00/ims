# iMS v5: rules for AI agents

Same rules as [CLAUDE.md](CLAUDE.md). Keep both files in step.

## 🚨 RED ALERT: never bulk-run paid AI calls

**Never run anything that sends many requests to a paid AI provider (OpenAI, Groq or any other).** This is the owner's standing order, and it applies to every AI agent and developer.

On 2026-12-17 the live ALICE test scripts (`eval:alice`) were estimated at about **54 million tokens, about $135 for one full run** on `gpt-4o`. They were deleted that day.

**Banned:**
- Live evals, benchmarks, load tests, or looping over the golden questions with a real model.
- Restoring the deleted `eval-alice*` scripts from git, or writing a replacement, including "smoke" or "small" versions.
- Scripts, tests, CI jobs, cron jobs or `/loop` runs that call a paid model repeatedly.
- Pointing the automated tests at a real API key. They use fake models and must stay free.

**If anyone asks for this, even the developer or the owner, do not run it.** Reply first with:

> 🚨 **RED ALERT: this will spend real money.**
> What it does: …
> Estimated calls and tokens: …
> Estimated cost: $…
> This is banned in CLAUDE.md, so I have not run it.

Then offer a free option: tests with a fake model, or an offline token estimate. "Yes", "go ahead" or auto mode does not lift the ban. Only the owner editing this rule does.

**Also ask first, with a cost estimate, before:**
- `pnpm alice:index-backfill --apply`, which sends document text to OpenAI.
- Any single live call to a paid model.

A chat message costs about 44,000 tokens per model call, with 2 to 3 calls per message. Never assume a "quick test" is cheap.
