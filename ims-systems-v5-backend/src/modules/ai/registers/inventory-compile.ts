/**
 * Typed inventory arguments → Mongo filters on STORED fields only. The
 * organisation and `deletedAt: null` are always added; every value is escaped.
 * Derived states (check due, ok to use, stock flags) are not in the database:
 * inventory-service.ts computes them afterwards with the module's own rules,
 * so ALICE's numbers match the app's.
 *
 * Inventory has no business units: the boundary is the organisation plus the
 * `inventory` read permission (checked by the service before any read).
 */
import { escapeRegex } from "./compile";
import type { QueryAssetsArgs, QueryInspectionsArgs, QueryStockArgs } from "./inventory-schemas";

type Filter = Record<string, unknown>;

const contains = (s: string) => ({ $regex: escapeRegex(s), $options: "i" });
const exact = (s: string) => ({ $regex: `^${escapeRegex(s)}$`, $options: "i" });

/** Base for every asset read: organisation, not deleted, Disposed hidden unless asked. */
export function assetBase(organizationId: string, opts: { includeDisposed?: boolean } = {}): Filter {
  return {
    organizationId,
    deletedAt: null,
    ...(opts.includeDisposed ? {} : { stage: { $ne: "Disposed" } }),
  };
}

export function compileAssetFilter(organizationId: string, args: Partial<QueryAssetsArgs>): Filter {
  const disposedAsked = Boolean(args.includeDisposed || args.stage?.includes("Disposed"));
  const f: Filter = assetBase(organizationId, { includeDisposed: disposedAsked });
  const and: Filter[] = [];
  if (args.tag) f.tag = exact(args.tag);
  if (args.stage?.length) f.stage = { $in: args.stage };
  if (args.category?.length) f.category = { $in: args.category };
  if (args.criticality?.length) f.criticality = { $in: args.criticality };
  if (args.location) f.location = contains(args.location);
  if (args.custodian) f.custodian = contains(args.custodian);
  if (args.noCustodian) and.push({ $or: [{ custodian: "" }, { custodian: null }, { custodian: { $regex: "^\\s*$" } }] });
  if (args.informationAsset != null) f.informationAsset = args.informationAsset;
  if (args.labelPrinted != null) f.labelPrinted = args.labelPrinted;
  if (args.text) {
    const t = contains(args.text);
    and.push({ $or: ["tag", "name", "serial", "makeModel", "location", "custodian"].map((k) => ({ [k]: t })) });
  }
  if (and.length) f.$and = and;
  return f;
}

/** Inspections read the same assets as the schedule: every stage but Disposed. */
export function compileInspectionAssetFilter(organizationId: string, args: Partial<QueryInspectionsArgs>): Filter {
  return compileAssetFilter(organizationId, {
    ...(args.tag ? { tag: args.tag } : {}),
    ...(args.text ? { text: args.text } : {}),
    ...(args.category ? { category: args.category } : {}),
    ...(args.location ? { location: args.location } : {}),
  });
}

export function compileStockFilter(organizationId: string, args: Partial<QueryStockArgs>): Filter {
  const f: Filter = { organizationId, deletedAt: null };
  if (args.code) f.code = exact(args.code);
  if (args.location) f.location = contains(args.location);
  if (args.text) {
    const t = contains(args.text);
    f.$or = [{ code: t }, { name: t }, { batch: t }];
  }
  return f;
}
