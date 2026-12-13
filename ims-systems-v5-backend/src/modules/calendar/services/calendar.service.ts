/**
 * Calendar application service.
 * Spec: docs/module-specifications/calendar.md
 */

import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import type { CalendarListScopePort, CalendarProjectionPort } from "../ports";
import type { CalendarEventRepository } from "../repositories/calendar-event.repository";
import {
  CALENDAR_RESOURCE,
  isLinkedEvent,
  type CalendarEvent,
  type CalendarEventColor,
  type CalendarEventReference,
  type CreateCalendarEventInput,
  type ListCalendarEventsQuery,
  type PaginatedCalendarEvents,
  type UpdateCalendarEventInput,
} from "../types";

function requireOrgIdentity(identity: SecurityIdentity | null | undefined): {
  identity: SecurityIdentity;
  organizationId: string;
} {
  if (!identity?.subjectId) {
    throw new UnauthorizedError();
  }
  if (!identity.organizationId) {
    throw new ForbiddenError("Organisation context is required");
  }
  return { identity, organizationId: identity.organizationId };
}

function toDate(value: string | Date, field: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationAppError(`Invalid ${field} date`, [
      { path: field, message: `Invalid ${field} date` },
    ]);
  }
  return date;
}

function assertValidRange(start: Date, end: Date): void {
  if (end.getTime() < start.getTime()) {
    throw new ValidationAppError("End must be on or after start", [
      { path: "end", message: "End must be on or after start" },
    ]);
  }
}

/**
 * Apply optional HH:mm wall-clock time onto a date's UTC components.
 * Spec has no timezone model; stored as Date (ISO-8601 at the API boundary).
 */
export function applyTimeOfDay(
  date: Date | string | null | undefined,
  time?: string
): Date {
  if (date == null) {
    throw new Error("applyTimeOfDay requires a date");
  }
  const result = new Date(date instanceof Date ? date.getTime() : date);
  if (Number.isNaN(result.getTime())) {
    throw new Error("applyTimeOfDay requires a valid date");
  }
  if (!time?.trim()) return result;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return result;
  result.setUTCHours(Number(match[1]), Number(match[2]), 0, 0);
  return result;
}

export type UpsertSystemEventInput = {
  organizationId: string;
  systemEventId: string;
  eventReference: CalendarEventReference;
  title: string;
  description: string;
  start: Date;
  end: Date;
  color: CalendarEventColor;
  attendeeIds?: string[];
  groupIds?: string[];
  actorId: string;
};

export type CalendarServiceDeps = {
  repository: CalendarEventRepository;
  authorizer: Authorizer;
  listScope: CalendarListScopePort;
  /** L28: module due dates for the requested range. Absent: stored only. */
  projection?: CalendarProjectionPort;
};

export type CalendarService = ReturnType<typeof createCalendarService>;

/** Stored events read per range before merging (a month view needs far fewer). */
const PROJECTION_STORED_LIMIT = 2000;

/**
 * Stored events win over a projection of the same record (they may carry a
 * time); filters and sort apply to both. Exported for tests.
 */
export function mergeProjected(
  stored: CalendarEvent[],
  projected: CalendarEvent[],
  query: ListCalendarEventsQuery
): PaginatedCalendarEvents {
  const storedKeys = new Set(
    stored.filter((e) => e.systemEventId && e.eventReference).map((e) => `${e.eventReference}:${e.systemEventId}`)
  );
  const search = query.search?.trim().toLowerCase();
  const extra = projected.filter((e) => {
    // Only a record's primary item (id `live:<ref>:<recordId>`) stands for the
    // stored event; milestones (raised, resolved, completed…) always show.
    const key = `${e.eventReference}:${e.systemEventId}`;
    if (e.eventReference && e.systemEventId && e.id === `live:${key}` && storedKeys.has(key)) return false;
    if (query.eventReferences?.length && (!e.eventReference || !query.eventReferences.includes(e.eventReference))) return false;
    if (query.colors?.length && !query.colors.includes(e.color)) return false;
    if (search && !`${e.title} ${e.description}`.toLowerCase().includes(search)) return false;
    return true;
  });
  const dir = query.sortDir === "desc" ? -1 : 1;
  const key = query.sort ?? "start";
  const value = (e: CalendarEvent): number | string => {
    if (key === "title") return e.title.toLowerCase();
    const v = e[key === "updatedAt" ? "updatedAt" : key === "createdOn" ? "createdOn" : key === "end" ? "end" : "start"];
    return new Date(v).getTime();
  };
  const all = [...stored, ...extra].sort((a, b) => (value(a) < value(b) ? -dir : value(a) > value(b) ? dir : 0));
  const start = (query.page - 1) * query.pageSize;
  return {
    items: all.slice(start, start + query.pageSize),
    page: query.page,
    pageSize: query.pageSize,
    total: all.length,
    totalPages: Math.max(1, Math.ceil(all.length / query.pageSize)),
  };
}

export function createCalendarService(deps: CalendarServiceDeps) {
  const { repository, authorizer, listScope } = deps;

  async function assertAllowed(
    identity: SecurityIdentity,
    action: string,
    resourceId?: string
  ): Promise<void> {
    const allowed = await authorizer.allow({
      identity,
      action,
      resourceType: CALENDAR_RESOURCE,
      resourceId,
      organizationId: identity.organizationId,
    });
    if (!allowed) {
      throw new ForbiddenError(
        "User does not have permission to access Calendar"
      );
    }
  }

  async function requireEvent(
    organizationId: string,
    id: string
  ): Promise<CalendarEvent> {
    const event = await repository.findById(organizationId, id);
    if (!event) {
      throw new NotFoundError("Calendar event not found");
    }
    return event;
  }

  function assertStandaloneMutable(event: CalendarEvent): void {
    if (isLinkedEvent(event)) {
      throw new ConflictError(
        "Linked calendar events must be changed from their source module"
      );
    }
  }

  return {
    async list(
      identity: SecurityIdentity | null | undefined,
      query: ListCalendarEventsQuery
    ): Promise<PaginatedCalendarEvents> {
      const actor = requireOrgIdentity(identity);
      await assertAllowed(actor.identity, "read");
      const scope = await listScope.resolveScope({
        organizationId: actor.organizationId,
        subjectId: actor.identity.subjectId,
      });
      const projection = deps.projection;
      if (!projection || !query.from || !query.to || query.standaloneOnly) {
        return repository.list(actor.organizationId, query, scope);
      }
      // L28: stored events plus live module dates, merged and paged here.
      const [stored, projected] = await Promise.all([
        repository.list(actor.organizationId, { ...query, page: 1, pageSize: PROJECTION_STORED_LIMIT }, scope),
        projection.project({
          organizationId: actor.organizationId,
          subjectId: actor.identity.subjectId,
          from: query.from,
          to: query.to,
          scope,
        }),
      ]);
      return mergeProjected(stored.items, projected, query);
    },

    async getById(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<CalendarEvent> {
      const actor = requireOrgIdentity(identity);
      await assertAllowed(actor.identity, "read", id);
      const event = await requireEvent(actor.organizationId, id);
      const scope = await listScope.resolveScope({
        organizationId: actor.organizationId,
        subjectId: actor.identity.subjectId,
      });
      if (
        scope.mode !== "all" &&
        !(event.groupIds ?? []).some((g) => scope.businessUnitIds.includes(g))
      ) {
        throw new NotFoundError("Calendar event not found");
      }
      return event;
    },

    async create(
      identity: SecurityIdentity | null | undefined,
      input: CreateCalendarEventInput
    ): Promise<CalendarEvent> {
      const actor = requireOrgIdentity(identity);
      await assertAllowed(actor.identity, "create");

      const start = toDate(input.start, "start");
      const end = toDate(input.end, "end");
      assertValidRange(start, end);

      const now = new Date();
      return repository.create(actor.organizationId, {
        reference: "",
        title: input.title.trim(),
        description: input.description?.trim() ?? "",
        start,
        end,
        color: "default",
        systemEventId: null,
        eventReference: null,
        attendeeIds: [],
        groupIds: [],
        createdBy: actor.identity.subjectId,
        createdOn: now,
      });
    },

    async update(
      identity: SecurityIdentity | null | undefined,
      id: string,
      input: UpdateCalendarEventInput
    ): Promise<CalendarEvent> {
      const actor = requireOrgIdentity(identity);
      // Spec / V4: calendar edit uses CREATE permission, not UPDATE.
      await assertAllowed(actor.identity, "create", id);

      const existing = await requireEvent(actor.organizationId, id);
      assertStandaloneMutable(existing);

      const start =
        input.start !== undefined
          ? toDate(input.start, "start")
          : existing.start;
      const end =
        input.end !== undefined ? toDate(input.end, "end") : existing.end;
      assertValidRange(start, end);

      const updated = await repository.update(actor.organizationId, id, {
        title: input.title?.trim(),
        description:
          input.description !== undefined
            ? input.description.trim()
            : undefined,
        start: input.start !== undefined ? start : undefined,
        end: input.end !== undefined ? end : undefined,
        updatedBy: actor.identity.subjectId,
        updatedOn: new Date(),
      });
      if (!updated) {
        throw new NotFoundError("Calendar event not found");
      }
      return updated;
    },

    async remove(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<void> {
      const actor = requireOrgIdentity(identity);
      await assertAllowed(actor.identity, "delete", id);

      const existing = await requireEvent(actor.organizationId, id);
      assertStandaloneMutable(existing);

      const deleted = await repository.softDelete(actor.organizationId, id);
      if (!deleted) {
        throw new NotFoundError("Calendar event not found");
      }
    },

    /**
     * System upsert used by source-module adapters (no HTTP authz).
     * Idempotent on (organizationId, systemEventId, eventReference).
     */
    async upsertSystemEvent(
      input: UpsertSystemEventInput
    ): Promise<CalendarEvent> {
      assertValidRange(input.start, input.end);
      return repository.upsertBySystemEvent(input.organizationId, {
        title: input.title,
        description: input.description,
        start: input.start,
        end: input.end,
        color: input.color,
        systemEventId: input.systemEventId,
        eventReference: input.eventReference,
        attendeeIds: input.attendeeIds ?? [],
        groupIds: input.groupIds ?? [],
        createdBy: input.actorId,
        createdOn: new Date(),
      });
    },

    async removeSystemEvent(input: {
      organizationId: string;
      systemEventId: string;
      eventReference: CalendarEventReference;
    }): Promise<void> {
      await repository.softDeleteBySystemEvent(
        input.organizationId,
        input.systemEventId,
        input.eventReference
      );
    },
  };
}
