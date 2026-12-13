/**
 * Electronic signature invitations for managed documents.
 * Spec: docs/module-specifications/document-management.md §2/§10
 */

import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const signatureLocationSchema = new Schema(
  {
    page: { type: Number, required: true, min: 1 },
    x: { type: Number, required: true, min: 0, max: 1 },
    y: { type: Number, required: true, min: 0, max: 1 },
  },
  { _id: false }
);

const fileMetaSchema = new Schema(
  {
    Name: { type: String },
    Key: { type: String },
    key: { type: String },
    Bucket: { type: String },
  },
  { _id: false }
);

const signerEvidenceSchema = new Schema(
  {
    /** Who actually signed: the logged-in user, or the e-mail link holder. */
    method: { type: String, enum: ["account", "email-link"], required: true },
    userId: { type: String, default: null },
    email: { type: String, trim: true, lowercase: true, default: null },
    name: { type: String, required: true, trim: true },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { _id: false }
);

const documentSignatureSchema = new Schema(
  {
    organizationId: { type: String, required: true, index: true },
    repositoryId: { type: String, required: true, index: true },
    documentNodeId: { type: String, required: true, index: true },
    inviteeType: { type: String, enum: ["user", "email"], required: true },
    userId: { type: String, index: true },
    email: { type: String, trim: true, lowercase: true },
    displayName: { type: String, required: true, trim: true },
    message: { type: String, default: "" },
    status: {
      type: String,
      enum: ["Pending", "Reviewed", "Signed"],
      default: "Pending",
      index: true,
    },
    signatureLocations: { type: [signatureLocationSchema], default: [] },
    signatureName: { type: String },
    signatureFont: { type: String },
    jobTitle: { type: String },
    organisation: { type: String },
    signedCopy: { type: fileMetaSchema },
    /**
     * Document snapshot at invite time: the version (dvID) and stored file
     * the invitee was asked to sign.
     */
    documentVersion: { type: Number, default: null },
    documentFileKey: { type: String, default: null },
    /** What was actually signed (may differ if the document was revised). */
    signedDocumentVersion: { type: Number, default: null },
    signedDocumentFileKey: { type: String, default: null },
    /** SHA-256 (hex) of the original document bytes that were stamped. */
    documentHash: { type: String, default: null },
    /** SHA-256 (hex) of the uploaded original (differs for Office files). */
    sourceFileHash: { type: String, default: null },
    /** Office file signed as its server-made PDF copy. */
    signedFromPdfCopy: { type: Boolean, default: null },
    /** SHA-256 (hex) of the stamped, signed copy. */
    signedCopyHash: { type: String, default: null },
    signer: { type: signerEvidenceSchema, default: null },
    /** Set on records imported from V4, which kept no version/hash/evidence. */
    legacySource: { type: String, enum: ["v4", null], default: null },
    securityToken: { type: String },
    lastOpenedAt: { type: Date, default: null },
    signedAt: { type: Date, default: null },
    createdBy: { type: String, required: true },
  },
  { timestamps: true }
);

/**
 * Integrity rules every signature record must meet. Returns the problems
 * (empty when valid). Used by the schema hook and by repository updates,
 * which bypass document validation.
 */
export function signatureIntegrityErrors(doc: {
  repositoryId?: unknown;
  documentNodeId?: unknown;
  inviteeType?: unknown;
  userId?: unknown;
  email?: unknown;
  displayName?: unknown;
  status?: unknown;
  signedAt?: unknown;
  documentVersion?: unknown;
  documentFileKey?: unknown;
  signedDocumentVersion?: unknown;
  documentHash?: unknown;
  signer?: unknown;
  legacySource?: unknown;
}): string[] {
  const errors: string[] = [];
  const blank = (v: unknown) => v == null || v === "";
  if (blank(doc.repositoryId)) errors.push("repositoryId is required");
  if (blank(doc.documentNodeId)) errors.push("documentNodeId is required");
  if (blank(doc.displayName)) errors.push("displayName is required");
  if (doc.inviteeType === "user" && blank(doc.userId)) {
    errors.push("userId is required for an internal invitee");
  }
  if (doc.inviteeType === "email" && blank(doc.email)) {
    errors.push("email is required for an external invitee");
  }
  const legacy = doc.legacySource === "v4";
  if (!legacy) {
    if (doc.documentVersion == null) errors.push("documentVersion is required");
    if (blank(doc.documentFileKey)) errors.push("documentFileKey is required");
  }
  if (doc.status === "Signed") {
    if (doc.signedAt == null) errors.push("signedAt is required once signed");
    if (!legacy) {
      if (doc.signedDocumentVersion == null) {
        errors.push("signedDocumentVersion is required once signed");
      }
      if (blank(doc.documentHash)) {
        errors.push("documentHash is required once signed");
      }
      if (doc.signer == null) errors.push("signer is required once signed");
    }
  }
  return errors;
}

documentSignatureSchema.pre("validate", function () {
  const errors = signatureIntegrityErrors(this.toObject());
  if (errors.length > 0) {
    throw new Error(`Invalid signature record: ${errors.join("; ")}`);
  }
});

export type DocumentSignatureDocument = InferSchemaType<
  typeof documentSignatureSchema
> & { _id: mongoose.Types.ObjectId };

const MODEL_NAME = "DocumentSignature";

export function getDocumentSignatureModel(): Model<DocumentSignatureDocument> {
  return (
    (mongoose.models[MODEL_NAME] as Model<DocumentSignatureDocument>) ||
    mongoose.model<DocumentSignatureDocument>(
      MODEL_NAME,
      documentSignatureSchema
    )
  );
}
