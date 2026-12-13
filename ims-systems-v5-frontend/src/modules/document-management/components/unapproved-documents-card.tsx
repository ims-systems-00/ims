import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, Loader2, ShieldAlert } from "lucide-react";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import {
  useRequestApprovalMutation,
  useUnapprovedDocumentsQuery,
} from "../hooks/use-document-management";
import { DOCUMENT_PURPOSE_LABELS, type UnapprovedDocumentRow } from "../types";

const APPROVAL_LABEL: Record<UnapprovedDocumentRow["approval"], string> = {
  none: "Never approved",
  pending: "Awaiting approval",
  rejected: "Approver rejected",
};

/**
 * Report: policies, procedures, processes and legal documents that are live
 * without an approval of their current version. Each can be sent for
 * approval in place; it stays published meanwhile.
 */
export function UnapprovedDocumentsCard() {
  const query = useUnapprovedDocumentsQuery();
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const requestMutation = useRequestApprovalMutation();
  const action = useSheetAction();
  const [approverFor, setApproverFor] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);

  const users = useMemo(
    () =>
      (usersQuery.data?.items ?? []).map((row) => ({
        id: row.user.id,
        label: row.user.name?.trim() || row.user.email,
      })),
    [usersQuery.data]
  );

  const userLabels = useMemo(
    () => new Map(users.map((user) => [user.id, user.label])),
    [users]
  );
  function approverNames(row: UnapprovedDocumentRow): string {
    return (row.pendingApproverIds ?? [])
      .map((id) => userLabels.get(id))
      .filter(Boolean)
      .join(", ");
  }

  const data = query.data;
  if (!data || data.total === 0) return null;
  const rows = showAll ? data.items : data.items.slice(0, 8);

  async function requestApproval(row: UnapprovedDocumentRow) {
    const userId = approverFor[row.id];
    if (!userId) {
      notify.error("Choose who should approve it");
      return;
    }
    await action.run("document.approval.request", {
      save: () =>
        requestMutation.mutateAsync({ repositoryId: row.repositoryId, nodeId: row.id, userId }),
      record: {
        ref: row.reference,
        title: row.name,
        approver: users.find((u) => u.id === userId)?.label ?? "The approver",
      },
      subtitle: row.reference,
      errorMessage: "Unable to request approval",
    });
  }

  return (
    <section className="rounded-xl border border-warning/40 bg-warning/5 p-5">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
          <ShieldAlert className="size-4 text-warning" aria-hidden />
          Published without approval
        </h2>
        <p className="text-[0.8125rem] text-muted-foreground">
          {data.total} {data.total === 1 ? "policy, procedure, process or legal document is" : "policies, procedures, processes and legal documents are"}{" "}
          live without an approval of the current version. Ask someone to
          approve it; it stays published meanwhile.
        </p>
      </div>

      <ul className="mt-4 divide-y divide-border-subtle rounded-lg border border-border-subtle bg-card">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <Link
                to={`/documents/repositories/${row.repositoryId}/nodes/${row.id}`}
                className="block truncate text-[0.8125rem] font-medium text-foreground hover:underline"
                title={row.name}
              >
                {row.reference} · {row.name}
              </Link>
              <p className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                <span className="truncate">
                  {DOCUMENT_PURPOSE_LABELS[row.purpose]} ·{" "}
                  {[row.repositoryName, row.path].filter(Boolean).join(" / ")}
                </span>
                {row.approval !== "pending" ? (
                  <StatusBadge
                    tone={row.approval === "rejected" ? "destructive" : "neutral"}
                    className="shrink-0"
                  >
                    {APPROVAL_LABEL[row.approval]}
                  </StatusBadge>
                ) : null}
              </p>
            </div>
            {row.approval === "pending" ? (
              <div className="flex items-center gap-2">
                <StatusBadge tone="warning" className="gap-1.5 px-2 py-1">
                  <Clock className="size-3" aria-hidden />
                  Awaiting approval
                </StatusBadge>
                {approverNames(row) ? (
                  <span
                    className="max-w-44 truncate text-[0.6875rem] text-muted-foreground"
                    title={approverNames(row)}
                  >
                    from {approverNames(row)}
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  aria-label={`Approver for ${row.reference}`}
                  className="ims-select h-8 max-w-44 text-[0.75rem]"
                  value={approverFor[row.id] ?? ""}
                  onChange={(event) =>
                    setApproverFor((current) => ({
                      ...current,
                      [row.id]: event.target.value,
                    }))
                  }
                >
                  <option value="">Approver…</option>
                  {users.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.label}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={requestMutation.isPending}
                  onClick={() => void requestApproval(row)}
                >
                  {requestMutation.isPending &&
                  requestMutation.variables?.nodeId === row.id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  Request approval
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {data.items.length > 8 ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="mt-2"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? "Show fewer" : `Show all ${data.items.length}`}
        </Button>
      ) : null}
    </section>
  );
}
