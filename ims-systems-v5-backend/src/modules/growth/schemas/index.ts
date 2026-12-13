import { z } from "zod";
import { UK_REGIONS, type UkRegion } from "../lib/regions";
import { PASS_REASONS } from "../types";

const money = z.number().min(0).max(1e12).nullable();
const words = z.array(z.string().trim().min(2).max(80)).max(60);

export const settingsBodySchema = z
  .object({
    enabled: z.boolean(),
    cpv: z.array(z.string().trim().regex(/^\d{2,8}$/, "CPV codes are 2 to 8 digits")).max(60),
    keywords: words,
    regions: z
      .array(z.enum(Object.keys(UK_REGIONS) as [UkRegion, ...UkRegion[]]))
      .max(12),
    minValue: money,
    maxValue: money,
    minDays: z.number().int().min(0).max(120),
    excludeKeywords: words,
    competences: z
      .array(
        z.object({
          term: z.string().trim().min(2).max(80),
          competencyKey: z.string().trim().min(1).max(120),
        })
      )
      .max(60),
  })
  .refine((s) => !s.enabled || s.cpv.length + s.keywords.length > 0, {
    message: "Add at least one CPV code or keyword before turning Growth on",
  })
  .refine(
    (s) => s.minValue === null || s.maxValue === null || s.minValue <= s.maxValue,
    { message: "Minimum value is above the maximum" }
  );

export const passBodySchema = z.object({
  reason: z.enum(PASS_REASONS),
  note: z.string().trim().max(500).optional(),
});
export const idParamSchema = z.object({ id: z.string().trim().min(1).max(60) });
