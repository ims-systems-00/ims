/**
 * Document Tree node Mongoose model (folder + document).
 * Spec: docs/module-specifications/document-management.md
 */

import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import {
  DOCUMENT_APPLICABLE_MODULES,
  DOCUMENT_COMPLIANCE_TOOLS,
  DOCUMENT_EVIDENCE_CHOICES,
  DOCUMENT_NODE_TYPES,
  DOCUMENT_PURPOSES,
  DOCUMENT_SOURCE_MODULES,
  DOCUMENT_STATUSES,
  AUTHORISATION_STATUSES,
} from "../types";

const fileMetaSchema = new Schema(
  {
    Name: { type: String, required: true },
    Key: { type: String, required: true },
    key: { type: String, required: true },
    Bucket: { type: String, required: true },
    Size: { type: Number, required: false },
  },
  { _id: false }
);

const evidenceSuggestionSchema = new Schema(
  {
    type: { type: String, enum: [...DOCUMENT_EVIDENCE_CHOICES], required: true },
    confidence: { type: Number, default: 0 },
    reason: { type: String, default: "" },
    source: { type: String, enum: ["alice", "rules"], default: "alice" },
    suggestedAt: { type: Date, required: true },
  },
  { _id: false }
);

const authorisationSchema = new Schema(
  {
    userId: { type: String, required: true },
    status: {
      type: String,
      enum: [...AUTHORISATION_STATUSES],
      default: "Pending",
    },
    handledOn: { type: Date, default: null },
    message: { type: String, default: "" },
  },
  { timestamps: false }
);

const renditionSchema = new Schema(
  {
    status: {
      type: String,
      enum: ["pending", "ready", "failed", "not-needed"],
      required: true,
    },
    storageInfo: { type: fileMetaSchema, default: null },
    sourceFileKey: { type: String, required: true },
    checksum: { type: String, default: null },
    pageCount: { type: Number, default: null },
    error: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    updatedAt: { type: Date, required: true },
  },
  { _id: false }
);

const documentDataSchema = new Schema(
  {
    storageInfo: { type: fileMetaSchema, required: true },
    purpose: {
      type: String,
      enum: [...DOCUMENT_PURPOSES],
      default: "Document",
    },
    owners: { type: [String], default: [] },
    applicableModules: {
      type: [{ type: String, enum: [...DOCUMENT_APPLICABLE_MODULES] }],
      default: [],
    },
    complianceTools: {
      type: [{ type: String, enum: [...DOCUMENT_COMPLIANCE_TOOLS] }],
      default: [],
    },
    complianceLinks: {
      type: [
        {
          toolkitId: { type: String, required: true },
          clauseIds: { type: [String], default: [] },
        },
      ],
      default: [],
    },
    authorisation: { type: [authorisationSchema], default: [] },
    classification: { type: String, default: "" },
    dvID: { type: Number, default: 0 },
    conformance: { type: Number, default: -1 },
    threadId: { type: String, default: "" },
    reviewDate: { type: Date, default: null },
    /** R8: last "reviewed, no change" outcome. */
    lastReviewedAt: { type: Date, default: null },
    lastReviewedBy: { type: String, default: null },
    sourceModule: {
      type: String,
      enum: [...DOCUMENT_SOURCE_MODULES],
      default: null,
    },
    sourceKey: { type: String, default: null },
    sourceLabel: { type: String, default: null },
    evidenceType: {
      type: String,
      enum: [...DOCUMENT_EVIDENCE_CHOICES, null],
      default: null,
    },
    evidenceSetBy: { type: String, default: null },
    evidenceSetAt: { type: Date, default: null },
    evidenceSuggestion: { type: evidenceSuggestionSchema, default: null },
    checksum: { type: String, default: null },
    changeNote: { type: String, default: "" },
    rendition: { type: renditionSchema, default: null },
  },
  { _id: false }
);

const folderDataSchema = new Schema(
  {
    reviewDate: { type: Date, default: null },
    modifiedBy: { type: String, default: null },
    modifiedOn: { type: Date, default: null },
  },
  { _id: false }
);

const documentTreeSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    repositoryId: { type: String, required: true },
    reference: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: [...DOCUMENT_NODE_TYPES],
      required: true,
    },
    status: {
      type: String,
      enum: [...DOCUMENT_STATUSES],
      default: "Published",
    },
    parentNodeId: { type: String, default: null },
    documentData: { type: documentDataSchema, default: null },
    folderData: { type: folderDataSchema, default: null },
    createdBy: { type: String, required: true },
    createdOn: { type: Date, required: true },
    updatedBy: { type: String, default: null },
    updatedOn: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: String, default: null },
    /** Binned because its repository was binned; restored with it. */
    deletedWithRepository: { type: Boolean, default: false },
  },
  { timestamps: true }
);

documentTreeSchema.index({
  organizationId: 1,
  repositoryId: 1,
  deletedAt: 1,
  parentNodeId: 1,
  name: 1,
});
documentTreeSchema.index({ organizationId: 1, reference: 1 }, { unique: true });
documentTreeSchema.index({
  organizationId: 1,
  deletedAt: 1,
  type: 1,
  status: 1,
  "documentData.purpose": 1,
});
documentTreeSchema.index({
  organizationId: 1,
  deletedAt: 1,
  type: 1,
  status: 1,
  "documentData.applicableModules": 1,
});
documentTreeSchema.index({
  organizationId: 1,
  deletedAt: 1,
  type: 1,
  status: 1,
  "documentData.sourceModule": 1,
});
documentTreeSchema.index({
  organizationId: 1,
  deletedAt: 1,
  type: 1,
  status: 1,
  "documentData.evidenceType": 1,
});
documentTreeSchema.index(
  { organizationId: 1, "documentData.sourceKey": 1 },
  {
    unique: true,
    partialFilterExpression: {
      "documentData.sourceKey": { $type: "string" },
      deletedAt: null,
    },
  }
);
documentTreeSchema.index({
  organizationId: 1,
  repositoryId: 1,
  deletedAt: 1,
  name: 1,
  parentNodeId: 1,
  status: 1,
});

export type DocumentTreeDocument = InferSchemaType<typeof documentTreeSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type DocumentTreeModel = Model<DocumentTreeDocument>;

const MODEL_NAME = "DocumentTree";

export function getDocumentTreeModel(): DocumentTreeModel {
  return (
    (mongoose.models[MODEL_NAME] as DocumentTreeModel | undefined) ??
    mongoose.model<DocumentTreeDocument>(MODEL_NAME, documentTreeSchema)
  );
}
