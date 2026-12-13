/**
 * Tender Autopilot application service.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import {
  buildAuditorPackHtml,
  buildAuditorPackPdf,
} from "../lib/auditor-pack";
import {
  resolveLive,
  hasPlaceholder,
  unsupportedNumbers,
  type LiveEvidence,
} from "../lib/live-facts";
import { randomUUID } from "node:crypto";
import { TenderEmailNotSentError } from "../ports";
import {
  aliceWithin,
  assertNotSignedOff,
  assertSignedOff,
  explainBidDecision,
  gapTaskDue,
  parseAliceDecision,
  parseAliceReview,
  parseAliceSummary,
  resolveTenderRoute,
  reviewFallback,
  sha256Hex,
  signOffBlockers,
  summaryFallback,
  tenderGaps,
  tenderV2Facts,
  TenderSignOffError,
  type TenderRoute,
  type TenderV2Env,
} from "../lib/tender-v2";
import { buildTenderSubmissionEmail } from "../lib/mail";
import {
  parseUploadAsync,
  writeCsv,
  writeDocx,
  writeXlsx,
  type DocxBlock,
} from "../lib/office-io";
import {
  accept,
  addPackDocument,
  analyseDocument,
  approve,
  autoAssess,
  assessRequirement,
  bidBlocks,
  byId,
  canSubmit,
  draft,
  exportBlocks,
  exportRows,
  assertExportable,
  fitToLimit,
  fromParagraphs,
  fromRows,
  fromText,
  gate,
  isStale,
  iso,
  libraryHealth,
  limitUsage,
  markSubmitted,
  newQuestionnaire,
  pricingFromRows,
  pricingRows,
  qStatus,
  recordExport,
  removeAnswer,
  removeItem,
  setAnswer,
  setPricing,
  stats,
  submissionCertificates,
  submissionPackage,
  today,
  updateBid,
  updateFacts,
  updateSettings,
  upsertAnswer,
  upsertCase,
  upsertCertificate,
  upsertPolicy,
  upsertRate,
  upsertService,
  buildIndex,
  fillFacts,
  type NewQuestionnaireMeta,
  history,
  log,
} from "../lib/tender-rules";
import {
  storageInfoFromFileId,
  storageInfoFromMeta,
  type DocumentModuleLibraryPort,
} from "../../document-management";
import type {
  TenderAlicePort,
  TenderExportedEvent,
  TenderTasksPort,
  TenderLiveEvidencePort,
  TenderEmailPort,
  TenderFilesPort,
  TenderNotificationPort,
  TenderOrgPort,
  TenderUsersPort,
} from "../ports";
import type { TenderAnswerRepository } from "../repositories/tender-answer.repository";
import type { TenderAuditLogRepository } from "../repositories/tender-audit-log.repository";
import type { TenderCaseRepository } from "../repositories/tender-case.repository";
import type { TenderCertificateRepository } from "../repositories/tender-certificate.repository";
import type { TenderPolicyRepository } from "../repositories/tender-policy.repository";
import type { TenderQuestionnaireRepository } from "../repositories/tender-questionnaire.repository";
import type { TenderRateRepository } from "../repositories/tender-rate.repository";
import type { TenderServiceRepository } from "../repositories/tender-service.repository";
import type { TenderUploadRepository } from "../repositories/tender-upload.repository";
import type { TenderSettingsRepository } from "../repositories/tender-settings.repository";
import {
  TENDER_RESOURCE,
  type TenderDraftResult,
  type TenderFacts,
  type TenderFileMeta,
  type TenderLibraryAnswer,
  type TenderLogEntry,
  type TenderParsedRows,
  type TenderQuestion,
  type TenderQuestionnaire,
  type TenderRulesModel,
  type TenderSettings,
  type TenderSourceHit,
  TenderExportRecord,
} from "../types";

const STUCK_SEND_MS = 10 * 60_000;
const MAX_PARSE_BYTES = 25 * 1024 * 1024;
const tooLarge = () => new ValidationAppError("File is larger than 25 MB");

type MaybeIdentity = SecurityIdentity | null | undefined;

function requireOrgIdentity(identity: MaybeIdentity): {
  identity: SecurityIdentity;
  organizationId: string;
  subjectId: string;
} {
  if (!identity?.subjectId) throw new UnauthorizedError();
  if (!identity.organizationId) {
    throw new ForbiddenError("Organisation context is required");
  }
  return {
    identity,
    organizationId: identity.organizationId,
    subjectId: identity.subjectId,
  };
}

/** Who did it, as people read it: the user's name, never their email (L17). */
function actorName(identity: SecurityIdentity): string {
  return identity.displayName?.trim() || (identity.subjectId ? "A team member" : "System");
}

function settingsSlice(row: {
  v2?: boolean;
  reviewMonths: number;
  approvers: string[];
  tone: string;
  minConfidence: number;
  certWarnDays: number;
  learn: boolean;
  submissionCc: string;
  fromEmail: string;
}): TenderSettings {
  return {
    v2: Boolean(row.v2),
    reviewMonths: row.reviewMonths,
    approvers: [...row.approvers],
    tone: row.tone,
    minConfidence: row.minConfidence,
    certWarnDays: row.certWarnDays,
    learn: row.learn,
    submissionCc: row.submissionCc,
    fromEmail: row.fromEmail,
  };
}

function isApprover(
  settings: TenderSettings,
  identity: SecurityIdentity
): boolean {
  if (!settings.approvers?.length) return true;
  const email = identity.email?.trim().toLowerCase() || "";
  const subject = identity.subjectId?.trim().toLowerCase() || "";
  return settings.approvers.some((a) => {
    const v = String(a || "")
      .trim()
      .toLowerCase();
    return v && (v === email || v === subject);
  });
}

async function assertApproverOrCreate(
  assertAllowed: (
    identity: SecurityIdentity,
    action: "read" | "create" | "delete"
  ) => Promise<void>,
  identity: SecurityIdentity,
  settings: TenderSettings
): Promise<void> {
  if (isApprover(settings, identity)) {
    await assertAllowed(identity, "create");
    return;
  }
  throw new ForbiddenError("Only an approver can perform this action");
}

export type TenderServiceDeps = {
  settings: TenderSettingsRepository;
  answers: TenderAnswerRepository;
  certificates: TenderCertificateRepository;
  policies: TenderPolicyRepository;
  services: TenderServiceRepository;
  cases: TenderCaseRepository;
  rates: TenderRateRepository;
  questionnaires: TenderQuestionnaireRepository;
  auditLog: TenderAuditLogRepository;
  uploads: TenderUploadRepository;
  authorizer: Authorizer;
  email: TenderEmailPort;
  files: TenderFilesPort;
  org: TenderOrgPort;
  users: TenderUsersPort;
  notifications: TenderNotificationPort;
  alice: TenderAlicePort;
  documents: DocumentModuleLibraryPort;
  liveEvidence?: TenderLiveEvidencePort;
  /** v2 (N4): who gets Tender v2. Default: nobody unless the org opts in. */
  v2Env?: TenderV2Env;
  /** v2 (N4): gaps become owned tasks. */
  tasks?: TenderTasksPort;
  /** v2 (N4): each exported file, with its hash, for the Activity Log. */
  onExported?: (input: TenderExportedEvent) => Promise<void> | void;
  /** v2 (N4): ALICE fell back to the rules (timeout, error, bad JSON). */
  onAliceFallback?: (input: { organizationId: string; task: string; why: string }) => void;
  /** How long ALICE gets before the rules answer instead. Default 20 s. */
  aliceTimeoutMs?: number;
};

export type TenderService = ReturnType<typeof createTenderService>;

export type TenderLibrarySyncResult = {
  scanned: number;
  created: number;
  existing: number;
  failed: number;
};

export function createTenderService(deps: TenderServiceDeps) {
  async function registerTenderLibraryFile(input: {
    organizationId: string;
    createdBy: string;
    sourceKey: string;
    name: string;
    folderName: "Certificates" | "Policies";
    fileMeta?: {
      Name?: string | null;
      Key?: string | null;
      key?: string | null;
      Bucket?: string | null;
      Size?: number | null;
    } | null;
    fileId?: string | null;
    fileName?: string | null;
    reviewDate?: string | null;
    /** A certificate's type ("cert.iso9001", …), recorded on the document. */
    evidenceType?: string | null;
  }): Promise<"created" | "existing" | "skipped" | "failed"> {
    const storageInfo =
      storageInfoFromMeta(input.fileMeta) ||
      storageInfoFromFileId(input.fileId, input.fileName);
    if (!storageInfo) return "skipped";
    try {
      const result = await deps.documents.registerDocument({
        organizationId: input.organizationId,
        createdBy: input.createdBy,
        sourceModule: "tender",
        sourceKey: input.sourceKey,
        name: input.name,
        storageInfo,
        purpose: input.folderName === "Policies" ? "Policy" : "Document",
        reviewDate: input.reviewDate || null,
        sourceLabel: input.name,
        folderName: input.folderName,
        evidenceType: input.evidenceType ?? null,
      });
      if (!result) return "skipped";
      return result.created ? "created" : "existing";
    } catch {
      // Non-fatal — tender write already succeeded.
      return "failed";
    }
  }

  function queueTenderLibraryFile(
    input: Parameters<typeof registerTenderLibraryFile>[0]
  ): void {
    void registerTenderLibraryFile(input);
  }

  async function assertAllowed(
    identity: SecurityIdentity,
    action: "read" | "create" | "delete",
    resourceId?: string
  ): Promise<void> {
    const allowed = await deps.authorizer.allow({
      identity,
      action,
      resourceType: TENDER_RESOURCE,
      resourceId,
      organizationId: identity.organizationId,
    });
    if (!allowed) {
      throw new ForbiddenError(
        "User does not have permission to access tender"
      );
    }
  }

  async function loadRulesModel(
    organizationId: string
  ): Promise<TenderRulesModel> {
    const [
      settingsRow,
      answers,
      certificates,
      policies,
      services,
      cases,
      rates,
      questionnaires,
      log,
      orgName,
    ] = await Promise.all([
      deps.settings.getOrCreate(organizationId),
      deps.answers.list(organizationId),
      deps.certificates.list(organizationId),
      deps.policies.list(organizationId),
      deps.services.list(organizationId),
      deps.cases.list(organizationId),
      deps.rates.list(organizationId),
      deps.questionnaires.list(organizationId),
      deps.auditLog.listRecent(organizationId, 400),
      deps.org.getOrganizationName(organizationId),
    ]);

    return {
      org: orgName,
      settings: settingsSlice(settingsRow),
      facts: { ...settingsRow.facts },
      library: {
        answers,
        certificates,
        policies,
        services,
        cases,
        rates,
      },
      questionnaires,
      log: [...log],
    };
  }

  async function persistLogDelta(
    organizationId: string,
    before: TenderLogEntry[],
    after: TenderLogEntry[]
  ): Promise<void> {
    const beforeKeys = new Set(before.map((e) => `${e.t}|${e.by}|${e.what}`));
    const added = after.filter(
      (e) => !beforeKeys.has(`${e.t}|${e.by}|${e.what}`)
    );
    if (added.length) {
      await deps.auditLog.appendMany(organizationId, added);
    }
  }

  async function persistQuestionnaire(
    organizationId: string,
    q: TenderQuestionnaire
  ): Promise<TenderQuestionnaire> {
    return deps.questionnaires.upsert(organizationId, q);
  }

  /** For a history note alone: a concurrent save must not fail a download. */
  async function recordOnly(
    organizationId: string,
    q: TenderQuestionnaire
  ): Promise<void> {
    try {
      await persistQuestionnaire(organizationId, q);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }

  async function persistLibraryAnswers(
    organizationId: string,
    answers: TenderLibraryAnswer[]
  ): Promise<void> {
    for (const a of answers) {
      await deps.answers.upsert(organizationId, a);
    }
  }

  async function requireQuestionnaire(
    organizationId: string,
    id: string
  ): Promise<TenderQuestionnaire> {
    const q = await deps.questionnaires.findByEntityId(organizationId, id);
    if (!q) throw new NotFoundError("Questionnaire not found");
    return q;
  }

  async function enhanceDraftWithAlice(
    M: TenderRulesModel,
    q: TenderQuestion,
    base: TenderDraftResult,
    questionnaire?: TenderQuestionnaire
  ): Promise<TenderDraftResult> {
    if (!base.sources.length) return base;

    const context = base.sources
      .map((s: TenderSourceHit, i: number) => {
        if (s.kind === "answer") {
          const a = byId(M.library.answers, s.id);
          if (!a) return null;
          return {
            i,
            kind: s.kind,
            label: s.label,
            text: fillFacts(a.answer, M.facts),
            approvedAt: a.approvedAt || null,
            reviewBy: a.reviewBy || null,
            stale: !!(a.reviewBy && a.reviewBy < iso(today())),
          };
        }
        if (s.kind === "policy") {
          const p = byId(M.library.policies, s.id);
          if (!p) return null;
          return {
            i,
            kind: s.kind,
            label: s.label,
            text: `${p.name} (${p.ref || ""} v${p.version || ""}, reviewed ${p.reviewed || ""}, owner ${p.owner || ""}). ${p.summary || ""}`,
            approvedAt: null,
            reviewBy: null,
            stale: false,
          };
        }
        if (s.kind === "certificate") {
          const c = byId(M.library.certificates, s.id);
          if (!c) return null;
          return {
            i,
            kind: s.kind,
            label: s.label,
            text: `${c.name}, ${c.body || ""} ${c.number || ""}, scope: ${c.scope || ""}, valid ${c.issued || ""} to ${c.expires || ""}`,
            approvedAt: null,
            reviewBy: null,
            stale: false,
          };
        }
        return null;
      })
      .filter(Boolean) as Array<{
      i: number;
      kind: string;
      label: string;
      text: string;
      approvedAt: string | null;
      reviewBy: string | null;
      stale: boolean;
    }>;

    if (!context.length) return base;

    const L =
      q.limit ||
      (q.wordLimit
        ? { kind: "words" as const, n: q.wordLimit, spaces: null }
        : null);

    const alice = await deps.alice.run("draft", {
      tenant: M.org,
      tone: M.settings.tone,
      question: {
        ref: q.ref || "",
        text: q.text,
        type: base.type,
        section: q.section || "",
        limit: L,
      },
      criteria: questionnaire?.criteria || [],
      buyer: {
        name: questionnaire?.buyer || "",
        reference: questionnaire?.reference || "",
      },
      facts: M.facts,
      context,
      previous:
        q.answer && q.status === "edited" ? { answer: q.answer } : null,
      limit: L,
    });

    if (!alice || typeof alice.answer !== "string" || !alice.answer.trim()) {
      return base;
    }

    let answer = String(alice.answer).trim();
    let confidence = Math.max(
      0,
      Math.min(0.97, Number(alice.confidence) || base.confidence)
    );
    const gaps = Array.isArray(alice.gaps)
      ? alice.gaps.map(String)
      : ([] as string[]);
    const fit = fitToLimit(answer, L);
    answer = fit.answer;
    if (fit.trimmed) confidence -= 0.05;
    // A figure ALICE was not given is an invented figure.
    if (
      unsupportedNumbers(answer, [
        ...context.map((c) => `${c.label} ${c.text}`),
        ...Object.values(M.facts),
        q.text,
        base.answer,
      ]).length
    )
      return base;

    const used = Array.isArray(alice.usedContext)
      ? (alice.usedContext as number[])
          .filter((i) => context[i])
          .map((i) => base.sources[i]!)
          .filter(Boolean)
      : base.sources;

    return {
      answer,
      confidence: Math.round(confidence * 100) / 100,
      sources: used.length ? used : base.sources,
      type: base.type,
      trimmed: fit.trimmed,
      usage: limitUsage(answer, L),
      status:
        answer &&
        !gaps.length &&
        confidence >= (M.settings.minConfidence ?? 0.55)
          ? "draft"
          : "needs-input",
    };
  }

  /** The later of today and the due date. */
  const validOn = (Q: TenderQuestionnaire): string => {
    const now = iso(today());
    return Q.due && Q.due > now ? Q.due.slice(0, 10) : now;
  };

  async function loadEvidence(
    identity: SecurityIdentity,
    organizationId: string
  ): Promise<LiveEvidence | null> {
    if (!deps.liveEvidence) return null;
    return deps.liveEvidence.load(organizationId, (resourceType) =>
      deps.authorizer.allow({
        identity,
        action: "read",
        resourceType,
        organizationId,
      })
    );
  }

  function assertOpen(Q: TenderQuestionnaire): void {
    if (Q.status === "submitted")
      throw new ConflictError("This has been submitted and cannot be changed");
    if (Q.sending)
      throw new ConflictError("This is being sent and cannot be changed");
  }

  /** Open, and not locked by a v2 sign-off (only v2 bids carry one). */
  function assertEditable(Q: TenderQuestionnaire): void {
    assertOpen(Q);
    assertNotSignedOff(Q);
  }

  async function v2Route(
    organizationId: string,
    options: { classic?: boolean; settings?: TenderSettings } = {}
  ): Promise<TenderRoute> {
    const settings =
      options.settings ?? settingsSlice(await deps.settings.getOrCreate(organizationId));
    return resolveTenderRoute({
      env: deps.v2Env ?? { orgs: "", kill: false },
      organizationId,
      orgSetting: settings.v2,
      classic: options.classic,
    });
  }

  async function assertV2(organizationId: string, settings?: TenderSettings): Promise<void> {
    if (!(await v2Route(organizationId, { settings })).v2) {
      throw new ForbiddenError("Tender v2 is not turned on for this organisation");
    }
  }

  /** Answers taken from records that have changed since. */
  function outdatedLive(
    M: TenderRulesModel,
    Q: TenderQuestionnaire,
    evidence: LiveEvidence | null
  ): TenderQuestion[] {
    if (!evidence) return [];
    return Q.questions.filter((q) => {
      if (!q.live || q.live.answer !== q.answer) return false;
      const fresh = resolveLive(q, {
        evidence,
        certificates: M.library.certificates,
        facts: M.facts,
        onDay: validOn(Q),
      });
      return !fresh || !("key" in fresh) || fresh.key !== q.live.key;
    });
  }

  function submitErrors(
    M: TenderRulesModel,
    Q: TenderQuestionnaire,
    evidence: LiveEvidence | null
  ): string[] {
    const errs = [...canSubmit(M, Q).errs];
    if (!Q.questions.length && Q.kind === "questionnaire")
      errs.push("There are no questions");
    const old = outdatedLive(M, Q, evidence);
    if (old.length)
      errs.push(
        `${old.length} answer(s) no longer match your records: ${old
          .slice(0, 5)
          .map((q) => q.ref || q.text.slice(0, 40))
          .join(", ")}. Draft them again.`
      );
    return errs;
  }

  async function draftQuestionsFor(
    M: TenderRulesModel,
    qid: string,
    only: string[] | null | undefined,
    evidence: LiveEvidence | null
  ): Promise<number> {
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    const index = buildIndex(M);
    const onDay = validOn(Q);
    let n = 0;
    for (const q of Q.questions) {
      if (only && !only.includes(q.id)) continue;
      if (["accepted", "approved", "edited"].includes(q.status)) continue;
      const live = evidence
        ? resolveLive(q, {
            evidence,
            certificates: M.library.certificates,
            facts: M.facts,
            onDay,
          })
        : null;
      n++;
      if (live) {
        const L =
          q.limit ||
          (q.wordLimit
            ? { kind: "words" as const, n: q.wordLimit, spaces: null }
            : null);
        const gap =
          "gap" in live
            ? live.gap
            : fitToLimit(live.answer, L).trimmed
              ? "The answer from your records does not fit the limit"
              : null;
        const ok = gap === null && "answer" in live;
        Object.assign(q, {
          answer: ok ? live.answer : "",
          confidence: ok ? 0.95 : 0,
          sources: ok ? live.sources : [],
          status: ok ? "draft" : "needs-input",
          live: ok ? { answer: live.answer, key: live.key } : null,
          gap,
        });
        continue;
      }
      const base = draft(M, q, index);
      const d = await enhanceDraftWithAlice(M, q, base, Q);
      // "Yes" needs wording a person approved, not a similar record.
      const guessed =
        /^\s*yes\b/i.test(d.answer) &&
        !d.sources.some((s) => {
          const a = s.kind === "answer" && byId(M.library.answers, s.id);
          return a && a.approvedAt && !isStale(M, a) && s.score >= 0.25;
        });
      const held = guessed || hasPlaceholder(d.answer);
      Object.assign(q, {
        answer: d.answer,
        confidence: held ? Math.min(d.confidence, 0.4) : d.confidence,
        sources: d.sources,
        type: q.type || d.type,
        status: held ? "needs-input" : d.status,
        live: null,
        gap: held
          ? guessed
            ? "Suggested from a similar record: confirm it is true"
            : "Complete the text in brackets"
          : d.answer
            ? null
            : "Nothing in your records or library answers this",
      });
    }
    if (!n) return 0;
    Q.status = qStatus(Q);
    M.log.unshift({
      t: new Date().toISOString(),
      by: "ALICE",
      what: `Drafted ${n} answers for ${Q.buyer} · ${Q.title}`,
    });
    return n;
  }

  /* ---------------- public API ---------------- */

  async function getSettings(identity: MaybeIdentity) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const row = await deps.settings.getOrCreate(organizationId);
    return { ...settingsSlice(row), facts: row.facts };
  }

  async function updateSettingsService(
    identity: MaybeIdentity,
    input: Partial<TenderSettings>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const settings = updateSettings(M, input, actorName(id));
    await deps.settings.update(organizationId, settings, id.subjectId);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return settings;
  }

  async function updateFactsService(
    identity: MaybeIdentity,
    facts: TenderFacts
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const next = updateFacts(M, facts, actorName(id));
    await deps.settings.updateFacts(organizationId, next, id.subjectId);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return next;
  }

  async function getLibraryHealth(identity: MaybeIdentity) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    return libraryHealth(M);
  }

  async function overview(identity: MaybeIdentity) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    const base = stats(M);
    const v2 = (await v2Route(organizationId, { settings: M.settings })).v2;
    return { ...base, v2, ...(v2 ? tenderV2Facts(M.questionnaires) : { awaitingSignoff: 0, nextDeadline: null }) };
  }

  async function getLog(identity: MaybeIdentity) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    return deps.auditLog.listRecent(organizationId, 200);
  }

  async function listLibrary(
    identity: MaybeIdentity,
    kind:
      | "answers"
      | "certificates"
      | "policies"
      | "services"
      | "cases"
      | "rates"
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    return M.library[kind];
  }

  async function upsertLibraryAnswer(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const a = upsertAnswer(M, body, actorName(id));
    await deps.answers.upsert(organizationId, a);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return a;
  }

  async function deleteLibraryAnswer(
    identity: MaybeIdentity,
    answerId: string
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "delete");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    removeAnswer(M, answerId, actorName(id));
    await deps.answers.remove(organizationId, answerId);
    await persistLogDelta(organizationId, beforeLog, M.log);
  }

  async function upsertLibraryCertificate(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId, subjectId } =
      requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const c = upsertCertificate(M, body, actorName(id));
    await deps.certificates.upsert(organizationId, c);
    await persistLogDelta(organizationId, beforeLog, M.log);
    queueTenderLibraryFile({
      organizationId,
      createdBy: subjectId,
      sourceKey: `tender:certificate:${c.id}`,
      name: c.name || "Certificate",
      folderName: "Certificates",
      fileMeta: c.fileMeta,
      fileId: c.fileId,
      fileName: c.fileName,
      reviewDate: c.expires || null,
      evidenceType: c.evidenceType ?? null,
    });
    return c;
  }

  async function upsertLibraryPolicy(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId, subjectId } =
      requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const p = upsertPolicy(M, body, actorName(id));
    await deps.policies.upsert(organizationId, p);
    await persistLogDelta(organizationId, beforeLog, M.log);
    queueTenderLibraryFile({
      organizationId,
      createdBy: subjectId,
      sourceKey: `tender:policy:${p.id}`,
      name: p.name || "Policy",
      folderName: "Policies",
      fileMeta: p.fileMeta,
      fileId: p.fileId,
      fileName: p.fileName,
      reviewDate: p.nextReview || null,
    });
    return p;
  }

  async function syncDocumentsToLibrary(
    identity: MaybeIdentity
  ): Promise<TenderLibrarySyncResult> {
    const { identity: id, organizationId, subjectId } =
      requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const result: TenderLibrarySyncResult = {
      scanned: 0,
      created: 0,
      existing: 0,
      failed: 0,
    };
    const tally = (
      status: Awaited<ReturnType<typeof registerTenderLibraryFile>>
    ) => {
      result.scanned += 1;
      if (status === "created") result.created += 1;
      else if (status === "existing") result.existing += 1;
      else if (status === "failed") result.failed += 1;
    };
    const [certs, policies] = await Promise.all([
      deps.certificates.list(organizationId),
      deps.policies.list(organizationId),
    ]);
    for (const c of certs) {
      tally(
        await registerTenderLibraryFile({
          organizationId,
          createdBy: subjectId,
          sourceKey: `tender:certificate:${c.id}`,
          name: c.name || "Certificate",
          folderName: "Certificates",
          fileMeta: c.fileMeta,
          fileId: c.fileId,
          fileName: c.fileName,
          reviewDate: c.expires || null,
          evidenceType: c.evidenceType ?? null,
        })
      );
    }
    for (const p of policies) {
      tally(
        await registerTenderLibraryFile({
          organizationId,
          createdBy: subjectId,
          sourceKey: `tender:policy:${p.id}`,
          name: p.name || "Policy",
          folderName: "Policies",
          fileMeta: p.fileMeta,
          fileId: p.fileId,
          fileName: p.fileName,
          reviewDate: p.nextReview || null,
        })
      );
    }
    return result;
  }

  async function upsertLibraryService(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const s = upsertService(M, body, actorName(id));
    await deps.services.upsert(organizationId, s);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return s;
  }

  async function upsertLibraryCase(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const c = upsertCase(M, body, actorName(id));
    await deps.cases.upsert(organizationId, c);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return c;
  }

  async function upsertLibraryRate(
    identity: MaybeIdentity,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const r = upsertRate(M, body, actorName(id));
    await deps.rates.upsert(organizationId, r);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return r;
  }

  async function deleteLibraryItem(
    identity: MaybeIdentity,
    kind: "certificates" | "policies" | "services" | "cases" | "rates",
    itemId: string
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "delete");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    removeItem(M, kind, itemId, actorName(id));
    const repo =
      kind === "certificates"
        ? deps.certificates
        : kind === "policies"
          ? deps.policies
          : kind === "services"
            ? deps.services
            : kind === "cases"
              ? deps.cases
              : deps.rates;
    await repo.remove(organizationId, itemId);
    await persistLogDelta(organizationId, beforeLog, M.log);
  }

  /** File bytes from an inline payload or a key issued to this organisation. */
  async function readUpload(
    organizationId: string,
    input: { data?: string; storageKey?: string }
  ): Promise<Buffer> {
    let buffer: Buffer;
    if (input.storageKey) {
      const meta = await deps.uploads.find(organizationId, input.storageKey);
      if (!meta) throw new NotFoundError("Uploaded file not found");
      if (!deps.files.downloadBytes) {
        throw new ValidationAppError("File storage is not configured");
      }
      if ((meta.Size ?? 0) > MAX_PARSE_BYTES) throw tooLarge();
      try {
        buffer = await deps.files.downloadBytes(organizationId, meta);
      } catch {
        throw new ValidationAppError("The uploaded file could not be read");
      }
    } else {
      buffer = Buffer.from(
        (input.data || "").replace(/^data:[^;]+;base64,/, ""),
        "base64"
      );
    }
    if (!buffer.length) throw new ValidationAppError("Empty file");
    if (buffer.length > MAX_PARSE_BYTES) throw tooLarge();
    return buffer;
  }

  async function parseFile(name: string, buffer: Buffer) {
    try {
      return await parseUploadAsync(name, buffer);
    } catch (error) {
      if (error instanceof ValidationAppError) throw error;
      throw new ValidationAppError(
        "The file could not be read. It may be damaged, protected or too large."
      );
    }
  }

  async function parseUploadService(
    identity: MaybeIdentity,
    input: { name: string; data?: string; storageKey?: string }
  ) {
    const { identity: id } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const buffer = await readUpload(id.organizationId!, input);
    const parsed = await parseFile(input.name, buffer);
    const M = await loadRulesModel(id.organizationId!);

    if (parsed.kind === "xlsx") {
      const scored = parsed.sheets.map((s) => ({
        s,
        p: fromRows(s.rows),
        pr: pricingFromRows(s.rows),
      }));
      const best = [...scored].sort(
        (a, b) => b.p.questions.length - a.p.questions.length
      )[0]!;
      const pricing = scored.find((x) => x.pr);
      return {
        source: "xlsx" as const,
        parsed: best.p,
        sheet: best.s.name,
        doc: analyseDocument(
          input.name,
          "xlsx",
          null,
          (pricing || best).s.rows
        ),
        upload: parsed,
        org: M.org,
      };
    }
    if (parsed.kind === "docx") {
      return {
        source: "docx" as const,
        parsed: fromParagraphs(parsed.paragraphs),
        doc: analyseDocument(input.name, "docx", parsed.paragraphs),
        upload: parsed,
      };
    }
    if (parsed.kind === "csv") {
      return {
        source: "csv" as const,
        parsed: fromRows(parsed.rows),
        doc: analyseDocument(input.name, "csv", null, parsed.rows),
        upload: parsed,
      };
    }
    return {
      source: "portal" as const,
      parsed: fromText(parsed.text),
      doc: analyseDocument(input.name, "portal", parsed.paragraphs),
      upload: parsed,
    };
  }

  async function listQuestionnaires(identity: MaybeIdentity) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    return deps.questionnaires.list(organizationId);
  }

  async function getQuestionnaire(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    return requireQuestionnaire(organizationId, qid);
  }

  async function createQuestionnaire(
    identity: MaybeIdentity,
    body: {
      text?: string;
      parsed?: TenderParsedRows | { questions: unknown[] };
      meta?: NewQuestionnaireMeta;
      draft?: boolean;
    }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const parsed: TenderParsedRows | null =
      body.parsed &&
      Array.isArray(body.parsed.questions) &&
      body.parsed.questions.length
        ? (body.parsed as TenderParsedRows)
        : body.text
          ? fromText(body.text)
          : null;
    if (!parsed && !body.meta?.allowEmpty) {
      throw new ValidationAppError("Send parsed questions or text");
    }
    const Q = newQuestionnaire(M, body.meta || {}, parsed, actorName(id));
    if (body.draft !== false && Q.questions.length) {
      await draftQuestionsFor(M, Q.id, null, await loadEvidence(id, organizationId));
    }
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return Q;
  }

  /** Bid started from a public notice, if any. */
  async function findBySourceNotice(
    identity: MaybeIdentity,
    sourceNoticeId: string
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    return deps.questionnaires.findBySourceNotice(
      organizationId,
      sourceNoticeId
    );
  }

  async function updateBidService(
    identity: MaybeIdentity,
    qid: string,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const Q = updateBid(M, qid, body, actorName(id));
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return Q;
  }

  async function deleteQuestionnaire(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "delete");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    M.questionnaires = M.questionnaires.filter((q) => q.id !== qid);
    M.log.unshift({
      t: new Date().toISOString(),
      by: actorName(id),
      what: `Removed ${Q.buyer} · ${Q.title}`,
    });
    await deps.questionnaires.remove(organizationId, qid);
    await persistLogDelta(organizationId, beforeLog, M.log);
  }

  async function addPackDocumentService(
    identity: MaybeIdentity,
    qid: string,
    body: {
      name?: string;
      data?: string;
      storageKey?: string;
      doc?: Record<string, unknown>;
      draft?: boolean;
      fileId?: string | null;
      fileName?: string | null;
    }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    let doc = body.doc as Parameters<typeof addPackDocument>[2] | undefined;

    if (!doc && body.name && (body.data || body.storageKey)) {
      const buffer = await readUpload(organizationId, body);
      const uploaded = await parseFile(body.name, buffer);
      if (uploaded.kind === "xlsx") {
        const pr =
          uploaded.sheets.find((s) => pricingFromRows(s.rows)) ||
          uploaded.sheets[0];
        doc = analyseDocument(
          body.name,
          "xlsx",
          null,
          pr?.rows || []
        ) as unknown as Parameters<typeof addPackDocument>[2];
      } else if (uploaded.kind === "docx") {
        doc = analyseDocument(
          body.name,
          "docx",
          uploaded.paragraphs
        ) as unknown as Parameters<typeof addPackDocument>[2];
      } else {
        doc = analyseDocument(
          body.name,
          "portal",
          uploaded.kind === "txt"
            ? uploaded.paragraphs
            : uploaded.text.split(/\r?\n/).map((t) => ({ text: t }))
        ) as unknown as Parameters<typeof addPackDocument>[2];
      }
      if (body.fileId) (doc as { fileId?: string | null }).fileId = body.fileId;
      if (body.fileName)
        (doc as { fileName?: string | null }).fileName = body.fileName;
    }

    if (!doc) throw new ValidationAppError("Send doc or name+data");
    const target = byId(M.questionnaires, qid);
    if (target) assertEditable(target);
    const d = addPackDocument(M, qid, doc, actorName(id));
    if (body.draft !== false) {
      await draftQuestionsFor(M, qid, null, await loadEvidence(id, organizationId));
    }
    autoAssess(M, qid);
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return d;
  }

  async function assessRequirementService(
    identity: MaybeIdentity,
    qid: string,
    rid: string,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const locked = byId(M.questionnaires, qid);
    if (locked) assertEditable(locked);
    const r = assessRequirement(M, qid, rid, body, actorName(id));
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return r;
  }

  async function autoAssessRequirements(
    identity: MaybeIdentity,
    qid: string
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const locked = byId(M.questionnaires, qid);
    if (locked) assertEditable(locked);
    const n = autoAssess(M, qid);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return { assessed: n };
  }

  async function setPricingService(
    identity: MaybeIdentity,
    qid: string,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const locked = byId(M.questionnaires, qid);
    if (locked) assertEditable(locked);
    const P = setPricing(M, qid, body, actorName(id));
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return P;
  }

  async function getGate(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    const errs = submitErrors(M, Q, await loadEvidence(id, organizationId));
    return { ...gate(M, Q), submit: { ok: !errs.length, errs } };
  }

  function bidFile(
    M: TenderRulesModel,
    Q: TenderQuestionnaire,
    what: string
  ): { kind: string; name: string; mime: string; bytes: Buffer } {
    if (what === "pricing") {
      return {
        kind: "pricing-xlsx",
        name: `${Q.buyer} - Pricing schedule.xlsx`,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: writeXlsx(pricingRows(Q), "Pricing"),
      };
    }
    if (what === "questionnaire") {
      return {
        kind: "xlsx",
        name: `${Q.buyer} - Questionnaire.xlsx`,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: writeXlsx(exportRows(Q, { facts: M.facts }), "Responses"),
      };
    }
    return {
      kind: "bid-docx",
      name: `${Q.buyer} - Tender response.docx`,
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: writeDocx(bidBlocks(M, Q) as DocxBlock[]),
    };
  }

  async function getBid(
    identity: MaybeIdentity,
    qid: string,
    what = "bid"
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    if (what !== "pricing") assertExportable(M, Q);
    const v2 = (await v2Route(organizationId, { settings: M.settings })).v2;
    if (v2) assertSignedOff(Q, "export");
    const f = bidFile(M, Q, what);
    const record = recordExport(M, Q.id, f.kind, actorName(id));
    await afterExport(organizationId, id, Q, record, f.name, f.bytes, v2);
    await recordOnly(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return f;
  }

  async function exportQuestionnaire(
    identity: MaybeIdentity,
    qid: string,
    format = "xlsx"
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    assertExportable(M, Q);
    const v2 = (await v2Route(organizationId, { settings: M.settings })).v2;
    if (v2) assertSignedOff(Q, "export");
    let bytes: Buffer;
    let mime: string;
    let ext: string;
    if (format === "docx") {
      bytes = writeDocx(exportBlocks(M, Q) as DocxBlock[]);
      mime =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      ext = "docx";
    } else if (format === "csv") {
      bytes = writeCsv(exportRows(Q, { facts: M.facts }));
      mime = "text/csv";
      ext = "csv";
    } else {
      bytes = writeXlsx(exportRows(Q, { facts: M.facts }), "Responses");
      mime =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      ext = "xlsx";
    }
    const name = `${Q.buyer} - ${Q.title}.${ext}`.replace(/[\\/:*?"<>|]/g, "-");
    const record = recordExport(M, Q.id, ext, actorName(id));
    await afterExport(organizationId, id, Q, record, name, bytes, v2);
    await recordOnly(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return { bytes, mime, name };
  }

  async function draftQuestionnaire(
    identity: MaybeIdentity,
    qid: string,
    only?: string[] | null
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    let Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    assertEditable(Q);
    const drafted = await draftQuestionsFor(
      M,
      qid,
      only,
      await loadEvidence(id, organizationId)
    );
    // Drafting is slow: keep what people saved meanwhile and add the rest.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await persistQuestionnaire(organizationId, Q);
        break;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt >= 3) throw error;
        const current = await requireQuestionnaire(organizationId, qid);
        assertEditable(current);
        for (const q of current.questions) {
          const mine = Q.questions.find((x) => x.id === q.id && x.text === q.text);
          if (!mine || (only && !only.includes(q.id))) continue;
          if (!["blank", "draft", "needs-input"].includes(q.status)) continue;
          const { answer, confidence, sources, type, status, live, gap } = mine;
          if (!["draft", "needs-input"].includes(status)) continue;
          Object.assign(q, { answer, confidence, sources, type, status, live, gap });
        }
        current.status = qStatus(current) as TenderQuestionnaire["status"];
        Q = current;
      }
    }
    await persistLogDelta(organizationId, beforeLog, M.log);
    return { drafted };
  }

  async function setAnswerService(
    identity: MaybeIdentity,
    qid: string,
    questionId: string,
    body: Record<string, unknown>
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const before = byId(M.questionnaires, qid);
    if (before) assertEditable(before);
    const old = before && byId(before.questions, questionId);
    if (
      old &&
      typeof body.baseAnswer === "string" &&
      body.baseAnswer !== old.answer
    )
      throw new ConflictError(
        "Someone else changed this answer. Reload to see their version."
      );
    const q = setAnswer(M, qid, questionId, body, actorName(id));
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return q;
  }

  async function acceptAnswer(
    identity: MaybeIdentity,
    qid: string,
    questionId: string
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const before = byId(M.questionnaires, qid);
    if (before) assertEditable(before);
    const q = accept(M, qid, questionId, actorName(id));
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return q;
  }

  async function approveAnswers(
    identity: MaybeIdentity,
    qid: string,
    questionIds?: string[] | null
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    const M = await loadRulesModel(organizationId);
    await assertApproverOrCreate(assertAllowed, id, M.settings);
    const beforeLog = [...M.log];
    const current = byId(M.questionnaires, qid);
    if (current) assertEditable(current);
    const role = isApprover(M.settings, id) ? "approver" : "contributor";
    const r = approve(
      M,
      qid,
      questionIds,
      actorName(id),
      null,
      role
    );
    const Q = byId(M.questionnaires, qid)!;
    await persistQuestionnaire(organizationId, Q);
    await persistLibraryAnswers(organizationId, M.library.answers);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return r;
  }

  async function submitEmail(
    identity: MaybeIdentity,
    qid: string,
    body: {
      force?: boolean;
      cc?: string;
      certificateIds?: string[];
      rev?: number;
    }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    const M = await loadRulesModel(organizationId);
    await assertApproverOrCreate(assertAllowed, id, M.settings);
    const beforeLog = [...M.log];
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    assertOpen(Q);
    if (body.rev !== undefined && body.rev !== Q.rev)
      throw new ConflictError(
        "This changed after you reviewed it. Check the preview again."
      );
    // L27: even a forced submission never sends unfinished text.
    assertExportable(M, Q);
    // N4: on v2 a director signs off first, even when forced.
    if ((await v2Route(organizationId, { settings: M.settings })).v2) {
      assertSignedOff(Q, "send");
    }
    if (!body.force) {
      const errs = submitErrors(M, Q, await loadEvidence(id, organizationId));
      if (errs.length) throw new ValidationAppError(errs.join(" · "));
    }
    if (!Q.submissionEmail) {
      throw new ValidationAppError("No submission email on the tender");
    }
    const pk = submissionPackage(M, Q, body.certificateIds);
    const certificates = submissionCertificates(M, Q, body.certificateIds);
    const atts: Array<{ name: string; bytes: Buffer; mime: string }> = [
      ...(Q.kind === "questionnaire"
        ? []
        : [bidFile(M, Q, "bid"), bidFile(M, Q, "pricing")]),
      bidFile(M, Q, "questionnaire"),
    ];

    for (const cert of certificates) {
      let meta = cert.fileMeta ?? null;
      if (!meta && cert.fileId) {
        try {
          const parsed = JSON.parse(cert.fileId) as TenderFileMeta;
          if (parsed?.Bucket) meta = parsed;
        } catch {
          /* fileId is not JSON meta */
        }
      }
      try {
        if (!meta || !deps.files.downloadBytes) {
          throw new Error("No readable file");
        }
        const bytes = await deps.files.downloadBytes(organizationId, meta);
        atts.push({
          name: cert.fileName || meta.Name || `${cert.name}.pdf`,
          bytes,
          mime: "application/pdf",
        });
      } catch {
        // The email says it is attached, so never send without it.
        throw new ValidationAppError(
          `The file for "${cert.name}" could not be read. Re-upload it or leave it out of the submission.`
        );
      }
    }

    const mail = buildTenderSubmissionEmail({
      orgName: M.org,
      buyer: Q.buyer,
      title: Q.title,
      reference: Q.reference,
      body: pk.body,
      actorName: actorName(id),
      attachmentNames: atts.map((a) => a.name),
      questionnaire: Q.kind === "questionnaire",
    });

    const ccRaw = body.cc || M.settings.submissionCc || "";
    const cc = ccRaw
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const submissionId = `sub-${randomUUID()}`;
    const claimed = await deps.questionnaires.claimSend(
      organizationId,
      Q.id,
      Q.rev ?? 0,
      {
        id: submissionId,
        t: new Date().toISOString(),
        by: actorName(id),
      }
    );
    if (claimed === null)
      throw new ConflictError(
        "This was changed or is being sent by someone else. Reload and try again."
      );
    Q.rev = claimed;
    try {
      await deps.email.send({
      to: [pk.to],
      cc,
      subject: mail.subject || pk.subject,
      html: mail.html,
      text: mail.text || pk.body,
      organizationId,
      attachments: atts.map((a) => ({
        filename: a.name,
        content: a.bytes,
        contentType: a.mime,
      })),
      });
    } catch (error) {
      await deps.questionnaires.releaseSend(organizationId, Q.id, submissionId);
      if (error instanceof TenderEmailNotSentError)
        throw new ValidationAppError(error.message);
      throw error;
    }

    markSubmitted(M, Q.id, actorName(id), null, "email");
    Q.submission = {
      t: new Date().toISOString(),
      to: pk.to,
      by: actorName(id),
      attachments: atts.map((a) => a.name),
      mode: "email",
      id: submissionId,
    };
    await deps.questionnaires.upsert(organizationId, Q, submissionId);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return {
      ...pk,
      attachments: atts.map((a) => a.name),
      mode: "email",
      id: submissionId,
    };
  }

  /** Exactly what "send" would send, and what still blocks it. */
  async function previewSubmission(
    identity: MaybeIdentity,
    qid: string,
    certificateIds?: string[]
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    const pk = submissionPackage(M, Q, certificateIds);
    const certificates = submissionCertificates(M, Q, certificateIds);
    const files =
      Q.kind === "questionnaire" ? ["questionnaire"] : ["bid", "pricing", "questionnaire"];
    const attachments = [
      ...files.map((f) => bidFile(M, Q, f).name),
      ...certificates.map(
        (c) => c.fileName || c.fileMeta?.Name || `${c.name}.pdf`
      ),
    ];
    const mail = buildTenderSubmissionEmail({
      orgName: M.org,
      buyer: Q.buyer,
      title: Q.title,
      reference: Q.reference,
      body: pk.body,
      actorName: actorName(id),
      attachmentNames: attachments,
      questionnaire: Q.kind === "questionnaire",
    });
    return {
      rev: Q.rev ?? 0,
      to: pk.to,
      cc: M.settings.submissionCc,
      subject: mail.subject || pk.subject,
      body: pk.body,
      attachments,
      errors: [
        ...(Q.submissionEmail ? [] : ["No email address to send to"]),
        ...submitErrors(M, Q, await loadEvidence(id, organizationId)),
      ],
      canSend: isApprover(M.settings, id) && (await allowed(id, "create")),
      sending: Q.sending ?? null,
      status: Q.status,
    };
  }

  async function allowed(
    identity: SecurityIdentity,
    action: "read" | "create"
  ): Promise<boolean> {
    return deps.authorizer.allow({
      identity,
      action,
      resourceType: TENDER_RESOURCE,
      organizationId: identity.organizationId,
    });
  }

  /**
   * A send that never reported back may have reached the buyer, so it is not
   * retried by itself. After a while an approver may unlock it.
   */
  async function releaseSend(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    const M = await loadRulesModel(organizationId);
    await assertApproverOrCreate(assertAllowed, id, M.settings);
    const Q = await requireQuestionnaire(organizationId, qid);
    if (!Q.sending) return Q;
    if (Date.now() - Date.parse(Q.sending.t) < STUCK_SEND_MS)
      throw new ConflictError("The email is still being sent");
    await deps.questionnaires.releaseSend(organizationId, qid, Q.sending.id);
    await deps.auditLog.appendMany(organizationId, [
      {
        t: new Date().toISOString(),
        by: actorName(id),
        what: `Unlocked ${Q.buyer} · ${Q.title} after an unconfirmed send`,
      },
    ]);
    return requireQuestionnaire(organizationId, qid);
  }

  async function markSubmittedService(
    identity: MaybeIdentity,
    qid: string,
    how = "manual"
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const beforeLog = [...M.log];
    const Q = markSubmitted(M, qid, actorName(id), null, how);
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return Q;
  }

  async function standaloneDraft(
    identity: MaybeIdentity,
    input: { question: string; wordLimit?: number | null }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const M = await loadRulesModel(organizationId);
    const q: TenderQuestion = {
      id: "standalone",
      ref: "",
      section: "",
      text: input.question,
      type: "text",
      wordLimit: input.wordLimit ?? null,
      answer: "",
      status: "blank",
      confidence: 0,
      sources: [],
      hist: [],
    };
    const base = draft(M, q, buildIndex(M));
    const d = await enhanceDraftWithAlice(M, q, base);
    const autofill =
      d.confidence >= (M.settings.minConfidence ?? 0.55) &&
      d.sources.some((s) => {
        if (s.kind !== "answer") return false;
        const a = byId(M.library.answers, s.id);
        return !!(a && a.approvedAt && !isStale(M, a));
      });
    return { ...d, autofill };
  }

  async function createFileUpload(
    identity: MaybeIdentity,
    input: { fileName: string; contentType?: string; fileSize?: number }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    const signed = await deps.files.createSignedUpload({
      organizationId,
      fileName: input.fileName,
      contentType: input.contentType,
      fileSize: input.fileSize,
    });
    await deps.uploads.record(organizationId, signed.storageInfo);
    return signed;
  }

  async function auditorPack(
    identity: MaybeIdentity,
    format: "html" | "pdf" = "html"
  ): Promise<{ contentType: string; filename: string; body: Buffer | string }> {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    if (format === "pdf") {
      const body = await buildAuditorPackPdf({
        orgName: M.org,
        model: M,
      });
      return {
        contentType: "application/pdf",
        filename: "tender-auditor-pack.pdf",
        body,
      };
    }
    const html = buildAuditorPackHtml({ orgName: M.org, model: M });
    return {
      contentType: "text/html; charset=utf-8",
      filename: "tender-auditor-pack.html",
      body: html,
    };
  }

  /* --------------------------- Tender v2 (N4) --------------------------- */

  async function afterExport(
    organizationId: string,
    id: SecurityIdentity,
    Q: TenderQuestionnaire,
    record: TenderExportRecord,
    name: string,
    bytes: Buffer,
    v2: boolean
  ): Promise<void> {
    if (!v2) return;
    record.sha256 = sha256Hex(bytes);
    record.name = name;
    try {
      await deps.onExported?.({
        organizationId,
        actor: { id: id.subjectId, name: actorName(id) },
        questionnaire: { id: Q.id, title: Q.title, buyer: Q.buyer },
        file: { name, format: record.format, sha256: record.sha256 },
      });
    } catch {
      // The file is still recorded with its hash on the bid.
    }
  }

  async function flags(identity: MaybeIdentity, options: { classic?: boolean } = {}) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const route = await v2Route(organizationId, options);
    return { tender_v2: route.v2, reason: route.reason };
  }

  async function signOff(identity: MaybeIdentity, qid: string, body: { note?: string } = {}) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    const M = await loadRulesModel(organizationId);
    await assertV2(organizationId, M.settings);
    await assertApproverOrCreate(assertAllowed, id, M.settings);
    const beforeLog = [...M.log];
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    assertOpen(Q);
    if (Q.signoff) throw new ConflictError(`${Q.signoff.name} has already signed this bid off`);
    const blockers = signOffBlockers(M, Q);
    if (blockers.length) {
      throw new TenderSignOffError(`Not ready to sign off: ${blockers.join(" · ")}`);
    }
    const by = actorName(id);
    Q.signoff = {
      by: id.subjectId,
      name: by,
      at: new Date().toISOString(),
      rev: Q.rev ?? 0,
      ...(body.note?.trim() ? { note: body.note.trim() } : {}),
    };
    history(Q, "Signed off by director", by);
    log(M, `Signed off ${Q.buyer} · ${Q.title}`, by);
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return Q;
  }

  async function withdrawSignOff(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    const M = await loadRulesModel(organizationId);
    await assertV2(organizationId, M.settings);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    if (!Q.signoff) return Q;
    // The signer, or an approver.
    if (Q.signoff.by !== id.subjectId) {
      await assertApproverOrCreate(assertAllowed, id, M.settings);
    } else {
      await assertAllowed(id, "create");
    }
    assertOpen(Q);
    const beforeLog = [...M.log];
    const by = actorName(id);
    Q.signoff = null;
    history(Q, "Sign-off withdrawn", by);
    log(M, `Sign-off withdrawn on ${Q.buyer} · ${Q.title}`, by);
    await persistQuestionnaire(organizationId, Q);
    await persistLogDelta(organizationId, beforeLog, M.log);
    return Q;
  }

  async function listGaps(identity: MaybeIdentity, qid: string) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    await assertV2(organizationId, M.settings);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    return { items: tenderGaps(M, Q) };
  }

  async function makeGapTask(
    identity: MaybeIdentity,
    qid: string,
    body: { key: string; assigneeId?: string | null }
  ) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "create");
    if (!deps.tasks) throw new ConflictError("Tasks are not available");
    const M = await loadRulesModel(organizationId);
    await assertV2(organizationId, M.settings);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    assertOpen(Q);
    const gap = tenderGaps(M, Q).find((g) => g.key === body.key);
    if (!gap) throw new NotFoundError("That gap is closed or does not exist");
    // One task per gap, ever: a second click returns the first task.
    if (gap.taskId) return { gap, taskId: gap.taskId, created: false };
    const assignee = body.assigneeId?.trim() || id.subjectId;
    const task = await deps.tasks.create(id, {
      name: `${Q.buyer} bid: ${gap.text}`.slice(0, 200),
      description: [
        `From the bid "${Q.title}" for ${Q.buyer}${Q.reference ? ` (${Q.reference})` : ""}.`,
        gap.severity === "blocker" ? "This blocks the bid until it is fixed." : "Check this before sign-off.",
        `Fix it here: ${gap.fixHref}`,
      ].join("\n\n"),
      dueDate: gapTaskDue(Q),
      assigneeIds: assignee ? [assignee] : [],
      source: { moduleType: "tender", moduleId: Q.id },
    });
    // Re-read: a draft may have saved meanwhile. Retry once on a clash.
    for (let attempt = 0; ; attempt += 1) {
      const current = await requireQuestionnaire(organizationId, qid);
      const existing = current.gapTasks?.[gap.key];
      if (existing) return { gap: { ...gap, taskId: existing }, taskId: existing, created: false };
      current.gapTasks = { ...(current.gapTasks ?? {}), [gap.key]: task.id };
      history(current, `Task created for ${gap.ref}`, actorName(id));
      try {
        await persistQuestionnaire(organizationId, current);
        break;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt >= 2) throw error;
      }
    }
    return { gap: { ...gap, taskId: task.id }, taskId: task.id, created: true };
  }

  type AliceBidTask = "decision" | "review" | "summary";

  async function aliceBid(identity: MaybeIdentity, qid: string, task: AliceBidTask) {
    const { identity: id, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(id, "read");
    const M = await loadRulesModel(organizationId);
    await assertV2(organizationId, M.settings);
    const Q = byId(M.questionnaires, qid);
    if (!Q) throw new NotFoundError("Questionnaire not found");
    const g = gate(M, Q);
    const tenant = M.org || "Organisation";
    const input = {
      tenant,
      buyer: { name: Q.buyer, reference: Q.reference },
      title: Q.title,
      deadline: Q.due || Q.dates?.deadline || null,
      gate: { verdict: g.verdict, score: g.score, issues: g.issues, checks: g.checks },
      requirements: (Q.requirements ?? []).map((r) => ({ ref: r.ref, level: r.level, status: r.status, text: r.text })),
      answers: Q.questions.map((q) => ({ ref: q.ref, question: q.text, answer: q.answer, status: q.status })),
      facts: M.facts,
    };
    const fallback = () => {
      if (task === "decision") return explainBidDecision(g, Q);
      if (task === "review") return reviewFallback(M, Q);
      return summaryFallback(M, Q, tenant);
    };
    // "decision" asks ALICE to explain, never to decide: the verdict stays the gate's.
    const aliceTask = task === "decision" ? "explain" : task;
    const { value, why } = await aliceWithin(
      () => deps.alice.run(aliceTask, input),
      deps.aliceTimeoutMs
    );
    const parsed =
      task === "decision"
        ? parseAliceDecision(value)
        : task === "review"
          ? parseAliceReview(value)
          : parseAliceSummary(value);
    if (task === "decision" && parsed && "verdict" in parsed) {
      const rules = explainBidDecision(g, Q);
      // ALICE may word it; it may not overturn the rules' verdict.
      if (parsed.verdict !== rules.verdict) {
        deps.onAliceFallback?.({ organizationId, task, why: "verdict-mismatch" });
        return rules;
      }
    }
    if (!parsed) {
      deps.onAliceFallback?.({ organizationId, task, why: why === "ok" ? "invalid-json" : why });
      return fallback();
    }
    return parsed;
  }

  return {
    assertAllowed,
    getSettings,
    updateSettings: updateSettingsService,
    updateFacts: updateFactsService,
    libraryHealth: getLibraryHealth,
    overview,
    getLog,
    listLibrary,
    upsertLibraryAnswer,
    deleteLibraryAnswer,
    upsertLibraryCertificate,
    upsertLibraryPolicy,
    upsertLibraryService,
    upsertLibraryCase,
    upsertLibraryRate,
    syncDocumentsToLibrary,
    deleteLibraryItem,
    parseUpload: parseUploadService,
    listQuestionnaires,
    getQuestionnaire,
    createQuestionnaire,
    findBySourceNotice,
    updateBid: updateBidService,
    deleteQuestionnaire,
    addPackDocument: addPackDocumentService,
    assessRequirement: assessRequirementService,
    autoAssessRequirements,
    setPricing: setPricingService,
    getGate,
    getBid,
    exportQuestionnaire,
    draftQuestionnaire,
    setAnswer: setAnswerService,
    acceptAnswer,
    approveAnswers,
    previewSubmission,
    releaseSend,
    submitEmail,
    markSubmitted: markSubmittedService,
    standaloneDraft,
    createFileUpload,
    auditorPack,
    flags,
    signOff,
    withdrawSignOff,
    listGaps,
    makeGapTask,
    aliceBid,
  };
}

export type { TenderFileMeta };
