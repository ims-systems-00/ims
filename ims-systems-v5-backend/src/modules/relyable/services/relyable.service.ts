/**
 * Relyable application service — rating, evidence ledger, sync.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import {
  BANDS,
  DOMAINS,
  MODEL_VERSION,
  TYPES,
  applicability,
  checkDeclaration,
  compute,
  deriveScope,
  contributions,
  evidenceLabel,
  nextRisks,
  raiseCandidates,
  raiseIt,
  raisePlan,
  registerEvidenceFromFacts,
  whatIf,
} from "../lib/relyable-rules";
import { buildForecast, type ForecastItem } from "../lib/forecast";
import { describeRaise } from "../lib/raise-guide";
import type { ScoreResult } from "../lib/relyable-rules";
import type {
  RelyableDocumentMatchPort,
  RelyableEvidenceCollectorPort,
  RelyableGapPort,
  RelyableLapsePort,
  RelyableOrgPort,
} from "../ports";
import type { RelyableEvidenceRepository } from "../repositories/relyable-evidence.repository";
import type { RelyableSettingsRepository } from "../repositories/relyable-settings.repository";
import type { RelyableSnapshotRepository } from "../repositories/relyable-snapshot.repository";
import {
  RELYABLE_RESOURCE,
  type EmitEvidenceInput,
  type RelyableDashboard,
  type RelyableForecast,
  type RelyableHistory,
  type RelyableHistoryPoint,
  type RelyableModuleContribution,
  type RelyableRefreshResult,
  type RelyableScope,
  type RelyableScopeView,
  type RelyableSnapshotAsOf,
  type RelyableSnapshotModule,
  type RelyableSettings,
  type RelyableSnapshot,
  type RelyableSyncResult,
  type UpdateRelyableScopeInput,
  type UpdateRelyableSettingsInput,
} from "../types";

function requireOrgIdentity(identity: SecurityIdentity | null | undefined): {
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

function slimModules(
  modules: RelyableModuleContribution[]
): RelyableSnapshotModule[] {
  return modules.map(({ id, name, points, max, share, gap }) => ({
    id,
    name,
    points,
    max,
    share,
    gap,
  }));
}

/** Stored contributions, or a rebuild from explain rows for older snapshots. */
function modulesOf(
  snapshot: RelyableSnapshot,
  currentScope: RelyableScope
): { modules: RelyableSnapshotModule[]; estimated: boolean } {
  if (snapshot.modules) return { modules: snapshot.modules, estimated: false };
  return {
    modules: slimModules(contributions(snapshot, currentScope).modules),
    estimated: true,
  };
}

function toHistoryPoint(
  snapshot: RelyableSnapshot,
  currentScope: RelyableScope
): RelyableHistoryPoint {
  const { modules, estimated } = modulesOf(snapshot, currentScope);
  const limiting = snapshot.caps.filter((c) => c.limit != null);
  return {
    day: snapshot.computedAt.slice(0, 10),
    score: snapshot.score,
    band: snapshot.band,
    capped: snapshot.score < snapshot.raw,
    capReasons: limiting.map((c) => c.reason),
    modules: modules.map(({ id, name, points, max }) => ({
      id,
      name,
      points,
      max,
    })),
    contributionsEstimated: estimated,
  };
}

const DAY_MS = 86_400_000;

/** JSON with object keys sorted, so stored and fresh values compare equal. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0
          )
        )
      : v
  );
}

/**
 * Everything the rating shows. Two results with the same fingerprint put the
 * same rating, band, caps and domain scores on screen.
 */
function ratingFingerprint(
  r: Pick<
    ScoreResult,
    "score" | "raw" | "band" | "tier" | "verifiedRatio" | "domains" | "caps" | "modelVersion"
  >
): string {
  return stableJson({
    score: r.score,
    raw: r.raw,
    band: r.band,
    tier: r.tier,
    verifiedRatio: r.verifiedRatio,
    domains: r.domains,
    caps: r.caps.map((c) => ({
      limit: c.limit ?? null,
      reason: c.reason,
      items: c.items ?? [],
    })),
    modelVersion: r.modelVersion,
  });
}

/** The band above a score, or null at the top. */
function nextBandAbove(
  score: number
): RelyableDashboard["nextBand"] {
  const above = BANDS.filter(([, min]) => min > score).pop();
  return above ? { band: above[0], name: above[2], min: above[1] } : null;
}
const MAX_HISTORY_DAYS = 366;

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function dayEnd(day: string): Date {
  return new Date(dayStart(day).getTime() + DAY_MS);
}

function assertNotFuture(day: string): void {
  if (day > new Date().toISOString().slice(0, 10)) {
    throw new ValidationAppError("Date cannot be in the future");
  }
}

export type RelyableServiceDeps = {
  settings: RelyableSettingsRepository;
  evidence: RelyableEvidenceRepository;
  snapshots: RelyableSnapshotRepository;
  authorizer: Authorizer;
  collectors?: RelyableEvidenceCollectorPort[];
  lapses?: RelyableLapsePort[];
  org?: RelyableOrgPort;
  /** ALICE / rule matches between library documents and missing evidence. */
  documentMatches?: RelyableDocumentMatchPort;
  /** Names behind partly met aggregates. */
  gaps?: RelyableGapPort[];
};

/** Names shown per raise item before "and N more". */
const GAP_NAMES = 3;

export type RelyableService = ReturnType<typeof createRelyableService>;

export function createRelyableService(deps: RelyableServiceDeps) {
  const collectors = deps.collectors ?? [];

  async function assertAllowed(
    identity: SecurityIdentity,
    action: "read" | "create" | "update" | "manage"
  ) {
    const allowed = await deps.authorizer.allow({
      identity,
      action,
      resourceType: RELYABLE_RESOURCE,
      organizationId: identity.organizationId!,
    });
    if (!allowed) throw new ForbiddenError();
  }

  async function scopeFacts(organizationId: string) {
    try {
      return (await deps.org?.getScopeFacts?.(organizationId)) ?? null;
    } catch {
      return null;
    }
  }

  function sameScope(a: RelyableScope, b: RelyableScope): boolean {
    return (
      a.family === b.family &&
      a.sizeBand === b.sizeBand &&
      JSON.stringify(a.attrs) === JSON.stringify(b.attrs)
    );
  }

  /**
   * D6 · While the admin has not confirmed the scope, keep it in step with
   * the organisation's records. Returns true when the stored scope changed.
   */
  async function refreshDerivedScope(organizationId: string): Promise<boolean> {
    const settings = await deps.settings.getOrCreate(organizationId);
    if (settings.scope.confirmed) return false;
    const facts = await scopeFacts(organizationId);
    if (!facts) return false;
    const { scope } = deriveScope({
      sic: settings.sic,
      employees: settings.employees,
      facts,
    });
    if (sameScope(scope, settings.scope)) return false;
    const updated = await deps.settings.applyDerivedScope(organizationId, scope);
    return updated != null;
  }

  function requiredCounts(scope: RelyableScope) {
    const { items } = applicability(scope);
    let required = 0;
    let expected = 0;
    for (const state of Object.values(items)) {
      if (state === "required") required += 1;
      else if (state === "expected") expected += 1;
    }
    return { required, expected };
  }

  async function computeNow(organizationId: string, now: Date) {
    const { settings, items } = await loadScoring(organizationId, now);
    const result = compute({
      scope: settings.scope,
      items,
      now,
      facts: settings.facts,
    });
    const context = {
      scope: settings.scope,
      modules: slimModules(contributions(result, settings.scope).modules),
    };
    return { settings, items, result, context };
  }

  /** Everything the rating is scored from, with where each item came from. */
  async function loadScoring(organizationId: string, now: Date) {
    const settings = await deps.settings.getOrCreate(organizationId);
    const current = await deps.evidence.current(organizationId);
    const registerItems = registerEvidenceFromFacts(
      settings.facts,
      now.toISOString().slice(0, 10)
    );
    // The settings facts are the truth for register items. A ledger copy from
    // an earlier collect must not outvote them (e.g. a "clear" row from
    // yesterday hiding an enforcement notice recorded today).
    const factTypes = new Set(registerItems.map((r) => r.type));
    const items: ForecastItem[] = [
      ...current
        .filter((e) => !(e.source === "ingest:registers" && factTypes.has(e.type)))
        .map((e) => ({
        type: e.type,
        status: e.status,
        observedAt: e.observedAt,
        validUntil: e.validUntil,
        payload: e.payload,
        level: e.level,
        disputed: e.disputed,
        source: e.source,
      })),
      // Register facts, unless a module supplies the same type.
      ...registerItems
        .filter(
          (r) => !current.some((c) => c.type === r.type && c.source.startsWith("module:"))
        )
        .map((r) => ({ ...r, source: "ingest:registers" })),
    ];
    return { settings, items };
  }

  /** Read every module collector and the register facts onto the ledger. */
  async function collectEvidence(organizationId: string) {
    const collected: EmitEvidenceInput[] = [];
    for (const collector of collectors) {
      const rows = await collector.collect(organizationId);
      collected.push(...rows);
    }

    // Always refresh register-derived facts onto the ledger (idempotent by day)
    const settings = await deps.settings.getOrCreate(organizationId);
    const day = new Date().toISOString().slice(0, 10);
    const registerRows = registerEvidenceFromFacts(settings.facts, day).map(
      (r) =>
        ({
          type: r.type,
          status: r.status,
          observedAt: r.observedAt,
          validUntil: r.validUntil ?? null,
          payload: r.payload ?? {},
          level: r.level,
          source: "ingest:registers",
        }) satisfies EmitEvidenceInput
    );

    const all = [...registerRows, ...collected];
    return deps.evidence.emitMany(organizationId, all);
  }

  async function ensureSnapshot(
    organizationId: string,
    reason: string
  ): Promise<{ settings: RelyableSettings; snapshot: RelyableSnapshot; chainValid: boolean }> {
    await refreshDerivedScope(organizationId);
    const { settings, result, context } = await computeNow(
      organizationId,
      new Date()
    );
    const snapshot = await deps.snapshots.create(
      organizationId,
      result,
      reason,
      context
    );
    const chainValid = await deps.evidence.verifyChain(organizationId);
    return { settings, snapshot, chainValid };
  }

  const inFlight = new Map<string, ReturnType<typeof bringRatingUpToDate>>();

  /**
   * The stored rating, brought up to date, and the live scoring behind it.
   *
   * 1. Module aggregates are re-read when they were last read on an earlier
   *    UTC day: they move with the date (checks fall overdue, training lapses)
   *    even when nobody saves anything.
   * 2. The rating is scored now. A snapshot is written when the latest one
   *    differs in anything shown (score, band, caps, domains, tier) or was
   *    scored by an older model, so the stored rating that the Growth
   *    passport, history and headline read always matches the live one.
   *
   * Concurrent calls for one organisation share a single run.
   */
  function freshRating(
    organizationId: string,
    opts: { reason: string; force?: boolean }
  ) {
    const running = inFlight.get(organizationId);
    if (running && !opts.force) return running;
    const run = bringRatingUpToDate(organizationId, opts).finally(() => {
      if (inFlight.get(organizationId) === run) inFlight.delete(organizationId);
    });
    inFlight.set(organizationId, run);
    return run;
  }

  async function bringRatingUpToDate(
    organizationId: string,
    opts: { reason: string; force?: boolean }
  ) {
    const now = new Date();
    const scopeMoved = await refreshDerivedScope(organizationId);
    const before = await deps.settings.getOrCreate(organizationId);
    if (before.lastSyncedAt?.slice(0, 10) !== now.toISOString().slice(0, 10)) {
      try {
        await collectEvidence(organizationId);
        await deps.settings.markSynced(organizationId, now);
      } catch {
        // Score what the ledger holds; the next load or nightly retries.
      }
    }
    const { settings, items, result, context } = await computeNow(
      organizationId,
      now
    );
    const latest = await deps.snapshots.latest(organizationId);
    const reason = opts.force
      ? opts.reason
      : !latest
        ? opts.reason
        : scopeMoved
          ? "scope-derived"
          : latest.modelVersion !== MODEL_VERSION
            ? "model-upgrade"
            : ratingFingerprint(latest) !== ratingFingerprint(result)
              ? "drift"
              : null;
    const snapshot =
      reason != null
        ? await deps.snapshots.create(organizationId, result, reason, context)
        : latest!;
    return { settings, items, result, snapshot, written: reason != null, now };
  }

  async function buildDashboard(
    organizationId: string,
    opts?: { recompute?: boolean; reason?: string }
  ): Promise<RelyableDashboard> {
    const { settings, items, result: live, snapshot, now } = await freshRating(
      organizationId,
      { reason: opts?.reason ?? "dashboard", force: opts?.recompute }
    );
    const chainValid = await deps.evidence.verifyChain(organizationId);
    // Headline, rows and raise plan all come from this one scoring.
    const scoreItems = items;
    const contrib = contributions(live, settings.scope);
    // "9 of 32" beside an aggregate: one record changes it even when the
    // rating itself moves by less than a point.
    for (const mod of contrib.modules) {
      for (const item of mod.items) {
        const row = items.find(
          (e) =>
            e.type === item.type &&
            !e.disputed &&
            e.payload?.idle !== true &&
            typeof e.payload?.ok === "number" &&
            typeof e.payload?.total === "number" &&
            (e.payload.total as number) > 0
        );
        item.progress = row
          ? { ok: row.payload!.ok as number, total: row.payload!.total as number }
          : null;
      }
    }
    const scoring = {
      scope: settings.scope,
      items,
      facts: settings.facts,
      now,
    };
    const nextBand = nextBandAbove(snapshot.score);
    const plan = nextBand
      ? raisePlan(scoring, raiseCandidates(scoring), nextBand.min)
      : null;
    // Plan steps first, in order; then the biggest single gains.
    const planned = new Set(plan?.steps.map((s) => s.type) ?? []);
    const byGain = raiseIt({ ...scoring, limit: 8 });
    const raise = [
      ...(plan?.steps ?? []).map((step) => ({
        ...(byGain.find((i) => i.type === step.type) ??
          whatIf(scoring, step.type, 2)),
        planGain: step.gain,
      })),
      ...byGain.filter((i) => !planned.has(i.type)),
    ]
      .slice(0, Math.max(5, planned.size))
      .map((item) => describeRaise(item, scoreItems, now));
    const risks = nextRisks({ scope: settings.scope, items: scoreItems });

    const weekAgo = await deps.snapshots.weekAgo(organizationId);
    const weekDelta =
      weekAgo != null ? snapshot.score - weekAgo.score : null;

    const registerTypes = [
      "register.companies-house",
      "register.directors",
      "register.gazette",
      "register.hse",
      "fin.accounts",
      "safety.riddor",
    ];
    let clear = 0;
    for (const t of registerTypes) {
      const item = scoreItems.find((e) => e.type === t);
      const adverse =
        settings.facts.accountsOverdue && t === "fin.accounts"
          ? true
          : settings.facts.insolvency && t === "register.gazette"
            ? true
            : settings.facts.enforcement && t === "register.hse"
              ? true
              : settings.facts.disqualifiedDirector &&
                  t === "register.directors"
                ? true
                : settings.facts.riddorOpen && t === "safety.riddor"
                  ? true
                  : item?.status === "adverse" || item?.status === "fail";
      if (!adverse) clear += 1;
    }

    return {
      rating: snapshot.score,
      band: snapshot.band,
      bandName: snapshot.bandName,
      tier: snapshot.tier,
      verifiedRatio: snapshot.verifiedRatio,
      domains: snapshot.domains,
      caps: snapshot.caps,
      scope: settings.scope,
      listedCertifications: settings.listedCertifications,
      modelVersion: snapshot.modelVersion,
      computedAt: snapshot.computedAt,
      lastSyncedAt: settings.lastSyncedAt,
      weekDelta,
      weekDeltaReason:
        weekDelta != null && weekDelta !== 0
          ? weekDelta > 0
            ? `+${weekDelta} this week`
            : `${weekDelta} this week`
          : null,
      modules: contrib.modules,
      raiseIt: raise,
      nextBand,
      plan: plan?.steps.length
        ? {
            steps: plan.steps.length,
            from: plan.from,
            to: plan.to,
            reaches: plan.reaches,
          }
        : null,
      nextRisks: risks,
      riskIndicators: { clear, total: registerTypes.length },
      chainValid,
    };
  }

  /**
   * What only this caller may see on the raise list: documents ALICE matched
   * to missing evidence, and the people, assets or suppliers behind a gap.
   * Each source is checked against the caller's read access and never fails
   * the dashboard.
   */
  async function personaliseRaise(
    identity: SecurityIdentity,
    organizationId: string,
    dashboard: RelyableDashboard
  ): Promise<RelyableDashboard> {
    const items = dashboard.raiseIt;
    if (!items.length) return dashboard;
    const canRead = (resourceType: string) =>
      deps.authorizer
        .allow({ identity, action: "read", resourceType, organizationId })
        .catch(() => false);

    const out = items.map((item) => ({ ...item }));
    const port = deps.documentMatches;
    if (port && (await canRead(port.resource))) {
      const wanted = out
        .filter((i) => i.state !== "partial")
        .map((i) => i.type);
      const overdue = out.flatMap((i) =>
        i.state === "partial" && i.documentId ? [i.documentId] : []
      );
      const [matches, located] = await Promise.all([
        port.matches(organizationId, wanted).catch(() => []),
        overdue.length
          ? port.locate(organizationId, overdue).catch(() => [])
          : Promise.resolve([]),
      ]);
      for (const item of out) {
        const match = matches.find((m) => m.type === item.type);
        if (match) {
          const { type: _type, ...rest } = match;
          item.match = rest;
        }
        const doc = located.find((d) => d.id === item.documentId);
        if (doc) {
          item.action = {
            kind: "link",
            href: `/documents/repositories/${doc.repositoryId}/nodes/${doc.id}`,
            cta: "Open document",
          };
        }
      }
    }

    const partial = new Set(
      out.filter((i) => i.state === "partial").map((i) => i.type)
    );
    await Promise.all(
      (deps.gaps ?? []).map(async (gapPort) => {
        if (!gapPort.types.some((t) => partial.has(t))) return;
        if (!(await canRead(gapPort.resource))) return;
        const rows = await gapPort.gaps(organizationId).catch(() => []);
        for (const row of rows) {
          const item = out.find((i) => i.type === row.type && partial.has(i.type));
          if (!item || !row.names.length) continue;
          item.gap = {
            names: row.names.slice(0, GAP_NAMES),
            more: Math.max(0, row.names.length - GAP_NAMES),
          };
        }
      })
    );
    return { ...dashboard, raiseIt: out };
  }

  return {
    async getSettings(identity: SecurityIdentity | null | undefined) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      return deps.settings.getOrCreate(ctx.organizationId);
    },

    async updateSettings(
      identity: SecurityIdentity | null | undefined,
      input: UpdateRelyableSettingsInput
    ) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "manage");
      const settings = await deps.settings.update(
        ctx.organizationId,
        input,
        ctx.subjectId
      );
      await ensureSnapshot(ctx.organizationId, "settings-update");
      return settings;
    },

    async updateScope(
      identity: SecurityIdentity | null | undefined,
      input: UpdateRelyableScopeInput
    ) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "manage");
      const facts = input.confirmed ? await scopeFacts(ctx.organizationId) : null;
      const current = await deps.settings.getOrCreate(ctx.organizationId);
      const declared = { ...current.scope.attrs, ...(input.attrs ?? {}) };
      const declarations = input.confirmed
        ? checkDeclaration(declared, {
            employees:
              (facts?.activePeople ?? 0) > 0
                ? (facts?.activePeople as number)
                : (current.employees ?? undefined),
          }).map((c) => ({ attr: c.attr, contradicted: true, reason: c.reason }))
        : undefined;
      await deps.settings.updateScope(
        ctx.organizationId,
        input,
        ctx.subjectId,
        declarations
      );
      // Recalculates required evidence and the score under the new scope.
      const { settings } = await ensureSnapshot(
        ctx.organizationId,
        input.confirmed ? "scope-confirmed" : "scope-update"
      );
      return settings;
    },

    /** Current scope, what the records suggest, and why. */
    async getScope(
      identity: SecurityIdentity | null | undefined
    ): Promise<RelyableScopeView> {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      await refreshDerivedScope(ctx.organizationId);
      const settings = await deps.settings.getOrCreate(ctx.organizationId);
      const facts = await scopeFacts(ctx.organizationId);
      const { scope: suggested, basis } = deriveScope({
        sic: settings.sic,
        employees: settings.employees,
        facts,
      });
      return {
        scope: settings.scope,
        suggested,
        basis,
        evidence: requiredCounts(settings.scope),
        suggestedEvidence: requiredCounts(suggested),
      };
    },

    async getDashboard(identity: SecurityIdentity | null | undefined) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      return personaliseRaise(
        ctx.identity,
        ctx.organizationId,
        await buildDashboard(ctx.organizationId)
      );
    },

    async getRating(identity: SecurityIdentity | null | undefined) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      const dash = await buildDashboard(ctx.organizationId);
      return {
        rating: dash.rating,
        band: dash.band,
        bandName: dash.bandName,
        tier: dash.tier,
        verifiedRatio: dash.verifiedRatio,
        domains: dash.domains,
        caps: dash.caps,
        scope: dash.scope,
        listedCertifications: dash.listedCertifications,
        modelVersion: dash.modelVersion,
        computedAt: dash.computedAt,
      };
    },

    /** Read only: never creates settings or snapshots for past dates. */
    async getHistory(
      identity: SecurityIdentity | null | undefined,
      range: { from: string; to: string }
    ): Promise<RelyableHistory> {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      assertNotFuture(range.to);
      const start = dayStart(range.from);
      const end = dayEnd(range.to);
      const days = (end.getTime() - start.getTime()) / DAY_MS;
      if (days < 1 || days > MAX_HISTORY_DAYS) {
        throw new ValidationAppError(
          `Date range must be between 1 and ${MAX_HISTORY_DAYS} days`
        );
      }
      const first = await deps.snapshots.firstRecordedAt(ctx.organizationId);
      if (!first) {
        return { ...range, firstRecordedOn: null, baseline: null, points: [] };
      }
      const [settings, daily, baseline] = await Promise.all([
        deps.settings.getOrCreate(ctx.organizationId),
        deps.snapshots.listDaily(ctx.organizationId, start, end),
        deps.snapshots.before(ctx.organizationId, start),
      ]);
      return {
        ...range,
        firstRecordedOn: first.slice(0, 10),
        baseline: baseline ? toHistoryPoint(baseline, settings.scope) : null,
        points: daily.map((s) => toHistoryPoint(s, settings.scope)),
      };
    },

    async getSnapshotAsOf(
      identity: SecurityIdentity | null | undefined,
      asOf: string
    ): Promise<RelyableSnapshotAsOf | null> {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      assertNotFuture(asOf);
      const snapshot = await deps.snapshots.before(
        ctx.organizationId,
        dayEnd(asOf)
      );
      if (!snapshot) return null;
      const settings = await deps.settings.getOrCreate(ctx.organizationId);
      const { modules, estimated } = modulesOf(snapshot, settings.scope);
      return {
        asOf,
        recordedAt: snapshot.computedAt,
        score: snapshot.score,
        raw: snapshot.raw,
        band: snapshot.band,
        bandName: snapshot.bandName,
        tier: snapshot.tier,
        verifiedRatio: snapshot.verifiedRatio,
        domains: snapshot.domains,
        caps: snapshot.caps,
        modules,
        modelVersion: snapshot.modelVersion,
        contributionsEstimated: estimated,
      };
    },

    /** Rating on each of the coming days if nothing changes. Writes nothing. */
    async getForecast(
      identity: SecurityIdentity | null | undefined,
      days: number
    ): Promise<RelyableForecast> {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      const to = new Date(dayStart(today).getTime() + days * DAY_MS)
        .toISOString()
        .slice(0, 10);

      const unavailable: string[] = [];
      const [scoring, lapses] = await Promise.all([
        loadScoring(ctx.organizationId, now),
        Promise.all(
          (deps.lapses ?? []).map(async (port) => {
            try {
              return await port.upcoming(ctx.organizationId, { today, to });
            } catch {
              unavailable.push(port.key);
              return [];
            }
          })
        ),
      ]);
      const forecast = buildForecast({
        scope: scoring.settings.scope,
        facts: scoring.settings.facts,
        items: scoring.items,
        lapses: lapses.flat(),
        now,
        days,
      });

      // The points count for everyone; record names need module access.
      const readable = new Map<string, boolean>();
      for (const { resource } of forecast.events) {
        if (!resource || readable.has(resource)) continue;
        readable.set(
          resource,
          await deps.authorizer.allow({
            identity: ctx.identity,
            action: "read",
            resourceType: resource,
            organizationId: ctx.organizationId,
          })
        );
      }
      return {
        from: today,
        to,
        baseline: forecast.baseline,
        points: forecast.points,
        events: forecast.events.map((event, index) =>
          !event.resource || readable.get(event.resource)
            ? event
            : {
                ...event,
                id: `hidden:${index}`,
                title: `${evidenceLabel(event.type)}: item falls due`,
                href: null,
              }
        ),
        unavailable: unavailable.sort(),
      };
    },

    /** System job: one snapshot per UTC day from the existing ledger (no sync). */
    /**
     * System aggregate (no caller): collect module evidence, mark synced and
     * write a fresh snapshot. Used by evidence.added, nightly and backfill.
     */
    async aggregate(organizationId: string, reason: string): Promise<void> {
      await collectEvidence(organizationId);
      await deps.settings.markSynced(organizationId);
      await ensureSnapshot(organizationId, reason);
    },

    /**
     * System refresh (no caller): rewrite the stored rating if it no longer
     * matches a fresh scoring (new model after a deploy, evidence that lapsed
     * with the date). True when a snapshot was written.
     */
    async refreshStale(organizationId: string): Promise<boolean> {
      return (await freshRating(organizationId, { reason: "refresh" })).written;
    },

    async recordNightly(organizationId: string, now: Date): Promise<boolean> {
      const dayKey = now.toISOString().slice(0, 10);
      if (await deps.snapshots.hasNightly(organizationId, dayKey)) return false;
      await collectEvidence(organizationId);
      await deps.settings.markSynced(organizationId, now);
      const { result, context } = await computeNow(organizationId, now);
      return deps.snapshots.createNightly(
        organizationId,
        dayKey,
        result,
        context
      );
    },

    async listEnabledOrganizationIds(): Promise<string[]> {
      return deps.settings.listEnabledOrganizationIds();
    },

    async listEvidence(
      identity: SecurityIdentity | null | undefined,
      limit?: number
    ) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      const items = await deps.evidence.list(ctx.organizationId, limit);
      const chainValid = await deps.evidence.verifyChain(ctx.organizationId);
      return { items, chainValid };
    },

    async emitEvidence(
      identity: SecurityIdentity | null | undefined,
      input: EmitEvidenceInput
    ) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "create");
      if (!Object.prototype.hasOwnProperty.call(TYPES, input.type)) {
        throw new ValidationAppError(`Unknown evidence type: ${input.type}`);
      }
      const result = await deps.evidence.emit(ctx.organizationId, {
        ...input,
        source: input.source || `user:${ctx.subjectId}`,
      });
      if (!result.duplicate) {
        await ensureSnapshot(ctx.organizationId, "evidence-emit");
      }
      return result;
    },

    async emitBatch(
      identity: SecurityIdentity | null | undefined,
      items: EmitEvidenceInput[]
    ) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "create");
      for (const item of items) {
        if (!Object.prototype.hasOwnProperty.call(TYPES, item.type)) {
          throw new ValidationAppError(`Unknown evidence type: ${item.type}`);
        }
      }
      const result = await deps.evidence.emitMany(
        ctx.organizationId,
        items.map((i) => ({
          ...i,
          source: i.source || `user:${ctx.subjectId}`,
        }))
      );
      if (result.emitted > 0) {
        await ensureSnapshot(ctx.organizationId, "evidence-batch");
      }
      return result;
    },

    /**
     * Sync: collect facts from iMS module collectors, write ledger, recompute rating.
     */
    async sync(
      identity: SecurityIdentity | null | undefined
    ): Promise<RelyableSyncResult> {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "create");

      const written = await collectEvidence(ctx.organizationId);
      await deps.settings.markSynced(ctx.organizationId);
      const dashboard = await personaliseRaise(
        ctx.identity,
        ctx.organizationId,
        await buildDashboard(ctx.organizationId, {
          recompute: true,
          reason: "sync",
        })
      );

      return {
        emitted: written.emitted,
        duplicates: written.duplicates,
        dashboard,
      };
    },

    /**
     * After a certificate is saved: the same recompute as Sync, for anyone who
     * can save one. Nothing is taken from the caller, so it cannot set a score.
     */
    async refresh(
      identity: SecurityIdentity | null | undefined
    ): Promise<RelyableRefreshResult> {
      const ctx = requireOrgIdentity(identity);
      const may = async (
        action: "read" | "create",
        resourceType: string
      ): Promise<boolean> =>
        deps.authorizer.allow({
          identity: ctx.identity,
          action,
          resourceType,
          organizationId: ctx.organizationId,
        });
      const writers = await Promise.all(
        ["tender", "training", "inventory", RELYABLE_RESOURCE].map((r) =>
          may("create", r)
        )
      );
      if (!writers.some(Boolean)) throw new ForbiddenError();

      const before = await computeNow(ctx.organizationId, new Date());
      await collectEvidence(ctx.organizationId);
      await deps.settings.markSynced(ctx.organizationId);
      const { snapshot } = await ensureSnapshot(
        ctx.organizationId,
        "certificate-upload"
      );
      if (!(await may("read", RELYABLE_RESOURCE))) return { rating: null };
      return {
        rating: {
          before: before.result.score,
          after: snapshot.score,
          band: snapshot.band,
          bandName: snapshot.bandName,
        },
      };
    },

    async getStandard(identity: SecurityIdentity | null | undefined) {
      const ctx = requireOrgIdentity(identity);
      await assertAllowed(ctx.identity, "read");
      return {
        modelVersion: MODEL_VERSION,
        bands: BANDS.map(([id, min, name]) => ({ id, min, name })),
        domains: DOMAINS.map((d) => ({ id: d.id, name: d.name, weight: d.w })),
        types: Object.entries(TYPES).map(([id, def]) => ({
          id,
          label: evidenceLabel(id),
          domain: def.dom,
          weight: def.w,
          kind: def.kind,
          halfLife: def.halfLife ?? null,
          core: !!def.core,
        })),
      };
    },

    async resolveOrgName(organizationId: string): Promise<string | null> {
      return deps.org?.getLegalName(organizationId) ?? null;
    },
  };
}
