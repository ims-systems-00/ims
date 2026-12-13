import { z } from "zod";
import { LIVE_MODULES, LIVE_STANDARDS } from "../types";

export const healthQuerySchema = z.object({
  standard: z.enum(LIVE_STANDARDS).optional(),
});

export const moduleParamSchema = z.object({
  module: z.enum(LIVE_MODULES),
});

export const adviceQuerySchema = z.object({
  module: z.enum(LIVE_MODULES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(3),
});

export const adviceIdParamSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

/**
 * L30 (release 4 Dec 2026): a snooze says why and until when. `until` is a
 * date (YYYY-MM-DD) up to MAX_SNOOZE_DAYS ahead; `days` is still accepted
 * for older clients, but the reason is always required.
 */
export const MAX_SNOOZE_DAYS = 90;
export const snoozeBodySchema = z
  .object({
    reason: z
      .string({ message: "Say why you are snoozing this" })
      .trim()
      .min(3, "Say why you are snoozing this")
      .max(300),
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "End date must be YYYY-MM-DD")
      .optional(),
    days: z.number().int().min(1).max(MAX_SNOOZE_DAYS).optional(),
  })
  .refine((v) => v.until || v.days, { message: "Choose when the snooze ends", path: ["until"] });

export const journeyStepParamSchema = z.object({ step: z.string().min(1).max(40) });
export const journeyStepBodySchema = z.object({ done: z.boolean().default(true) });

export const actionCentreQuerySchema = z.object({
  scope: z.enum(["mine", "all"]).default("mine"),
});

export const activityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

/** Action Centre v2: the clause the fix was for (the item may be gone). */
export const verifyFixBodySchema = z.object({
  clause: z.string().trim().max(20).optional().nullable(),
});
