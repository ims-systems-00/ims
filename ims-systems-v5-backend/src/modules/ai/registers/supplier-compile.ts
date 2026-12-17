/**
 * Typed supplier arguments → Mongo filters on STORED fields only. The
 * organisation and `deletedAt: null` are always added; every value is escaped.
 * Derived states (document state, issues, next evaluation) are not in the
 * database: supplier-service.ts computes them afterwards with the ASL's own
 * rules, so ALICE's numbers match the hub's.
 *
 * The ASL has no business units: the boundary is the organisation plus the
 * `suppliers` read permission (checked by the service before any read).
 */
import type { AslStatus } from "../../supplier/types";
import { escapeRegex } from "./compile";

type Filter = Record<string, unknown>;

const contains = (s: string) => ({ $regex: escapeRegex(s), $options: "i" });
const exact = (s: string) => ({ $regex: `^${escapeRegex(s)}$`, $options: "i" });

export type SupplierFilterArgs = {
  reference?: string;
  text?: string;
  category?: string;
  criticality?: string[];
  status?: AslStatus[];
  standard?: string;
  noEmail?: boolean;
  includeRemoved?: boolean;
  /** Name or reference words (documents and evaluations views). */
  supplier?: string;
};

/** Base for every supplier read: organisation, not deleted, Removed hidden unless asked. */
export function supplierBase(organizationId: string, opts: { includeRemoved?: boolean } = {}): Filter {
  return {
    organizationId,
    deletedAt: null,
    ...(opts.includeRemoved ? {} : { status: { $ne: "Removed" } }),
  };
}

export function compileSupplierFilter(organizationId: string, args: SupplierFilterArgs): Filter {
  const removedAsked = Boolean(args.includeRemoved || args.status?.includes("Removed"));
  const f: Filter = supplierBase(organizationId, { includeRemoved: removedAsked });
  const and: Filter[] = [];
  if (args.reference) f.reference = exact(args.reference);
  if (args.status?.length) f.status = { $in: args.status };
  if (args.criticality?.length) f.crit = { $in: args.criticality };
  if (args.category) f.cat = contains(args.category);
  if (args.standard) f.stds = { $elemMatch: contains(args.standard) };
  if (args.noEmail) and.push({ $or: [{ email: "" }, { email: null }, { email: { $exists: false } }, { email: { $regex: "^\\s*$" } }] });
  if (args.text) {
    const t = contains(args.text);
    and.push({ $or: ["name", "reference", "cat", "contact", "email", "scope"].map((k) => ({ [k]: t })) });
  }
  if (args.supplier) {
    const t = contains(args.supplier);
    and.push({ $or: [{ name: t }, { reference: t }] });
  }
  if (and.length) f.$and = and;
  return f;
}
