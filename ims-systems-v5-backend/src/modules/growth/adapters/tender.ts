import type { TenderService } from "../../tender";
import { createTenderQuestionnaireRepository } from "../../tender/repositories/tender-questionnaire.repository";
import { createTenderServiceRepository } from "../../tender/repositories/tender-service.repository";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTenderAnswerRepository } from "../../tender/repositories/tender-answer.repository";
import { createTenderCertificateRepository } from "../../tender/repositories/tender-certificate.repository";
import { createTenderPolicyRepository } from "../../tender/repositories/tender-policy.repository";
import type { GrowthTenderPort, GrowthTrainingPort } from "../ports";
import type { GrowthEngineTenderPort } from "../services/engine-context";
import { isDuplicateKey } from "../repositories/notice.repository";
import { getTenderQuestionnaireModel } from "../../tender/repositories/tender-questionnaire.model";

export function createGrowthTenderAdapter(
  tender: Pick<
    TenderService,
    | "createQuestionnaire"
    | "findBySourceNotice"
    | "addPackDocument"
    | "draftQuestionnaire"
    | "getQuestionnaire"
  >
): GrowthTenderPort {
  // Reads for KPIs and scoring; writes always go through the service.
  const bids = createTenderQuestionnaireRepository();
  const services = createTenderServiceRepository();
  return {
    findByNotice: (identity, noticeId) =>
      tender.findBySourceNotice(identity, noticeId),
    async createBid(identity, input) {
      try {
        return await tender.createQuestionnaire(identity, {
          draft: false,
          meta: {
            kind: "tender",
            allowEmpty: true,
            source: "manual",
            buyer: input.buyer,
            title: input.title,
            reference: input.reference,
            due: input.due,
            portalUrl: input.portalUrl,
            contractValue: input.contractValue,
            sourceNoticeId: input.noticeId,
          },
        });
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
        const existing = await tender.findBySourceNotice(
          identity,
          input.noticeId
        );
        if (!existing) throw e;
        return existing;
      }
    },
    async addDocument(identity, bidId, file) {
      await tender.addPackDocument(identity, bidId, { ...file, draft: false });
    },
    async draft(identity, bidId) {
      await tender.draftQuestionnaire(identity, bidId);
      return tender.getQuestionnaire(identity, bidId);
    },
    async listBids(organizationId) {
      return (await bids.list(organizationId)).map((q) => ({
        id: q.id,
        kind: q.kind,
        status: q.status,
        contractValue: q.contractValue ?? null,
        outcome: q.outcome ?? null,
      }));
    },
    getBid: (organizationId, id) => bids.findByEntityId(organizationId, id),
    async serviceNames(organizationId) {
      return (await services.list(organizationId)).map((s) => s.name);
    },
  };
}

export function createGrowthTrainingAdapter(): GrowthTrainingPort {
  const competencies = createTrainingCompetencyRepository();
  return {
    async listCompetencies(organizationId) {
      const rows = await competencies.list(organizationId, {
        includeArchived: false,
      });
      return rows.map((c) => ({ key: c.key, name: c.name }));
    },
  };
}

/** Tender Autopilot for the Growth Engine: writes go through the Tender service. */
export function createGrowthEngineTenderAdapter(
  tender: Pick<
    TenderService,
    "listQuestionnaires" | "getQuestionnaire" | "setAnswer" | "approveAnswers" | "parseUpload" | "createQuestionnaire"
  >
): GrowthEngineTenderPort {
  const certificates = createTenderCertificateRepository();
  const policies = createTenderPolicyRepository();
  const answers = createTenderAnswerRepository();
  return {
    list: (identity) => tender.listQuestionnaires(identity),
    get: (identity, id) => tender.getQuestionnaire(identity, id),
    async setAnswer(identity, id, questionId, answer, baseAnswer) {
      await tender.setAnswer(identity, id, questionId, { answer, baseAnswer });
    },
    async approve(identity, id, questionIds) {
      await tender.approveAnswers(identity, id, questionIds);
    },
    async library(organizationId) {
      const [c, p, a] = await Promise.all([
        certificates.list(organizationId),
        policies.list(organizationId),
        answers.list(organizationId),
      ]);
      return {
        certificates: c.map((x) => ({ ...x, expires: x.expires })),
        policies: p,
        answers: a.filter((x) => !!x.approvedAt),
      };
    },
    async organisations() {
      return (await getTenderQuestionnaireModel().distinct("organizationId")).map(String);
    },
    async importPack(identity, input) {
      const meta = { ...input.meta, kind: "tender" as const, fileName: input.fileName, allowEmpty: true };
      let parsed: { questions: unknown[] } | null = null;
      if (input.base64 && input.fileName) {
        try {
          const r = await tender.parseUpload(identity, { name: input.fileName, data: input.base64 });
          parsed = (r as { parsed?: { questions: unknown[] } }).parsed ?? null;
        } catch {
          parsed = null; // Unreadable attachment: the bid is still created for the team to finish.
        }
      }
      const q = await tender.createQuestionnaire(identity, {
        ...(parsed?.questions.length ? { parsed: parsed as never } : input.text ? { text: input.text } : {}),
        meta,
      });
      return { id: q.id, questions: q.questions.length };
    },
  };
}
