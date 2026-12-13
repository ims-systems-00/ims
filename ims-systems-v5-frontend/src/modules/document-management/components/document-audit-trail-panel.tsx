import { formatDocumentDate } from "../lib/format";
import { QueryErrorState } from "@/shared/components/query-error-state";
import { IntegrityBanner } from "@/shared/components/integrity-banner";
import { PageLoader } from "@/shared/components/ims-loader";
import {
  useDocumentAuditTrailQuery,
  type DocumentAuditEvent,
} from "../hooks/use-document-audit-trail";

/**
 * Audit trail tab: append-only, hash-chained events for this document and
 * all its versions, newest first, with the chain's tamper check on top.
 */
export function DocumentAuditTrailPanel({
  repositoryId,
  nodeId,
}: {
  repositoryId: string;
  nodeId: string;
}) {
  const query = useDocumentAuditTrailQuery(repositoryId, nodeId);

  if (query.isLoading) {
    return (
      <PageLoader
        label="Loading audit trail…"
        className="rounded-xl border border-border-subtle bg-card"
      />
    );
  }
  if (query.isError || !query.data) {
    return (
      <QueryErrorState
        what="the audit trail"
        error={query.error}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const { events, integrity } = query.data;
  return (
    <div className="space-y-3">
      <IntegrityBanner integrity={integrity} />
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-subtle text-left text-xs text-muted-foreground">
              <th className="w-12 px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Event</th>
              <th className="px-4 py-3 font-medium">Actor</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">When</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <AuditRow
                key={event.id}
                event={event}
                broken={
                  integrity.status === "broken" &&
                  event.seq >= integrity.brokenAtSeq
                }
              />
            ))}
          </tbody>
        </table>
        {events.length === 0 ? (
          <p className="px-4 py-8 text-sm text-muted-foreground">
            No audit events recorded for this document yet.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function AuditRow({
  event,
  broken,
}: {
  event: DocumentAuditEvent;
  broken: boolean;
}) {
  return (
    <tr
      className={
        broken
          ? "border-b border-border-subtle bg-destructive/5 last:border-0"
          : "border-b border-border-subtle last:border-0"
      }
    >
      <td className="px-4 py-3 tabular-nums text-muted-foreground">
        {event.seq}
      </td>
      <td className="px-4 py-3">{event.summary}</td>
      <td className="px-4 py-3">
        <span>{event.actor.name}</span>
        {event.actor.kind !== "user" ? (
          <span className="ml-1 text-xs text-muted-foreground">
            ({event.actor.kind === "external" ? "external" : "automated"})
          </span>
        ) : null}
      </td>
      <td className="px-4 py-3 text-muted-foreground">{event.label}</td>
      <td
        className="px-4 py-3 text-muted-foreground"
        title={`Hash ${event.hash}`}
      >
        {formatDocumentDate(event.occurredAt)}
      </td>
    </tr>
  );
}

