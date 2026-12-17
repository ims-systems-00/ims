/**
 * Daily spending limits for ALICE: per user, per organisation and for the
 * whole platform. At 80% an alert goes out; at 100% new requests are refused
 * until the next day (UTC). A limit of 0 is off.
 */

import { AppError } from "../../../shared";
import { costMicros, priceFor } from "../lib/model-prices";
import { getAiUsageModel, type AiUsageScope } from "../repositories/ai-usage.model";
import type { GptUsage, GptUsageContext } from "../types";

export const AI_WARN_AT = 0.8;
const GLOBAL_ID = "all";

export type AiBudgetAlert = {
  level: "warning" | "blocked";
  scope: AiUsageScope;
  scopeId: string;
  day: string;
  spentUsd: number;
  limitUsd: number;
};

export type AiBudgetDeps = {
  /** US dollars per day. 0 = no limit. */
  limits: Record<AiUsageScope, number>;
  /** Sent once per day per scope and level. */
  onAlert?: (alert: AiBudgetAlert) => void | Promise<void>;
  logger?: { warn: (obj: Record<string, unknown>, msg?: string) => void };
  now?: () => Date;
};

export type AiBudget = ReturnType<typeof createAiBudget>;

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

export function createAiBudget(deps: AiBudgetDeps) {
  const Usage = getAiUsageModel();
  const today = () => (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  const unknownModels = new Set<string>();

  const scopesOf = (context: GptUsageContext): Array<{ scope: AiUsageScope; scopeId: string }> => [
    ...(context.userId ? [{ scope: "user" as const, scopeId: context.userId }] : []),
    ...(context.organizationId ? [{ scope: "org" as const, scopeId: context.organizationId }] : []),
    { scope: "global", scopeId: GLOBAL_ID },
  ];

  /** True for the one caller that gets to send this alert. */
  async function claimAlert(filter: Record<string, unknown>, field: "warnedAt" | "blockedAt"): Promise<boolean> {
    const res = await Usage.updateOne({ ...filter, [field]: null }, { $set: { [field]: new Date() } });
    return res.modifiedCount === 1;
  }

  return {
    /** Refuse a new request when a limit has been reached. */
    async check(context: GptUsageContext): Promise<void> {
      const scopes = scopesOf(context).filter((s) => deps.limits[s.scope] > 0);
      if (!scopes.length) return;
      const rows = await Usage.find({ day: today(), $or: scopes }, { scope: 1, costMicros: 1 }).lean();
      const full = rows.find((r) => r.costMicros >= deps.limits[r.scope as AiUsageScope] * 1_000_000);
      if (!full) return;
      throw new AppError({
        message:
          full.scope === "user"
            ? "You've reached today's ALICE limit. You can use her again tomorrow."
            : "ALICE has reached today's limit. She'll be back tomorrow.",
        statusCode: 429,
        code: "AI_DAILY_LIMIT",
        details: { scope: full.scope },
      });
    },

    /** Count one model call. Never throws: a counting problem must not lose an answer. */
    async add(input: {
      context: GptUsageContext;
      feature: string;
      model: string | undefined;
      usage: GptUsage;
    }): Promise<void> {
      try {
        const { usage, feature } = input;
        const model = input.model ?? "unknown";
        if (!priceFor(model).known && !unknownModels.has(model)) {
          unknownModels.add(model);
          deps.logger?.warn({ model }, "No price for this AI model: the dearest known price is used for daily limits");
        }
        const cost = costMicros(model, usage);
        const day = today();
        await Promise.all(
          scopesOf(input.context).map(async (s) => {
            const filter = { ...s, day };
            const bump = () =>
              Usage.findOneAndUpdate(
                filter,
                {
                  $inc: {
                    costMicros: cost,
                    calls: 1,
                    promptTokens: usage.promptTokens,
                    cachedTokens: usage.cachedTokens ?? 0,
                    completionTokens: usage.completionTokens,
                    [`features.${feature}`]: cost,
                  },
                },
                { upsert: true, returnDocument: "after" }
              ).lean();
            // Two first calls of the day can race to create the row.
            const row = await bump().catch((e) => {
              if (isDuplicateKey(e)) return bump();
              throw e;
            });
            const limitUsd = deps.limits[s.scope];
            if (!row || limitUsd <= 0) return;
            const share = row.costMicros / (limitUsd * 1_000_000);
            const level = share >= 1 ? "blocked" : share >= AI_WARN_AT ? "warning" : null;
            if (!level || !(await claimAlert(filter, level === "blocked" ? "blockedAt" : "warnedAt"))) return;
            const alert: AiBudgetAlert = { level, ...s, day, spentUsd: row.costMicros / 1_000_000, limitUsd };
            deps.logger?.warn({ ...alert }, level === "blocked" ? "ALICE daily limit reached" : "ALICE daily limit at 80%");
            await deps.onAlert?.(alert);
          })
        );
      } catch (err) {
        deps.logger?.warn({ err, feature: input.feature }, "Could not record ALICE usage");
      }
    },
  };
}
