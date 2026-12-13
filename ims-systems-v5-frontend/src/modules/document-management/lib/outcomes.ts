import type { ActionType } from "@/shared/lib/actions/registry";
import type { DocumentTreeNode } from "../types";

/** "a, b and c" */
export function listOf(items: string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
    : (items[0] ?? "");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * What an approve or reject decision did, for the outcome popup. The server
 * publishes only once every approver has approved, and an already-published
 * version (retrospective approval) stays live whatever the decision.
 */
export function decisionAction(
  node: DocumentTreeNode,
  status: "Approved" | "Rejected"
): {
  type: ActionType;
  record: Record<string, unknown>;
  as?: (saved: DocumentTreeNode) => ActionType | undefined;
  fromSaved?: (saved: DocumentTreeNode) => Record<string, unknown>;
} {
  const retrospective = node.status === "Published";
  const record = { title: node.name, ref: node.reference };
  if (status === "Rejected") {
    return { type: retrospective ? "document.reject.retro" : "document.reject", record };
  }
  return {
    type: "document.approve",
    record,
    as: (saved) =>
      retrospective
        ? "document.approve.retro"
        : saved.status === "Pending"
          ? "document.approve.partial"
          : undefined,
    fromSaved: (saved) => {
      const version = saved.documentData?.dvID ?? 0;
      const waiting = (saved.documentData?.authorisation ?? []).filter(
        (entry) => entry.status === "Pending"
      ).length;
      return {
        version: version ? String(version) : "",
        archived: version > 1,
        waiting: waiting === 1 ? "1 approver is" : `${waiting} approvers are`,
      };
    },
  };
}
