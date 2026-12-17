/**
 * Tool arguments for ALICE's inventory query layer (assets, inspections,
 * stock). The model fills these; inventory-compile.ts turns the stored-field
 * filters into Mongo from a whitelist, and inventory-service.ts computes the
 * derived states (due, ok to use, stock flags) with the module's own rules.
 * Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { CATEGORIES } from "../../inventory/lib/inventory-rules";
import {
  INVENTORY_CHECK_RESULTS,
  INVENTORY_CRITICALITIES,
  INVENTORY_STAGES,
} from "../../inventory/types";
import { clampedInt } from "../tools/schemas";
import { enumList, enumOne, text } from "./schemas";

export const INVENTORY_CATEGORY_NAMES = CATEGORIES.map((c) => c.name) as unknown as readonly [string, ...string[]];

/**
 * Category by name or id ("lifting" → "Lifting equipment"), case-insensitive.
 * An unknown value is an error, like every other enum.
 */
function categoryList() {
  const byKey = new Map<string, string>();
  for (const c of CATEGORIES) {
    byKey.set(c.name.toLowerCase(), c.name);
    byKey.set(c.id.toLowerCase(), c.name);
  }
  return z.preprocess(
    (raw) => {
      if (raw == null || raw === "") return undefined;
      const list = Array.isArray(raw) ? raw : [raw];
      return list.map((v) => (typeof v === "string" ? (byKey.get(v.trim().toLowerCase()) ?? v) : v));
    },
    z.array(z.enum(INVENTORY_CATEGORY_NAMES)).min(1).optional()
  );
}

/**
 * A check's state, the app's rule: overdue = next due date passed; due_soon =
 * due within the organisation's lead days; never = no last check and no
 * purchase date to start from; ok = otherwise.
 */
export const CHECK_STATES = ["overdue", "due_soon", "never", "ok"] as const;
/**
 * Stock flags, each independent (the app's own state shows only one, and hides
 * "low" behind expiry). ok = none of the others.
 */
export const STOCK_FLAGS = ["low", "expired", "expiring", "no_minimum", "ok"] as const;

const flag = z.boolean().optional();

export const queryAssetsArgsSchema = z.object({
  /** Exact asset tag, e.g. LE-0201. */
  tag: text(20),
  /** Words in tag, name, serial, make/model, location or custodian. */
  text: text(200),
  category: categoryList(),
  /** Default: every stage except Disposed. */
  stage: enumList(INVENTORY_STAGES),
  criticality: enumList(INVENTORY_CRITICALITIES),
  location: text(120),
  custodian: text(120),
  noCustodian: flag,
  informationAsset: flag,
  okToUse: flag,
  labelPrinted: flag,
  /** Any of the asset's checks in one of these states. */
  checkState: enumList(CHECK_STATES),
  /** Limit checkState / dueWithinDays to this check, e.g. "PAT". */
  checkName: text(80),
  /** Any check due within N days (overdue included). */
  dueWithinDays: clampedInt(1, 730).optional(),
  warrantyEndsWithinDays: clampedInt(1, 730).optional(),
  includeDisposed: flag,
  groupBy: enumOne(["category", "stage", "location", "criticality", "custodian", "next_due_state"] as const),
  metric: enumOne(["count", "sum_cost"] as const),
  sort: enumOne(["next_due_asc", "tag_asc", "cost_desc", "updated_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryAssetsArgs = z.infer<typeof queryAssetsArgsSchema>;

export const queryInspectionsArgsSchema = z.object({
  state: enumList(CHECK_STATES),
  /** Check name, e.g. "Calibration", "Thorough examination", "PAT" (contains). */
  checkName: text(80),
  category: categoryList(),
  tag: text(20),
  text: text(200),
  location: text(120),
  /** Due within N days (overdue included). */
  dueWithinDays: clampedInt(1, 730).optional(),
  lastResult: enumList(INVENTORY_CHECK_RESULTS),
  /** Who signed the last check (contains). */
  lastByName: text(120),
  /** Only checks that need a listed competent person. */
  gatedOnly: flag,
  /** Gated checks whose last signer is not on the competent-persons list. */
  signedByUnlisted: flag,
  groupBy: enumOne(["check", "category", "state", "month", "last_by", "location"] as const),
  sort: enumOne(["due_asc", "due_desc", "tag_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryInspectionsArgs = z.infer<typeof queryInspectionsArgsSchema>;

export const queryStockArgsSchema = z.object({
  /** Any of these flags. */
  flag: enumList(STOCK_FLAGS),
  /** Expiring within N days (default: the organisation's lead days). */
  expiringWithinDays: clampedInt(1, 730).optional(),
  /** Exact stock code, e.g. GL-NIT-L. */
  code: text(40),
  /** Words in code, name or batch. */
  text: text(200),
  location: text(120),
  groupBy: enumOne(["location", "flag"] as const),
  sort: enumOne(["expiry_asc", "shortfall_desc", "code_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryStockArgs = z.infer<typeof queryStockArgsSchema>;

export const getAssetArgsSchema = z
  .object({
    tag: text(20),
    id: text(64),
    /** Alias the model sometimes uses for the tag. */
    reference: text(40),
  })
  .refine((a) => a.tag || a.id || a.reference, { message: "Give the asset tag (e.g. LE-0201)." });
export type GetAssetArgs = z.infer<typeof getAssetArgsSchema>;

export const getStockItemArgsSchema = z
  .object({
    code: text(40),
    id: text(64),
    reference: text(40),
  })
  .refine((a) => a.code || a.id || a.reference, { message: "Give the stock code (e.g. GL-NIT-L)." });
export type GetStockItemArgs = z.infer<typeof getStockItemArgsSchema>;

export const INVENTORY_VIEWS = [
  "inspection_plan",
  "stock_health",
  "failures_and_faults",
  "register_readiness",
  "competence_coverage",
] as const;

export const analyticsInventoryArgsSchema = z.object({
  view: enumOne(INVENTORY_VIEWS).pipe(z.enum(INVENTORY_VIEWS)),
  /** inspection_plan: due within N days (default lead days). failures_and_faults: lookback (default 365). */
  days: clampedInt(1, 1095).optional(),
  /** inspection_plan grouping. */
  groupBy: enumOne(["check", "category", "location", "last_by"] as const),
  category: categoryList(),
  location: text(120),
});
export type AnalyticsInventoryArgs = z.infer<typeof analyticsInventoryArgsSchema>;

/** One category, by name or id; arrays are not accepted here. */
function categoryOne() {
  return categoryList().transform((v) => v?.[0]).pipe(z.enum(INVENTORY_CATEGORY_NAMES).optional());
}

/**
 * Who may sign a check. Give an asset tag (its category is used), or a
 * category, or just a check name ("LOLER", "PAT", "calibration") when it
 * belongs to one category. `person` asks for a verdict on that name.
 */
export const checkCompetenceArgsSchema = z
  .object({
    tag: text(20),
    category: categoryOne(),
    check: text(60),
    person: text(120),
  })
  .refine((a) => a.tag || a.category || a.check, { message: "Give an asset tag, a category or a check name." });
export type CheckCompetenceArgs = z.infer<typeof checkCompetenceArgsSchema>;
