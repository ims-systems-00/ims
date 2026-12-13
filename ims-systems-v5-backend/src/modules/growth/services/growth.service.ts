/**
 * ALICE Growth application service: profile, matching, scoring and Start bid.
 */
import { createHash } from "node:crypto";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import { checkExplanation, templateWhy } from "../lib/explain";
import { scoreFit } from "../lib/fit";
import { kpis, suggestions } from "../lib/insights";
import { matchNotice } from "../lib/match";
import { isDownloadable } from "../lib/normalise";
import { UK_REGIONS } from "../lib/regions";
import { extractNoticeRequirements, verifyQuotes } from "../lib/requirements";
import type {
  GrowthAlicePort,
  GrowthEvidencePort,
  GrowthTenderPort,
  GrowthTrainingPort,
} from "../ports";
import type { NoticeRepository } from "../repositories/notice.repository";
import type { OpportunityRepository } from "../repositories/opportunity.repository";
import {
  GROWTH_RESOURCE,
  NOTICE_SOURCES,
  SOURCE_NAMES,
  type EvidenceModel,
  type FitResult,
  type GrowthSettings,
  type Notice,
  type NoticeRequirement,
  type Opportunity,
  type PassReason,
} from "../types";

type MaybeIdentity = SecurityIdentity | null | undefined;

const HOUR = 3_600_000;
const STALE_MS = 36 * HOUR;
const CLAIM_MS = 10 * 60_000;
const EXPLAIN_TOP = 10;
const MAX_FILES = 8;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const READABLE = /\.(xlsx|xlsm|docx|pdf|csv|txt)$/i;
const EXT_BY_TYPE: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "text/csv": ".csv",
  "text/plain": ".txt",
};

export type GrowthServiceDeps = {
  authorizer: Authorizer;
  notices: NoticeRepository;
  opportunities: OpportunityRepository;
  evidence: GrowthEvidencePort;
  alice: GrowthAlicePort;
  tender: GrowthTenderPort;
  training: GrowthTrainingPort;
  feedEnabled: boolean;
  aiDailyCap: number;
  now?: () => Date;
  fetchFn?: typeof fetch;
  logger?: { error(o: unknown, m?: string): void };
};

export type GrowthService = ReturnType<typeof createGrowthService>;

const REFUSED = "The site does not allow automatic download";
class RefusedError extends Error {
  constructor() {
    super(REFUSED);
  }
}

const hash = (v: unknown): string =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");

export function createGrowthService(deps: GrowthServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const fetchFn = deps.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function require(
    identity: MaybeIdentity,
    action: "read" | "update" | "manage"
  ) {
    if (!identity?.subjectId) throw new UnauthorizedError();
    const organizationId = identity.organizationId;
    if (!organizationId)
      throw new ForbiddenError("Organisation context is required");
    const allowed = await deps.authorizer.allow({
      identity,
      action,
      resourceType: GROWTH_RESOURCE,
      organizationId,
    });
    if (!allowed)
      throw new ForbiddenError("User does not have permission to access Growth");
    return { identity, organizationId };
  }

  const takeAi = () =>
    deps.notices.takeAiCall(now().toISOString().slice(0, 10), deps.aiDailyCap);

  /** Requirements of a notice, extracted once per version of its text. */
  async function requirementsOf(
    notice: Notice,
    useAlice: boolean
  ): Promise<NoticeRequirement[]> {
    if (notice.requirements && notice.requirementsHash === notice.contentHash)
      return notice.requirements;
    const found = extractNoticeRequirements(notice);
    if (!useAlice) return found;
    const text = `${notice.criteriaText}\n${notice.description}`;
    // Nothing to read beyond what the rules already cover.
    if (notice.criteriaText.length >= 80) {
      if (!(await takeAi())) return found;
      const extra = await deps.alice.extract(text);
      if (!extra) return found;
      for (const r of verifyQuotes(extra, text)) {
        const same = found.some(
          (f) =>
            f.type === r.type &&
            (f.label.toLowerCase() === r.label.toLowerCase() ||
              // Rules own these types: ALICE only adds what they cannot read.
              ["certificate", "insurance", "turnover"].includes(r.type))
        );
        if (!same) found.push(r);
      }
    }
    await deps.notices.saveRequirements(notice.id, notice.contentHash, found);
    notice.requirements = found;
    notice.requirementsHash = notice.contentHash;
    return found;
  }

  async function score(
    organizationId: string,
    notice: Notice,
    model: EvidenceModel,
    bidId: string | null,
    useAlice: boolean
  ): Promise<FitResult> {
    const reqs = [...(await requirementsOf(notice, useAlice))];
    const bid = bidId ? await deps.tender.getBid(organizationId, bidId) : null;
    if (bid?.requirements.length) {
      // The pack usually states what the notice leaves out.
      for (const r of extractNoticeRequirements({
        criteriaText: bid.requirements.map((x) => x.text).join("\n"),
        description: "",
      })) {
        const i = reqs.findIndex((x) => x.type === r.type && x.label === r.label);
        if (i < 0) reqs.push(r);
        else if ((r.amount ?? 0) > (reqs[i]!.amount ?? 0)) reqs[i] = r;
      }
    }
    return scoreFit(reqs, model, notice.deadline ?? now().toISOString());
  }

  async function saveScore(
    organizationId: string,
    notice: Notice,
    old: Opportunity | undefined,
    match: { relevance: number; reasons: string[] },
    fit: FitResult,
    useAlice: boolean
  ): Promise<void> {
    const results = {
      matched: match.reasons,
      met: fit.reasons.filter((r) => r.state === "met").map((r) => r.text),
      missing: fit.reasons
        .filter((r) => r.state === "missing" || r.state === "partial")
        .map((r) => r.text),
      unknown: fit.reasons.filter((r) => r.state === "unknown").map((r) => r.text),
    };
    const whyHash = hash([results, fit.score]);
    let why = templateWhy(fit, match.reasons, Boolean(old?.bid));
    let whySource: Opportunity["whySource"] = "template";
    if (old?.whyHash === whyHash && old.whySource === "alice") {
      why = old.why;
      whySource = "alice";
    } else if (useAlice && fit.score !== null && (await takeAi())) {
      const text = checkExplanation(await deps.alice.explain(results), results);
      if (text) {
        why = text;
        whySource = "alice";
      }
    }
    const changed =
      old?.seenDeadline &&
      old.seenDeadline.slice(0, 10) !== notice.deadline?.slice(0, 10);
    await deps.opportunities.saveMatch(organizationId, notice.id, {
      relevance: match.relevance,
      matchReasons: match.reasons,
      fit,
      why,
      whySource,
      whyHash,
      seenDeadline: notice.deadline,
      deadlineChangedFrom: changed
        ? old.seenDeadline
        : (old?.deadlineChangedFrom ?? null),
    });
  }

  /** Re-matches every open notice for one organisation. */
  async function matchOrganization(
    organizationId: string,
    options: { useAlice?: boolean } = {}
  ): Promise<number> {
    const settings = await deps.opportunities.settings(organizationId);
    if (!settings.enabled) return 0;
    const useAlice = options.useAlice ?? false;
    const [open, existing, model] = await Promise.all([
      deps.notices.listOpen(now()),
      deps.opportunities.list(organizationId),
      deps.evidence.load(organizationId, settings.competences),
    ]);
    const byNotice = new Map(existing.map((o) => [o.noticeId, o]));
    const onFts = new Set(
      open.filter((n) => n.source === "find-a-tender").map((n) => n.dedupeKey)
    );
    const matched = open.flatMap((notice) => {
      const old = byNotice.get(notice.id);
      const duplicate =
        notice.source !== "find-a-tender" && onFts.has(notice.dedupeKey);
      if (duplicate && old?.status !== "bidding") return [];
      const m = matchNotice(notice, settings, now());
      return m.pass ? [{ notice, old, m }] : [];
    });
    matched.sort((a, b) => b.m.relevance - a.m.relevance);
    let rank = 0;
    for (const { notice, old, m } of matched) {
      if (old?.status === "passed") continue;
      const ai = useAlice && rank++ < EXPLAIN_TOP;
      const fit = await score(
        organizationId,
        notice,
        model,
        old?.bid?.questionnaireId ?? null,
        ai
      );
      await saveScore(organizationId, notice, old, m, fit, ai);
    }
    await deps.opportunities.closeMissing(
      organizationId,
      matched.map((x) => x.notice.id)
    );
    return matched.length;
  }

  async function rescoreOne(
    organizationId: string,
    opportunityId: string
  ): Promise<void> {
    const o = await deps.opportunities.find(organizationId, opportunityId);
    if (!o) return;
    const notice = (await deps.notices.findByIds([o.noticeId])).get(o.noticeId);
    if (!notice) return;
    const settings = await deps.opportunities.settings(organizationId);
    const model = await deps.evidence.load(organizationId, settings.competences);
    const fit = await score(
      organizationId,
      notice,
      model,
      o.bid?.questionnaireId ?? null,
      false
    );
    await saveScore(
      organizationId,
      notice,
      o,
      { relevance: o.relevance, reasons: o.matchReasons },
      fit,
      true
    );
  }

  function view(o: Opportunity, n: Notice) {
    return {
      id: o.id,
      status: o.status,
      source: SOURCE_NAMES[n.source],
      title: n.title,
      buyer: n.buyer,
      description: n.description.slice(0, 1_500),
      workType: n.cpv[0]?.description ?? "",
      value: n.value,
      deadline: n.deadline,
      deadlineChangedFrom: o.deadlineChangedFrom,
      regions: n.regions.map(
        (r) => UK_REGIONS[r as keyof typeof UK_REGIONS] ?? r
      ),
      noticeUrl: n.noticeUrl,
      portalUrl: n.portalUrl,
      downloadableFiles: n.documents.filter((d) => d.downloadable).length,
      relevance: o.relevance,
      matchReasons: o.matchReasons,
      fit: o.fit,
      why: o.why,
      whySource: o.whySource,
      pass: o.pass,
      bid: o.bid && {
        ...o.bid,
        files: o.bid.files.map(({ name, state, error, url }) => ({
          name,
          state,
          error,
          // So a person can open what could not be fetched.
          ...(state === "failed" ? { url } : {}),
        })),
      },
    };
  }

  async function overview(identity: MaybeIdentity) {
    const { organizationId, identity: user } = await require(identity, "read");
    const [settings, all, bids, feeds, scanned] = await Promise.all([
      deps.opportunities.settings(organizationId),
      deps.opportunities.list(organizationId),
      deps.tender.listBids(organizationId),
      deps.notices.feeds(),
      deps.notices.countSince(new Date(now().getTime() - 24 * HOUR)),
    ]);
    const notices = await deps.notices.findByIds(all.map((o) => o.noticeId));
    const items = all
      .flatMap((o) => {
        const n = notices.get(o.noticeId);
        const live =
          n && n.status === "open" && n.deadline && n.deadline > now().toISOString();
        const show =
          (o.status === "open" && live && settings.enabled) ||
          o.status === "bidding" ||
          (o.status === "passed" && live);
        return n && show ? [view(o, n)] : [];
      })
      .sort(
        (a, b) =>
          b.relevance - a.relevance ||
          (b.fit.score ?? -1) - (a.fit.score ?? -1) ||
          (a.deadline ?? "").localeCompare(b.deadline ?? "")
      );
    return {
      // The capabilities endpoint does not report "manage".
      canManage: await deps.authorizer.allow({
        identity: user,
        action: "manage",
        resourceType: GROWTH_RESOURCE,
        organizationId,
      }),
      enabled: settings.enabled,
      feedEnabled: deps.feedEnabled,
      feeds: NOTICE_SOURCES.map((id) => {
        const f = feeds.find((x) => x.source === id);
        const last = f?.lastSuccessAt ?? null;
        return {
          source: SOURCE_NAMES[id],
          lastSuccessAt: last,
          /** How far the import has read; moves during the first import too. */
          readUpTo: f?.watermark ?? null,
          stale: !last || now().getTime() - Date.parse(last) > STALE_MS,
          failing: Boolean(f?.lastError),
        };
      }),
      scannedLastDay: scanned,
      kpis: kpis(bids, now()),
      suggestions: suggestions(all, notices, settings),
      opportunities: items,
    };
  }

  async function getSettings(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const [settings, serviceNames, competencies] = await Promise.all([
      deps.opportunities.settings(organizationId),
      deps.tender.serviceNames(organizationId),
      deps.training.listCompetencies(organizationId),
    ]);
    return {
      settings,
      /** Keyword ideas for a first profile; nothing is saved until confirmed. */
      suggestedKeywords: serviceNames.slice(0, 20),
      competencies,
      regions: Object.entries(UK_REGIONS).map(([code, name]) => ({ code, name })),
    };
  }

  async function updateSettings(
    identity: MaybeIdentity,
    body: Omit<GrowthSettings, "organizationId" | "confirmedBy" | "confirmedAt">
  ) {
    const ctx = await require(identity, "manage");
    const settings: GrowthSettings = {
      ...body,
      organizationId: ctx.organizationId,
      confirmedBy: ctx.identity.email?.trim() || ctx.identity.subjectId,
      confirmedAt: now().toISOString(),
    };
    await deps.opportunities.saveSettings(settings);
    if (settings.enabled) await matchOrganization(ctx.organizationId);
    return settings;
  }

  async function requireOpportunity(organizationId: string, id: string) {
    const o = await deps.opportunities.find(organizationId, id);
    if (!o) throw new NotFoundError("Opportunity not found");
    return o;
  }

  async function getOpportunity(identity: MaybeIdentity, id: string) {
    const { organizationId } = await require(identity, "read");
    const o = await requireOpportunity(organizationId, id);
    const n = (await deps.notices.findByIds([o.noticeId])).get(o.noticeId);
    if (!n) throw new NotFoundError("Opportunity not found");
    return view(o, n);
  }

  async function pass(
    identity: MaybeIdentity,
    id: string,
    body: { reason: PassReason; note?: string }
  ) {
    const ctx = await require(identity, "update");
    await requireOpportunity(ctx.organizationId, id);
    const o = await deps.opportunities.setStatus(
      ctx.organizationId,
      id,
      ["open"],
      {
        status: "passed",
        pass: {
          reason: body.reason,
          note: body.note ?? "",
          by: ctx.identity.email?.trim() || ctx.identity.subjectId,
          at: now().toISOString(),
        },
      }
    );
    if (!o) throw new ConflictError("This opportunity is no longer open");
    return getOpportunity(identity, id);
  }

  async function restore(identity: MaybeIdentity, id: string) {
    const ctx = await require(identity, "update");
    await requireOpportunity(ctx.organizationId, id);
    const o = await deps.opportunities.setStatus(
      ctx.organizationId,
      id,
      ["passed"],
      { status: "open", pass: null }
    );
    if (!o) throw new ConflictError("This opportunity was not passed");
    return getOpportunity(identity, id);
  }

  async function download(
    url: string,
    title: string
  ): Promise<{ name: string; data: string }> {
    // Checked again here: the address was stored by an earlier run.
    if (!isDownloadable(url)) throw new Error("Address is not allowed");
    const res = await fetchFn(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 403 || res.status === 429) throw new RefusedError();
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error("File is larger than 20 MB");
      }
      chunks.push(value);
    }
    const header = res.headers.get("content-disposition") ?? "";
    const given = header.match(/filename="?([^";]+)"?/i)?.[1] ?? "";
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
    const base = (given || title).replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").slice(0, 150);
    const name = READABLE.test(base) ? base : `${base}${EXT_BY_TYPE[type] ?? ""}`;
    if (!READABLE.test(name)) throw new Error("File type cannot be read");
    return { name, data: Buffer.concat(chunks).toString("base64") };
  }

  /** Attaches files and drafts. Progress is saved after every step. */
  async function importPack(
    identity: SecurityIdentity,
    organizationId: string,
    opportunityId: string,
    bid: NonNullable<Opportunity["bid"]>
  ): Promise<void> {
    const save = (release = false) =>
      deps.opportunities.saveBid(organizationId, opportunityId, bid, { release });
    const bidId = bid.questionnaireId!;
    try {
      let refused = false;
      for (const f of bid.files) {
        if (f.state === "added") continue;
        // One refusal speaks for the site: do not keep asking.
        if (refused) {
          f.state = "failed";
          f.error = REFUSED;
          continue;
        }
        try {
          const file = await download(f.url, f.name);
          await deps.tender.addDocument(identity, bidId, file);
          f.name = file.name;
          f.state = "added";
          delete f.error;
        } catch (e) {
          refused = e instanceof RefusedError;
          f.state = "failed";
          f.error =
            e instanceof AppError || refused || (e instanceof Error && /^(Download|File|Address)/.test(e.message))
              ? (e as Error).message
              : "The file could not be added";
        }
        await save();
      }
      const current = await deps.tender.getBid(organizationId, bidId);
      if (current?.questions.length) {
        const drafted = await deps.tender.draft(identity, bidId);
        bid.questions = drafted.questions.length;
        bid.drafted = drafted.questions.filter((q) => q.answer.trim()).length;
      }
      bid.state = bid.questions ? "ready" : "needs-pack";
      bid.error = null;
    } catch (e) {
      deps.logger?.error({ err: e, opportunityId }, "Start bid import failed");
      bid.state = "failed";
      bid.error = "The pack could not be imported. Try again.";
    }
    await save(true);
    await rescoreOne(organizationId, opportunityId).catch((e) =>
      deps.logger?.error({ err: e, opportunityId }, "Rescore failed")
    );
  }

  const running = new Set<Promise<void>>();

  /** Creates the bid, then imports in the background. Safe to repeat. */
  async function startBid(identity: MaybeIdentity, id: string) {
    const ctx = await require(identity, "update");
    const { organizationId } = ctx;
    const found = await requireOpportunity(organizationId, id);
    if (found.bid?.state === "ready") return getOpportunity(identity, id);
    const notice = (await deps.notices.findByIds([found.noticeId])).get(
      found.noticeId
    );
    if (!notice) throw new NotFoundError("Opportunity not found");
    if (
      !found.bid &&
      (notice.status !== "open" ||
        !notice.deadline ||
        notice.deadline <= now().toISOString())
    )
      throw new ValidationAppError("This tender has closed");
    const o = await deps.opportunities.claim(organizationId, id, now(), CLAIM_MS);
    if (!o) {
      const current = await requireOpportunity(organizationId, id);
      if (current.status === "passed" || current.status === "closed")
        throw new ConflictError("This opportunity is no longer open");
      return getOpportunity(identity, id);
    }
    let bid: NonNullable<Opportunity["bid"]>;
    try {
      const created =
        (await deps.tender.findByNotice(ctx.identity, notice.id)) ??
        (await deps.tender.createBid(ctx.identity, {
          noticeId: notice.id,
          buyer: notice.buyer,
          title: notice.title,
          reference: notice.reference,
          due: notice.deadline?.slice(0, 10) ?? null,
          portalUrl: notice.portalUrl,
          contractValue: notice.value,
        }));
      bid = {
        questionnaireId: created.id,
        state: "importing",
        files: notice.documents
          .filter((d) => d.downloadable)
          .slice(0, MAX_FILES)
          .map((d) => {
            const done = o.bid?.files.find((f) => f.url === d.url);
            return done?.state === "added"
              ? done
              : { url: d.url, name: d.title, state: "pending" as const };
          }),
        drafted: 0,
        questions: 0,
        error: null,
      };
      await deps.opportunities.saveBid(organizationId, id, bid, {
        status: "bidding",
      });
    } catch (e) {
      await deps.opportunities.release(organizationId, id);
      throw e;
    }
    const job: Promise<void> = importPack(
      ctx.identity,
      organizationId,
      id,
      bid
    ).finally(() => running.delete(job));
    running.add(job);
    job.catch((e) => deps.logger?.error({ err: e }, "Start bid failed"));
    return getOpportunity(identity, id);
  }

  return {
    overview,
    getSettings,
    updateSettings,
    getOpportunity,
    pass,
    restore,
    startBid,
    matchOrganization,
    /** Waits for background imports (tests and shutdown). */
    idle: async () => void (await Promise.allSettled([...running])),
  };
}
