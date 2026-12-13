/**
 * Durable outbox for automated / notification email.
 *
 * Items wait here until the digest service sends them as one email per
 * recipient, per organisation, per day. Uniqueness relies on `_id` so the
 * guarantees hold without waiting for secondary indexes to build.
 */

import { createHash, randomUUID } from "node:crypto";
import mongoose, { Schema, type Model } from "mongoose";
import type { EmailAttachment } from "../email";
import { extractEmailBody } from "../email/templates/layout";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Undeliverable items are dropped eventually rather than kept forever. */
const PENDING_TTL_MS = 14 * DAY_MS;
/** Sent items are kept briefly so dedupe keys still match after a restart. */
const SENT_TTL_MS = 3 * DAY_MS;
const SLOT_TTL_MS = 7 * DAY_MS;
const MAX_ATTEMPTS_PER_DAY = 5;
const RETRY_DELAY_MS = 30 * 60 * 1000;

/** Organisation key for notifications that carry no organisation. */
export const NO_ORGANISATION = "_none";

export type OutboxItem = {
  _id: string;
  organizationId: string;
  email: string;
  subject: string;
  /** Body fragment of the rendered email, without header and footer. */
  bodyHtml: string | null;
  text: string | null;
  attachments: EmailAttachment[];
  createdAt: Date;
  sentAt: Date | null;
  expiresAt: Date;
};

type DigestSlot = {
  /** `day|organizationId|email` */
  _id: string;
  status: "sending" | "retry" | "sent";
  attempts: number;
  nextAttemptAt: Date | null;
  expiresAt: Date;
};

const itemSchema = new Schema<OutboxItem>(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    email: { type: String, required: true },
    subject: { type: String, required: true },
    bodyHtml: { type: String, default: null },
    text: { type: String, default: null },
    attachments: { type: [Schema.Types.Mixed], default: [] } as never,
    createdAt: { type: Date, required: true },
    sentAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { collection: "notificationemailoutbox", versionKey: false }
);
itemSchema.index({ sentAt: 1, organizationId: 1, email: 1, createdAt: 1 });
itemSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const slotSchema = new Schema<DigestSlot>(
  {
    _id: { type: String, required: true },
    status: { type: String, required: true },
    attempts: { type: Number, required: true },
    nextAttemptAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { collection: "notificationemailslots", versionKey: false }
);
slotSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

function itemModel(): Model<OutboxItem> {
  return (
    (mongoose.models.NotificationEmailOutbox as Model<OutboxItem>) ||
    mongoose.model<OutboxItem>("NotificationEmailOutbox", itemSchema)
  );
}

function slotModel(): Model<DigestSlot> {
  return (
    (mongoose.models.NotificationEmailSlot as Model<DigestSlot>) ||
    mongoose.model<DigestSlot>("NotificationEmailSlot", slotSchema)
  );
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export type OutboxRecipient = { organizationId: string; email: string };

export function createNotificationOutbox() {
  const Items = itemModel();
  const Slots = slotModel();
  const slotId = (day: string, r: OutboxRecipient) =>
    `${day}|${r.organizationId}|${r.email}`;

  return {
    /** Store one pending item per recipient. Repeated dedupe keys are ignored. */
    async add(
      input: {
        to: string | string[];
        subject: string;
        html: string;
        text?: string;
        attachments?: EmailAttachment[];
        organizationId?: string;
        dedupeKey?: string;
      },
      now = new Date()
    ): Promise<void> {
      const organizationId = input.organizationId?.trim() || NO_ORGANISATION;
      const emails = new Set(
        (Array.isArray(input.to) ? input.to : [input.to]).map((e) =>
          e.trim().toLowerCase()
        )
      );
      for (const email of emails) {
        const _id = input.dedupeKey
          ? createHash("sha256")
              .update(JSON.stringify([organizationId, email, input.dedupeKey]))
              .digest("hex")
          : randomUUID();
        try {
          await Items.create({
            _id,
            organizationId,
            email,
            subject: input.subject,
            bodyHtml: extractEmailBody(input.html),
            text: input.text ?? null,
            attachments: input.attachments ?? [],
            createdAt: now,
            sentAt: null,
            expiresAt: new Date(now.getTime() + PENDING_TTL_MS),
          });
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
        }
      }
    },

    /** Recipients with pending items whose oldest item is at least that old. */
    async listDueRecipients(
      day: string,
      oldestBefore: Date
    ): Promise<OutboxRecipient[]> {
      const groups = await Items.aggregate<{ _id: OutboxRecipient }>([
        { $match: { sentAt: null } },
        {
          $group: {
            _id: { organizationId: "$organizationId", email: "$email" },
            oldest: { $min: "$createdAt" },
          },
        },
        { $match: { oldest: { $lte: oldestBefore } } },
      ]);
      const recipients = groups.map((g) => g._id);
      const used = await Slots.find({
        _id: { $in: recipients.map((r) => slotId(day, r)) },
        status: { $ne: "retry" },
      })
        .select({ _id: 1 })
        .lean();
      const usedIds = new Set(used.map((s) => s._id));
      return recipients.filter((r) => !usedIds.has(slotId(day, r)));
    },

    /**
     * Take today's only slot. A slot left in "sending" by a crash is never
     * reclaimed: the items go out tomorrow instead of risking a second email.
     */
    async claimSlot(
      day: string,
      recipient: OutboxRecipient,
      now: Date
    ): Promise<boolean> {
      const _id = slotId(day, recipient);
      try {
        await Slots.create({
          _id,
          status: "sending",
          attempts: 1,
          nextAttemptAt: null,
          expiresAt: new Date(now.getTime() + SLOT_TTL_MS),
        });
        return true;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
      const retried = await Slots.findOneAndUpdate(
        {
          _id,
          status: "retry",
          attempts: { $lt: MAX_ATTEMPTS_PER_DAY },
          nextAttemptAt: { $lte: now },
        },
        { $set: { status: "sending" }, $inc: { attempts: 1 } }
      );
      return Boolean(retried);
    },

    async listPending(recipient: OutboxRecipient): Promise<OutboxItem[]> {
      return Items.find({ ...recipient, sentAt: null })
        .sort({ createdAt: 1 })
        .lean<OutboxItem[]>();
    },

    async markSent(
      day: string,
      recipient: OutboxRecipient,
      ids: string[],
      now: Date
    ): Promise<void> {
      await Items.updateMany(
        { _id: { $in: ids } },
        {
          $set: {
            sentAt: now,
            expiresAt: new Date(now.getTime() + SENT_TTL_MS),
          },
        }
      );
      await Slots.updateOne(
        { _id: slotId(day, recipient) },
        { $set: { status: "sent" } }
      );
    },

    /** Delivery definitely did not happen: allow a later attempt today. */
    async releaseSlot(
      day: string,
      recipient: OutboxRecipient,
      now: Date
    ): Promise<void> {
      await Slots.updateOne(
        { _id: slotId(day, recipient) },
        {
          $set: {
            status: "retry",
            nextAttemptAt: new Date(now.getTime() + RETRY_DELAY_MS),
          },
        }
      );
    },
  };
}

export type NotificationOutbox = ReturnType<typeof createNotificationOutbox>;
