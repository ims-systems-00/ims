import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { TRAINING_CONTENT_SOURCES, TRAINING_MODULE_TYPES } from "../types";

const moduleSchema = new Schema(
  {
    id: { type: String, required: true },
    type: { type: String, enum: TRAINING_MODULE_TYPES, required: true },
    title: { type: String, default: "" },
    body: { type: String, default: "" },
    url: { type: String, default: "" },
    fileId: { type: String, default: null },
    fileName: { type: String, default: "" },
    items: { type: [String], default: [] },
    minutes: { type: Number, default: 0 },
    locked: { type: Boolean, default: false },
    org: { type: Boolean, default: false },
  },
  { _id: false }
);

const questionSchema = new Schema(
  {
    id: { type: String, required: true },
    q: { type: String, default: "" },
    opts: { type: [String], default: [] },
    a: { type: Number, default: -1 },
    why: { type: String, default: "" },
    locked: { type: Boolean, default: false },
  },
  { _id: false }
);

const assessmentSchema = new Schema(
  {
    passMark: { type: Number, required: true },
    attempts: { type: Number, required: true },
    shuffle: { type: Boolean, default: true },
    timeLimitMin: { type: Number, default: 0 },
    questions: { type: [questionSchema], default: [] },
  },
  { _id: false }
);

/**
 * A competency's course: one draft (version 0) and the published versions
 * (1, 2, 3…). Published versions are never changed, so a score keeps the
 * meaning it had when it was earned.
 */
const trainingContentSchema = new Schema(
  {
    organizationId: { type: String, required: true, index: true },
    cid: { type: String, required: true },
    status: { type: String, enum: ["draft", "published"], required: true },
    version: { type: Number, required: true, default: 0 },
    source: { type: String, enum: TRAINING_CONTENT_SOURCES, default: "org" },
    libraryKey: { type: String, default: null },
    libraryVersion: { type: String, default: null },
    title: { type: String, default: "" },
    basis: { type: String, default: "" },
    modules: { type: [moduleSchema], default: [] },
    assessment: { type: assessmentSchema, default: null },
    publishedBy: { type: String, default: null },
    publishedById: { type: String, default: null },
    publishedAt: { type: Date, default: null },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true, collection: "training_content" }
);

trainingContentSchema.index({ organizationId: 1, cid: 1, status: 1, version: -1 });
// One draft per course.
trainingContentSchema.index(
  { organizationId: 1, cid: 1 },
  { unique: true, partialFilterExpression: { status: "draft" } }
);
// Two publishes at once cannot both become the same version.
trainingContentSchema.index(
  { organizationId: 1, cid: 1, version: 1 },
  { unique: true, partialFilterExpression: { status: "published" } }
);

export type TrainingContentDocument = InferSchemaType<
  typeof trainingContentSchema
> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type TrainingContentModel = Model<TrainingContentDocument>;

export const TrainingContentModelName = "TrainingContent";

export function getTrainingContentModel(): TrainingContentModel {
  return (
    (mongoose.models[TrainingContentModelName] as
      | TrainingContentModel
      | undefined) ??
    mongoose.model<TrainingContentDocument>(
      TrainingContentModelName,
      trainingContentSchema
    )
  );
}
