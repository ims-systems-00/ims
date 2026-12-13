import { z } from "zod";
import {
  DOCUMENT_APPLICABLE_MODULES,
  DOCUMENT_COMPLIANCE_TOOLS,
  DOCUMENT_EVIDENCE_CHOICES,
  DOCUMENT_NODE_TYPES,
  DOCUMENT_PRIVACY_VALUES,
  DOCUMENT_PURPOSES,
  DOCUMENT_REVIEW_INTERVALS,
  DOCUMENT_SOURCE_MODULES,
  DOCUMENT_STATUSES,
  MAX_CHANGE_NOTE_LENGTH,
  MAX_DOCUMENT_OWNERS,
  MIN_CHANGE_NOTE_LENGTH,
  MAX_NODE_NAME_LENGTH,
  MAX_REPO_NAME_LENGTH,
  MAX_REPO_OWNERS,
} from "../types";

const objectIdSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid id format");

const nullableObjectId = objectIdSchema.nullable().optional();

const fileMetaSchema = z.object({
  Name: z.string().trim().min(1),
  Key: z.string().trim().min(1),
  key: z.string().trim().min(1).optional(),
  Bucket: z.string().trim().min(1),
  // R11: a client may send a fractional size; round instead of a 400.
  Size: z.number().nonnegative().transform((n) => Math.round(n)).optional(),
});

export const createRepositoryBodySchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_REPO_NAME_LENGTH),
    description: z.string().trim().max(4000).optional().nullable(),
    privacy: z.enum(DOCUMENT_PRIVACY_VALUES),
    businessUnitId: nullableObjectId,
    owners: z.array(z.string().trim().min(1)).max(MAX_REPO_OWNERS).default([]),
    sharedWith: z.array(z.string().trim().min(1)).max(100).optional(),
    reviewInterval: z.enum(DOCUMENT_REVIEW_INTERVALS).optional(),
    copyFolderStructureFromId: objectIdSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.privacy === "Business unit" && !value.businessUnitId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["businessUnitId"],
        message: "Business unit is required when privacy is Business unit",
      });
    }
    if (
      value.privacy !== "Only me" &&
      value.privacy !== "Custom" &&
      value.owners.length < 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["owners"],
        message: "At least one owner is required",
      });
    }
  });

export const updateRepositoryBodySchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_REPO_NAME_LENGTH).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    privacy: z.enum(DOCUMENT_PRIVACY_VALUES).optional(),
    businessUnitId: nullableObjectId,
    owners: z.array(z.string().trim().min(1)).max(MAX_REPO_OWNERS).optional(),
    sharedWith: z.array(z.string().trim().min(1)).max(100).optional(),
    reviewInterval: z.enum(DOCUMENT_REVIEW_INTERVALS).optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field must be provided"
  );

export const listRepositoriesQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(50),
  search: z.string().trim().optional(),
  privacy: z.enum(DOCUMENT_PRIVACY_VALUES).optional(),
  deleted: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((value) => value === true || value === "true" || value === "1"),
  sort: z.enum(["createdOn", "name", "updatedAt"]).default("createdOn"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

export const idParamSchema = z.object({
  id: objectIdSchema,
});

export const repoNodeParamsSchema = z.object({
  id: objectIdSchema,
  nodeId: objectIdSchema,
});

export const authorisationParamsSchema = z.object({
  id: objectIdSchema,
  nodeId: objectIdSchema,
  authorisationId: objectIdSchema,
});

export const createFolderBodySchema = z.object({
  name: z.string().trim().min(1).max(MAX_NODE_NAME_LENGTH),
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
  reviewDate: z.string().trim().nullable().optional(),
  data: z
    .object({
      reviewDate: z.string().trim().nullable().optional(),
    })
    .optional(),
});

/** Idempotent folder create for nested folder import (merge on name clash). */
export const ensureFolderBodySchema = z.object({
  name: z.string().trim().min(1).max(MAX_NODE_NAME_LENGTH),
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
});

export const createFileNodesBodySchema = z.object({
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
  data: z
    .array(
      z.object({
        storageInfo: fileMetaSchema,
        purpose: z.enum(DOCUMENT_PURPOSES).optional(),
        owners: z.array(z.string().trim().min(1)).max(MAX_DOCUMENT_OWNERS).optional(),
        authorisation: z.array(z.string().trim().min(1)).max(50).optional(),
        applicableModules: z
          .array(z.enum(DOCUMENT_APPLICABLE_MODULES))
          .optional(),
        complianceTools: z.array(z.enum(DOCUMENT_COMPLIANCE_TOOLS)).optional(),
        reviewDate: z.string().trim().nullable().optional(),
        evidenceType: z.enum(DOCUMENT_EVIDENCE_CHOICES).nullable().optional(),
        changeNote: z.string().trim().max(MAX_CHANGE_NOTE_LENGTH).optional(),
      })
    )
    .min(1)
    .max(50),
});

/** Compliance Settings — apply one or more clauses/sections (single toolkit). */
export const applyDocumentComplianceBodySchema = z.object({
  toolkitId: z.string().trim().min(1).max(120),
  clauseIds: z.array(z.string().trim().min(1).max(64)).min(1).max(200),
});

export const listRepoNodesQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(50),
  parentNodeId: z
    .union([objectIdSchema, z.literal("null"), z.literal("")])
    .optional()
    .transform((value) => {
      if (value === undefined || value === "" || value === "null") return null;
      return value;
    }),
  search: z.string().trim().optional(),
  deleted: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((value) => value === true || value === "true" || value === "1"),
  type: z.enum(DOCUMENT_NODE_TYPES).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  sort: z.enum(["createdOn", "name", "updatedAt"]).default("name"),
  sortDir: z.enum(["asc", "desc"]).default("asc"),
});

export const updateFolderBodySchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_NODE_NAME_LENGTH).optional(),
    reviewDate: z.string().trim().nullable().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field must be provided"
  );

export const updateDocumentBodySchema = z
  .object({
    purpose: z.enum(DOCUMENT_PURPOSES).optional(),
    owners: z.array(z.string().trim().min(1)).max(MAX_DOCUMENT_OWNERS).optional(),
    applicableModules: z.array(z.enum(DOCUMENT_APPLICABLE_MODULES)).optional(),
    complianceTools: z.array(z.enum(DOCUMENT_COMPLIANCE_TOOLS)).optional(),
    reviewDate: z.string().trim().nullable().optional(),
    evidenceType: z.enum(DOCUMENT_EVIDENCE_CHOICES).nullable().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field must be provided"
  );

/** R8: record a review that needed no change and set the next review date. */
export const reviewDocumentBodySchema = z.object({
  outcome: z.literal("no-change"),
  nextReviewDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date (YYYY-MM-DD)"),
  note: z.string().trim().max(1000).optional(),
});

export const addVersionBodySchema = z.object({
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
  data: z.object({
    storageInfo: fileMetaSchema,
    owners: z.array(z.string().trim().min(1)).max(MAX_DOCUMENT_OWNERS).optional(),
    authorisation: z.array(z.string().trim().min(1)).max(50).optional(),
    changeNote: z
      .string({ error: "A change note is required for a new version" })
      .trim()
      .min(MIN_CHANGE_NOTE_LENGTH, "Describe what changed in this version")
      .max(MAX_CHANGE_NOTE_LENGTH),
  }),
});

export const addRevisionBodySchema = z.object({
  storageInfo: fileMetaSchema,
});

export const moveNodeBodySchema = z.object({
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
});

export const changeRepositoryBodySchema = z.object({
  repositoryId: objectIdSchema.optional(),
  repository: objectIdSchema.optional(),
  parentNodeId: nullableObjectId,
  parentNode: nullableObjectId,
});

export const copyFolderStructureBodySchema = z.object({
  sourceRepoId: objectIdSchema,
  sourceOrgId: objectIdSchema.optional(),
});

/** Multi-download: document and/or folder node ids (folders expand recursively). */
export const downloadNodesZipBodySchema = z.object({
  nodeIds: z.array(objectIdSchema).min(1).max(200),
});

export const addAuthoriserBodySchema = z.object({
  user: z.string().trim().min(1),
  userId: z.string().trim().min(1).optional(),
});

export const decideAuthorisationBodySchema = z.object({
  status: z.enum(["Approved", "Rejected"]),
  message: z.string().trim().max(2000).optional(),
  evidenceType: z.enum(DOCUMENT_EVIDENCE_CHOICES).optional(),
});

export const listEvidenceSuggestionsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(50),
  kind: z.enum(["evidence", "none"]).optional(),
});

export const suggestEvidenceBodySchema = z.object({
  /** Documents per run; the UI calls again until `remaining` is 0. */
  limit: z.coerce.number().int().positive().max(200).default(100),
});

export const confirmEvidenceBodySchema = z.object({
  items: z
    .array(
      z.object({
        nodeId: objectIdSchema,
        evidenceType: z.enum(DOCUMENT_EVIDENCE_CHOICES),
      })
    )
    .min(1)
    .max(200),
});

export const shareDocumentBodySchema = z.object({
  emails: z
    .array(z.string().trim().email())
    .min(1, "At least one recipient email is required")
    .max(50),
  message: z.string().trim().max(2000).optional(),
});

export const accessTokenParamSchema = z.object({
  token: z.string().trim().min(16),
});

const signatureLocationSchema = z.object({
  page: z.coerce.number().int().min(1),
  x: z.coerce.number().min(0).max(1),
  y: z.coerce.number().min(0).max(1),
});

export const inviteSignaturesBodySchema = z.object({
  internalUsers: z
    .array(
      z.object({
        userId: z.string().trim().min(1),
        displayName: z.string().trim().min(1),
        email: z.string().trim().email().optional(),
      })
    )
    .optional(),
  externalEmails: z.array(z.string().trim().email()).max(50).optional(),
  message: z.string().trim().max(2000).optional(),
  signatureLocations: z
    .array(signatureLocationSchema)
    .min(1, "At least one signature location is required")
    .max(20),
});

export const signDocumentBodySchema = z.object({
  name: z.string().trim().min(1, "Signature name is required").max(200),
  font: z.string().trim().max(100).optional(),
  jobTitle: z.string().trim().max(200).optional(),
  organisation: z.string().trim().max(200).optional(),
});

export const signatureParamsSchema = z.object({
  id: objectIdSchema,
  nodeId: objectIdSchema,
  signatureId: z.string().trim().min(1),
});

export const listSignatureRequestsQuerySchema = z.object({
  mine: z
    .union([z.literal("true"), z.literal("false")])
    .optional()
    .transform((v) => v === "true"),
  status: z.enum(["Pending", "Reviewed", "Signed"]).optional(),
});

export const listPublishedDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(50),
  search: z.string().trim().optional(),
  purpose: z.enum(DOCUMENT_PURPOSES).optional(),
  applicableModule: z.enum(DOCUMENT_APPLICABLE_MODULES).optional(),
  complianceTool: z.enum(DOCUMENT_COMPLIANCE_TOOLS).optional(),
  complianceToolkitId: z.string().trim().min(1).max(120).optional(),
  clauseId: z.string().trim().min(1).max(80).optional(),
  sourceModule: z.enum(DOCUMENT_SOURCE_MODULES).optional(),
  sort: z.enum(["createdOn", "name", "updatedAt"]).default("createdOn"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

export function normalizeFileMeta(input: {
  Name: string;
  Key: string;
  key?: string;
  Bucket: string;
  Size?: number;
}): {
  Name: string;
  Key: string;
  key: string;
  Bucket: string;
  Size?: number;
} {
  return {
    Name: input.Name,
    Key: input.Key,
    key: input.key ?? input.Key,
    Bucket: input.Bucket,
    ...(typeof input.Size === "number" &&
    Number.isFinite(input.Size) &&
    input.Size >= 0
      ? { Size: input.Size }
      : {}),
  };
}

/** ?disposition=inline (preview, default) | attachment (download). */
/** PUT …/rendition: `retry` restarts a failed PDF copy. */
export const ensureRenditionBodySchema = z
  .object({ retry: z.boolean().optional() })
  .default({});

export const fileUrlQuerySchema = z.object({
  disposition: z.enum(["inline", "attachment"]).default("inline"),
});
