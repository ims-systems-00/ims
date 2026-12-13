import { z } from "zod";
import { NAV_SUMMARY_IDS } from "../types";

/** `?modules=risks,audits`; omitted = all. */
export const navSummaryQuerySchema = z.object({
  modules: z
    .string()
    .transform((value) => [...new Set(value.split(",").map((id) => id.trim()))])
    .pipe(z.array(z.enum(NAV_SUMMARY_IDS)))
    .optional(),
});
