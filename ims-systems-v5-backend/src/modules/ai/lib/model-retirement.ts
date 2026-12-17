/**
 * Days OpenAI switches models off, from its deprecations page on 2026-12-17
 * (https://developers.openai.com/api/docs/deprecations.md). After that day
 * every request fails, so preflight and startup check the configured models.
 */

const SHUTDOWN: Record<string, string> = {
  "gpt-3.5-turbo": "2026-10-23",
  "gpt-4": "2026-10-23",
  "gpt-4-turbo": "2026-10-23",
  "gpt-4.1-nano": "2026-10-23",
  o1: "2026-10-23",
  "o3-mini": "2026-10-23",
  "o4-mini": "2026-10-23",
  "gpt-5": "2026-12-11",
  "gpt-5-mini": "2026-12-11",
  "gpt-5-nano": "2026-12-11",
  "gpt-5-pro": "2026-12-11",
  "gpt-4o": "2027-01-14",
  "gpt-4o-mini": "2027-01-14",
  "gpt-4.1": "2027-01-14",
  "gpt-4.1-mini": "2027-01-14",
  "gpt-5.1": "2027-04-01",
  "gpt-5.4-nano": "2027-04-01",
};

/** The day a model stops working (YYYY-MM-DD), or null when none is announced. */
export function modelShutdownDate(model: string | null | undefined): string | null {
  const id = (model ?? "").trim().toLowerCase();
  return SHUTDOWN[id] ?? SHUTDOWN[id.replace(/-\d{4}-\d{2}-\d{2}$/, "")] ?? null;
}
