import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import type { TimelineSource } from "../ports";
import {
  MAX_TIMELINE_EVENTS,
  TIMELINE_KINDS,
  type TimelineEvent,
  type TimelineRange,
  type TimelineResult,
} from "../types";

const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export type TimeMachineService = ReturnType<typeof createTimeMachineService>;

export function createTimeMachineService(deps: {
  authorizer: Authorizer;
  sources: TimelineSource[];
}) {
  async function authorise(identity: SecurityIdentity | null | undefined) {
    if (!identity?.subjectId) throw new UnauthorizedError();
    const { organizationId, subjectId } = identity;
    if (!organizationId) {
      throw new ForbiddenError("Organisation context is required");
    }
    const canRead = (resourceType: string) =>
      deps.authorizer.allow({
        identity,
        action: "read",
        resourceType,
        organizationId,
      });
    if (!(await canRead("dashboard"))) throw new ForbiddenError();
    return { identity, organizationId, subjectId, canRead };
  }

  /** Runs one collector per source: denied sources skip, failing ones report. */
  async function gather(
    ctx: Awaited<ReturnType<typeof authorise>>,
    range: TimelineRange,
    method: "collect" | "upcoming"
  ): Promise<TimelineResult> {
    const { identity, organizationId, subjectId, canRead } = ctx;
    const unavailable: string[] = [];
    const collected = await Promise.all(
      deps.sources.map(async (source): Promise<TimelineEvent[]> => {
        const run = source[method];
        if (!run) return [];
        try {
          if (!(await canRead(source.resource))) return [];
          return await run({ identity, organizationId, subjectId, range });
        } catch {
          unavailable.push(source.key);
          return [];
        }
      })
    );
    const all = collected.flat();
    const kept = all
      .sort(
        (a, b) =>
          TIMELINE_KINDS.indexOf(a.kind) - TIMELINE_KINDS.indexOf(b.kind) ||
          b.day.localeCompare(a.day)
      )
      .slice(0, MAX_TIMELINE_EVENTS)
      .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
    return {
      events: kept,
      unavailable: unavailable.sort(),
      truncated: all.length > kept.length,
    };
  }

  const today = () => new Date().toISOString().slice(0, 10);

  return {
    async listEvents(
      identity: SecurityIdentity | null | undefined,
      range: TimelineRange
    ): Promise<TimelineResult> {
      const ctx = await authorise(identity);
      const days = (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS;
      if (days + 1 > MAX_DAYS) {
        throw new ValidationAppError(`Date range cannot exceed ${MAX_DAYS} days`);
      }
      if (range.to > today()) {
        throw new ValidationAppError("Date cannot be in the future");
      }
      return gather(ctx, range, "collect");
    },

    /** Dates already scheduled, from tomorrow. */
    async listUpcoming(
      identity: SecurityIdentity | null | undefined,
      days: number
    ): Promise<TimelineResult> {
      const ctx = await authorise(identity);
      const at = (n: number) =>
        new Date(Date.parse(today()) + n * DAY_MS).toISOString().slice(0, 10);
      return gather(ctx, { from: at(1), to: at(days) }, "upcoming");
    },
  };
}
