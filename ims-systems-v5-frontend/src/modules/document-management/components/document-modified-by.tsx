import type { DocumentTreeNode } from "../types";
import { useDocumentAuditTrailQuery } from "../hooks/use-document-audit-trail";
import { UserChip } from "./user-chip";

/**
 * "Modified By" for a document. Uses updatedBy when set; otherwise falls back
 * to the actor of the latest audit trail event (e.g. a status change that
 * never stamped updatedBy).
 */
export function DocumentModifiedBy({
  repositoryId,
  node,
  userNames,
}: {
  repositoryId: string;
  node: DocumentTreeNode;
  userNames: Record<string, string>;
}) {
  // Only fetch the trail when updatedBy is missing.
  const trail = useDocumentAuditTrailQuery(
    repositoryId,
    node.updatedBy ? "" : node.id
  );

  if (node.updatedBy) {
    return (
      <UserChip userId={node.updatedBy} label={userNames[node.updatedBy]} />
    );
  }

  const actor = trail.data?.events[0]?.actor;
  if (!actor) return <>—</>;
  if (actor.kind === "user" && actor.id) {
    return (
      <UserChip userId={actor.id} label={userNames[actor.id] ?? actor.name} />
    );
  }
  return <>{actor.name}</>;
}
