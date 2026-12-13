/**
 * Growth Engine collections. All new; nothing here touches another module's
 * collections. See docs/module-specifications/growth-engine.md.
 */
import { randomUUID } from "node:crypto";
import mongoose, { Schema, type Model } from "mongoose";
import type { WonContract } from "../engine/contracts";
import type { Customer, FinancialYear } from "../engine/value";
import type { BidSignoff } from "../engine/review";

const model = <T>(name: string, schema: Schema<T>): Model<T> =>
  (mongoose.models[name] as Model<T> | undefined) ?? mongoose.model<T>(name, schema);
const mixed = Schema.Types.Mixed;
export const newId = () => randomUUID();

export type FileMeta = { Name: string; Key: string; Bucket: string; Size?: number };

export type TrustDocumentRow = {
  organizationId: string;
  id: string;
  type: string;
  fileName: string | null;
  fileMeta: FileMeta | null;
  issuer: string | null;
  amount: number | null;
  scope: string | null;
  validFrom: string | null;
  validTo: string | null;
  reviewedAt: string | null;
  uploadedAt: string;
  uploadedBy: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  archived: boolean;
  archivedAt: string | null;
};
const trustDocumentSchema = new Schema<TrustDocumentRow>(
  {
    organizationId: { type: String, required: true },
    id: { type: String, required: true, default: newId },
    type: { type: String, required: true },
    fileName: { type: String, default: null },
    fileMeta: { type: mixed, default: null } as never,
    issuer: { type: String, default: null },
    amount: { type: Number, default: null },
    scope: { type: String, default: null },
    validFrom: { type: String, default: null },
    validTo: { type: String, default: null },
    reviewedAt: { type: String, default: null },
    uploadedAt: { type: String, required: true },
    uploadedBy: { type: String, default: "" },
    verifiedAt: { type: String, default: null },
    verifiedBy: { type: String, default: null },
    archived: { type: Boolean, default: false },
    archivedAt: { type: String, default: null },
  },
  { timestamps: true, collection: "trust_documents" }
);
trustDocumentSchema.index({ organizationId: 1, id: 1 }, { unique: true });
trustDocumentSchema.index({ organizationId: 1, type: 1, archived: 1 });

export type TrustSettingsRow = {
  organizationId: string;
  slug: string | null;
  enabled: boolean;
  share: Record<string, boolean>;
  downloads: Record<string, boolean>;
  requestAccess: boolean;
  showRating: boolean;
};
const trustSettingsSchema = new Schema<TrustSettingsRow>(
  {
    organizationId: { type: String, required: true, unique: true },
    slug: { type: String, default: null },
    enabled: { type: Boolean, default: false },
    share: { type: mixed, default: {} } as never,
    downloads: { type: mixed, default: {} } as never,
    requestAccess: { type: Boolean, default: true },
    showRating: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "trust_settings", minimize: false }
);
trustSettingsSchema.index(
  { slug: 1 },
  { unique: true, partialFilterExpression: { slug: { $type: "string" } } }
);

export type TrustViewRow = {
  organizationId: string;
  kind: "trust" | "proof" | "investor";
  ref: string | null;
  target: string | null;
  at: Date;
};
const trustViewSchema = new Schema<TrustViewRow>(
  {
    organizationId: { type: String, required: true },
    kind: { type: String, required: true },
    ref: { type: String, default: null },
    target: { type: String, default: null },
    at: { type: Date, default: () => new Date() },
  },
  { collection: "trust_views" }
);
trustViewSchema.index({ organizationId: 1, at: -1 });
// Views are kept for a year.
trustViewSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 86400 });

export type TrustRequestRow = {
  organizationId: string;
  id: string;
  name: string;
  email: string;
  company: string;
  types: string[];
  message: string;
  status: "open" | "sent" | "declined";
  decidedBy: string | null;
  decidedAt: string | null;
  taskId?: string | null;
};
const trustRequestSchema = new Schema<TrustRequestRow>(
  {
    organizationId: { type: String, required: true },
    id: { type: String, required: true, default: newId },
    name: { type: String, required: true },
    email: { type: String, required: true },
    company: { type: String, default: "" },
    types: { type: [String], default: [] },
    message: { type: String, default: "" },
    status: { type: String, default: "open" },
    decidedBy: { type: String, default: null },
    decidedAt: { type: String, default: null },
    taskId: { type: String, default: null },
  },
  { timestamps: true, collection: "trust_requests" }
);
trustRequestSchema.index({ organizationId: 1, id: 1 }, { unique: true });

export type ContractRow = WonContract & { organizationId: string };
const contractSchema = new Schema<ContractRow>(
  {
    organizationId: { type: String, required: true },
    id: { type: String, required: true },
    buyer: { type: String, required: true },
    title: { type: String, required: true },
    how: { type: String, required: true },
    source: { type: String, required: true },
    start: { type: String, required: true },
    end: { type: String, required: true },
    wonOn: { type: String, required: true },
    totalValue: { type: Number, required: true },
    annualValue: { type: Number, required: true },
    requires: { type: [String], default: [] },
    otherRequirements: { type: [String], default: [] },
    sector: { type: String, default: null },
    reference: { type: String, default: null },
    tenderId: { type: String, default: null },
    addedAt: { type: String, required: true },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "growth_contracts" }
);
contractSchema.index({ organizationId: 1, id: 1 }, { unique: true });
contractSchema.index(
  { organizationId: 1, tenderId: 1 },
  { unique: true, partialFilterExpression: { tenderId: { $type: "string" } } }
);

export type ValueRow = {
  organizationId: string;
  years: FinancialYear[];
  customers: Customer[];
  multiple: { low: number; high: number; source: string } | null;
  applies: string[];
  updatedBy: string;
  /** Where the figures came from; "xero"/"quickbooks" only while they match the last import. */
  source?: "manual" | "xero" | "quickbooks";
  /** Last figures read from accounting software, to tell imported from edited. */
  lastImport?: { provider: "xero" | "quickbooks"; at: string; years: FinancialYear[] } | null;
  /** Month the financial year ends (1-12), for imports. */
  yearEndMonth?: number;
};
const valueSchema = new Schema<ValueRow>(
  {
    organizationId: { type: String, required: true, unique: true },
    years: { type: [mixed], default: [] } as never,
    customers: { type: [mixed], default: [] } as never,
    multiple: { type: mixed, default: null } as never,
    applies: { type: [String], default: [] },
    source: { type: String, default: "manual" },
    lastImport: { type: mixed, default: null } as never,
    yearEndMonth: { type: Number, default: 3 },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true, collection: "growth_value" }
);

export type ValueShareRow = {
  organizationId: string;
  id: string;
  tokenHash: string;
  recipient: string;
  financials: boolean;
  range: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  createdBy: string;
  views: number;
  lastViewedAt: Date | null;
  createdAt?: Date;
};
const valueShareSchema = new Schema<ValueShareRow>(
  {
    organizationId: { type: String, required: true },
    id: { type: String, required: true, default: newId },
    tokenHash: { type: String, required: true, unique: true },
    recipient: { type: String, required: true },
    financials: { type: Boolean, default: false },
    range: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    createdBy: { type: String, default: "" },
    views: { type: Number, default: 0 },
    lastViewedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "growth_value_shares" }
);
valueShareSchema.index({ organizationId: 1, id: 1 }, { unique: true });

/** Bid sign-off lives beside the tender, so the Tender module is untouched. */
export type BidReviewRow = {
  organizationId: string;
  tenderId: string;
  signoff: BidSignoff | null;
  /** Record revision each answer's citations were checked against. */
  revs: Record<string, Record<string, string>>;
  /** Answers a reviewer withdrew approval from, by text hash. */
  unapproved?: Record<string, string>;
  deadline?: string | null;
};
const bidReviewSchema = new Schema<BidReviewRow>(
  {
    organizationId: { type: String, required: true },
    tenderId: { type: String, required: true },
    signoff: { type: mixed, default: null } as never,
    revs: { type: mixed, default: {} } as never,
    unapproved: { type: mixed, default: {} } as never,
    deadline: { type: String, default: null },
  },
  { timestamps: true, collection: "growth_bid_reviews", minimize: false }
);
bidReviewSchema.index({ organizationId: 1, tenderId: 1 }, { unique: true });

/** One row per thing already told (reminder sent, task made), so nothing repeats. */
export type AlertRow = {
  organizationId: string;
  key: string;
  taskId: string | null;
  done: boolean;
  at: string;
};
const alertSchema = new Schema<AlertRow>(
  {
    organizationId: { type: String, required: true },
    key: { type: String, required: true },
    taskId: { type: String, default: null },
    done: { type: Boolean, default: false },
    at: { type: String, required: true },
  },
  { timestamps: true, collection: "growth_alerts" }
);
alertSchema.index({ organizationId: 1, key: 1 }, { unique: true });
alertSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86400 });

/** Uploads the server prepared, so a saved document can only use the organisation's own file. */
export type UploadRow = { organizationId: string; bucket: string; key: string; name: string };
const uploadSchema = new Schema<UploadRow>(
  {
    organizationId: { type: String, required: true },
    bucket: { type: String, required: true },
    key: { type: String, required: true },
    name: { type: String, default: "" },
  },
  { timestamps: true, collection: "growth_uploads" }
);
uploadSchema.index({ key: 1, bucket: 1 }, { unique: true });
uploadSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });

/** The organisation's address for forwarded tender packs: <local>@<GROWTH_INBOUND_DOMAIN>. */
export type InboxRow = { organizationId: string; local: string; received: number; day: string; dayCount: number };
const inboxSchema = new Schema<InboxRow>(
  {
    organizationId: { type: String, required: true, unique: true },
    local: { type: String, required: true, unique: true },
    received: { type: Number, default: 0 },
    day: { type: String, default: "" },
    dayCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "growth_inbox" }
);

/** A connection to Xero or QuickBooks. Tokens are encrypted at rest. */
export type AccountingRow = {
  organizationId: string;
  provider: "xero" | "quickbooks";
  tenantId: string;
  tenantName: string;
  tokens: string;
  expiresAt: string;
  connectedBy: string;
  connectedAt: string;
};
const accountingSchema = new Schema<AccountingRow>(
  {
    organizationId: { type: String, required: true },
    provider: { type: String, required: true },
    tenantId: { type: String, required: true },
    tenantName: { type: String, default: "" },
    tokens: { type: String, required: true },
    expiresAt: { type: String, required: true },
    connectedBy: { type: String, default: "" },
    connectedAt: { type: String, required: true },
  },
  { timestamps: true, collection: "growth_accounting" }
);
accountingSchema.index({ organizationId: 1, provider: 1 }, { unique: true });

/** Compliance Passport: who sees which section. The passport itself is never stored. */
export type PassportSettingsRow = {
  organizationId: string;
  enabled: boolean;
  slug: string | null;
  sections: Record<string, string>;
  entryTypes: Record<string, boolean>;
  showCompanyNumber: boolean;
  maxEntries: number;
  /** Derived from the organisation, kept so printed copies can be verified. */
  passportNo?: string;
};
const passportSettingsSchema = new Schema<PassportSettingsRow>(
  {
    organizationId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    slug: { type: String, default: null },
    sections: { type: Schema.Types.Mixed, default: {} },
    entryTypes: { type: Schema.Types.Mixed, default: {} },
    showCompanyNumber: { type: Boolean, default: true },
    maxEntries: { type: Number, default: 12 },
    passportNo: { type: String, index: true },
  },
  { timestamps: true, collection: "growth_passport", minimize: false }
);
passportSettingsSchema.index({ slug: 1 }, { unique: true, partialFilterExpression: { slug: { $type: "string" } } });

/** A private passport link for one person. Only a hash of the token is searchable. */
export type PassportShareRow = {
  id: string;
  organizationId: string;
  tokenHash: string;
  /** The token, encrypted, so the owner can copy the link again. */
  tokenSealed: string;
  name: string;
  audience: string;
  expiresAt: Date;
  views: number;
  revokedAt: Date | null;
  createdBy: string;
  requestId: string | null;
};
const passportShareSchema = new Schema<PassportShareRow>(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    tokenSealed: { type: String, required: true },
    name: { type: String, required: true },
    audience: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    views: { type: Number, default: 0 },
    revokedAt: { type: Date, default: null },
    createdBy: { type: String, default: "" },
    requestId: { type: String, default: null },
  },
  { timestamps: true, collection: "growth_passport_shares" }
);

/** Every open of the public page, a shared link or a verification. IPs are hashed. */
export type PassportViewRow = {
  organizationId: string;
  kind: "public" | "shared" | "verify" | "badge";
  audience: string | null;
  name: string | null;
  shareId: string | null;
  ipHash: string | null;
  at: Date;
};
const passportViewSchema = new Schema<PassportViewRow>(
  {
    organizationId: { type: String, required: true },
    kind: { type: String, required: true },
    audience: { type: String, default: null },
    name: { type: String, default: null },
    shareId: { type: String, default: null },
    ipHash: { type: String, default: null },
    at: { type: Date, required: true },
  },
  { collection: "growth_passport_views" }
);
passportViewSchema.index({ organizationId: 1, at: -1 });
passportViewSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 86400 });

/** Someone asking, from the public passport, for the sections shared by link. */
export type PassportRequestRow = {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  company: string;
  audience: string;
  message: string;
  status: "open" | "sent" | "declined";
  shareId: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
};
const passportRequestSchema = new Schema<PassportRequestRow>(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    company: { type: String, required: true },
    audience: { type: String, required: true },
    message: { type: String, default: "" },
    status: { type: String, default: "open" },
    shareId: { type: String, default: null },
    decidedBy: { type: String, default: null },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "growth_passport_requests" }
);

export const TrustDocumentModel = () => model("GrowthTrustDocument", trustDocumentSchema);
export const TrustSettingsModel = () => model("GrowthTrustSettings", trustSettingsSchema);
export const TrustViewModel = () => model("GrowthTrustView", trustViewSchema);
export const TrustRequestModel = () => model("GrowthTrustRequest", trustRequestSchema);
export const ContractModel = () => model("GrowthContract", contractSchema);
export const ValueModel = () => model("GrowthValue", valueSchema);
export const ValueShareModel = () => model("GrowthValueShare", valueShareSchema);
export const BidReviewModel = () => model("GrowthBidReview", bidReviewSchema);
export const AlertModel = () => model("GrowthAlert", alertSchema);
export const InboxModel = () => model("GrowthInbox", inboxSchema);
export const AccountingModel = () => model("GrowthAccounting", accountingSchema);
export const UploadModel = () => model("GrowthUpload", uploadSchema);
export const PassportSettingsModel = () => model("GrowthPassportSettings", passportSettingsSchema);
export const PassportShareModel = () => model("GrowthPassportShare", passportShareSchema);
export const PassportViewModel = () => model("GrowthPassportView", passportViewSchema);
export const PassportRequestModel = () => model("GrowthPassportRequest", passportRequestSchema);

/** Strips Mongo internals from a lean row. */
export function clean<T extends object>(row: T | null): Omit<T, "_id" | "__v"> | null {
  if (!row) return null;
  const { _id, __v, ...rest } = row as T & { _id?: unknown; __v?: unknown };
  void _id;
  void __v;
  return rest as Omit<T, "_id" | "__v">;
}
