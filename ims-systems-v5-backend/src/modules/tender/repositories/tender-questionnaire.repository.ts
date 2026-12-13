import { ConflictError } from "../../../shared";
import type { TenderQuestionnaire } from "../types";
import {
  getTenderQuestionnaireModel,
  type TenderQuestionnaireDocument,
} from "./tender-questionnaire.model";

function opt(v: string | null | undefined): string | undefined {
  return v == null ? undefined : v;
}

function toDomain(doc: TenderQuestionnaireDocument): TenderQuestionnaire {
  return {
    id: doc.entityId,
    kind: (doc.kind as TenderQuestionnaire["kind"]) || "questionnaire",
    buyer: doc.buyer ?? "",
    title: doc.title ?? "",
    reference: doc.reference ?? "",
    submissionEmail: doc.submissionEmail ?? "",
    buyerContact: doc.buyerContact ?? "",
    portalUrl: doc.portalUrl ?? "",
    source: doc.source ?? "text",
    fileName: doc.fileName ?? null,
    fileId: doc.fileId ?? null,
    received: doc.received ?? "",
    due: doc.due ?? null,
    owner: doc.owner ?? "",
    status: doc.status ?? "new",
    notes: opt(doc.notes),
    contractValue: doc.contractValue ?? null,
    outcome: (doc.outcome as TenderQuestionnaire["outcome"]) ?? null,
    sourceNoticeId: opt(doc.sourceNoticeId),
    questions: (doc.questions as TenderQuestionnaire["questions"]) || [],
    documents: (doc.documents as TenderQuestionnaire["documents"]) || [],
    requirements:
      (doc.requirements as TenderQuestionnaire["requirements"]) || [],
    criteria: (doc.criteria as TenderQuestionnaire["criteria"]) || [],
    dates: (doc.dates as TenderQuestionnaire["dates"]) || {},
    pricing: (doc.pricing as TenderQuestionnaire["pricing"]) ?? null,
    priceTotals: doc.priceTotals as TenderQuestionnaire["priceTotals"],
    layout: doc.layout as TenderQuestionnaire["layout"],
    exports: (doc.exports as TenderQuestionnaire["exports"]) || [],
    submitted: opt(doc.submitted),
    submittedVia: opt(doc.submittedVia),
    submission: (doc as { submission?: TenderQuestionnaire["submission"] })
      .submission,
    hist: (doc.hist ?? []).map((h) => ({ t: h.t, by: h.by, what: h.what })),
    rev: doc.rev ?? 0,
    sending: (doc.sending as TenderQuestionnaire["sending"]) ?? null,
    signoff: ((doc as { signoff?: unknown }).signoff as TenderQuestionnaire["signoff"]) ?? null,
    gapTasks: {
      ...(((doc as { gapTasks?: unknown }).gapTasks as Record<string, string> | undefined) ?? {}),
    },
  };
}

function toPersist(q: TenderQuestionnaire) {
  return {
    entityId: q.id,
    kind: q.kind,
    buyer: q.buyer,
    title: q.title,
    reference: q.reference,
    submissionEmail: q.submissionEmail,
    buyerContact: q.buyerContact,
    portalUrl: q.portalUrl,
    source: q.source,
    fileName: q.fileName,
    fileId: q.fileId,
    received: q.received,
    due: q.due,
    owner: q.owner,
    status: q.status,
    notes: q.notes,
    contractValue: q.contractValue ?? null,
    outcome: q.outcome ?? null,
    sourceNoticeId: q.sourceNoticeId,
    questions: q.questions,
    documents: q.documents,
    requirements: q.requirements,
    criteria: q.criteria,
    dates: q.dates,
    pricing: q.pricing,
    priceTotals: q.priceTotals,
    layout: q.layout,
    exports: q.exports,
    submitted: q.submitted,
    submittedVia: q.submittedVia,
    submission: q.submission,
    hist: q.hist || [],
    signoff: q.signoff ?? null,
    gapTasks: q.gapTasks ?? {},
  };
}

/** Rows saved before versions existed have no rev. */
const atRev = (rev: number) => (rev === 0 ? { $in: [0, null] } : rev);

export type TenderQuestionnaireRepository = ReturnType<
  typeof createTenderQuestionnaireRepository
>;

export function createTenderQuestionnaireRepository() {
  const Model = getTenderQuestionnaireModel();

  return {
    async list(organizationId: string): Promise<TenderQuestionnaire[]> {
      const docs = await Model.find({ organizationId })
        .sort({ updatedAt: -1 })
        .lean();
      return docs.map((d) => toDomain(d as TenderQuestionnaireDocument));
    },

    async findByEntityId(
      organizationId: string,
      entityId: string
    ): Promise<TenderQuestionnaire | null> {
      const doc = await Model.findOne({ organizationId, entityId }).lean();
      return doc ? toDomain(doc as TenderQuestionnaireDocument) : null;
    },

    async findBySourceNotice(
      organizationId: string,
      sourceNoticeId: string
    ): Promise<TenderQuestionnaire | null> {
      const doc = await Model.findOne({ organizationId, sourceNoticeId }).lean();
      return doc ? toDomain(doc as TenderQuestionnaireDocument) : null;
    },

    /**
     * Saves the whole questionnaire. Fails if someone else saved it since it
     * was read, or while it is being emailed (unless by that same send).
     */
    async upsert(
      organizationId: string,
      q: TenderQuestionnaire,
      sendingId?: string
    ): Promise<TenderQuestionnaire> {
      if (q.rev === undefined) {
        const created = await Model.create({
          organizationId,
          ...toPersist(q),
          rev: 1,
        });
        q.rev = 1;
        return toDomain(created.toObject() as TenderQuestionnaireDocument);
      }
      const doc = await Model.findOneAndUpdate(
        {
          organizationId,
          entityId: q.id,
          rev: atRev(q.rev),
          ...(sendingId ? { "sending.id": sendingId } : { sending: null }),
        },
        {
          $set: { organizationId, ...toPersist(q) },
          $inc: { rev: 1 },
          ...(sendingId ? { $unset: { sending: 1 } } : {}),
        },
        { returnDocument: "after" }
      ).lean();
      if (!doc) {
        throw new ConflictError(
          "This was changed or is being sent by someone else. Reload and try again."
        );
      }
      const saved = toDomain(doc as TenderQuestionnaireDocument);
      q.rev = saved.rev;
      return saved;
    },

    /** One send at a time, of exactly the version that was checked. */
    async claimSend(
      organizationId: string,
      entityId: string,
      rev: number,
      sending: NonNullable<TenderQuestionnaire["sending"]>
    ): Promise<number | null> {
      const doc = await Model.findOneAndUpdate(
        {
          organizationId,
          entityId,
          rev: atRev(rev),
          status: { $ne: "submitted" },
          sending: null,
        },
        { $set: { sending }, $inc: { rev: 1 } },
        { returnDocument: "after" }
      ).lean();
      return doc ? (doc.rev ?? 0) : null;
    },

    async releaseSend(
      organizationId: string,
      entityId: string,
      sendingId: string
    ): Promise<boolean> {
      const res = await Model.updateOne(
        { organizationId, entityId, "sending.id": sendingId },
        { $unset: { sending: 1 }, $inc: { rev: 1 } }
      );
      return res.modifiedCount > 0;
    },

    async remove(organizationId: string, entityId: string): Promise<boolean> {
      const res = await Model.deleteOne({ organizationId, entityId });
      return res.deletedCount > 0;
    },
  };
}
