/**
 * Shared plumbing for the Growth Engine services: permission checks, and the
 * evidence records that bids, proof links and Business value rely on.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Authorizer, SecurityIdentity } from "../../../security";
import { ForbiddenError, UnauthorizedError } from "../../../shared";
import type { TenderQuestionnaire } from "../../tender/types";
import type { EvidenceRecord } from "../engine/citations";
import type { EntryEvent } from "../engine/passport";
import type { ComplianceScore } from "../engine/value";
import { TYPE, type TrustDocument } from "../engine/trust-documents";
import type { FileMeta, TrustDocumentRow } from "../repositories/engine.models";
import { GROWTH_RESOURCE } from "../types";

export type MaybeIdentity = SecurityIdentity | null | undefined;

export type GrowthFilesPort = {
  createSignedUpload(input: {
    organizationId: string;
    fileName: string;
    contentType?: string;
    fileSize?: number;
  }): Promise<{ url: string; storageInfo: { Name: string; Key?: string; key?: string; Bucket: string; Size?: number } }>;
  createViewUrl(meta: FileMeta): Promise<string>;
};

/** Read-only view of the Tender library, used as citable evidence. */
export type GrowthLibrary = {
  certificates: Array<{ id: string; name: string; kind?: string; body?: string; number?: string; standard?: string; scope?: string; expires?: string; coverAmount?: number | null; coverType?: string }>;
  policies: Array<{ id: string; name: string; version?: string; nextReview?: string; summary?: string }>;
  answers: Array<{ id: string; question: string; answer: string; reviewBy?: string }>;
};

/** Tender Autopilot, always called with the user's own identity. */
export type GrowthEngineTenderPort = {
  list(identity: SecurityIdentity): Promise<TenderQuestionnaire[]>;
  get(identity: SecurityIdentity, id: string): Promise<TenderQuestionnaire>;
  setAnswer(identity: SecurityIdentity, id: string, questionId: string, answer: string, baseAnswer: string): Promise<void>;
  approve(identity: SecurityIdentity, id: string, questionIds: string[]): Promise<void>;
  library(organizationId: string): Promise<GrowthLibrary>;
  /** Organisations with bids or questionnaires (for the daily checks). */
  organisations(): Promise<string[]>;
  /** A tender pack received by email becomes a bid (parsed like an upload). */
  importPack(
    identity: SecurityIdentity,
    input: {
      fileName: string | null;
      base64: string | null;
      text: string | null;
      meta: { buyer: string; title: string; buyerContact?: string; source: string };
    }
  ): Promise<{ id: string; questions: number }>;
};

export type GrowthMember = { userId: string; name: string; email: string; role: string };

/** How Growth tells people about things (in-app, email, tasks). */
export type GrowthAlertsPort = {
  members(organizationId: string): Promise<GrowthMember[]>;
  /** link: in-app path under /growth the notification opens. */
  notify(input: { organizationId: string; userIds: string[]; title: string; body: string; link: string }): Promise<void>;
  /** Null when email is off on this server. Resolves false when nothing was sent. */
  email:
    | ((input: { organizationId: string; to: string[]; subject: string; html: string; text: string }) => Promise<boolean>)
    | null;
  createTask(input: {
    organizationId: string;
    title: string;
    description: string;
    dueDate: Date;
    sourceId: string;
    assignees: string[];
  }): Promise<{ id: string }>;
  completeTask(organizationId: string, taskId: string): Promise<void>;
};

export type AccountingAppConfig = { clientId: string; clientSecret: string };

/** Server settings Growth depends on. Anything empty is reported in Growth setup. */
export type GrowthSetupConfig = {
  /** Public origin of the app (CLIENT_URL), for links in emails and sign-in redirects. */
  appUrl: string;
  /** Domain that receives forwarded tender packs, e.g. bids.example.com. Empty: off. */
  inboundDomain: string;
  xero: (AccountingAppConfig & { scopes: string }) | null;
  quickbooks: (AccountingAppConfig & { environment: "sandbox" | "production" }) | null;
  /** Daily import of public tender notices for Opportunities (GROWTH_FEED_ENABLED). */
  feed?: boolean;
};

/** Live figures from other modules, limited to what the user may read. */
export type GrowthLiveEvidencePort = {
  load(
    organizationId: string,
    canRead: (resource: string) => Promise<boolean>
  ): Promise<{
    asOf: string;
    training: { ok: number; total: number } | null;
    inspections: Record<string, { ok: number; total: number }> | null;
    incidents: Array<{ date: string; type: string | null }> | null;
  }>;
};

/** Records from other modules the Compliance Passport is built from. */
export type GrowthPassportPort = {
  org(organizationId: string): Promise<{ name: string; companyNumber: string | null; sector: string | null }>;
  rating(organizationId: string): Promise<{ value: number; band: string; label: string | null; tier: number | null } | null>;
  /** Audit readiness per ISO standard (live compliance). */
  compliance(organizationId: string): Promise<Array<{ standard: string; auditReady: number }>>;
  /** Audits completed, management reviews held and rating moves since a date. */
  events(organizationId: string, since: Date): Promise<EntryEvent[]>;
};

export type GrowthEngineDeps = {
  authorizer: Authorizer;
  tender: GrowthEngineTenderPort;
  files?: GrowthFilesPort;
  liveEvidence?: GrowthLiveEvidencePort;
  passport?: GrowthPassportPort;
  orgName(organizationId: string): Promise<string>;
  /** Signs buyer proof links. Empty: proof links are off. */
  proofSecret: string;
  alerts?: GrowthAlertsPort;
  /** The organisation's live iMS score (Relyable rating). */
  score?: (organizationId: string) => Promise<ComplianceScore>;
  setup?: GrowthSetupConfig;
  /** HTTP client for accounting APIs (tests replace it). */
  fetch?: typeof fetch;
  now?: () => Date;
  logger?: { warn(o: unknown, m?: string): void };
};

export function createEngineContext(deps: GrowthEngineDeps) {
  const now = deps.now ?? (() => new Date());

  async function require(identity: MaybeIdentity, action: "read" | "update" | "manage") {
    if (!identity?.subjectId) throw new UnauthorizedError();
    const organizationId = identity.organizationId;
    if (!organizationId) throw new ForbiddenError("Organisation context is required");
    const allowed = await deps.authorizer.allow({
      identity,
      action,
      resourceType: GROWTH_RESOURCE,
      organizationId,
    });
    if (!allowed) throw new ForbiddenError("You do not have permission to do this in Growth");
    return { identity, organizationId };
  }

  const canRead = (identity: SecurityIdentity) => async (resource: string) =>
    deps.authorizer
      .allow({ identity, action: "read", resourceType: resource, organizationId: identity.organizationId! })
      .catch(() => false);

  const sign = (body: string) =>
    createHmac("sha256", deps.proofSecret).update(body).digest("base64url").slice(0, 32);
  const safeEqual = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };

  /** A separate key per purpose, derived from the one server secret. */
  const derive = (label: string) => createHmac("sha256", deps.proofSecret).update(`growth:${label}`).digest();

  /** Encrypts stored credentials (accounting tokens). Needs PROOF_LINK_SECRET. */
  const seal = (plain: string) => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", derive("seal"), iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
  };
  const unseal = (sealed: string) => {
    const [iv, tag, body] = sealed.split(".").map((x) => Buffer.from(x, "base64url"));
    const d = createDecipheriv("aes-256-gcm", derive("seal"), iv!);
    d.setAuthTag(tag!);
    return Buffer.concat([d.update(body!), d.final()]).toString("utf8");
  };

  /**
   * Acts for the organisation in background work (daily checks, emailed packs):
   * its first Super Admin, else Head of Service. Null when there is none.
   */
  async function actAs(organizationId: string): Promise<SecurityIdentity | null> {
    const members = (await deps.alerts?.members(organizationId).catch(() => [])) ?? [];
    const m = members.find((x) => x.role === "Super Admin") ?? members.find((x) => x.role === "Head of Service");
    return m ? ({ subjectId: m.userId, organizationId, email: m.email } as SecurityIdentity) : null;
  }

  /** People told about Growth events: Super Admins and Heads of Service, else everyone. */
  async function managers(organizationId: string) {
    const members = (await deps.alerts?.members(organizationId).catch(() => [])) ?? [];
    const leads = members.filter((x) => x.role === "Super Admin" || x.role === "Head of Service");
    return leads.length ? leads : members;
  }

  const appLink = (path: string) => `${(deps.setup?.appUrl || "").replace(/\/+$/, "")}${path}`;

  return {
    deps,
    now,
    require,
    canRead,
    sign,
    safeEqual,
    proofsOn: !!deps.proofSecret,
    derive,
    seal,
    unseal,
    actAs,
    managers,
    appLink,
  };
}

export type EngineContext = ReturnType<typeof createEngineContext>;

export const actorName = (identity: SecurityIdentity) =>
  identity.email?.trim() || identity.subjectId || "Someone";

export const toTrustDoc = (r: TrustDocumentRow): TrustDocument => ({
  id: r.id,
  type: r.type,
  fileId: r.fileMeta?.Key ?? null,
  fileName: r.fileName,
  issuer: r.issuer,
  amount: r.amount,
  scope: r.scope,
  validFrom: r.validFrom,
  validTo: r.validTo,
  reviewedAt: r.reviewedAt,
  uploadedAt: r.uploadedAt,
  verifiedAt: r.verifiedAt,
  verifiedBy: r.verifiedBy,
  archived: r.archived,
});

const addMonths = (iso: string, n: number) => {
  const x = new Date(iso);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x.toISOString().slice(0, 10);
};

/** A Trust Centre document as a citable record (id `trust:<id>`). */
export function trustRecord(d: TrustDocumentRow): EvidenceRecord {
  const t = TYPE[d.type];
  const base = d.reviewedAt || d.uploadedAt;
  return {
    id: `trust:${d.id}`,
    label: t ? t.label + (t.amount && d.amount ? ` · £${+(d.amount / 1e6).toFixed(1)}m cover` : "") : d.type,
    kind: t?.group === "insurance" ? "insurance" : t?.group === "policy" ? "policy" : "certificate",
    source: "trust",
    module: "Trust Centre",
    issuer: d.issuer,
    validTo: d.validTo,
    reviewDate: !d.validTo && t?.review && base ? addMonths(base, t.review) : null,
    verified: !!d.verifiedAt,
    verifiedBy: d.verifiedBy,
    amount: d.amount,
    statement: [d.issuer, d.scope, d.amount].filter(Boolean).join(" "),
    hash: d.uploadedAt,
    archived: d.archived,
    href: `/growth/trust?doc=${d.id}`,
  };
}

/** Tender library items as citable records, keyed `<kind>:<id>` like Tender sources. */
export function libraryRecords(lib: GrowthLibrary): EvidenceRecord[] {
  return [
    ...lib.certificates.map((c) => ({
      id: `certificate:${c.id}`,
      label: c.name,
      kind: c.kind === "insurance" ? "insurance" : "certificate",
      source: "certificates",
      module: "Tender library",
      issuer: c.body || null,
      validTo: c.expires || null,
      amount: c.coverAmount ?? null,
      statement: [c.standard, c.number, c.scope, c.coverType, c.coverAmount].filter(Boolean).join(" "),
      href: "/tender?tab=library",
    })),
    ...lib.policies.map((p) => ({
      id: `policy:${p.id}`,
      label: p.name,
      kind: "policy",
      source: "policies",
      module: "Tender library",
      reviewDate: p.nextReview || null,
      version: p.version || null,
      statement: p.summary || null,
      href: "/tender?tab=library",
    })),
    ...lib.answers.map((a) => ({
      id: `answer:${a.id}`,
      label: `Approved answer: ${a.question}`,
      kind: "answer",
      source: "library",
      module: "Tender library",
      reviewDate: a.reviewBy || null,
      statement: a.answer,
      href: "/tender?tab=library",
    })),
  ];
}
