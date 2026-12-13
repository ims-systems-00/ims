/**
 * Zod validation for Alice chat tool arguments.
 */

import { z } from "zod";

/**
 * Whole number kept within [min, max]: a model asking for 10 results where 8
 * is the most gets 8, not an error. The bounds are not sent to the model
 * provider (see relaxToolBounds), because some providers reject the whole
 * answer when the model goes over them.
 */
export function clampedInt(min: number, max: number) {
  return z.preprocess(
    (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : v),
    z.number().int().min(min).max(max)
  );
}

const limitSchema = clampedInt(1, 8).optional().default(6);
const analyticsLimitSchema = clampedInt(1, 25).optional().default(8);

export const listRisksArgsSchema = z.object({
  status: z
    .enum(["Open", "Escalated", "Accepted", "Mitigated"])
    .optional(),
  updatedSinceDays: clampedInt(1, 365).optional(),
  sortBy: z.enum(["raisedOn", "updatedAt", "score"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  includeClosed: z.boolean().optional(),
  raisedByName: z.string().trim().min(2).max(80).optional(),
  ownerName: z.string().trim().min(2).max(80).optional(),
  /** Vague involvement: match raiser OR owner (and sibling fallbacks). */
  personName: z.string().trim().min(2).max(80).optional(),
  unitName: z.string().trim().min(2).max(80).optional(),
  limit: clampedInt(1, 25).optional().default(6),
});

export const listTasksArgsSchema = z.object({
  priority: z.enum(["High", "Medium", "Low"]).optional(),
  incomplete: z.boolean().optional().default(true),
  overdue: z.boolean().optional(),
  updatedSinceDays: clampedInt(1, 365).optional(),
  assigneeName: z.string().trim().min(2).max(80).optional(),
  unitName: z.string().trim().min(2).max(80).optional(),
  limit: limitSchema,
});

export const listIncidentsArgsSchema = z.object({
  priorityHigh: z.boolean().optional(),
  ownerName: z.string().trim().min(2).max(80).optional(),
  unitName: z.string().trim().min(2).max(80).optional(),
  limit: limitSchema,
});

export const listOfiArgsSchema = z.object({
  ownerName: z.string().trim().min(2).max(80).optional(),
  unitName: z.string().trim().min(2).max(80).optional(),
  limit: limitSchema,
});

export const listLimitOnlySchema = z.object({
  limit: limitSchema,
});

export const resolveDirectoryArgsSchema = z.object({
  query: z.string().trim().min(2).max(80),
  kind: z.enum(["people", "units", "both"]).optional().default("both"),
});

export const listComplianceArgsSchema = z.object({
  selectedOnly: z.boolean().optional().default(true),
  notImplementedOnly: z.boolean().optional().default(true),
  limit: analyticsLimitSchema,
});

export const analyticsRisksArgsSchema = z.object({
  metric: z.enum([
    "oldest_raised",
    "newest_raised",
    "highest_score",
    "counts_by_status",
  ]),
  includeClosed: z.boolean().optional(),
  limit: clampedInt(1, 25).optional().default(3),
});

export const analyticsComplianceArgsSchema = z.object({
  focus: z.enum(["gaps", "lowest_progress", "summary"]).optional().default("gaps"),
  limit: analyticsLimitSchema,
});

export const analyticsOrgHealthArgsSchema = z.object({
  limit: clampedInt(1, 8).optional().default(5),
});

export const getRecordArgsSchema = z.object({
  module: z.enum([
    "risks",
    "tasks",
    "incidents",
    "audits",
    "documents",
    "ofi",
    "compliance",
  ]),
  id: z.string().min(1),
});

export const searchRecordsArgsSchema = z.object({
  query: z.string().min(2).max(200),
  modules: z
    .array(
      z.enum([
        "risks",
        "tasks",
        "incidents",
        "audits",
        "documents",
        "ofi",
        "compliance",
      ])
    )
    .optional(),
  limit: limitSchema,
});

const DOC_PURPOSES = [
  "Process",
  "Standard operating procedure",
  "Policy",
  "Document",
  "Legal",
  "Miscellaneous",
] as const;
const ATTACHMENT_MODULES = [
  "documents",
  "risks",
  "incidents",
  "audits",
  "ofi",
  "tasks",
  "suppliers",
  "customers",
  "management-reviews",
  "compliance",
  "training",
] as const;
const docRef = {
  documentId: z.string().trim().min(1).max(64).optional(),
  reference: z.string().trim().min(2).max(40).optional(),
};

export const searchDocumentsArgsSchema = z.object({
  query: z.string().min(2).max(300),
  purpose: z.enum(DOC_PURPOSES).optional(),
  standard: z.string().trim().min(2).max(60).optional(),
  sourceModules: z.array(z.enum(ATTACHMENT_MODULES)).max(11).optional(),
  includeAttachments: z.boolean().optional().default(true),
  includeDrafts: z.boolean().optional().default(false),
  includeSuperseded: z.boolean().optional().default(false),
  /** Restrict to documents already cited (follow-up questions). */
  documentIds: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
  limit: limitSchema,
});

export const getDocumentArgsSchema = z
  .object({ ...docRef, title: z.string().trim().min(2).max(200).optional() })
  .refine((v) => v.documentId || v.reference || v.title, {
    message: "Give documentId, reference or title",
  });

export const readDocumentArgsSchema = z
  .object({
    ...docRef,
    sourceId: z.string().trim().min(1).max(64).optional(),
    section: z.string().trim().min(1).max(120).optional(),
    page: clampedInt(1, 2000).optional(),
    aroundPassage: clampedInt(0, 100000).optional(),
  })
  .refine((v) => v.documentId || v.reference || v.sourceId, {
    message: "Give documentId, reference or sourceId",
  });

export const listDocumentsArgsSchema = z.object({
  purpose: z.enum(DOC_PURPOSES).optional(),
  status: z.enum(["Published", "Pending", "Archived", "Rejected"]).optional(),
  standard: z.string().trim().min(2).max(60).optional(),
  ownerName: z.string().trim().min(2).max(80).optional(),
  reviewState: z.enum(["overdue", "due-soon"]).optional(),
  pendingApproval: z.boolean().optional(),
  updatedSinceDays: clampedInt(1, 730).optional(),
  limit: clampedInt(1, 25).optional().default(10),
});

export const analyticsDocumentsArgsSchema = z.object({
  kind: z.enum([
    "overview",
    "review_health",
    "approval_backlog",
    "standard_coverage",
    "signature_conformance",
    "unreadable_files",
  ]),
});

export const compareDocumentVersionsArgsSchema = z
  .object({
    ...docRef,
    fromVersion: clampedInt(0, 10000).optional(),
    toVersion: clampedInt(0, 10000).optional(),
  })
  .refine((v) => v.documentId || v.reference, {
    message: "Give documentId or reference",
  });

export const findDocumentGapsArgsSchema = z.object({
  standard: z.string().trim().min(2).max(60),
  limit: clampedInt(1, 30).optional().default(15),
});

export const proposeDocumentReviewTaskArgsSchema = z.object({
  documentIds: z.array(z.string().trim().min(1).max(64)).min(1).max(10),
  name: z.string().trim().min(1).max(200),
  priority: z.enum(["High", "Medium", "Low"]).optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  notes: z.string().max(1000).optional(),
});

export const proposeMarkReviewedArgsSchema = z.object({
  documentIds: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
  nextReviewDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  note: z.string().max(1000).optional(),
});

export const getActivitiesArgsSchema = z.object({
  module: z.string().min(1),
  id: z.string().min(1),
  limit: clampedInt(1, 5).optional().default(3),
});

export const proposeCreateTaskArgsSchema = z.object({
  name: z.string().min(1).max(200),
  priority: z.enum(["High", "Medium", "Low"]).optional(),
  dueDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

export const proposeCreateOfiArgsSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
});
