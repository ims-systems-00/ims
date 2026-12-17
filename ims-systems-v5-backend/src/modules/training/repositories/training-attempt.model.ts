import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const itemSchema = new Schema(
  {
    id: { type: String, required: true },
    chosen: { type: Number, default: null },
    correct: { type: Boolean, default: false },
  },
  { _id: false }
);

/** One sitting of a course's assessment: the shuffled paper, then the scored answers. */
const trainingAttemptSchema = new Schema(
  {
    organizationId: { type: String, required: true, index: true },
    assignmentId: { type: String, required: true },
    personId: { type: String, required: true },
    cid: { type: String, required: true },
    contentVersion: { type: Number, required: true },
    n: { type: Number, required: true },
    order: { type: [String], default: [] },
    optOrder: { type: Schema.Types.Mixed, default: {} },
    startedAt: { type: Date, required: true },
    status: { type: String, enum: ["open", "submitted"], required: true },
    submittedAt: { type: Date, default: null },
    items: { type: [itemSchema], default: [] },
    score: { type: Number, default: null },
    passed: { type: Boolean, default: null },
    late: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "training_attempts" }
);

trainingAttemptSchema.index({ organizationId: 1, cid: 1, contentVersion: 1 });
// At most one open paper per assignment.
trainingAttemptSchema.index(
  { organizationId: 1, assignmentId: 1 },
  { unique: true, partialFilterExpression: { status: "open" } }
);

export type TrainingAttemptDocument = InferSchemaType<typeof trainingAttemptSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type TrainingAttemptModel = Model<TrainingAttemptDocument>;
export const TrainingAttemptModelName = "TrainingAttempt";

export function getTrainingAttemptModel(): TrainingAttemptModel {
  return (
    (mongoose.models[TrainingAttemptModelName] as TrainingAttemptModel | undefined) ??
    mongoose.model<TrainingAttemptDocument>(TrainingAttemptModelName, trainingAttemptSchema)
  );
}
