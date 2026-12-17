/**
 * ALICE drafts for inventory: record a check result, asset lifecycle moves,
 * create and edit assets and stock items, the competent-persons list, and
 * inspection tasks. Nothing here writes.
 *
 * Same contract as proposals.ts and audit-proposals.ts: each draft is checked
 * the way the real save would be (the `inventory` create permission, as the
 * inventory service checks for every write; the module's own zod schemas and
 * rules: validateAsset, validateStageMove, the competent-person gate) and
 * returned as a proposal. The app opens its own form prefilled; the user
 * saves it.
 *
 * Stock quantities are never drafted: they change only through stock
 * movements, which the user records themselves (decision 2026-12-14).
 * Disposal evidence, approvers and wipe certificates are never invented:
 * when one is missing ALICE is told to ask.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  addMonthsUtc,
  CATEGORIES,
  checkDefsForCategory,
  checkRows,
  daysUntil,
  startOfToday,
  TAG_PATTERN,
  toIsoDate,
  validateAsset,
  validateStageMove,
} from "../../inventory/lib/inventory-rules";
import { getInventoryAssetModel } from "../../inventory/repositories/inventory-asset.model";
import { getInventoryStockModel } from "../../inventory/repositories/inventory-stock.model";
import { toInventoryStockItem } from "../../inventory/repositories/inventory-stock.repository";
import {
  createInventoryAssetBodySchema,
  createStockBodySchema,
  moveStageBodySchema,
  recordCheckBodySchema,
  updateInventoryAssetBodySchema,
  updateStockBodySchema,
} from "../../inventory/schemas";
import {
  INVENTORY_CHECK_RESULTS,
  INVENTORY_CRITICALITIES,
  INVENTORY_STAGES,
  type InventoryAsset,
  type InventoryCheckDef,
  type InventoryStage,
  type InventoryStockItem,
} from "../../inventory/types";
import { createTaskBodySchema } from "../../tasks/schemas";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { resolveTaskAccess, withTaskVisibility } from "../../tasks/lib/visibility";
import { escapeRegex } from "./compile";
import { loadCompetenceSources, matchName, signerVerdict, trainedFor } from "./inventory-competence";
import { INVENTORY_CATEGORY_NAMES } from "./inventory-schemas";
import { assetHref, resolveCheck, settingsOf, type AliceInventory, type InventoryCtx } from "./inventory-service";
import { isResult, person, schemaIssues, type DraftResult, type RegisterDraft, type RegisterDraftChange } from "./proposals";
import { allows } from "./service";

type Row = Record<string, unknown>;
const DAY = 86_400_000;

// ── argument helpers ─────────────────────────────────────────────────────────

const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const dateText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional()
);
const ci = <const T extends readonly [string, ...string[]]>(values: T) => {
  const map = new Map(values.map((v) => [v.toLowerCase(), v]));
  return z.preprocess((v) => (typeof v === "string" ? (map.get(v.trim().toLowerCase()) ?? v) : v), z.enum(values));
};
const qty = z.coerce.number().min(0).max(10_000_000).optional();
const tag = z.string().trim().min(2).max(20);
const code = z.string().trim().min(1).max(40);
/** Category by name or id ("lifting"). */
const category = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const k = v.trim().toLowerCase();
  return CATEGORIES.find((c) => c.id === k || c.name.toLowerCase() === k)?.name ?? v;
}, z.enum(INVENTORY_CATEGORY_NAMES));

// ── tool arguments ───────────────────────────────────────────────────────────

export const proposeRecordCheckArgsSchema = z.object({
  tag,
  /** Check name or common word ("LOLER", "PAT"); default: the asset's only, or only gated, check. */
  check: opt(60),
  result: ci(INVENTORY_CHECK_RESULTS),
  /** Who carried it out: a person or lab, exactly as the user said. */
  by: opt(200),
  /** Default today. */
  date: dateText,
  ref: opt(500),
  note: opt(2000),
  reason: opt(600),
});

export const LIFECYCLE_ACTIONS = [
  "report_fault",
  "move_location",
  "quarantine",
  "maintenance",
  "return_to_service",
  "retire",
  "dispose",
  "reinstate",
  "procure",
  "commission",
] as const;
type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];

const ACTION_STAGE: Partial<Record<LifecycleAction, InventoryStage>> = {
  quarantine: "Quarantined",
  maintenance: "Under maintenance",
  return_to_service: "In service",
  reinstate: "In service",
  retire: "Retired",
  dispose: "Disposed",
  procure: "Procured",
  commission: "Commissioned",
};

export const proposeAssetLifecycleArgsSchema = z.object({
  tag,
  action: ci(LIFECYCLE_ACTIONS),
  /** report_fault: what is wrong. */
  note: opt(2000),
  /** move_location: the new location. */
  location: opt(200),
  /** Stage moves (required for retire / dispose). */
  reason: opt(1000),
  approvedBy: opt(200),
  /** dispose */
  route: opt(200),
  evidence: opt(500),
  wipeCert: opt(500),
  /** Why ALICE suggests it (shown on the card). */
  why: opt(600),
});

const assetFields = {
  name: opt(200),
  category: category.optional(),
  custodian: opt(200),
  criticality: ci(INVENTORY_CRITICALITIES).optional(),
  makeModel: opt(200),
  serial: opt(120),
  purchaseDate: dateText,
  cost: z.coerce.number().min(0).max(1_000_000_000).optional(),
  supplier: opt(200),
  warrantyEnds: dateText,
  informationAsset: z.boolean().optional(),
  safetyNotes: opt(4000),
};

export const proposeCreateAssetArgsSchema = z.object({
  /** Leave out to be offered the next free tag. */
  tag: opt(20),
  ...assetFields,
  name: z.string().trim().min(1).max(200),
  category,
  location: opt(200),
  /** Default Requested. */
  stage: ci(INVENTORY_STAGES).optional(),
  reason: opt(600),
});

export const proposeUpdateAssetArgsSchema = z.object({
  tag,
  ...assetFields,
  reason: opt(600),
});

const stockFields = {
  name: opt(200),
  location: opt(200),
  min: qty,
  max: qty,
  batch: opt(120),
  expiry: dateText,
};

export const proposeCreateStockItemArgsSchema = z.object({
  code,
  ...stockFields,
  name: z.string().trim().min(1).max(200),
  reason: opt(600),
});

export const proposeUpdateStockItemArgsSchema = z.object({
  code,
  ...stockFields,
  reason: opt(600),
});

export const proposeUpdateCompetentPersonsArgsSchema = z
  .object({
    add: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    remove: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    reason: opt(600),
  })
  .refine((a) => a.add?.length || a.remove?.length, { message: "Give names to add or remove." });

export const proposeInspectionTasksArgsSchema = z.object({
  items: z
    .array(z.object({ tag, check: opt(60) }))
    .min(1)
    .max(10),
  /** A user of the app (tasks are assigned to users). */
  assigneeName: opt(120),
  /** One due date for all; default each check's next due date, or today + 7 days when overdue. */
  dueDate: dateText,
  reason: opt(600),
});

// ── helpers ──────────────────────────────────────────────────────────────────

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const yes = (b: boolean) => (b ? "Yes" : "No");
const shown = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "boolean" ? yes(v) : String(v));

function assetRecord(asset: InventoryAsset, tab?: string, check?: string) {
  return { id: asset.id, reference: asset.tag, title: asset.name, updatedAt: asset.updatedAt ?? null, href: assetHref(asset.id, tab, check) };
}

export const stockHref = (id: string) => `/inventory?${new URLSearchParams({ view: "stock", stock: id }).toString()}`;
export const SETTINGS_HREF = "/inventory?view=settings";

function stockRecord(item: InventoryStockItem) {
  return { id: item.id, reference: item.code, title: item.name, updatedAt: item.updatedAt ?? null, href: stockHref(item.id) };
}

/** Every missing value is named, so ALICE asks for it rather than inventing it. */
function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join(", ")}. Do not make these up.` };
}

/** Next free tag for a prefix (e.g. LE → LE-0205), from the organisation's tags. */
function nextTag(prefix: string, tags: string[]): string {
  const nums = tags
    .map((t) => t.toUpperCase().match(new RegExp(`^${escapeRegex(prefix)}-(\\d{2,6})$`)))
    .filter((m): m is RegExpMatchArray => Boolean(m));
  const width = nums[0]?.[1]?.length ?? 4;
  const next = Math.max(0, ...nums.map((m) => Number(m[1]))) + 1;
  return `${prefix}-${String(next).padStart(width, "0")}`;
}

/** The prefix most used by a category's assets, if any. */
function prefixFor(categoryName: string, rows: Array<{ tag: string; category: string }>): string | null {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.category !== categoryName) continue;
    const p = r.tag.toUpperCase().split("-")[0];
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// ── drafts ───────────────────────────────────────────────────────────────────

export function createInventoryProposals(deps: { authorizer: Authorizer; inventory: AliceInventory; now?: () => Date }) {
  const { authorizer, inventory } = deps;
  const today = () => startOfToday(deps.now?.() ?? new Date());

  /** Inventory read + the create permission every inventory write checks. */
  async function writable(identity: SecurityIdentity): Promise<DraftResult | null> {
    if (!(await inventory.canRead(identity))) {
      return { status: "forbidden", message: "You do not have access to inventory." };
    }
    if (!(await allows(authorizer, identity, "inventory", "create"))) {
      return { status: "forbidden", message: "You can view inventory but not change it, so ALICE cannot draft this for you." };
    }
    return null;
  }

  async function assetOf(organizationId: string, t: string): Promise<InventoryAsset | DraftResult> {
    const asset = await inventory.findAsset(organizationId, { tag: t });
    return asset ?? { status: "not_found", message: `No asset ${t} on this organisation's register. Check the tag.` };
  }

  function checkOf(asset: InventoryAsset, check: string | undefined, ctx: InventoryCtx): InventoryCheckDef | DraftResult {
    const r = resolveCheck(asset.category, check, ctx, true);
    if ("question" in r) return { status: r.status, message: r.question, detail: { options: r.options } };
    return r.def;
  }

  // ── record a check result ──────────────────────────────────────────────────

  async function recordCheck(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeRecordCheckArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const asset = await assetOf(organizationId, args.tag);
    if (isResult(asset)) return asset;
    const ctx = await settingsOf(organizationId);
    const def = checkOf(asset, args.check, ctx);
    if (isResult(def)) return def;
    if (def.intervalMonths === 0) {
      return { status: "invalid", message: `${def.name} is an each-use check: it is recorded with "Record use" on the asset, not as a result.` };
    }
    if (!args.by) {
      return ask(["who carried out the check (a person or lab)"], `Recording ${def.name} on ${asset.tag} needs the name of who did it.`);
    }
    const at = today();
    const todayIso = toIsoDate(at);
    const date = args.date ?? todayIso;
    if (date > todayIso) return { status: "invalid", message: `The check date ${date} is in the future; the app refuses that. Record it once it has happened.` };
    const fields = {
      checkName: def.name,
      date,
      result: args.result,
      by: args.by,
      ...(args.ref ? { ref: args.ref } : {}),
      ...(args.note ? { note: args.note } : {}),
    };
    const parsed = recordCheckBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    // The one hard competence rule: the app refuses an unlisted name on a gated check.
    const sources = await loadCompetenceSources(authorizer, identity, organizationId);
    const row = checkRows(asset, ctx.leadDays, at, ctx.categoryOverrides).find((r) => r.name === def.name);
    const verdict = signerVerdict({ name: args.by, def, category: asset.category, ctx, sources, at, dueIso: row?.nextDue ?? null });
    if (!verdict.appAccepts) {
      return {
        status: "blocked",
        message:
          `"${args.by}" is not on the competent-persons list, so the app will refuse this ${def.name} record. ` +
          `Listed: ${ctx.competentPersons.join(", ")}.` +
          (verdict.didYouMean?.length ? ` Did you mean ${verdict.didYouMean.join(" or ")}?` : "") +
          " If they are competent, an admin can add them to the list first (propose_update_competent_persons).",
      };
    }

    const warnings: string[] = [...verdict.concerns];
    if (verdict.note) warnings.push(verdict.note);
    if (!args.date) warnings.push("Date set to today: change it if the check was done on another day.");
    const last = asset.checks[def.name];
    if (last?.date && date < last.date) {
      warnings.push(`The last ${def.name} on record is dated ${last.date}, after this one. Saving replaces it, so the next due date would move back.`);
    }
    if (args.result === "Fail") {
      warnings.push(
        `A Fail quarantines ${asset.tag}, raises an NCR in Incidents and notifies admins.`,
        /calibrat/i.test(def.name)
          ? "ISO 9001 7.1.5.2: review whether results measured since the last good calibration are affected, and record what you did."
          : "Take it out of use until it is repaired and passes again."
      );
    } else if (asset.stage === "Quarantined") {
      warnings.push(`${asset.tag} is quarantined: a ${args.result} returns it to In service.`);
    }
    if (args.result === "Pass with observations" && !args.note) warnings.push("Pass with observations: add the observations in the notes.");
    if (!args.ref) warnings.push("No certificate or report reference: add it, and attach the certificate file in the form.");
    else warnings.push("Attach the certificate file in the form; ALICE cannot upload it.");
    if (asset.stage === "Disposed" || asset.stage === "Retired") warnings.push(`${asset.tag} is ${asset.stage}.`);

    const nextDue = addMonthsUtc(date, def.intervalMonths);
    const stageAfter = args.result === "Fail" ? "Quarantined" : asset.stage === "Quarantined" ? "In service" : null;
    const changes: RegisterDraftChange[] = [
      { field: "checkName", label: "Check", before: null, after: def.name },
      { field: "result", label: "Result", before: last ? `${last.result} (${last.date})` : null, after: args.result },
      { field: "date", label: "Date", before: null, after: date },
      { field: "by", label: "By", before: null, after: args.by },
      ...(args.ref ? [{ field: "ref", label: "Reference", before: null, after: args.ref }] : []),
      { field: "nextDue", label: "Next due", before: row?.nextDue ?? null, after: nextDue },
      ...(stageAfter ? [{ field: "stage", label: "Stage", before: asset.stage, after: stageAfter }] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "record_check",
        module: "inventory",
        record: assetRecord(asset, "checks", def.name),
        fields,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  async function assetLifecycle(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeAssetLifecycleArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const asset = await assetOf(organizationId, args.tag);
    if (isResult(asset)) return asset;
    const record = assetRecord(asset, args.action === "report_fault" || args.action === "move_location" ? undefined : "lifecycle");
    const base = { module: "inventory" as const, record, labels: {}, ...(args.why ? { reason: args.why } : {}) };

    if (args.action === "report_fault") {
      if (asset.stage === "Disposed" || asset.stage === "Retired") {
        return { status: "blocked", message: `${asset.tag} is ${asset.stage}; the app does not take faults on retired or disposed assets.` };
      }
      if (!args.note) return ask(["what the fault is"], `Reporting a fault on ${asset.tag} needs a description.`);
      return {
        status: "ok",
        draft: {
          ...base,
          kind: "asset_lifecycle",
          fields: { action: "report_fault", note: args.note },
          changes: [
            { field: "note", label: "Fault", before: null, after: args.note },
            ...(asset.stage !== "Under maintenance" ? [{ field: "stage", label: "Stage", before: asset.stage, after: "Under maintenance" }] : []),
          ],
          warnings: [
            `Reporting a fault moves ${asset.tag} to Under maintenance and raises an NCR in Incidents.`,
            "Take it out of use until it is repaired; return it to service from its Lifecycle tab.",
          ],
        },
      };
    }

    if (args.action === "move_location") {
      if (asset.stage === "Disposed") return { status: "blocked", message: `${asset.tag} is disposed and cannot be moved.` };
      if (!args.location) return ask(["the new location"], `Moving ${asset.tag} needs the new location.`);
      if (args.location.trim().toLowerCase() === (asset.location ?? "").trim().toLowerCase()) {
        return { status: "invalid", message: `${asset.tag} is already at ${asset.location}.` };
      }
      return {
        status: "ok",
        draft: {
          ...base,
          kind: "asset_lifecycle",
          fields: { action: "move_location", location: args.location },
          changes: [{ field: "location", label: "Location", before: asset.location || null, after: args.location }],
          warnings: [],
        },
      };
    }

    const to = ACTION_STAGE[args.action]!;
    if (args.action === "reinstate" && asset.stage !== "Retired") {
      return { status: "invalid", message: `Reinstate is for retired assets; ${asset.tag} is ${asset.stage}. Use return_to_service.` };
    }
    if (args.action === "return_to_service" && asset.stage === "Retired") {
      return { status: "invalid", message: `${asset.tag} is retired: use reinstate.` };
    }
    if (asset.stage === to) return { status: "invalid", message: `${asset.tag} is already ${to}.` };
    const input = {
      stage: to,
      ...(args.reason ? { reason: args.reason } : {}),
      ...(args.approvedBy ? { approvedBy: args.approvedBy } : {}),
      ...(args.route ? { route: args.route } : {}),
      ...(args.evidence ? { evidence: args.evidence } : {}),
      ...(args.wipeCert ? { wipeCert: args.wipeCert } : {}),
    };
    // Transition first: a move the app can never make is blocked, not "ask for more".
    const transitionErr = validateStageMove(asset, { stage: to, reason: "x", approvedBy: "x", route: "x", evidence: "x", wipeCert: "x" });
    if (transitionErr) return { status: "blocked", message: `${transitionErr} (${asset.tag}). The lifecycle only allows the moves shown on its Lifecycle tab.` };
    const missing: string[] = [];
    if (to === "Retired" || to === "Disposed") {
      if (!args.reason) missing.push("the reason");
      if (!args.approvedBy) missing.push("who approved it (name and role)");
    }
    if (to === "Disposed") {
      if (!args.route) missing.push("the disposal route (e.g. Recycling (WEEE), Sold, Returned to supplier)");
      if (!args.evidence) missing.push("the disposal evidence reference (waste transfer note or certificate)");
      if (asset.informationAsset && !args.wipeCert) missing.push("the data-wipe or destruction certificate reference");
    }
    if (missing.length) return ask(missing, `${to === "Disposed" ? "Disposing of" : "Retiring"} ${asset.tag} needs evidence the app requires.`);
    const err = validateStageMove(asset, input);
    if (err) return { status: "invalid", message: err };
    const parsed = moveStageBodySchema.safeParse(input);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const ctx = await settingsOf(organizationId);
    const at = today();
    const warnings: string[] = [];
    if (to === "In service") {
      const rows = checkRows(asset, ctx.leadDays, at, ctx.categoryOverrides);
      const failed = rows.filter((r) => r.last?.result === "Fail");
      if (failed.length) {
        warnings.push(
          `The last ${failed.map((r) => r.name).join(", ")} result was a Fail. Record a passing check instead: a Pass returns it to service and keeps the evidence.`
        );
      }
      const overdue = rows.filter((r) => r.intervalMonths > 0 && r.state === "over");
      if (overdue.length) warnings.push(`${overdue.map((r) => r.name).join(", ")} ${overdue.length === 1 ? "is" : "are"} overdue: it is not OK to use until checked.`);
    }
    if (to === "Quarantined") warnings.push("Quarantine takes it out of use. Say why in the reason so others know.");
    if (to === "Disposed") warnings.push("Disposal is final: a disposed asset cannot move again.");
    if (to === "Retired" && asset.informationAsset) warnings.push("Information asset: make sure its data is returned or wiped before disposal (ISO 27001 A.7.14).");

    const changes: RegisterDraftChange[] = [
      { field: "stage", label: "Stage", before: asset.stage, after: to },
      ...(args.reason ? [{ field: "reason", label: "Reason", before: null, after: args.reason }] : []),
      ...(args.approvedBy ? [{ field: "approvedBy", label: "Approved by", before: null, after: args.approvedBy }] : []),
      ...(args.route ? [{ field: "route", label: "Route", before: null, after: args.route }] : []),
      ...(args.evidence ? [{ field: "evidence", label: "Evidence", before: null, after: args.evidence }] : []),
      ...(args.wipeCert ? [{ field: "wipeCert", label: "Wipe certificate", before: null, after: args.wipeCert }] : []),
    ];
    return {
      status: "ok",
      draft: { ...base, kind: "asset_lifecycle", fields: { action: args.action, ...input }, changes, warnings },
    };
  }

  // ── create / update asset ──────────────────────────────────────────────────

  async function orgTags(organizationId: string) {
    return (await getInventoryAssetModel().find({ organizationId, deletedAt: null }, { tag: 1, category: 1 }).lean()).map((r) => ({
      tag: str((r as Row).tag),
      category: str((r as Row).category),
    }));
  }

  async function createAsset(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeCreateAssetArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const rows = await orgTags(organizationId);
    const tags = rows.map((r) => r.tag);
    if (!args.tag) {
      const prefix = prefixFor(args.category, rows);
      return ask(
        ["an asset tag"],
        `A new asset needs a tag (2–4 letters, hyphen, 2–6 digits).${prefix ? ` The next free ${args.category} tag is ${nextTag(prefix, tags)}.` : ""}`
      );
    }
    const t = args.tag.toUpperCase();
    const stage = args.stage ?? "Requested";
    const body = {
      tag: t,
      name: args.name,
      category: args.category,
      stage,
      ...(args.location ? { location: args.location } : {}),
      ...(args.custodian ? { custodian: args.custodian } : {}),
      ...(args.criticality ? { criticality: args.criticality } : {}),
      ...(args.makeModel ? { makeModel: args.makeModel } : {}),
      ...(args.serial ? { serial: args.serial } : {}),
      ...(args.purchaseDate ? { purchaseDate: args.purchaseDate } : {}),
      ...(args.cost !== undefined ? { cost: args.cost } : {}),
      ...(args.supplier ? { supplier: args.supplier } : {}),
      ...(args.warrantyEnds ? { warrantyEnds: args.warrantyEnds } : {}),
      ...(args.informationAsset !== undefined ? { informationAsset: args.informationAsset } : {}),
      ...(args.safetyNotes ? { safetyNotes: args.safetyNotes } : {}),
    };
    if (!TAG_PATTERN.test(t)) return { status: "invalid", message: "Tag must look like ME-0412 (2–4 letters, hyphen, 2–6 digits)." };
    if (tags.some((x) => x.toUpperCase() === t)) {
      const prefix = t.split("-")[0]!;
      return { status: "invalid", message: `${t} is already on the register. The next free ${prefix} tag is ${nextTag(prefix, tags)}.` };
    }
    const active = ["In service", "Under maintenance", "Quarantined", "Commissioned"].includes(stage);
    const missing: string[] = [];
    if ((active || args.informationAsset) && !args.custodian) missing.push("the custodian (who is responsible for it)");
    if (active && !args.location) missing.push("the location");
    if (missing.length) return ask(missing, `An ${active ? "active" : "information"} asset needs these before it can be saved.`);
    const err = validateAsset(body, { existingTags: new Set(tags) });
    if (err) return { status: "invalid", message: err };
    const parsed = createInventoryAssetBodySchema.safeParse(body);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const ctx = await settingsOf(organizationId);
    const defs = checkDefsForCategory(args.category, ctx.categoryOverrides).filter((d) => d.intervalMonths > 0);
    const warnings: string[] = [];
    if (defs.length) {
      warnings.push(
        `${args.category} checks: ${defs.map((d) => `${d.name} every ${d.intervalMonths} month${d.intervalMonths === 1 ? "" : "s"}`).join(", ")}.` +
          (args.purchaseDate ? " The first ones fall due from the purchase date." : " With no purchase date or check on record they show as never recorded.")
      );
    }
    if (defs.some((d) => d.requiresCompetence) && !ctx.competentPersons.length) {
      warnings.push("Its gated checks can be signed by anyone: the competent-persons list is empty.");
    }
    if (!args.criticality) warnings.push("Criticality left at Standard.");
    warnings.push("Print and fix its QR label once it is saved.");

    const changes: RegisterDraftChange[] = Object.entries(body)
      .filter(([k]) => k !== "stage" || stage !== "Requested")
      .map(([k, v]) => ({ field: k, label: ASSET_LABELS[k] ?? k, before: null, after: shown(v) ?? "" }));
    return {
      status: "ok",
      draft: { kind: "create_asset", module: "inventory", fields: body, labels: {}, changes, ...(args.reason ? { reason: args.reason } : {}), warnings },
    };
  }

  async function updateAsset(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateAssetArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const asset = await assetOf(organizationId, args.tag);
    if (isResult(asset)) return asset;
    if (asset.stage === "Disposed") return { status: "blocked", message: `${asset.tag} is disposed; its record is kept as evidence.` };
    const { tag: _t, reason, ...proposed } = args;
    const fields: Row = {};
    const changes: RegisterDraftChange[] = [];
    for (const [k, v] of Object.entries(proposed)) {
      if (v === undefined) continue;
      const before = (asset as unknown as Row)[k];
      if (shown(before) === shown(v)) continue;
      fields[k] = v;
      changes.push({ field: k, label: ASSET_LABELS[k] ?? k, before: shown(before), after: shown(v) ?? "" });
    }
    if (!changes.length) return { status: "invalid", message: "Nothing would change. Propose at least one different value." };
    const merged = { ...asset, ...fields } as InventoryAsset;
    const tags = (await orgTags(organizationId)).map((r) => r.tag);
    const err = validateAsset(merged, { existingTags: new Set(tags), excludeTag: asset.tag });
    if (err) return { status: "invalid", message: err.includes("Custodian") ? `${err}. Ask the user who it is.` : err };
    const parsed = updateInventoryAssetBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    if (fields.category) {
      const ctx = await settingsOf(organizationId);
      const defs = checkDefsForCategory(String(fields.category), ctx.categoryOverrides).filter((d) => d.intervalMonths > 0);
      warnings.push(`Changing the category changes its checks to: ${defs.map((d) => d.name).join(", ") || "none"}. Earlier check records stay on the asset.`);
    }
    if (fields.informationAsset === false && asset.informationAsset) warnings.push("It will no longer need a custodian or a wipe certificate on disposal.");
    return {
      status: "ok",
      draft: {
        kind: "update_asset",
        module: "inventory",
        record: assetRecord(asset),
        fields,
        labels: {},
        changes,
        ...(reason ? { reason } : {}),
        warnings,
      },
    };
  }

  // ── stock items (never quantities) ─────────────────────────────────────────

  async function stockByCode(organizationId: string, c: string): Promise<InventoryStockItem | null> {
    const doc = await getInventoryStockModel()
      .findOne({ organizationId, deletedAt: null, code: { $regex: `^${escapeRegex(c.trim())}$`, $options: "i" } })
      .lean();
    return doc ? toInventoryStockItem(doc as Parameters<typeof toInventoryStockItem>[0]) : null;
  }

  function stockWarnings(min: number, max: number, q: number | null, expiry: string | null | undefined, leadDays: number): string[] {
    const w: string[] = [];
    if (max > 0 && min > max) w.push(`Minimum ${min} is above maximum ${max}.`);
    if (min === 0) w.push("No minimum: it will never show as low.");
    if (expiry) {
      const d = daysUntil(expiry, today());
      if (d < 0) w.push(`Expiry ${expiry} has passed: it will show as expired.`);
      else if (d <= leadDays) w.push(`Expiry ${expiry} is within ${leadDays} days: it will show as expiring.`);
    }
    if (q !== null && min > 0 && q <= min) w.push(`On hand is ${q}, so with minimum ${min} it will show as low. Changing the minimum does not raise a purchase task; only a stock movement does.`);
    return w;
  }

  async function createStockItem(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeCreateStockItemArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    if (await stockByCode(organizationId, args.code)) return { status: "invalid", message: `Stock code ${args.code} already exists. Use propose_update_stock_item to change it.` };
    if (args.min !== undefined && args.max !== undefined && args.max > 0 && args.min > args.max) {
      return { status: "invalid", message: `Minimum ${args.min} is above maximum ${args.max}.` };
    }
    const body = {
      code: args.code,
      name: args.name,
      ...(args.location ? { location: args.location } : {}),
      ...(args.min !== undefined ? { min: args.min } : {}),
      ...(args.max !== undefined ? { max: args.max } : {}),
      ...(args.batch ? { batch: args.batch } : {}),
      ...(args.expiry ? { expiry: args.expiry } : {}),
    };
    const parsed = createStockBodySchema.safeParse(body);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const ctx = await settingsOf(organizationId);
    const warnings = [
      "ALICE does not set quantities. Enter the opening quantity in the form yourself, or record a Receive after saving.",
      ...stockWarnings(args.min ?? 0, args.max ?? 0, null, args.expiry, ctx.leadDays),
    ];
    return {
      status: "ok",
      draft: {
        kind: "create_stock_item",
        module: "inventory",
        fields: body,
        labels: {},
        changes: Object.entries(body).map(([k, v]) => ({ field: k, label: STOCK_LABELS[k] ?? k, before: null, after: String(v) })),
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function updateStockItem(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateStockItemArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const item = await stockByCode(organizationId, args.code);
    if (!item) return { status: "not_found", message: `No stock item ${args.code} in this organisation.` };
    const { code: _c, reason, ...proposed } = args;
    const fields: Row = {};
    const changes: RegisterDraftChange[] = [];
    for (const [k, v] of Object.entries(proposed)) {
      if (v === undefined) continue;
      const before = (item as unknown as Row)[k];
      if (shown(before) === shown(v)) continue;
      fields[k] = v;
      changes.push({ field: k, label: STOCK_LABELS[k] ?? k, before: shown(before), after: String(v) });
    }
    if (!changes.length) return { status: "invalid", message: "Nothing would change. Propose at least one different value (quantities change only through stock movements)." };
    const min = (fields.min as number | undefined) ?? item.min;
    const max = (fields.max as number | undefined) ?? item.max;
    if (max > 0 && min > max) return { status: "invalid", message: `Minimum ${min} would be above maximum ${max}.` };
    const parsed = updateStockBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const ctx = await settingsOf(organizationId);
    const warnings = stockWarnings(min, max, "min" in fields ? item.qty : null, (fields.expiry as string | undefined) ?? null, ctx.leadDays);
    if (fields.expiry || fields.batch) warnings.push("This changes the batch or expiry on record; it does not receive new stock.");
    return {
      status: "ok",
      draft: {
        kind: "update_stock_item",
        module: "inventory",
        record: stockRecord(item),
        fields,
        labels: {},
        changes,
        ...(reason ? { reason } : {}),
        warnings,
      },
    };
  }

  // ── competent-persons list ─────────────────────────────────────────────────

  async function updateCompetentPersons(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateCompetentPersonsArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const ctx = await settingsOf(organizationId);
    const current = ctx.competentPersons;
    const next = [...current];
    const changes: RegisterDraftChange[] = [];
    for (const name of args.remove ?? []) {
      const m = matchName(name, next, (p) => p);
      if (!m.exact) {
        return { status: "invalid", message: `"${name}" is not on the list.${m.near.length ? ` Did you mean ${m.near.join(" or ")}?` : ""} Listed: ${current.join(", ") || "(empty)"}.` };
      }
      next.splice(next.indexOf(m.exact), 1);
      changes.push({ field: "remove", label: "Remove", before: m.exact, after: "(removed)" });
    }
    for (const name of args.add ?? []) {
      if (matchName(name, next, (p) => p).exact) return { status: "invalid", message: `"${name}" is already on the list.` };
      next.push(name.trim());
      changes.push({ field: "add", label: "Add", before: null, after: name.trim() });
    }

    const at = today();
    const sources = await loadCompetenceSources(authorizer, identity, organizationId);
    const gated = CATEGORIES.flatMap((c) =>
      checkDefsForCategory(c.name, ctx.categoryOverrides)
        .filter((d) => d.requiresCompetence)
        .map((def) => ({ category: c.name, def }))
    );
    const warnings: string[] = [
      "This changes who may sign gated checks (Calibration, LOLER Thorough examination, PSSR Written scheme examination) across the whole organisation.",
    ];
    for (const name of args.add ?? []) {
      const verdicts = gated.map((g) => signerVerdict({ name, def: g.def, category: g.category, ctx: { ...ctx, competentPersons: next }, sources, at }));
      const confirmed = gated.filter((_, i) => verdicts[i]!.verdict === "ok").map((g) => `${g.def.name} (${g.category})`);
      const v = verdicts[0];
      if (v?.training?.leaver) warnings.push(`${name} is a leaver in Training.`);
      else if (confirmed.length) warnings.push(`${name}: Training or the lab rule confirms ${confirmed.join(", ")}.`);
      else if (v?.training) warnings.push(`${name} holds no valid Training competency for a gated check.`);
      else if (v?.supplier) warnings.push(`${name} is a supplier (${v.supplier.category}, ${v.supplier.status}); check their accreditation.`);
      else if (sources.training && sources.suppliers) warnings.push(`${name} is not in Training or the approved supplier list.${v?.didYouMean?.length ? ` Did you mean ${v.didYouMean.join(" or ")}?` : ""}`);
    }
    if (sources.notChecked.length) warnings.push(...sources.notChecked);
    if (current.length && !next.length) warnings.push("The list will be empty, which turns the gate off: anyone could sign gated checks.");
    if (!current.length && next.length) warnings.push("The list was empty: once saved, only these names can sign gated checks.");
    // Gated checks in use whose last signer would no longer be listed.
    if (args.remove?.length && next.length) {
      const assets = (await getInventoryAssetModel()
        .find({ organizationId, deletedAt: null, stage: { $ne: "Disposed" } }, { tag: 1, category: 1, checks: 1 })
        .lean()) as Row[];
      const orphaned = assets.flatMap((a) =>
        gated
          .filter((g) => g.category === str(a.category))
          .map((g) => ({ tag: str(a.tag), check: g.def.name, by: str(((a.checks as Row | undefined)?.[g.def.name] as Row | undefined)?.by) }))
          .filter((r) => r.by && !matchName(r.by, next, (p) => p).exact && (args.remove ?? []).some((x) => matchName(x, [r.by], (p) => p).exact))
      );
      if (orphaned.length) {
        warnings.push(`Last signed by a removed name: ${orphaned.map((o) => `${o.tag} ${o.check}`).join(", ")}. Book the next check with someone still listed.`);
      }
    }
    const trained = sources.training ? gated.flatMap((g) => trainedFor(sources.training!, g.category, at, next).filter((t) => !t.onCompetentPersonsList).map((t) => t.person)) : [];
    if (trained.length && args.remove?.length && !next.length) warnings.push(`Trained but not listed: ${[...new Set(trained)].join(", ")}.`);

    return {
      status: "ok",
      draft: {
        kind: "update_competent_persons",
        module: "inventory",
        record: { id: "settings", reference: "Inventory settings", title: "Competent persons", updatedAt: null, href: SETTINGS_HREF },
        fields: { competentPersons: next },
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── inspection tasks ───────────────────────────────────────────────────────

  async function inspectionTasks(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeInspectionTasksArgsSchema.parse(raw ?? {});
    if (!(await inventory.canRead(identity))) return { status: "forbidden", message: "You do not have access to inventory." };
    if (!(await allows(authorizer, identity, "tasks", "create"))) return { status: "forbidden", message: "You do not have permission to create tasks." };
    // The duplicate warning names existing tasks, so it only looks at tasks this user may see.
    const taskAccess = await resolveTaskAccess(authorizer, identity);
    const who = await person(organizationId, args.assigneeName, "assigneeName");
    if (isResult(who)) return who;
    const ctx = await settingsOf(organizationId);
    const at = today();
    const todayIso = toIsoDate(at);
    if (args.dueDate && args.dueDate < todayIso) return { status: "invalid", message: `Due date ${args.dueDate} is in the past.` };
    const tasks: NonNullable<RegisterDraft["tasks"]> = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    for (const item of args.items) {
      const asset = await assetOf(organizationId, item.tag);
      if (isResult(asset)) return asset;
      if (asset.stage === "Disposed") return { status: "invalid", message: `${asset.tag} is disposed; it needs no inspection.` };
      const rows = checkRows(asset, ctx.leadDays, at, ctx.categoryOverrides).filter((r) => r.intervalMonths > 0);
      let def: InventoryCheckDef | undefined;
      if (item.check) {
        const d = checkOf(asset, item.check, ctx);
        if (isResult(d)) return d;
        def = d;
      } else {
        // The check that needs booking: overdue first, then never, then the soonest.
        const rank = (s: string) => (s === "over" ? 0 : s === "none" ? 1 : s === "soon" ? 2 : 3);
        def = [...rows].sort((a, b) => rank(a.state) - rank(b.state) || (a.nextDue ?? "9999").localeCompare(b.nextDue ?? "9999"))[0];
        if (!def) return { status: "invalid", message: `${asset.tag} has no scheduled checks.` };
      }
      const row = rows.find((r) => r.name === def!.name);
      if (!row) return { status: "invalid", message: `${def.name} on ${asset.tag} is an each-use check; it needs no booking.` };
      const key = `${asset.id}:${def.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const nextDue = row.nextDue;
      const due = args.dueDate ?? (nextDue && nextDue >= todayIso ? nextDue : toIsoDate(new Date(at.getTime() + 7 * DAY)));
      const signers = def.requiresCompetence && ctx.competentPersons.length ? ctx.competentPersons.join(", ") : null;
      const name = `${def.name}: ${asset.tag} ${asset.name}`.slice(0, 200);
      const description = [
        `${def.name} for ${asset.tag} ${asset.name} (${asset.category}${asset.location ? `, ${asset.location}` : ""}).`,
        `Basis: ${def.basis}. Interval: every ${def.intervalMonths} month${def.intervalMonths === 1 ? "" : "s"}.`,
        row.state === "over" ? `Overdue since ${nextDue}.` : row.state === "none" ? "Never recorded." : nextDue ? `Due ${nextDue}.` : "",
        signers ? `Must be signed by a listed competent person: ${signers}.` : "",
        row.last ? `Last: ${row.last.date}, ${row.last.result}, by ${row.last.by}.` : "",
        "Record the result on the asset's Checks tab and attach the certificate.",
      ]
        .filter(Boolean)
        .join(" ");
      const parsed = createTaskBodySchema.safeParse({
        name,
        description,
        dueDate: due,
        teamPriority: false,
        ...(who.id ? { assigneeIds: [who.id] } : {}),
        source: { moduleType: "inventory", moduleId: asset.id },
      });
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      const open = (await getTaskModel()
        .find(
          withTaskVisibility(
            { organizationId, deletedAt: null, "source.moduleType": "inventory", "source.moduleId": asset.id, status: { $ne: "Complete" } },
            taskAccess
          ),
          { reference: 1, name: 1 }
        )
        .lean()) as Row[];
      const dup = open.find((t) => str(t.name).toLowerCase().includes(def!.name.toLowerCase()));
      if (dup) warnings.push(`${asset.tag} already has an open task for ${def.name}: ${str(dup.reference)} "${str(dup.name)}".`);
      if (signers && who.name && !matchName(who.name, ctx.competentPersons, (p) => p).exact) {
        warnings.push(`${who.name} is not on the competent-persons list for ${def.name} on ${asset.tag}: fine for booking it, but a listed person or lab must carry it out and sign.`);
      }
      tasks.push({
        name,
        description,
        dueDate: due,
        ...(who.id ? { assigneeId: who.id, assigneeName: who.name } : {}),
        sourceId: asset.id,
        sourceRef: asset.tag,
      });
    }
    if (!who.id) warnings.push("No assignee: the tasks will be unassigned. Name a user to book them.");
    return {
      status: "ok",
      draft: {
        kind: "inspection_tasks",
        module: "inventory",
        fields: {},
        labels: {},
        changes: tasks.map((t, i) => ({ field: `task${i}`, label: "New task", before: null, after: t.name })),
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
        tasks,
      },
    };
  }

  return { recordCheck, assetLifecycle, createAsset, updateAsset, createStockItem, updateStockItem, updateCompetentPersons, inspectionTasks };
}

export type InventoryProposals = ReturnType<typeof createInventoryProposals>;

const ASSET_LABELS: Record<string, string> = {
  tag: "Tag",
  name: "Name",
  category: "Category",
  stage: "Stage",
  location: "Location",
  custodian: "Custodian",
  criticality: "Criticality",
  makeModel: "Make / model",
  serial: "Serial",
  purchaseDate: "Purchase date",
  cost: "Cost",
  supplier: "Supplier",
  warrantyEnds: "Warranty ends",
  informationAsset: "Information asset",
  safetyNotes: "Safety notes",
};

const STOCK_LABELS: Record<string, string> = {
  code: "Code",
  name: "Item",
  location: "Location",
  min: "Minimum",
  max: "Maximum",
  batch: "Batch",
  expiry: "Expiry",
};
