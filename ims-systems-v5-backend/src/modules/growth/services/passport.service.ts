/**
 * Compliance Passport: the owner's settings, private links and who has looked,
 * plus the public, shared and verification pages. The passport itself is
 * rebuilt from the records on every request (engine/passport.ts).
 */
import { createHash, randomBytes } from "node:crypto";
import { AppError, ConflictError, NotFoundError, ValidationAppError } from "../../../shared";
import { HOW, type WonContract } from "../engine/contracts";
import {
  AUDIENCES,
  ENTRY_TYPES,
  SECTIONS,
  badgeSvg,
  buildPassport,
  cleanSettings,
  passportNumber,
  readReport,
  settingsFrom,
  signReport,
  slugify,
  verifyReport,
  viewFor,
  type Audience,
  type EntryEvent,
  type PassportLevel,
  type PassportSettings,
  type SettingsInput,
} from "../engine/passport";
import { TYPE } from "../engine/trust-documents";
import {
  ContractModel,
  PassportRequestModel,
  PassportSettingsModel,
  PassportShareModel,
  PassportViewModel,
  TrustDocumentModel,
  TrustSettingsModel,
  clean,
  newId,
  type ContractRow,
  type PassportRequestRow,
  type PassportSettingsRow,
  type PassportShareRow,
  type TrustDocumentRow,
  type TrustSettingsRow,
} from "../repositories/engine.models";
import { actorName, toTrustDoc, type EngineContext, type MaybeIdentity } from "./engine-context";
import type { GrowthAlerts } from "./growth-alerts";

const DAY = 864e5;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
/** How far back entries reach. */
const ENTRY_WINDOW_DAYS = 730;

const gone = () =>
  new AppError({ message: "This passport link has expired or been withdrawn.", statusCode: 410, code: "LINK_GONE" });

export type ShareInput = { audience: Audience; name: string; days: number };
export type AccessRequestInput = { name: string; email: string; company: string; audience: Audience; message: string };

export function createPassportService(ctx: EngineContext, alerts: GrowthAlerts) {
  const { deps, now, require } = ctx;

  /* ------------------------------------------------------------------ build */

  async function loadSettings(organizationId: string): Promise<PassportSettings> {
    const row = clean(await PassportSettingsModel().findOne({ organizationId }).lean<PassportSettingsRow>()) as PassportSettingsRow | null;
    return settingsFrom(row as Partial<PassportSettings> | null);
  }

  async function orgOf(organizationId: string) {
    if (deps.passport) return deps.passport.org(organizationId);
    return { name: await deps.orgName(organizationId), companyNumber: null, sector: null };
  }

  async function ratingOf(organizationId: string) {
    if (deps.passport) return deps.passport.rating(organizationId).catch(() => null);
    const s = deps.score ? await deps.score(organizationId).catch(() => null) : null;
    return s ? { value: s.value, band: s.band, label: null, tier: s.tier } : null;
  }

  /** Contracts won and certificates added, from Growth's own records. */
  function ownEvents(contracts: WonContract[], docs: TrustDocumentRow[], since: Date): EntryEvent[] {
    const out: EntryEvent[] = [];
    for (const c of contracts) {
      if (!c.wonOn || new Date(c.wonOn) < since) continue;
      const linked = (c.requires ?? []).map((k) => TYPE[k]?.label.replace(/ certificate$/i, "")).filter(Boolean).slice(0, 3);
      // The buyer and the contract title stay private: the stamp says how it was won.
      out.push({
        type: "contractWon",
        at: c.wonOn,
        head: "CONTRACT WON",
        title: HOW[c.how] ?? "Contract",
        note: linked.length ? `Backed by ${linked.join(" · ")}` : null,
        sourceId: c.id,
      });
    }
    for (const d of docs) {
      const t = TYPE[d.type];
      if (t?.group !== "certification" || !d.uploadedAt || new Date(d.uploadedAt) < since) continue;
      out.push({
        type: "certificateAdded",
        at: d.uploadedAt,
        head: "CERTIFICATE ADDED",
        title: t.label.replace(/ certificate$/i, ""),
        note: d.issuer ? `Issued by ${d.issuer}` : null,
        sourceId: d.id,
      });
    }
    return out;
  }

  async function build(organizationId: string, settings: PassportSettings) {
    const at = now();
    const since = new Date(+at - ENTRY_WINDOW_DAYS * DAY);
    const [org, rating, compliance, docs, trust, contracts, events] = await Promise.all([
      orgOf(organizationId),
      ratingOf(organizationId),
      deps.passport ? deps.passport.compliance(organizationId).catch(() => []) : Promise.resolve([]),
      TrustDocumentModel().find({ organizationId }).lean<TrustDocumentRow[]>(),
      TrustSettingsModel().findOne({ organizationId }).lean<TrustSettingsRow>(),
      ContractModel().find({ organizationId, archived: { $ne: true } }).lean<ContractRow[]>(),
      deps.passport ? deps.passport.events(organizationId, since).catch(() => []) : Promise.resolve([]),
    ]);
    const docRows = docs.map((d) => clean(d) as TrustDocumentRow);
    // A document hidden from the trust page stays off the passport too.
    const share = (trust?.share ?? {}) as Record<string, boolean>;
    const passport = buildPassport({
      org: { id: organizationId, ...org },
      rating,
      compliance,
      docs: docRows.map((d) => ({ ...toTrustDoc(d), share: share[d.type] ?? TYPE[d.type]?.share ?? true })),
      events: [...events, ...ownEvents(contracts.map((c) => clean(c) as WonContract), docRows, since)],
      settings,
      now: at,
    });
    return passport;
  }

  /** Keeps the passport number findable, for verifying printed copies. */
  async function remember(organizationId: string) {
    await PassportSettingsModel()
      .updateOne({ organizationId }, { $set: { passportNo: passportNumber(organizationId) }, $setOnInsert: { organizationId } }, { upsert: true })
      .catch(() => undefined);
  }

  const publicUrl = (slug: string | null) => (slug ? ctx.appLink(`/passport/${slug}`) : null);
  const shareUrl = (token: string) => ctx.appLink(`/passport/s/${token}`);
  const verifyUrl = (token: string) => ctx.appLink(`/passport/verify/${token}`);

  async function defaultSlug(organizationId: string) {
    const trust = await TrustSettingsModel().findOne({ organizationId }, { slug: 1 }).lean<TrustSettingsRow>();
    if (trust?.slug) return trust.slug;
    return slugify(await deps.orgName(organizationId));
  }

  async function logView(organizationId: string, kind: "public" | "shared" | "verify", ip: string | null, who?: { audience?: string | null; name?: string | null; shareId?: string | null }) {
    const ipHash = ip ? createHash("sha256").update(ctx.derive("passport-ip")).update(ip).digest("hex").slice(0, 24) : null;
    await PassportViewModel()
      .create({ organizationId, kind, audience: who?.audience ?? null, name: who?.name?.slice(0, 80) ?? null, shareId: who?.shareId ?? null, ipHash, at: now() })
      .catch(() => undefined);
  }

  /* ------------------------------------------------------------------ owner */

  function shareOut(s: PassportShareRow) {
    let url: string | null = null;
    try {
      url = shareUrl(ctx.unseal(s.tokenSealed));
    } catch {
      url = null;
    }
    const at = now();
    const state = s.revokedAt ? "withdrawn" : new Date(s.expiresAt) < at ? "expired" : "active";
    return {
      id: s.id,
      name: s.name,
      audience: s.audience,
      audienceLabel: AUDIENCES[s.audience as Audience] ?? s.audience,
      expiresAt: s.expiresAt,
      views: s.views,
      createdBy: s.createdBy,
      createdAt: (s as PassportShareRow & { createdAt?: Date }).createdAt ?? null,
      state,
      url: state === "active" ? url : null,
    };
  }

  async function lookers(organizationId: string) {
    const since = new Date(+now() - 90 * DAY);
    const views = await PassportViewModel().find({ organizationId, at: { $gte: since } }).sort({ at: -1 }).limit(1000).lean();
    const counts = { public: 0, shared: 0, verify: 0 };
    const visitors = new Set<string>();
    const named = new Map<string, { name: string; audience: string | null; kind: string; views: number; last: Date }>();
    for (const v of views) {
      if (v.kind in counts) counts[v.kind as keyof typeof counts]++;
      if (v.ipHash) visitors.add(v.ipHash);
      const key = v.shareId ? `share:${v.shareId}` : `${v.kind}`;
      const name = v.name ?? (v.kind === "verify" ? "Saved copy checked" : "Public visitors");
      const x = named.get(key) ?? { name, audience: v.audience, kind: v.kind, views: 0, last: v.at };
      x.views++;
      if (v.at > x.last) x.last = v.at;
      named.set(key, x);
    }
    // Views per week, oldest first, for the sparkline.
    const weeks = Array.from({ length: 13 }, () => 0);
    for (const v of views) {
      const w = Math.floor((+now() - +new Date(v.at)) / (7 * DAY));
      if (w >= 0 && w < 13) weeks[12 - w]!++;
    }
    return {
      total: views.length,
      visitors: visitors.size,
      counts,
      weeks,
      who: [...named.values()].sort((a, b) => +b.last - +a.last).slice(0, 20),
    };
  }

  async function ownerPassport(identity: MaybeIdentity) {
    const { organizationId } = await require(identity, "read");
    const settings = await loadSettings(organizationId);
    if (!settings.slug) settings.slug = await defaultSlug(organizationId);
    const passport = await build(organizationId, settings);
    await remember(organizationId);
    const [shares, requests, activity] = await Promise.all([
      PassportShareModel().find({ organizationId }).sort({ createdAt: -1 }).limit(100).lean<PassportShareRow[]>(),
      PassportRequestModel().find({ organizationId }).sort({ createdAt: -1 }).limit(50).lean<PassportRequestRow[]>(),
      lookers(organizationId),
    ]);
    return {
      settings,
      sections: SECTIONS,
      entryTypes: ENTRY_TYPES,
      audiences: AUDIENCES,
      linksOn: ctx.proofsOn,
      url: settings.enabled ? publicUrl(settings.slug) : null,
      badgeUrl: settings.enabled && settings.slug ? ctx.appLink(`/api/v1/public/growth/passport/${settings.slug}/badge.svg`) : null,
      views: {
        owner: viewFor(passport, "owner", settings),
        shared: viewFor(passport, "shared", settings),
        public: viewFor(passport, "public", settings),
      },
      shares: shares.map((s) => shareOut(clean(s) as PassportShareRow)),
      requests: requests.map((r) => clean(r)),
      activity,
    };
  }

  async function updateSettings(identity: MaybeIdentity, input: SettingsInput) {
    const { organizationId } = await require(identity, "manage");
    const prev = await loadSettings(organizationId);
    if (!prev.slug && input.slug === undefined) prev.slug = await defaultSlug(organizationId);
    const { settings, errors } = cleanSettings(input, prev);
    if (!settings) throw new ValidationAppError("Check the passport settings", errors);
    if (settings.slug) {
      const taken = await PassportSettingsModel().exists({ slug: settings.slug, organizationId: { $ne: organizationId } });
      if (taken) throw new ConflictError("That passport address is taken. Try another.");
    }
    await PassportSettingsModel().updateOne(
      { organizationId },
      { $set: { ...settings, passportNo: passportNumber(organizationId) }, $setOnInsert: { organizationId } },
      { upsert: true }
    );
    return ownerPassport(identity);
  }

  async function issueShare(organizationId: string, by: string, input: ShareInput, requestId: string | null = null) {
    if (!ctx.proofsOn) throw new ValidationAppError("Private links need PROOF_LINK_SECRET on the server");
    const token = randomBytes(24).toString("base64url");
    const row: PassportShareRow = {
      id: newId(),
      organizationId,
      tokenHash: hashToken(token),
      tokenSealed: ctx.seal(token),
      name: input.name.trim().slice(0, 80),
      audience: input.audience,
      expiresAt: new Date(+now() + input.days * DAY),
      views: 0,
      revokedAt: null,
      createdBy: by,
      requestId,
    };
    await PassportShareModel().create(row);
    return { share: shareOut(row), url: shareUrl(token) };
  }

  async function createShare(identity: MaybeIdentity, input: ShareInput) {
    const { identity: who, organizationId } = await require(identity, "manage");
    return issueShare(organizationId, actorName(who), input);
  }

  async function revokeShare(identity: MaybeIdentity, shareId: string) {
    const { organizationId } = await require(identity, "manage");
    const r = await PassportShareModel().updateOne({ organizationId, id: shareId, revokedAt: null }, { $set: { revokedAt: now() } });
    if (!r.matchedCount) throw new NotFoundError("Link not found or already withdrawn");
    return { withdrawn: true };
  }

  /** A signed copy for printing: the chosen view plus a code that proves it. */
  async function report(identity: MaybeIdentity, level: Exclude<PassportLevel, "owner">) {
    const { organizationId } = await require(identity, "read");
    if (!ctx.proofsOn) throw new ValidationAppError("Signed copies need PROOF_LINK_SECRET on the server");
    const settings = await loadSettings(organizationId);
    if (!settings.slug) settings.slug = await defaultSlug(organizationId);
    const passport = await build(organizationId, settings);
    await remember(organizationId);
    const token = signReport(passport, ctx.derive("passport"));
    return { token, verifyUrl: verifyUrl(token), view: viewFor(passport, level, settings) };
  }

  async function decideRequest(identity: MaybeIdentity, requestId: string, decision: "sent" | "declined", days = 30) {
    const { identity: who, organizationId } = await require(identity, "manage");
    const r = clean(await PassportRequestModel().findOne({ organizationId, id: requestId, status: "open" }).lean<PassportRequestRow>()) as PassportRequestRow | null;
    if (!r) throw new NotFoundError("Request not found or already answered");
    let link: { url: string; emailed: boolean } | null = null;
    let shareId: string | null = null;
    if (decision === "sent") {
      const issued = await issueShare(organizationId, actorName(who), { audience: (r.audience as Audience) in AUDIENCES ? (r.audience as Audience) : "buyer", name: r.company || r.name, days }, r.id);
      shareId = issued.share.id;
      const emailed = await alerts.sendPassportLink(organizationId, {
        to: r.email,
        name: r.name,
        orgName: (await orgOf(organizationId)).name,
        url: issued.url,
        expiresAt: issued.share.expiresAt,
      });
      link = { url: issued.url, emailed };
    }
    await PassportRequestModel().updateOne(
      { organizationId, id: requestId },
      { $set: { status: decision, shareId, decidedBy: actorName(who), decidedAt: now() } }
    );
    await alerts.passportDecided(organizationId, requestId).catch(() => undefined);
    return { status: decision, link };
  }

  /* ----------------------------------------------------------------- public */

  async function enabledBySlug(slug: string) {
    const row = clean(await PassportSettingsModel().findOne({ slug, enabled: true }).lean<PassportSettingsRow>()) as PassportSettingsRow | null;
    if (!row) throw new NotFoundError("This passport is not available");
    return { organizationId: row.organizationId, settings: settingsFrom(row as Partial<PassportSettings>) };
  }

  async function publicPassport(slug: string, ip: string | null) {
    const { organizationId, settings } = await enabledBySlug(slug);
    const view = viewFor(await build(organizationId, settings), "public", settings);
    await logView(organizationId, "public", ip);
    return { view, url: publicUrl(settings.slug), requestAccess: view.sharedOnly.length > 0 };
  }

  async function sharedPassport(token: string, ip: string | null) {
    const share = clean(await PassportShareModel().findOne({ tokenHash: hashToken(token) }).lean<PassportShareRow>()) as PassportShareRow | null;
    if (!share) throw new NotFoundError("This passport link is not valid");
    if (share.revokedAt || new Date(share.expiresAt) < now()) throw gone();
    const settings = await loadSettings(share.organizationId);
    const view = viewFor(await build(share.organizationId, settings), "shared", settings);
    await PassportShareModel().updateOne({ id: share.id }, { $inc: { views: 1 } });
    await logView(share.organizationId, "shared", ip, { audience: share.audience, name: share.name, shareId: share.id });
    return {
      view,
      url: settings.enabled ? publicUrl(settings.slug) : null,
      share: { name: share.name, audience: AUDIENCES[share.audience as Audience] ?? share.audience, expiresAt: share.expiresAt },
    };
  }

  async function verify(token: string, ip: string | null) {
    if (!ctx.proofsOn) throw new NotFoundError("Verification is not available on this server");
    const r = readReport(token, ctx.derive("passport"));
    if (!r) return verifyReport(null, null, null);
    const row = clean(await PassportSettingsModel().findOne({ passportNo: r.no }).lean<PassportSettingsRow>()) as PassportSettingsRow | null;
    if (!row) return verifyReport(r, null, null);
    const settings = settingsFrom(row as Partial<PassportSettings>);
    const live = await build(row.organizationId, settings);
    await logView(row.organizationId, "verify", ip);
    return verifyReport(r, live, settings.enabled ? settings.slug : null);
  }

  async function badge(slug: string, theme: "dark" | "light") {
    const { organizationId, settings } = await enabledBySlug(slug);
    return badgeSvg(viewFor(await build(organizationId, settings), "public", settings), theme);
  }

  async function requestAccess(slug: string, body: AccessRequestInput) {
    const { organizationId } = await enabledBySlug(slug);
    const open = await PassportRequestModel().countDocuments({ organizationId, email: body.email, status: "open" });
    if (open >= 3) throw new ConflictError("You already have a request waiting for this organisation");
    const id = newId();
    await PassportRequestModel().create({ id, organizationId, ...body, status: "open", shareId: null, decidedBy: null, decidedAt: null });
    await alerts.passportRequested(organizationId, { id, name: body.name, company: body.company, email: body.email, audience: AUDIENCES[body.audience] }).catch(() => undefined);
    return { received: true };
  }

  return {
    ownerPassport,
    updateSettings,
    createShare,
    revokeShare,
    report,
    decideRequest,
    publicPassport,
    sharedPassport,
    verify,
    badge,
    requestAccess,
  };
}

export type PassportService = ReturnType<typeof createPassportService>;
