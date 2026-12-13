/**
 * Tenders and Bid review: a Tender Autopilot bid shown as one document to read,
 * edit, approve answer by answer, sign off and export. Answers are read from
 * and written through the Tender service; only the sign-off lives in Growth.
 */
import { NotFoundError, ValidationAppError, AppError } from "../../../shared";
import type { TenderQuestion, TenderQuestionnaire } from "../../tender/types";
import {
  appendix as buildAppendix,
  cite,
  publicProof,
  recheck,
  recordRev,
  type CiteResult,
  type EvidenceRecord,
} from "../engine/citations";
import {
  MARKER,
  contentHash,
  fullText,
  hashOf,
  portalCopy,
  reviewModel,
  type ReviewBid,
  type ReviewModel,
} from "../engine/review";
import { BidReviewModel, clean, type BidReviewRow } from "../repositories/engine.models";
import { actorName, type EngineContext, type MaybeIdentity } from "./engine-context";
import type { GrowthEngineService } from "./growth-engine.service";
import { renderBidDocx, renderBidPdf } from "./bid-export";

type ReviewState = BidReviewRow;

const refsOf = (qs: TenderQuestion[]) => {
  const seen = new Set<string>();
  return qs.map((q, i) => {
    let ref = String(q.ref || "").trim() || String(i + 1);
    if (seen.has(ref)) ref = `${ref}·${i + 1}`;
    seen.add(ref);
    return ref;
  });
};

/** Refs like "1.1" are stored as Mongo keys, which may not contain dots. */
const key = (ref: string) => encodeURIComponent(ref).replace(/\./g, "%2E");

const typeOf = (q: TenderQuestion) => (q.type === "upload" ? "info" : q.type === "yesno" ? "pass_fail" : "scored");

/** Tender questionnaire → the neutral bid shape the review engine reads. */
export function toReviewBid(Q: TenderQuestionnaire, state: ReviewState | null): ReviewBid & { questionIds: Record<string, string> } {
  const refs = refsOf(Q.questions);
  const sections: Record<string, string> = {};
  const questionIds: Record<string, string> = {};
  const answers: ReviewBid["answers"] = {};
  /** Who wrote the text now there: live records, the approved library, ALICE, or a person (null). */
  const engineOf = (q: (typeof Q.questions)[number], text: string) => {
    if (q.live) return "live" as const;
    if (!text) return null;
    const last = [...(q.hist || [])].reverse().find((h) => /^(Edited|Drafted)/.test(h.what));
    if (last && /^Edited/.test(last.what)) return null;
    return q.sources?.some((s) => s.kind === "answer") ? ("library" as const) : ("alice" as const);
  };
  const matrix = Q.questions.map((q, i) => {
    const ref = refs[i]!;
    questionIds[ref] = q.id;
    const section = q.section?.trim() || "Questions";
    sections[section] = section;
    const lim = q.limit && (q.limit.kind === "words" || q.limit.kind === "chars") ? { kind: q.limit.kind, n: q.limit.n } : q.wordLimit ? { kind: "words" as const, n: q.wordLimit } : null;
    const text = q.answer || "";
    const unapproved = state?.unapproved?.[key(ref)] === hashOf(text);
    const lastEdit = [...(q.hist || [])].reverse().find((h) => /edit/i.test(h.what));
    answers[ref] = {
      text,
      sources: (q.sources || []).map((s) => `${s.kind}:${s.id}`),
      status: q.status === "approved" && !unapproved ? "approved" : q.status,
      approvedHash: q.status === "approved" && !unapproved ? hashOf(text) : null,
      approvedBy: q.approvedBy ?? null,
      approvedAt: q.approvedAt ?? null,
      editedAt: q.status === "edited" ? (lastEdit?.t ?? null) : null,
      editedBy: q.status === "edited" ? (lastEdit?.by ?? null) : null,
      engine: engineOf(q, text),
      gap: q.gap ?? null,
    };
    return { ref, text: q.text, type: typeOf(q), limit: lim, section };
  });
  return {
    id: Q.id,
    title: Q.title,
    buyer: Q.buyer,
    deadline: Q.due,
    contractStart: Q.dates?.contractStart ?? null,
    sections,
    matrix,
    answers,
    signoff: state?.signoff ?? null,
    questionIds,
  };
}

export function createBidReviewService(ctx: EngineContext, engine: GrowthEngineService) {
  const { deps, now, require } = ctx;

  const loadState = async (organizationId: string, tenderId: string) =>
    clean(await BidReviewModel().findOne({ organizationId, tenderId }).lean<ReviewState>()) as ReviewState | null;

  const saveState = (organizationId: string, tenderId: string, set: Partial<ReviewState>) =>
    BidReviewModel().updateOne({ organizationId, tenderId }, { $set: set, $setOnInsert: { organizationId, tenderId } }, { upsert: true });

  /** Citations for every answer. Answers with [n] markers get full claim checks. */
  function citesFor(Q: TenderQuestionnaire, bid: ReviewBid, records: EvidenceRecord[], proofUrl: ReturnType<GrowthEngineService["proofPath"]>) {
    const byId = new Map(records.map((r) => [r.id, r]));
    // Sources Tender found in live module data are records too.
    for (const q of Q.questions)
      for (const s of q.sources || []) {
        const id = `${s.kind}:${s.id}`;
        if (!byId.has(id)) byId.set(id, { id, label: s.label, kind: String(s.kind), module: "iMS OS", href: s.href ?? null, verified: true, hash: s.asOf ?? null });
      }
    const all = [...byId.values()];
    const dates = { deadline: bid.deadline, contractStart: bid.contractStart, now: now(), proofUrl };
    const cites: Record<string, CiteResult> = {};
    for (const m of bid.matrix) {
      const a = bid.answers[m.ref];
      if (!a?.text) continue;
      if (/\[\d+\]/.test(a.text)) {
        cites[m.ref] = cite(a, all, dates);
        continue;
      }
      // Sources listed beside the answer rather than marked in the text.
      const r = cite({ text: "", sources: a.sources }, all, dates);
      r.citations.forEach((c) => (c.used = true));
      r.text = a.text;
      r.issues = r.citations
        .filter((c) => !c.missing && !c.usable)
        .map((c) => ({ kind: "unusable-source" as const, claim: 0, ref: c.n, text: a.text, message: `${c.label}: ${c.note}` }));
      cites[m.ref] = r;
    }
    return { cites, records: all };
  }

  async function load(identity: MaybeIdentity, tenderId: string, action: "read" | "update" = "read") {
    const { identity: id, organizationId } = await require(identity, action);
    const Q = await deps.tender.get(id, tenderId).catch((e: unknown) => {
      if (e instanceof AppError && e.statusCode === 404) throw new NotFoundError("Bid not found");
      throw e;
    });
    if (Q.kind !== "tender" && Q.kind !== "questionnaire") throw new NotFoundError("Bid not found");
    const state = await loadState(organizationId, tenderId);
    const bid = toReviewBid(Q, state);
    const recs = await engine.records(organizationId);
    const proofUrl = engine.proofPath(organizationId, tenderId);
    const { cites, records } = citesFor(Q, bid, recs, proofUrl);
    const model = reviewModel(bid, { cites, now: now() });
    return { id, organizationId, Q, state, bid, cites, records, model };
  }

  function payload(x: Awaited<ReturnType<typeof load>>, extra: Record<string, unknown> = {}) {
    const results = Object.entries(x.cites).map(([ref, c]) => ({ ref, cite: c }));
    const claims = results.reduce((s, r) => s + r.cite.coverage.claims, 0);
    const cited = results.reduce((s, r) => s + r.cite.coverage.cited, 0);
    const sources = new Set(results.flatMap((r) => r.cite.citations.filter((c) => !c.missing).map((c) => c.id)));
    return {
      bid: {
        id: x.Q.id,
        kind: x.Q.kind,
        buyer: x.Q.buyer,
        title: x.Q.title,
        reference: x.Q.reference,
        due: x.Q.due,
        status: x.Q.status,
        outcome: x.Q.outcome ?? null,
        contractValue: x.Q.contractValue ?? null,
        portalUrl: x.Q.portalUrl,
        documents: x.Q.documents.length,
        requirements: x.Q.requirements.map((r) => ({ ref: r.ref, text: r.text, level: r.level, status: r.status, evidence: r.evidence, note: r.note })),
      },
      model: x.model,
      appendix: buildAppendix(results),
      coverage: { claims, cited, pct: claims ? Math.round((cited / claims) * 100) : 100, sources: sources.size },
      ...extra,
    };
  }

  async function getReview(identity: MaybeIdentity, tenderId: string) {
    return payload(await load(identity, tenderId));
  }

  /** The bids Growth shows on Tenders, with review progress. */
  async function listBids(identity: MaybeIdentity) {
    const { identity: id, organizationId } = await require(identity, "read");
    const bids = (await deps.tender.list(id)).filter((b) => b.kind === "tender");
    const states = await BidReviewModel().find({ organizationId, tenderId: { $in: bids.map((b) => b.id) } }).lean<ReviewState[]>();
    const byId = new Map(states.map((s) => [s.tenderId, s]));
    return bids
      .map((Q) => {
        const bid = toReviewBid(Q, byId.get(Q.id) ?? null);
        const m = reviewModel(bid, { now: now() });
        const mandatory = Q.requirements.filter((r) => r.level === "mandatory");
        const failing = mandatory.filter((r) => r.status === "no").length;
        const unassessed = Q.requirements.filter((r) => r.status === "unassessed").length;
        return {
          id: Q.id,
          buyer: Q.buyer,
          title: Q.title,
          due: Q.due,
          status: Q.status,
          outcome: Q.outcome ?? null,
          contractValue: Q.contractValue ?? null,
          progress: m.progress,
          signedOff: !!m.signoff?.valid,
          requirements: { total: Q.requirements.length, met: Q.requirements.filter((r) => r.status === "comply").length, failing, unassessed },
          verdict: failing ? "no-bid-risk" : unassessed || m.progress.needsYou ? "review" : "bid",
        };
      })
      .sort((a, b) => Number(!!a.outcome) - Number(!!b.outcome) || String(a.due || "9999").localeCompare(String(b.due || "9999")));
  }

  type Action = { action: "approve" | "approveAll" | "unapprove" | "edit" | "signoff" | "reopen"; ref?: string; text?: string };

  async function act(identity: MaybeIdentity, tenderId: string, body: Action) {
    const x = await load(identity, tenderId, "update");
    const { model, bid, Q } = x;
    const item = body.ref ? model.items.find((i) => i.ref === body.ref) : null;
    if (body.ref && !item) throw new NotFoundError("No such question");
    const qid = (ref: string) => bid.questionIds[ref]!;
    const who = actorName(x.id);
    let extra: Record<string, unknown> = {};

    if (body.action === "edit") {
      if (typeof body.text !== "string") throw new ValidationAppError("Send the new text");
      if (body.text.length > 60000) throw new ValidationAppError("Answer is too long");
      if (body.text === item!.text) return payload(x);
      await deps.tender.setAnswer(x.id, Q.id, qid(item!.ref), body.text, item!.text);
    } else if (body.action === "approve") {
      if (item!.status === "n/a") throw new ValidationAppError("This question is not answered by the bid");
      if (item!.status === "needs-you") throw unprocessable(item!.why || "Finish the answer first");
      if (MARKER.test(item!.text)) throw unprocessable(item!.why);
      if (Q.questions.find((q) => q.id === qid(item!.ref))?.status !== "approved")
        await deps.tender.approve(x.id, Q.id, [qid(item!.ref)]);
      await clearUnapproved(x, [item!.ref]);
      await rememberRevs(x, [item!.ref]);
    } else if (body.action === "approveAll") {
      const ready = model.items.filter((i) => i.status === "draft" || i.status === "edited");
      const toTender = ready.filter((i) => Q.questions.find((q) => q.id === qid(i.ref))?.status !== "approved");
      if (toTender.length) await deps.tender.approve(x.id, Q.id, toTender.map((i) => qid(i.ref)));
      await clearUnapproved(x, ready.map((i) => i.ref));
      await rememberRevs(x, ready.map((i) => i.ref));
      extra = { approved: ready.map((i) => i.ref), skipped: model.items.filter((i) => i.status === "needs-you").map((i) => i.ref) };
    } else if (body.action === "unapprove") {
      await saveState(x.organizationId, tenderId, { [`unapproved.${key(item!.ref)}`]: hashOf(item!.text), signoff: null } as never);
    } else if (body.action === "signoff") {
      if (model.signoff?.valid) throw new AppError({ message: "Already signed off", statusCode: 409, code: "CONFLICT" });
      if (!model.canSignOff) throw unprocessable("Not ready to sign off", model.blockers);
      const changes = recheckAll(x);
      if (!changes.ok) throw unprocessable("Evidence changed since the answers were approved", changes.changes);
      await saveState(x.organizationId, tenderId, {
        signoff: { by: who, userId: x.id.subjectId, at: now().toISOString(), contentHash: contentHash(bid), answers: model.progress.total },
        deadline: bid.deadline,
      });
      extra = { recheck: changes };
    } else if (body.action === "reopen") {
      await saveState(x.organizationId, tenderId, { signoff: null });
    } else throw new ValidationAppError("Unknown action");

    return payload(await load(identity, tenderId), extra);
  }

  const unprocessable = (message: string, details?: unknown) =>
    new AppError({ message, statusCode: 422, code: "UNPROCESSABLE", details });

  async function clearUnapproved(x: Awaited<ReturnType<typeof load>>, refs: string[]) {
    if (!x.state?.unapproved) return;
    const unset = Object.fromEntries(refs.filter((r) => x.state!.unapproved![key(r)]).map((r) => [`unapproved.${key(r)}`, ""]));
    if (Object.keys(unset).length)
      await BidReviewModel().updateOne({ organizationId: x.organizationId, tenderId: x.Q.id }, { $unset: unset });
  }

  /** The record revisions each answer was approved against. */
  async function rememberRevs(x: Awaited<ReturnType<typeof load>>, refs: string[]) {
    const set: Record<string, Record<string, string>> = {};
    for (const ref of refs) set[`revs.${key(ref)}`] = Object.fromEntries((x.cites[ref]?.citations || []).filter((c) => c.rev).map((c) => [key(c.id), c.rev!]));
    if (refs.length) await saveState(x.organizationId, x.Q.id, set as never);
  }

  function recheckAll(x: Awaited<ReturnType<typeof load>>) {
    const all = Object.entries(x.cites).flatMap(([ref, c]) =>
      c.citations.map((ci) => ({ ...ci, rev: x.state?.revs?.[key(ref)]?.[key(ci.id)] ?? ci.rev }))
    );
    return recheck(all, x.records, { deadline: x.bid.deadline, contractStart: x.bid.contractStart, now: now() });
  }

  async function getPortalCopy(identity: MaybeIdentity, tenderId: string) {
    const x = await load(identity, tenderId);
    return portalCopy(x.bid);
  }

  async function exportBid(identity: MaybeIdentity, tenderId: string) {
    const x = await load(identity, tenderId);
    if (!x.model.signoff?.valid) throw unprocessable("Sign off the bid before exporting");
    const changes = recheckAll(x);
    if (!changes.ok) throw unprocessable("Evidence changed since sign-off. Reopen and check the answers.", changes.changes);
    const results = Object.entries(x.cites).map(([ref, c]) => ({ ref, cite: c }));
    const appendix = buildAppendix(results);
    return { markdown: fullText(x.model as ReviewModel, { appendix }), appendix, recheck: changes, tenderExport: `/tender/questionnaires/${tenderId}/export` };
  }

  /** The signed-off bid as a Word or PDF file. Same checks as exportBid. */
  async function exportFile(identity: MaybeIdentity, tenderId: string, format: "docx" | "pdf") {
    const r = await exportBid(identity, tenderId);
    const x = await load(identity, tenderId);
    const supplier = await ctx.deps.orgName(x.organizationId);
    const input = { supplier, model: x.model as ReviewModel, appendix: r.appendix };
    const base = `${x.model.buyer || "Bid"} - ${x.model.title || "response"}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    return format === "docx"
      ? { fileName: `${base}.docx`, contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", data: renderBidDocx(input) }
      : { fileName: `${base}.pdf`, contentType: "application/pdf", data: await renderBidPdf(input) };
  }

  /** The record behind one citation, for the source drawer. */
  async function source(identity: MaybeIdentity, tenderId: string, recordId: string) {
    const x = await load(identity, tenderId);
    const rec = x.records.find((r) => r.id === recordId);
    if (!rec) throw new NotFoundError("Record not found");
    const used = Object.entries(x.cites)
      .filter(([, c]) => c.citations.some((ci) => ci.id === recordId && ci.used))
      .map(([ref]) => ref);
    const rev = recordRev(rec);
    const proof = engine.proofPath(x.organizationId, tenderId)?.({ recordId, rev }) ?? null;
    return { record: rec, used, proof, buyerSees: publicProof(rec, rev, { deadline: x.bid.deadline, contractStart: x.bid.contractStart, now: now() }) };
  }

  return { listBids, getReview, act, getPortalCopy, exportBid, exportFile, source };
}

export type BidReviewService = ReturnType<typeof createBidReviewService>;
