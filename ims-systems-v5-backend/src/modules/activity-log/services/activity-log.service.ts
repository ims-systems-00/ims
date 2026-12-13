import { ForbiddenError, UnauthorizedError } from "../../../shared";
import type { SecurityIdentity } from "../../../security";
import { verifyActivityChain } from "../lib/chain";
import { describe, toCsv } from "../lib/describe";
import type { ActivityLogStore } from "../repositories/activity-log.repository";
import type {
  ActivityEntry,
  ActivityEntryView,
  ActivityInput,
  ActivityListFilter,
  ActivitySummary,
  ActivityVerdict,
} from "../types";

/** Who may read and export the log: admins only (decided 2026-12-08). */
export type ActivityLogAccessPort = {
  canView(organizationId: string, userId: string): Promise<boolean>;
};

export const ADMIN_ROLES = new Set(["Super Admin", "Auditor", "Internal Auditor", "External Auditor"]);

export type ActivityLogServiceDeps = {
  store: ActivityLogStore;
  access: ActivityLogAccessPort;
  /** After an entry is written (live push). */
  onLogged?(entry: ActivityEntry): void;
  resolveName?(subjectId: string): Promise<string | null>;
  now?(): Date;
};

const EXPORT_CAP = 20_000;
const SUMMARY_CAP = 5_000;

function view(entry: ActivityEntry): ActivityEntryView {
  return { ...entry, text: describe(entry) };
}

export function createActivityLogService(deps: ActivityLogServiceDeps) {
  const now = deps.now ?? (() => new Date());

  async function requireViewer(identity: SecurityIdentity | null | undefined) {
    if (!identity?.subjectId) throw new UnauthorizedError();
    if (!identity.organizationId) throw new ForbiddenError("Organisation context is required");
    if (!(await deps.access.canView(identity.organizationId, identity.subjectId))) {
      throw new ForbiddenError("Only Super Admins and Auditors can view the Activity Log");
    }
    return { identity, organizationId: identity.organizationId };
  }

  async function log(input: ActivityInput): Promise<ActivityEntry> {
    const entry = await deps.store.append(input);
    deps.onLogged?.(entry);
    return entry;
  }

  return {
    log,

    async list(identity: SecurityIdentity | null | undefined, filter: ActivityListFilter) {
      const { organizationId } = await requireViewer(identity);
      const rows = await deps.store.list(organizationId, { ...filter, limit: filter.limit + 1 });
      const items = rows.slice(0, filter.limit).map(view);
      const next = rows.length > filter.limit ? items[items.length - 1]!.seq : null;
      return { items, next };
    },

    async summary(identity: SecurityIdentity | null | undefined): Promise<ActivitySummary> {
      const { organizationId } = await requireViewer(identity);
      const since = new Date(now().getTime() - 24 * 3600_000);
      const rows = await deps.store.since(organizationId, since, SUMMARY_CAP);
      const people = new Set<string>();
      const records = new Set<string>();
      const byModule: Record<string, number> = {};
      let automated = 0;
      for (const e of rows) {
        if (e.actor?.id && e.source !== "alice" && e.source !== "system") people.add(e.actor.id);
        if (e.record?.id) records.add(`${e.module}:${e.record.id}`);
        if (e.source === "alice" || e.source === "system") automated += 1;
        byModule[e.module] = (byModule[e.module] ?? 0) + 1;
      }
      return { today: rows.length, people: people.size, records: records.size, automated, byModule };
    },

    async verify(identity: SecurityIdentity | null | undefined): Promise<ActivityVerdict> {
      const { organizationId } = await requireViewer(identity);
      const [entries, head] = await Promise.all([
        deps.store.chain(organizationId),
        deps.store.head(organizationId),
      ]);
      return verifyActivityChain(entries, head);
    },

    async exportCsv(
      identity: SecurityIdentity | null | undefined,
      filter: Omit<ActivityListFilter, "limit" | "before">
    ): Promise<{ csv: string; count: number }> {
      const { identity: who, organizationId } = await requireViewer(identity);
      const rows = await deps.store.list(organizationId, { ...filter, limit: EXPORT_CAP });
      const name =
        (await deps.resolveName?.(who.subjectId)) ?? who.displayName ?? who.email ?? "A signed-in user";
      // The export itself is part of the record.
      await log({
        organizationId,
        actor: { id: who.subjectId, name },
        source: "web",
        module: "activity-log",
        action: "exported",
        record: null,
        detail: `${rows.length} ${rows.length === 1 ? "entry" : "entries"} to CSV`,
        changes: [],
      });
      return { csv: toCsv(rows), count: rows.length };
    },
  };
}

export type ActivityLogService = ReturnType<typeof createActivityLogService>;
