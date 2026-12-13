/**
 * Growth Engine: Trust Centre, Won work, Business value and the public pages
 * buyers and investors open. Spec: docs/module-specifications/growth-engine.md
 */
import { createHash, randomBytes } from "node:crypto";
import { ConflictError, NotFoundError, ValidationAppError } from "../../../shared";
import { publicProof, readProof, proofPayload, type EvidenceRecord } from "../engine/citations";
import {
  normaliseContract,
  suggestRequirements,
  toValueContracts,
  wonSummary,
  HOW,
  type WonContract,
} from "../engine/contracts";
import {
  GROUPS,
  TYPE,
  TYPES,
  publicView,
  readiness,
  status as docStatus,
  suggestType,
  validate,
} from "../engine/trust-documents";
import {
  AREAS,
  DEAL,
  DISCLAIMER,
  MODEL,
  OPTIONAL_KEYS,
  assess,
  investorView,
  levers,
  type ComplianceScore,
  type Financials,
  type ValueEvidence,
} from "../engine/value";
import {
  BidReviewModel,
  ContractModel,
  TrustDocumentModel,
  UploadModel,
  TrustRequestModel,
  TrustSettingsModel,
  TrustViewModel,
  ValueModel,
  ValueShareModel,
  clean,
  newId,
  type ContractRow,
  type TrustDocumentRow,
  type TrustSettingsRow,
  type ValueRow,
} from "../repositories/engine.models";
import {
  actorName,
  libraryRecords,
  toTrustDoc,
  trustRecord,
  type EngineContext,
  type MaybeIdentity,
} from "./engine-context";
import { createGrowthAlerts, type GrowthAlerts } from "./growth-alerts";

const DAY = 864e5;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "company";

const docRow = (r: TrustDocumentRow | null) => clean(r) as TrustDocumentRow | null;

export type TrustDocumentInput = {
  type: string;
  fileName?: string | null;
  fileMeta?: { Name: string; Key: string; Bucket: string; Size?: number } | null;
  issuer?: string | null;
  amount?: number | null;
  scope?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  reviewedAt?: string | null;
  share?: boolean;
};

export function createGrowthEngineService(ctx: EngineContext, alerts: GrowthAlerts = createGrowthAlerts(ctx)) {
  const { deps, now, require } = ctx;
  const scoreOf = (organizationId: string): Promise<ComplianceScore> =>
    deps.score ? deps.score(organizationId).catch(() => null) : Promise.resolve(null);

  /* ------------------------------------------------------------ Trust Centre */

  async function listDocs(organizationId: string, includeArchived = false) {
    const rows = await TrustDocumentModel()
      .find({ organizationId, ...(includeArchived ? {} : { archived: false }) })
      .sort({ uploadedAt: -1 })
      .lean<TrustDocumentRow[]>();
    return rows.map((r) => docRow(r)!);
  }

  async function getSettingsRow(organizationId: string): Promise<TrustSettingsRow> {
    const row = await TrustSettingsModel().findOne({ organizationId }).lean<TrustSettingsRow>();
    return (
      (clean(row) as TrustSettingsRow | null) ?? {
        organizationId,
        slug: null,
        enabled: false,
        share: {},
        downloads: {},
        requestAccess: true,
        showRating: true,
      }
    );
  }

  const decorate = (d: TrustDocumentRow, at: Date) => {
    const t = TYPE[d.type];
    const s = docStatus(toTrustDoc(d), at);
    return {
      ...d,
      label: t?.label ?? d.type,
      group: t?.group ?? null,
      status: s,
      daysLeft: d.validTo ? Math.ceil((+new Date(d.validTo) - +at) / DAY) : null,
    };
  };

  async function trustOverview(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const at = now();
    const [docs, settings] = await Promise.all([listDocs(organizationId), getSettingsRow(organizationId)]);
    const r = readiness(docs.map(toTrustDoc), at);
    return {
      readiness: r,
      documents: docs.map((d) => decorate(d, at)),
      settings,
      types: TYPES,
      groups: GROUPS,
    };
  }

  async function uploadUrl(identity: MaybeIdentity, input: { fileName: string; contentType?: string; fileSize?: number }) {
    const { organizationId } = await require(identity, "update");
    if (!deps.files) throw new ValidationAppError("File storage is not configured");
    if ((input.fileSize ?? 0) > 25 * 1024 * 1024) throw new ValidationAppError("Files can be up to 25 MB");
    const { url, storageInfo } = await deps.files.createSignedUpload({ organizationId, ...input });
    const fileMeta = {
      Name: storageInfo.Name || input.fileName,
      Key: storageInfo.Key || storageInfo.key || "",
      Bucket: storageInfo.Bucket,
      Size: storageInfo.Size ?? input.fileSize,
    };
    if (!fileMeta.Bucket || !fileMeta.Key) throw new ValidationAppError("Upload could not be prepared");
    await UploadModel().create({ organizationId, bucket: fileMeta.Bucket, key: fileMeta.Key, name: fileMeta.Name });
    return { url, fileMeta, suggestion: suggestType(input.fileName) };
  }

  /**
   * File details come from the browser. Accept a file this organisation uploaded
   * (works with one shared bucket or a bucket per organisation), or one already
   * on its documents.
   */
  async function assertOwnFile(organizationId: string, meta: TrustDocumentInput["fileMeta"]) {
    if (!meta) return;
    const own =
      (await UploadModel().exists({ organizationId, bucket: meta.Bucket, key: meta.Key })) ||
      (await TrustDocumentModel().exists({ organizationId, "fileMeta.Bucket": meta.Bucket, "fileMeta.Key": meta.Key }));
    if (!own) throw new ValidationAppError("That file wasn’t uploaded here. Upload it again.");
  }

  async function createDocument(identity: MaybeIdentity, input: TrustDocumentInput) {
    const { identity: id, organizationId } = await require(identity, "update");
    await assertOwnFile(organizationId, input.fileMeta);
    const at = now();
    const row: TrustDocumentRow = {
      organizationId,
      id: newId(),
      type: input.type,
      fileName: input.fileName ?? input.fileMeta?.Name ?? null,
      fileMeta: input.fileMeta ?? null,
      issuer: input.issuer?.trim() || null,
      amount: input.amount ?? null,
      scope: input.scope?.trim() || null,
      validFrom: input.validFrom || null,
      validTo: input.validTo || null,
      reviewedAt: input.reviewedAt || null,
      uploadedAt: at.toISOString(),
      uploadedBy: actorName(id),
      verifiedAt: null,
      verifiedBy: null,
      archived: false,
      archivedAt: null,
    };
    const errors = validate(toTrustDoc(row));
    if (Object.keys(errors).length) throw new ValidationAppError(Object.values(errors)[0], { fields: errors });
    const before = readiness((await listDocs(organizationId)).map(toTrustDoc), at).score;
    // A new upload of a type replaces the previous one, which stays in history.
    const replaced = await TrustDocumentModel().find({ organizationId, type: row.type, archived: false }, { id: 1 }).lean();
    await TrustDocumentModel().updateMany(
      { organizationId, type: row.type, archived: false },
      { $set: { archived: true, archivedAt: at.toISOString() } }
    );
    await TrustDocumentModel().create(row);
    await alerts.documentReplaced(organizationId, replaced.map((r) => r.id)).catch(() => undefined);
    if (input.share !== undefined) await setShare(organizationId, row.type, input.share);
    const after = readiness((await listDocs(organizationId)).map(toTrustDoc), at).score;
    return { document: decorate(row, at), readiness: { before, after } };
  }

  async function updateDocument(identity: MaybeIdentity, docId: string, patch: Partial<TrustDocumentInput>) {
    const { organizationId } = await require(identity, "update");
    const current = docRow(await TrustDocumentModel().findOne({ organizationId, id: docId }).lean<TrustDocumentRow>());
    if (!current || current.archived) throw new NotFoundError("Document not found");
    const next: TrustDocumentRow = {
      ...current,
      issuer: patch.issuer !== undefined ? patch.issuer?.trim() || null : current.issuer,
      amount: patch.amount !== undefined ? (patch.amount ?? null) : current.amount,
      scope: patch.scope !== undefined ? patch.scope?.trim() || null : current.scope,
      validFrom: patch.validFrom !== undefined ? patch.validFrom || null : current.validFrom,
      validTo: patch.validTo !== undefined ? patch.validTo || null : current.validTo,
      reviewedAt: patch.reviewedAt !== undefined ? patch.reviewedAt || null : current.reviewedAt,
    };
    const errors = validate(toTrustDoc(next));
    if (Object.keys(errors).length) throw new ValidationAppError(Object.values(errors)[0], { fields: errors });
    await TrustDocumentModel().updateOne(
      { organizationId, id: docId },
      { $set: { issuer: next.issuer, amount: next.amount, scope: next.scope, validFrom: next.validFrom, validTo: next.validTo, reviewedAt: next.reviewedAt } }
    );
    if (patch.share !== undefined) await setShare(organizationId, current.type, patch.share);
    return decorate(next, now());
  }

  async function archiveDocument(identity: MaybeIdentity, docId: string) {
    const { organizationId } = await require(identity, "update");
    const r = await TrustDocumentModel().updateOne(
      { organizationId, id: docId, archived: false },
      { $set: { archived: true, archivedAt: now().toISOString() } }
    );
    if (!r.matchedCount) throw new NotFoundError("Document not found");
    return { archived: true };
  }

  async function documentUrl(identity: MaybeIdentity, docId: string) {
    const { organizationId } = await require(identity, "read");
    const d = docRow(await TrustDocumentModel().findOne({ organizationId, id: docId }).lean<TrustDocumentRow>());
    if (!d?.fileMeta) throw new NotFoundError("No file for this document");
    if (!deps.files) throw new ValidationAppError("File storage is not configured");
    return { url: await deps.files.createViewUrl(d.fileMeta) };
  }

  async function setShare(organizationId: string, type: string, on: boolean) {
    await TrustSettingsModel().updateOne(
      { organizationId },
      { $set: { [`share.${type}`]: on }, $setOnInsert: { organizationId } },
      { upsert: true }
    );
  }

  async function updateSettings(
    identity: MaybeIdentity,
    patch: Partial<Pick<TrustSettingsRow, "slug" | "enabled" | "share" | "downloads" | "requestAccess" | "showRating">>
  ) {
    const { organizationId } = await require(identity, "manage");
    const current = await getSettingsRow(organizationId);
    let slug = patch.slug === undefined ? current.slug : patch.slug ? slugify(patch.slug) : null;
    if (patch.enabled && !slug) slug = slugify(await deps.orgName(organizationId));
    if (slug) {
      const taken = await TrustSettingsModel().exists({ slug, organizationId: { $ne: organizationId } });
      if (taken) throw new ConflictError("That page address is taken. Try another.");
    }
    const next = { ...current, ...patch, slug };
    await TrustSettingsModel().updateOne(
      { organizationId },
      { $set: { slug: next.slug, enabled: next.enabled, share: next.share, downloads: next.downloads, requestAccess: next.requestAccess, showRating: next.showRating } },
      { upsert: true }
    );
    return next;
  }

  async function trustActivity(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const since = new Date(+now() - 90 * DAY);
    const [views, requests] = await Promise.all([
      TrustViewModel().find({ organizationId, at: { $gte: since } }).sort({ at: -1 }).limit(200).lean(),
      TrustRequestModel().find({ organizationId }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const byRef = new Map<string, { ref: string; kind: string; views: number; last: Date }>();
    for (const v of views) {
      const key = `${v.kind}:${v.ref || "anonymous"}`;
      const x = byRef.get(key) || { ref: v.ref || "Anonymous visitor", kind: v.kind, views: 0, last: v.at };
      x.views++;
      if (v.at > x.last) x.last = v.at;
      byRef.set(key, x);
    }
    return { viewers: [...byRef.values()].sort((a, b) => +b.last - +a.last).slice(0, 20), total: views.length, requests: requests.map((r) => clean(r)) };
  }

  async function decideRequest(identity: MaybeIdentity, requestId: string, decision: "sent" | "declined") {
    const { identity: id, organizationId } = await require(identity, "manage");
    const r = await TrustRequestModel().findOneAndUpdate(
      { organizationId, id: requestId, status: "open" },
      { $set: { status: decision, decidedBy: actorName(id), decidedAt: now().toISOString() } },
      { new: true }
    ).lean();
    if (!r) throw new NotFoundError("Request not found or already answered");
    await alerts.requestDecided(organizationId, requestId).catch(() => undefined);
    return clean(r);
  }

  /* --------------------------------------------------------------- Won work */

  async function listContracts(organizationId: string) {
    const rows = await ContractModel().find({ organizationId, archived: false }).lean<ContractRow[]>();
    return rows.map((r) => clean(r) as WonContract);
  }

  async function wonOverview(identity: MaybeIdentity) {
    const { identity: id, organizationId } = await require(identity, "read");
    const at = now();
    const [contracts, bids] = await Promise.all([
      listContracts(organizationId),
      deps.tender.list(id).catch(() => []),
    ]);
    const summary = wonSummary(contracts, { now: at });
    const yearStart = new Date(Date.UTC(at.getUTCFullYear(), 0, 1));
    const tenders = bids.filter((b) => b.kind === "tender");
    const won = tenders.filter((b) => b.outcome?.result === "won");
    const lost = tenders.filter((b) => b.outcome && b.outcome.result !== "won");
    const inPlay = tenders.filter((b) => !b.outcome && ["submitted", "ready", "review", "drafting"].includes(String(b.status)));
    const open = tenders
      .filter((b) => !b.outcome && b.status !== "submitted")
      .map((b) => {
        const total = b.questions.length;
        const approved = b.questions.filter((q) => q.status === "approved").length;
        const needs = b.questions.filter((q) => !q.answer?.trim() || q.status === "needs-input").length;
        return { id: b.id, buyer: b.buyer, title: b.title, due: b.due, value: b.contractValue ?? null, total, approved, needs, pct: total ? Math.round((approved / total) * 100) : 0 };
      })
      .sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
    const questionnaires = bids.filter((b) => b.kind === "questionnaire");
    return {
      summary,
      contracts: contracts.sort((a, b) => String(b.wonOn).localeCompare(String(a.wonOn))),
      how: HOW,
      bids: {
        total: tenders.length,
        won: won.length,
        lost: lost.length,
        inPlay: inPlay.length,
        inPlayValue: inPlay.reduce((s, b) => s + (b.contractValue || 0), 0),
        winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
      },
      open: open.slice(0, 5),
      questionnaires: {
        answeredThisYear: questionnaires.filter((q) => q.status === "submitted" && new Date(q.submitted || q.received) >= yearStart).length,
        waiting: questionnaires.filter((q) => q.status !== "submitted").length,
      },
      // Won bids not yet in the register: one click adds them.
      unregistered: won
        .filter((b) => !contracts.some((c) => c.tenderId === b.id))
        .map((b) => ({ id: b.id, buyer: b.buyer, title: b.title, value: b.contractValue ?? null, date: b.outcome?.date ?? null })),
    };
  }

  async function createContract(identity: MaybeIdentity, input: Record<string, unknown>) {
    const { organizationId } = await require(identity, "update");
    const at = now();
    const wonOn = typeof input.wonOn === "string" && input.wonOn ? input.wonOn : typeof input.start === "string" && input.start <= isoDay(at) ? input.start : isoDay(at);
    const r = normaliseContract({ ...input, wonOn, source: "manual" }, { now: at, id: `c-${newId().slice(0, 8)}` });
    if (r.errors) throw new ValidationAppError(Object.values(r.errors)[0], { fields: r.errors });
    await ContractModel().create({ ...r.contract, organizationId });
    return r.contract;
  }

  async function contractFromTender(identity: MaybeIdentity, tenderId: string, input: Record<string, unknown>) {
    const { identity: id, organizationId } = await require(identity, "update");
    const t = await deps.tender.get(id, tenderId);
    if (t.outcome?.result !== "won") throw new ValidationAppError("Mark the bid as won first");
    const exists = await ContractModel().exists({ organizationId, tenderId });
    if (exists) throw new ConflictError("This bid is already in Won work");
    const keys = new Set<string>();
    for (const r of suggestRequirements([...t.requirements.map((x) => x.text), ...t.questions.map((q) => q.text)].join(". ")))
      keys.add(r.key);
    const start = (input.start as string) || t.dates?.contractStart || t.outcome.date;
    const r = normaliseContract(
      {
        buyer: t.buyer,
        title: t.title,
        start,
        end: (input.end as string) || isoDay(new Date(+new Date(start) + 3 * 365.25 * DAY)),
        totalValue: input.totalValue ?? t.contractValue,
        how: "tender",
        source: "tender",
        requires: [...keys],
        tenderId,
        wonOn: t.outcome.date,
      },
      { now: now(), id: `t-${tenderId}` }
    );
    if (r.errors) throw new ValidationAppError(Object.values(r.errors)[0], { fields: r.errors });
    await ContractModel().create({ ...r.contract, organizationId });
    return r.contract;
  }

  async function updateContract(identity: MaybeIdentity, contractId: string, input: Record<string, unknown>) {
    const { organizationId } = await require(identity, "update");
    const current = clean(await ContractModel().findOne({ organizationId, id: contractId, archived: false }).lean<ContractRow>()) as WonContract | null;
    if (!current) throw new NotFoundError("Contract not found");
    const merged = { ...current, ...input };
    // Recompute the other value from whichever one was changed.
    if (input.totalValue !== undefined) delete (merged as Partial<WonContract>).annualValue;
    else if (input.annualValue !== undefined) delete (merged as Partial<WonContract>).totalValue;
    else delete (merged as Partial<WonContract>).annualValue;
    const r = normaliseContract({ ...merged, source: current.source }, { now: new Date(current.addedAt), id: current.id });
    if (r.errors) throw new ValidationAppError(Object.values(r.errors)[0], { fields: r.errors });
    const next = { ...r.contract, tenderId: current.tenderId, addedAt: current.addedAt };
    await ContractModel().updateOne({ organizationId, id: contractId }, { $set: next });
    return next;
  }

  async function archiveContract(identity: MaybeIdentity, contractId: string) {
    const { organizationId } = await require(identity, "update");
    const r = await ContractModel().updateOne({ organizationId, id: contractId, archived: false }, { $set: { archived: true } });
    if (!r.matchedCount) throw new NotFoundError("Contract not found");
    return { archived: true };
  }

  /* --------------------------------------------------------- Business value */

  async function valueEvidence(identity: NonNullable<MaybeIdentity>, organizationId: string, contracts: WonContract[]): Promise<ValueEvidence[]> {
    const at = now();
    const docs = await listDocs(organizationId);
    const ev: ValueEvidence[] = docs.map((d) => {
      const r = trustRecord(d);
      return { key: d.type, id: r.id, label: r.label, module: "Trust Centre", validTo: r.validTo, reviewDate: r.reviewDate, verified: true, status: docStatus(toTrustDoc(d), at) === "archived" ? "archived" : null };
    });
    if (contracts.length)
      ev.push({ key: "contracts", id: "growth:contracts", label: `Contract register · ${contracts.length} contracts`, module: "Growth › Won work", verified: true });
    const fin = await ValueModel().findOne({ organizationId }).lean<ValueRow>();
    if (fin?.years?.length) {
      const from = fin.source === "xero" ? "Xero" : fin.source === "quickbooks" ? "QuickBooks" : null;
      ev.push({
        key: "financials",
        id: "growth:financials",
        label: from ? `Revenue and EBITDA by year · from ${from}` : "Revenue and EBITDA by year",
        module: "Growth › Business value",
        verified: !!from,
      });
    }
    if (deps.liveEvidence) {
      try {
        const live = await deps.liveEvidence.load(organizationId, ctx.canRead(identity));
        if (live.training && live.training.total)
          ev.push({ key: "training", id: "module:training", label: `Training matrix · ${live.training.ok} of ${live.training.total} in date`, module: "Training (Org Matrix)", verified: true });
        const loler = live.inspections?.LOLER;
        if (loler && loler.total)
          ev.push({ key: "loler", id: "module:loler", label: `LOLER register · ${loler.ok} of ${loler.total} in date`, module: "Inventory", verified: true, open: loler.total - loler.ok || undefined });
        if (live.incidents)
          ev.push({ key: "incidents", id: "module:incidents", label: `Incident log · ${live.incidents.length} in the last year`, module: "Incidents", verified: true });
      } catch (err) {
        deps.logger?.warn({ err }, "Growth value: live evidence unavailable");
      }
    }
    return ev;
  }

  async function valueInputs(identity: NonNullable<MaybeIdentity>, organizationId: string) {
    const [row, contracts] = await Promise.all([ValueModel().findOne({ organizationId }).lean<ValueRow>(), listContracts(organizationId)]);
    const financials: Financials = {
      years: row?.years ?? [],
      customers: row?.customers ?? [],
      multiple: row?.multiple ?? null,
      contracts: toValueContracts(contracts),
    };
    const evidence = await valueEvidence(identity, organizationId, contracts);
    const score = await scoreOf(organizationId);
    return { financials, evidence, score, applies: row?.applies ?? [], row };
  }

  async function valueOverview(identity: MaybeIdentity) {
    const { identity: id, organizationId } = await require(identity, "read");
    const inp = await valueInputs(id, organizationId);
    const input = { financials: inp.financials, evidence: inp.evidence, score: inp.score, now: now(), applies: inp.applies };
    const a = assess(input);
    return {
      assessment: a,
      levers: levers(input).map((l) => ({ ...l, fix: fixFor(l.key) })),
      score: inp.score,
      source: inp.row?.source ?? "manual",
      yearEndMonth: inp.row?.yearEndMonth ?? 3,
      financials: { years: inp.financials.years, customers: inp.financials.customers, multiple: inp.financials.multiple, applies: inp.applies },
      optionalKeys: OPTIONAL_KEYS,
      areas: AREAS.map((x) => ({ key: x.key, label: x.label })),
      deal: DEAL,
      model: MODEL,
      disclaimer: DISCLAIMER,
      hasFigures: inp.financials.years.length > 0,
    };
  }

  async function updateFinancials(
    identity: MaybeIdentity,
    body: Pick<ValueRow, "years" | "customers" | "multiple" | "applies"> & { yearEndMonth?: number }
  ) {
    const { identity: id, organizationId } = await require(identity, "manage");
    const current = await ValueModel().findOne({ organizationId }).lean<ValueRow>();
    // Figures count as verified only while they match what the accounts software gave.
    const imp = current?.lastImport;
    const same =
      !!imp &&
      imp.years.length === body.years.length &&
      imp.years.every((y) => body.years.some((b) => b.year === y.year && b.revenue === y.revenue && (b.ebitda ?? null) === (y.ebitda ?? null)));
    await ValueModel().updateOne(
      { organizationId },
      {
        $set: {
          ...body,
          yearEndMonth: body.yearEndMonth ?? current?.yearEndMonth ?? 3,
          source: same ? imp!.provider : "manual",
          updatedBy: actorName(id),
        },
      },
      { upsert: true }
    );
    return valueOverview(identity);
  }

  /** Where each "Fix" goes: upload the document, update the figures, or the module that holds it. */
  function fixFor(key: string): { kind: "upload"; type: string } | { kind: "figures" } | { kind: "link"; href: string; label: string } {
    if (key === "financials") return { kind: "figures" };
    const links: Record<string, [string, string]> = {
      contracts: ["/growth/won", "Won work"],
      training: ["/training", "Training"],
      incidents: ["/incidents", "Incidents"],
      risks: ["/risks", "Risks"],
    };
    if (links[key]) return { kind: "link", href: links[key][0], label: links[key][1] };
    if (TYPE[key]) return { kind: "upload", type: key };
    if (key === "cyberEssentialsPlus" || key === "iso27001") return { kind: "upload", type: key };
    return { kind: "link", href: "/growth/trust", label: "Trust Centre" };
  }

  async function createShare(identity: MaybeIdentity, body: { recipient: string; financials: boolean; range: boolean; days: number }) {
    const { identity: id, organizationId } = await require(identity, "manage");
    const token = randomBytes(24).toString("base64url");
    const row = {
      organizationId,
      id: newId(),
      tokenHash: hashToken(token),
      recipient: body.recipient.trim(),
      financials: body.financials,
      range: body.range,
      expiresAt: new Date(+now() + body.days * DAY),
      revokedAt: null,
      createdBy: actorName(id),
      views: 0,
      lastViewedAt: null,
    };
    await ValueShareModel().create(row);
    const { tokenHash: _h, ...rest } = row;
    void _h;
    return { ...rest, path: `/share/value/${token}` };
  }

  async function listShares(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const rows = await ValueShareModel().find({ organizationId }).sort({ createdAt: -1 }).limit(50).lean();
    return rows.map((r) => {
      const { tokenHash: _h, ...rest } = clean(r)!;
      void _h;
      return { ...rest, active: !rest.revokedAt && rest.expiresAt > now() };
    });
  }

  async function revokeShare(identity: MaybeIdentity, shareId: string) {
    const { organizationId } = await require(identity, "manage");
    const r = await ValueShareModel().updateOne({ organizationId, id: shareId, revokedAt: null }, { $set: { revokedAt: now() } });
    if (!r.matchedCount) throw new NotFoundError("Link not found");
    return { revoked: true };
  }

  /* -------------------------------------------------- Records and proof links */

  /** Every record a bid answer or the data room can cite, for one organisation. */
  async function records(organizationId: string): Promise<EvidenceRecord[]> {
    const [docs, lib] = await Promise.all([
      TrustDocumentModel().find({ organizationId }).lean<TrustDocumentRow[]>(),
      deps.tender.library(organizationId).catch(() => ({ certificates: [], policies: [], answers: [] })),
    ]);
    return [...docs.map((d) => trustRecord(clean(d) as TrustDocumentRow)), ...libraryRecords(lib)];
  }

  const proofPath = (orgId: string, tenderId: string | null) =>
    ctx.proofsOn
      ? ({ recordId, rev }: { recordId: string; rev: string }) =>
          `/share/proof/${proofPayload({ orgId, recordId, rev, tenderId }, ctx.sign)}`
      : null;

  /* ------------------------------------------------------------- Public pages */

  async function logView(organizationId: string, kind: "trust" | "proof" | "investor", ref: string | null, target: string | null) {
    await TrustViewModel()
      .create({ organizationId, kind, ref: ref ? ref.slice(0, 80) : null, target, at: now() })
      .catch(() => undefined);
  }

  async function trustPage(settings: TrustSettingsRow) {
    const [docs, name, score] = await Promise.all([
      listDocs(settings.organizationId),
      deps.orgName(settings.organizationId),
      settings.showRating === false ? null : scoreOf(settings.organizationId),
    ]);
    return publicView({ name, slug: settings.slug, rating: score?.value ?? null }, docs.map(toTrustDoc), settings, now());
  }

  async function publicTrust(slug: string, ref: string | null) {
    const settings = clean(await TrustSettingsModel().findOne({ slug, enabled: true }).lean<TrustSettingsRow>()) as TrustSettingsRow | null;
    if (!settings) throw new NotFoundError("This trust page is not available");
    await logView(settings.organizationId, "trust", ref, slug);
    return trustPage(settings);
  }

  /** The owner's preview: what buyers see, without counting as a view. */
  async function previewTrust(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const settings = clean(await TrustSettingsModel().findOne({ organizationId }).lean<TrustSettingsRow>()) as TrustSettingsRow | null;
    if (!settings?.slug) throw new NotFoundError("Choose a page address first");
    return trustPage(settings);
  }

  async function requestCopies(slug: string, body: { name: string; email: string; company: string; types: string[]; message: string }) {
    const settings = clean(await TrustSettingsModel().findOne({ slug, enabled: true }).lean<TrustSettingsRow>()) as TrustSettingsRow | null;
    if (!settings || settings.requestAccess === false) throw new NotFoundError("Requests are not open on this page");
    const open = await TrustRequestModel().countDocuments({ organizationId: settings.organizationId, email: body.email, status: "open" });
    if (open >= 5) throw new ConflictError("You already have requests waiting for this supplier");
    const types = body.types.filter((t) => TYPE[t]);
    if (!types.length) throw new ValidationAppError("Choose at least one document");
    const id = newId();
    await TrustRequestModel().create({ organizationId: settings.organizationId, id, ...body, types, status: "open" });
    const taskId = await alerts.copyRequested(settings.organizationId, { id, ...body, types }).catch(() => null);
    if (taskId) await TrustRequestModel().updateOne({ organizationId: settings.organizationId, id }, { $set: { taskId } });
    return { received: true };
  }

  async function publicProofView(token: string) {
    if (!ctx.proofsOn) throw new NotFoundError("Proof links are not available");
    const p = readProof(token, ctx.sign, ctx.safeEqual);
    if (!p) throw new NotFoundError("This proof link is not valid");
    const recs = await records(p.orgId);
    const rec = recs.find((r) => r.id === p.recordId);
    const name = await deps.orgName(p.orgId);
    await logView(p.orgId, "proof", p.tenderId, p.recordId);
    let dates = {};
    if (p.tenderId) {
      const review = await BidReviewModel().findOne({ organizationId: p.orgId, tenderId: p.tenderId }).lean();
      dates = { deadline: review?.deadline ?? undefined };
    }
    return { supplier: name, proof: publicProof(rec, p.rev, { ...dates, now: now() }) };
  }

  async function publicValue(token: string) {
    const share = await ValueShareModel().findOne({ tokenHash: hashToken(token) }).lean();
    if (!share || share.revokedAt || share.expiresAt < now()) throw new NotFoundError("This link has expired or been withdrawn");
    const organizationId = share.organizationId;
    // The owner's view without a signed-in user: module evidence needs a reader, so it is left out.
    const [row, contracts, score] = await Promise.all([
      ValueModel().findOne({ organizationId }).lean<ValueRow>(),
      listContracts(organizationId),
      scoreOf(organizationId),
    ]);
    const docs = await listDocs(organizationId);
    const evidence: ValueEvidence[] = docs.map((d) => {
      const r = trustRecord(d);
      return { key: d.type, id: r.id, label: r.label, module: "Trust Centre", validTo: r.validTo, reviewDate: r.reviewDate, verified: true };
    });
    if (contracts.length) evidence.push({ key: "contracts", id: "growth:contracts", label: "Contract register", module: "Growth", verified: true });
    if (row?.years?.length)
      evidence.push({ key: "financials", id: "growth:financials", label: "Revenue and EBITDA by year", module: "Growth", verified: row.source === "xero" || row.source === "quickbooks" });
    const a = assess({
      financials: { years: row?.years ?? [], customers: row?.customers ?? [], multiple: row?.multiple ?? null, contracts: toValueContracts(contracts) },
      evidence,
      score,
      now: now(),
      applies: row?.applies ?? [],
    });
    const name = await deps.orgName(organizationId);
    await ValueShareModel().updateOne({ tokenHash: share.tokenHash }, { $inc: { views: 1 }, $set: { lastViewedAt: now() } });
    await logView(organizationId, "investor", share.recipient, share.id);
    return {
      ...investorView(a, { org: { name, score }, share: { financials: share.financials, range: share.range }, proofUrl: proofPath(organizationId, null), now: now() }),
      recipient: share.recipient,
      expiresAt: share.expiresAt,
    };
  }

  /* ------------------------------------------------------------ Sidebar data */

  async function navSummary(identity: MaybeIdentity) {
    const { identity: id, organizationId } = await require(identity, "read");
    const at = now();
    const [docs, contracts, bids] = await Promise.all([
      listDocs(organizationId),
      listContracts(organizationId),
      deps.tender.list(id).catch(() => []),
    ]);
    const r = readiness(docs.map(toTrustDoc), at);
    const s = wonSummary(contracts, { now: at });
    const openTenders = bids.filter((b) => b.kind === "tender" && !b.outcome && b.status !== "submitted");
    const waiting = bids.filter((b) => b.kind === "questionnaire" && b.status !== "submitted");
    const nextDue = openTenders.filter((b) => b.due).sort((a, b) => String(a.due).localeCompare(String(b.due)))[0];
    // Sidebar windows: due today or late is late; within 7 days is soon.
    const today = isoDay(at);
    const weekOut = isoDay(new Date(+at + 7 * 86_400_000));
    const due = (list: Array<{ due?: string | null }>) => {
      const day = (b: { due?: string | null }) => (b.due ? String(b.due).slice(0, 10) : null);
      return {
        dueNow: list.filter((b) => day(b) !== null && day(b)! <= today).length,
        dueSoon: list.filter((b) => day(b) !== null && day(b)! > today && day(b)! <= weekOut).length,
      };
    };
    const LATE = new Set(["expired", "review-due"]);
    const SOON = new Set(["expiring", "review-soon"]);
    const in90 = s.renewals.filter((c) => c.daysLeft <= 90).length;
    return {
      won: { totalValue: s.thisYear.totalValue, count: s.thisYear.count, renewingSoon: in90 },
      tenders: {
        open: openTenders.length,
        ...due(openTenders),
        next: nextDue ? { buyer: nextDue.buyer, due: nextDue.due } : null,
      },
      questionnaires: { waiting: waiting.length, ...due(waiting) },
      trust: {
        score: r.score,
        attention: r.attention.length,
        late: r.attention.filter((a) => LATE.has(a.status)).length,
        soon: r.attention.filter((a) => SOON.has(a.status)).length,
        missingCore: r.missing.filter((m) => m.pack === "core").length,
      },
    };
  }

  return {
    trustOverview,
    uploadUrl,
    createDocument,
    updateDocument,
    archiveDocument,
    documentUrl,
    updateSettings,
    trustActivity,
    decideRequest,
    wonOverview,
    createContract,
    contractFromTender,
    updateContract,
    archiveContract,
    suggest: (text: string) => suggestRequirements(text),
    valueOverview,
    updateFinancials,
    createShare,
    listShares,
    revokeShare,
    records,
    proofPath,
    publicTrust,
    previewTrust,
    requestCopies,
    publicProofView,
    publicValue,
    navSummary,
  };
}

export type GrowthEngineService = ReturnType<typeof createGrowthEngineService>;
