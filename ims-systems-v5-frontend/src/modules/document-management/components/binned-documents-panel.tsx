import { useDeferredValue, useState } from "react";
import { FileText, Folder, RotateCcw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { EmptyState } from "@/shared/components/empty-state";
import { SearchInput } from "@/shared/components/search-input";
import { Button } from "@/shared/components/ui/button";
import { PageLoader } from "@/shared/components/ims-loader";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import {
  useBinnedNodeActionMutation,
  useBinnedNodesQuery,
} from "../hooks/use-document-management";
import { daysLeft } from "../lib/bin";
import { formatDocumentDate } from "../lib/format";
import { BIN_RETENTION_DAYS, type BinnedNodeRow } from "../types";

/**
 * Documents and folders moved to the bin (on their own, not with a whole
 * repository), restorable for 30 days, with who binned them.
 */
export function BinnedDocumentsPanel() {
  const [search, setSearch] = useState("");
  const query = useBinnedNodesQuery(useDeferredValue(search.trim()));
  const action = useBinnedNodeActionMutation();
  const sheetAction = useSheetAction();
  const [pendingDelete, setPendingDelete] = useState<BinnedNodeRow | null>(null);
  const items = query.data?.items ?? [];
  const retention = query.data?.retentionDays ?? BIN_RETENTION_DAYS;

  async function restore(row: BinnedNodeRow) {
    await sheetAction.run("document.restore", {
      save: () =>
        action.mutateAsync({ action: "restore", repositoryId: row.repositoryId, nodeId: row.id }),
      record: {
        title: row.name,
        place: row.path ? `${row.repositoryName} / ${row.path}` : row.repositoryName,
        folder: row.type === "folder",
        document: row.type === "document" && row.versions > 1,
      },
      subtitle: row.reference,
      errorMessage: "Unable to restore",
    });
  }

  async function deletePermanently() {
    if (!pendingDelete) return;
    const row = pendingDelete;
    await sheetAction.run("document.purge", {
      // Its own dialog has asked: "This cannot be undone".
      confirmed: true,
      save: () =>
        action.mutateAsync({ action: "delete", repositoryId: row.repositoryId, nodeId: row.id }),
      record: {
        title: row.name,
        versions: row.versions > 1 ? `, with all ${row.versions} versions` : "",
      },
      subtitle: row.reference,
      close: () => setPendingDelete(null),
      errorMessage: "Unable to delete",
    });
  }

  const busy = (row: BinnedNodeRow) =>
    action.isPending && action.variables?.nodeId === row.id;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Documents
          </h2>
          <p className="text-[0.75rem] text-muted-foreground">
            Documents and folders moved to the bin. Each can be restored for{" "}
            {retention} days.
          </p>
        </div>
        <SearchInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search binned documents"
          aria-label="Search binned documents"
          className="w-[14rem]"
        />
      </div>

      {query.isLoading ? (
        <PageLoader label="Loading binned documents…" />
      ) : items.length === 0 ? (
        <EmptyState
          title={search ? "No binned documents match" : "No documents in the bin"}
          description={`Documents and folders you move to the bin appear here for ${retention} days.`}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
          <table className="ims-table w-full min-w-[44rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border-subtle bg-muted/30 text-[0.75rem] text-muted-foreground">
                <th className="px-3 py-2.5 font-medium">Name</th>
                <th className="px-3 py-2.5 font-medium">Location</th>
                <th className="px-3 py-2.5 font-medium">Binned by</th>
                <th className="px-3 py-2.5 font-medium">Restorable</th>
                <th className="px-3 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => {
                const left = daysLeft(row.restorableUntil);
                return (
                  <tr
                    key={row.id}
                    className="border-b border-border-subtle align-top last:border-0"
                  >
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2 font-medium text-foreground">
                        {row.type === "folder" ? (
                          <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        ) : (
                          <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        )}
                        <span className="truncate" title={row.name}>
                          {row.name}
                        </span>
                      </div>
                      <div className="font-mono text-[0.6875rem] text-muted-foreground">
                        {row.reference}
                        {row.type === "document" && row.versions > 1
                          ? ` · ${row.versions} versions`
                          : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
                      {[row.repositoryName, row.path].filter(Boolean).join(" / ") || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-[0.8125rem]">
                      <div className="text-foreground">{row.deletedByName}</div>
                      <div className="text-muted-foreground">
                        {formatDocumentDate(row.deletedAt)}
                      </div>
                    </td>
                    <td
                      className={
                        left <= 3
                          ? "px-3 py-2.5 text-[0.8125rem] text-warning"
                          : "px-3 py-2.5 text-[0.8125rem] text-muted-foreground"
                      }
                      title={`Until ${formatDocumentDate(row.restorableUntil)}`}
                    >
                      {left === 0
                        ? "Last day"
                        : `${left} ${left === 1 ? "day" : "days"} left`}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={action.isPending}
                          aria-label={`Restore ${row.name}`}
                          onClick={() => void restore(row)}
                        >
                          <RotateCcw className="size-3.5" />
                          {busy(row) && action.variables?.action === "restore"
                            ? "Restoring…"
                            : "Restore"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={action.isPending}
                          aria-label={`Delete ${row.name} permanently`}
                          onClick={() => setPendingDelete(row)}
                        >
                          <Trash2 className="size-3.5" />
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Permanently delete?"
        description={
          pendingDelete
            ? `"${pendingDelete.name}"${pendingDelete.versions > 1 ? ` and its ${pendingDelete.versions} versions` : ""} and the stored files will be removed. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete permanently"
        destructive
        pending={action.isPending}
        onConfirm={() => void deletePermanently()}
      />
    </section>
  );
}
