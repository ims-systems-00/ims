import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import {
  TRAINING_ASSIGNMENT_REASONS,
  TRAINING_ASSIGNMENT_STATUSES,
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
} from "../types";

/** Who has to take which course, by when, and how it went. */
const trainingAssignmentSchema = new Schema(
  {
    organizationId: { type: String, required: true, index: true },
    personId: { type: String, required: true },
    cid: { type: String, required: true },
    reason: { type: String, enum: TRAINING_ASSIGNMENT_REASONS, required: true },
    sessionId: { type: String, default: null },
    status: { type: String, enum: TRAINING_ASSIGNMENT_STATUSES, required: true },
    due: { type: String, required: true },
    kind: { type: String, enum: ["course", "evidence"], required: true },
    attemptsUsed: { type: Number, default: 0 },
    bestScore: { type: Number, default: null },
    lastScore: { type: Number, default: null },
    scores: { type: [Number], default: [] },
    completedAt: { type: String, default: null },
    recordId: { type: String, default: null },
    assignedBy: { type: String, default: "" },
    assignedById: { type: String, default: null },
    supportNote: { type: String, default: "" },
  },
  { timestamps: true, collection: "training_assignments" }
);

trainingAssignmentSchema.index({ organizationId: 1, personId: 1, status: 1 });
trainingAssignmentSchema.index({ organizationId: 1, cid: 1 });
// One open assignment per person and course: two runs at once cannot both create it.
trainingAssignmentSchema.index(
  { organizationId: 1, personId: 1, cid: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: [...TRAINING_OPEN_ASSIGNMENT_STATUSES] } },
  }
);

export type TrainingAssignmentDocument = InferSchemaType<typeof trainingAssignmentSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type TrainingAssignmentModel = Model<TrainingAssignmentDocument>;
export const TrainingAssignmentModelName = "TrainingAssignment";

export function getTrainingAssignmentModel(): TrainingAssignmentModel {
  return (
    (mongoose.models[TrainingAssignmentModelName] as TrainingAssignmentModel | undefined) ??
    mongoose.model<TrainingAssignmentDocument>(TrainingAssignmentModelName, trainingAssignmentSchema)
  );
}
