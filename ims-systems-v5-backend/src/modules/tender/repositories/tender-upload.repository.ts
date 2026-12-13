import mongoose, { Schema, type Model } from "mongoose";
import type { TenderFileMeta } from "../types";

/**
 * Upload URLs issued to an organisation, so a file can later be parsed by key
 * without trusting a client-supplied bucket. Rows expire after a day.
 */
type TenderUploadRow = {
  organizationId: string;
  key: string;
  bucket: string;
  name: string;
  size?: number;
  createdAt: Date;
};

const schema = new Schema<TenderUploadRow>(
  {
    organizationId: { type: String, required: true },
    key: { type: String, required: true },
    bucket: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number },
    createdAt: { type: Date, required: true, expires: 86_400 },
  },
  { collection: "tender_uploads" }
);
schema.index({ organizationId: 1, key: 1 }, { unique: true });

const NAME = "TenderUpload";
const model = (): Model<TenderUploadRow> =>
  (mongoose.models[NAME] as Model<TenderUploadRow> | undefined) ??
  mongoose.model<TenderUploadRow>(NAME, schema);

export type TenderUploadRepository = ReturnType<
  typeof createTenderUploadRepository
>;

export function createTenderUploadRepository() {
  const Model = model();
  return {
    async record(organizationId: string, meta: TenderFileMeta): Promise<void> {
      await Model.create({
        organizationId,
        key: meta.Key || meta.key || "",
        bucket: meta.Bucket,
        name: meta.Name,
        size: meta.Size,
        createdAt: new Date(),
      });
    },
    async find(
      organizationId: string,
      key: string
    ): Promise<TenderFileMeta | null> {
      const row = await Model.findOne({ organizationId, key }).lean();
      return row
        ? {
            Name: row.name,
            Key: row.key,
            key: row.key,
            Bucket: row.bucket,
            Size: row.size,
          }
        : null;
    },
  };
}
