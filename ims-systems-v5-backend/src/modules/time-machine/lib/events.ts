/**
 * Pure mapping from module records to timeline events.
 */
import type { RelyableHistory } from "../../relyable";
import type { TimelineEvent, TimelineRange } from "../types";

type Flag = { status: boolean; on: Date | null };
type BaseRecord = { id: string; reference: string; title: string };

const MAX_DOCUMENTS_PER_DAY = 3;

export function dayOf(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function inRange(day: string | null, range: TimelineRange): day is string {
  return day !== null && day >= range.from && day <= range.to;
}

export function auditEvents(
  rows: Array<BaseRecord & { completed: Flag }>,
  range: TimelineRange
): TimelineEvent[] {
  return rows.flatMap((row) => {
    const day = row.completed.status ? dayOf(row.completed.on) : null;
    if (!inRange(day, range)) return [];
    return [
      {
        id: `audit:${row.id}`,
        day,
        kind: "review" as const,
        module: "audits",
        title: `Audit completed: ${row.title}`,
        reference: row.reference,
        href: `/audits?audit=${row.id}`,
      },
    ];
  });
}

export function managementReviewEvents(
  rows: Array<BaseRecord & { completed: Flag }>,
  range: TimelineRange
): TimelineEvent[] {
  return rows.flatMap((row) => {
    const day = row.completed.status ? dayOf(row.completed.on) : null;
    if (!inRange(day, range)) return [];
    return [
      {
        id: `review:${row.id}`,
        day,
        kind: "review" as const,
        module: "management-reviews",
        title: `Management review held: ${row.title}`,
        reference: row.reference,
        href: `/management-reviews?review=${row.id}`,
      },
    ];
  });
}

const MAJOR_INCIDENT_TYPES = new Set([
  "Major injury",
  "Dangerous occurrence",
  "Ill health",
]);

export function incidentEvents(
  rows: Array<
    BaseRecord & {
      priority: string;
      incidentType?: string | null;
      occurredOn?: Date | null;
      raisedOn: Date;
      resolved: Flag;
    }
  >,
  range: TimelineRange
): TimelineEvent[] {
  return rows.flatMap((row) => {
    const major =
      row.priority === "P1" ||
      row.priority === "P2" ||
      MAJOR_INCIDENT_TYPES.has(row.incidentType ?? "");
    if (!major) return [];
    const base = {
      kind: "incident" as const,
      module: "incidents",
      reference: row.reference,
      href: `/incidents?incident=${row.id}`,
    };
    const out: TimelineEvent[] = [];
    const raised = dayOf(row.occurredOn ?? row.raisedOn);
    if (inRange(raised, range)) {
      out.push({
        ...base,
        id: `incident:${row.id}:raised`,
        day: raised,
        title: `Incident: ${row.title}`,
      });
    }
    const resolved = row.resolved.status ? dayOf(row.resolved.on) : null;
    if (inRange(resolved, range)) {
      out.push({
        ...base,
        id: `incident:${row.id}:resolved`,
        day: resolved,
        title: `Incident resolved: ${row.title}`,
      });
    }
    return out;
  });
}

export function riskEvents(
  rows: Array<BaseRecord & { mitigated: Flag; accepted: Flag; escalated: Flag }>,
  range: TimelineRange
): TimelineEvent[] {
  return rows.flatMap((row) =>
    (["mitigated", "accepted", "escalated"] as const).flatMap((state) => {
      const day = row[state].status ? dayOf(row[state].on) : null;
      if (!inRange(day, range)) return [];
      return [
        {
          id: `risk:${row.id}:${state}`,
          day,
          kind: "risk" as const,
          module: "risks",
          title: `Risk ${state}: ${row.title}`,
          reference: row.reference,
          href: `/risks?risk=${row.id}`,
        },
      ];
    })
  );
}

export type TimelineDocument = {
  id: string;
  name: string;
  reference: string;
  repositoryId: string;
  parentNodeId: string | null;
  status: string;
  createdOn: Date;
  documentData: {
    threadId?: string;
    reviewDate?: Date | null;
    authorisation?: Array<{ status: string; handledOn?: Date | null }>;
  } | null;
};

/** A version takes effect once created and, if it needed approval, approved. */
function publishedDay(doc: TimelineDocument): string | null {
  const approvals = (doc.documentData?.authorisation ?? [])
    .filter((a) => a.status === "Approved")
    .map((a) => dayOf(a.handledOn))
    .filter((d): d is string => d !== null);
  const created = dayOf(doc.createdOn);
  return [created, ...approvals]
    .filter((d): d is string => d !== null)
    .sort()
    .at(-1) ?? null;
}

export function documentEvents(
  docs: TimelineDocument[],
  range: TimelineRange,
  today: string
): TimelineEvent[] {
  const families = new Map<string, TimelineDocument[]>();
  for (const doc of docs) {
    const key =
      doc.documentData?.threadId ||
      `${doc.repositoryId}|${doc.parentNodeId ?? ""}|${doc.name}`;
    families.set(key, [...(families.get(key) ?? []), doc]);
  }

  const published = new Map<string, TimelineEvent[]>();
  const out: TimelineEvent[] = [];
  for (const family of families.values()) {
    const versions = family
      .map((doc) => ({ doc, day: publishedDay(doc) }))
      .filter((v): v is { doc: TimelineDocument; day: string } => v.day !== null)
      .sort((a, b) => a.day.localeCompare(b.day));

    versions.forEach(({ doc, day }, index) => {
      const base = {
        module: "document-management",
        reference: doc.reference,
        href: `/documents/repositories/${doc.repositoryId}/nodes/${doc.id}`,
      };
      if (inRange(day, range)) {
        published.set(day, [
          ...(published.get(day) ?? []),
          {
            ...base,
            id: `document:${doc.id}:published`,
            day,
            kind: "renewal",
            title:
              index === 0
                ? `Document published: ${doc.name}`
                : `New version published: ${doc.name}`,
          },
        ]);
      }

      const due = dayOf(doc.documentData?.reviewDate);
      const next = versions[index + 1];
      // A review is missed only if no newer version was in place by the due
      // date. An archived version with no known successor tells us nothing.
      const superseded = next ? next.day <= due! : doc.status === "Archived";
      if (inRange(due, range) && due < today && due >= day && !superseded) {
        out.push({
          ...base,
          id: `document:${doc.id}:lapse`,
          day: due,
          kind: "lapse",
          title: `Review date passed: ${doc.name}`,
        });
      }
    });
  }

  // Bulk uploads would bury everything else, so fold them into one event.
  for (const [day, events] of published) {
    if (events.length <= MAX_DOCUMENTS_PER_DAY) out.push(...events);
    else {
      out.push({
        id: `documents:${day}`,
        day,
        kind: "renewal",
        module: "document-management",
        title: `${events.length} documents published`,
        href: "/documents",
      });
    }
  }
  return out;
}

export function certificateEvents(
  rows: Array<{ id: string; name: string; issued?: string; expires?: string }>,
  range: TimelineRange,
  today: string
): TimelineEvent[] {
  return rows.flatMap((row) => {
    const base = { module: "tender", href: "/tender?view=evidence" };
    const out: TimelineEvent[] = [];
    const issued = dayOf(row.issued);
    if (inRange(issued, range)) {
      out.push({
        ...base,
        id: `certificate:${row.id}:issued`,
        day: issued,
        kind: "renewal",
        title: `Certificate issued: ${row.name}`,
      });
    }
    const expires = dayOf(row.expires);
    if (inRange(expires, range) && expires < today) {
      out.push({
        ...base,
        id: `certificate:${row.id}:expired`,
        day: expires,
        kind: "lapse",
        title: `Certificate expired: ${row.name}`,
      });
    }
    return out;
  });
}

/** Grouped by competency and day, so no individual is named. */
export function trainingEvents(
  records: Array<{ cid: string; date: string; result: string; toVerify: boolean }>,
  competencies: Array<{ id: string; name: string }>,
  range: TimelineRange
): TimelineEvent[] {
  const names = new Map(competencies.map((c) => [c.id, c.name]));
  const groups = new Map<string, { cid: string; day: string; count: number }>();
  for (const record of records) {
    const day = dayOf(record.date);
    const name = names.get(record.cid);
    if (!name || record.toVerify || record.result === "Fail") continue;
    if (!inRange(day, range)) continue;
    const key = `${record.cid}|${day}`;
    const group = groups.get(key) ?? { cid: record.cid, day, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].map(({ cid, day, count }) => ({
    id: `training:${cid}:${day}`,
    day,
    kind: "renewal" as const,
    module: "training",
    title: `${names.get(cid)}: ${count} training ${count === 1 ? "record" : "records"}`,
    href: "/training",
  }));
}

export function ratingEvents(
  history: Pick<RelyableHistory, "baseline" | "points">
): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  let prev = history.baseline;
  for (const point of history.points) {
    if (prev) {
      const base = {
        day: point.day,
        kind: "rating" as const,
        module: "relyable",
        href: "/",
      };
      if (point.band !== prev.band) {
        out.push({
          ...base,
          id: `rating:${point.day}:band`,
          title: `Relyable band ${prev.band} to ${point.band}`,
        });
      }
      if (point.capped !== prev.capped) {
        out.push({
          ...base,
          id: `rating:${point.day}:cap`,
          title: point.capped ? "Rating cap applied" : "Rating cap lifted",
        });
      }
    }
    prev = point;
  }
  return out;
}

/** One scheduled date per record, e.g. a planned audit. */
export function scheduledEvents(
  rows: Array<BaseRecord & { due: Date | string | null | undefined }>,
  range: TimelineRange,
  meta: {
    kind: TimelineEvent["kind"];
    module: string;
    label: string;
    href: (id: string) => string;
  }
): TimelineEvent[] {
  return rows.flatMap((row) => {
    const day = dayOf(row.due);
    if (!inRange(day, range)) return [];
    return [
      {
        id: `upcoming:${meta.module}:${row.id}`,
        day,
        kind: meta.kind,
        module: meta.module,
        title: `${meta.label}: ${row.title}`,
        reference: row.reference,
        href: meta.href(row.id),
      },
    ];
  });
}
