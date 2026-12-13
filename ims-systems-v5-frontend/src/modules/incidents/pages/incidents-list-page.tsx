import { useEffect, useMemo, useState } from "react";
import { QueryErrorState } from "@/shared/components/query-error-state";
import { useSearchParams } from "react-router-dom";
import {
  Download,
  Eye,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { ModuleEmptyState } from "@/shared/components/module-empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { RowActionsMenu } from "@/shared/components/row-actions-menu";
import { SearchInput } from "@/shared/components/search-input";
import { PageHeader } from "@/shared/layout";
import { isApiClientError } from "@/shared/lib/http/errors";
import { notify } from "@/shared/lib/toast";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { useUserQuery, useUsersQuery } from "@/modules/users/hooks/use-users";
import {
  ModuleViewTabs,
  TagsManagementPanel,
} from "@/modules/tags-and-categories";
import {
  IncidentSheet,
  type IncidentSheetMode,
} from "../components/incident-sheet";
import {
  IncidentPriorityBadge,
  IncidentStatusBadge,
} from "../components/incident-badges";
import { IncidentStatsCards } from "../components/incident-stats-cards";
import {
  useDeleteIncidentMutation,
  useDownloadIncidentsReportMutation,
  useIncidentStatsQuery,
  useIncidentsQuery,
} from "../hooks/use-incidents";
import {
  INCIDENT_PRIORITIES,
  INCIDENT_STATUS_OPTIONS,
  type IncidentDisplayStatus,
  type IncidentPriority,
} from "../types";
import { formatDate } from "@/shared/lib/format-date";
import { PageLoader } from "@/shared/components/ims-loader";
import { ModuleComplianceStrip } from "@/modules/live-compliance";

type PendingDelete = { id: string; label: string };

function OwnerCell({ ownerId }: { ownerId?: string }) {
  const query = useUserQuery(ownerId, Boolean(ownerId));
  if (!ownerId) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="truncate">
      {query.data?.user.name ?? ownerId.slice(0, 8)}
    </span>
  );
}

function UnitCell({ unitId }: { unitId?: string }) {
  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  if (!unitId) return <span className="text-muted-foreground">—</span>;
  const name = unitsQuery.data?.items.find((u) => u.id === unitId)?.name;
  return <span className="truncate">{name ?? unitId.slice(0, 8)}</span>;
}

/**
 * URL sheet state:
 * - `?create=1` → raise sheet
 * - `?incident=<id>` → view (edit is in-sheet local mode)
 */
export function IncidentsListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  // `?status=Open` preselects the filter (the Relyable "close out overdue
  // incidents" task links here).
  const [status, setStatus] = useState<IncidentDisplayStatus | "">(() => {
    const fromUrl = searchParams.get("status");
    return INCIDENT_STATUS_OPTIONS.find((s) => s === fromUrl) ?? "";
  });
  const [priority, setPriority] = useState<IncidentPriority | "">("");
  const [businessUnitId, setBusinessUnitId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [view, setView] = useState<"records" | "categories">("records");
  const [editMode, setEditMode] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null
  );

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  // `?<id>&edit=1` (from an ALICE draft) opens straight into the edit form.
  useEffect(() => {
    if (searchParams.get("edit") !== "1" || !searchParams.get("incident")) return;
    setEditMode(true);
    const next = new URLSearchParams(searchParams);
    next.delete("edit");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const createOpen = searchParams.get("create") === "1";
  const incidentId = searchParams.get("incident");
  const sheetOpen = createOpen || Boolean(incidentId);
  const sheetMode: IncidentSheetMode = createOpen
    ? "create"
    : editMode
      ? "edit"
      : "view";

  const queryParams = useMemo(
    () => ({
      page,
      pageSize: 10,
      search: search || undefined,
      status: status || undefined,
      priorities: priority ? [priority] : undefined,
      businessUnitIds: businessUnitId ? [businessUnitId] : undefined,
      ownerIds: ownerId ? [ownerId] : undefined,
      sort: "raisedOn" as const,
      sortDir: "desc" as const,
    }),
    [page, search, status, priority, businessUnitId, ownerId]
  );

  const listQuery = useIncidentsQuery(queryParams);
  const statsQuery = useIncidentStatsQuery();
  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const deleteMutation = useDeleteIncidentMutation();
  const reportMutation = useDownloadIncidentsReportMutation();
  const action = useSheetAction();

  const hasFilters = Boolean(
    search || status || priority || businessUnitId || ownerId
  );

  function openCreate() {
    setEditMode(false);
    setSearchParams({ create: "1" });
  }

  function openIncident(id: string) {
    setEditMode(false);
    setSearchParams({ incident: id });
  }

  function closeSheet() {
    setEditMode(false);
    setSearchParams({});
  }

  function handleModeChange(mode: IncidentSheetMode) {
    if (mode === "edit") {
      setEditMode(true);
      return;
    }
    if (mode === "view") setEditMode(false);
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setStatus("");
    setPriority("");
    setBusinessUnitId("");
    setOwnerId("");
    setPage(1);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, label } = pendingDelete;
    const row = listQuery.data?.items.find((item) => item.id === id);
    const result = await action.run("incident.delete", {
      save: () => deleteMutation.mutateAsync(id),
      confirmed: true,
      record: { ref: row?.reference },
      subtitle: row?.title ?? label,
      close: () => {
        setPendingDelete(null);
        if (incidentId === id) closeSheet();
      },
      errorMessage: "Unable to delete incident",
    });
    if (result.status === "error") setPendingDelete(null);
  }

  async function handleExport() {
    try {
      const blob = await reportMutation.mutateAsync();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "incidents-report.csv";
      anchor.click();
      URL.revokeObjectURL(url);
      notify.success("Incidents report downloaded");
    } catch (error) {
      notify.fromError(error, "Unable to download incidents report");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Incidents"
        description="Organisation incident register — raise, own, escalate, and resolve incidents."
        actions={
          view === "records" ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={reportMutation.isPending}
                onClick={() => void handleExport()}
              >
                <Download />
                Export
              </Button>
              <Button type="button" onClick={openCreate}>
                <Plus />
                Raise incident
              </Button>
            </div>
          ) : null
        }
      />
      <ModuleComplianceStrip module="incidents" />

      <ModuleViewTabs
        recordsLabel="Incidents"
        categoriesLabel="Categories"
        value={view}
        onChange={setView}
      />

      {view === "categories" ? (
        <TagsManagementPanel
          applicableModule="incidents"
          title="Incident categories"
          description="Classify incidents for reporting. Categories created here are available when raising or editing an incident."
        />
      ) : (
        <>
      {statsQuery.isSuccess ? (
        <IncidentStatsCards
          stats={statsQuery.data}
          activeStatus={status}
          onSelectStatus={(next) => {
            setPage(1);
            setStatus(next);
          }}
        />
      ) : null}

      <div className="ims-toolbar">
        <SearchInput
          placeholder="Search reference, title, or description"
          aria-label="Search incidents"
          containerClassName="min-w-[16rem] flex-1"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <select
          className="ims-select ims-field-sm w-auto min-w-[9rem]"
          value={status}
          aria-label="Filter by status"
          onChange={(event) => {
            setPage(1);
            setStatus(event.target.value as IncidentDisplayStatus | "");
          }}
        >
          <option value="">All statuses</option>
          {INCIDENT_STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto min-w-[7rem]"
          value={priority}
          aria-label="Filter by priority"
          onChange={(event) => {
            setPage(1);
            setPriority(event.target.value as IncidentPriority | "");
          }}
        >
          <option value="">All priorities</option>
          {INCIDENT_PRIORITIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto min-w-[10rem]"
          value={businessUnitId}
          aria-label="Filter by business unit"
          onChange={(event) => {
            setPage(1);
            setBusinessUnitId(event.target.value);
          }}
        >
          <option value="">All units</option>
          {(unitsQuery.data?.items ?? []).map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.name}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto min-w-[10rem]"
          value={ownerId}
          aria-label="Filter by owner"
          onChange={(event) => {
            setPage(1);
            setOwnerId(event.target.value);
          }}
        >
          <option value="">All owners</option>
          {(usersQuery.data?.items ?? []).map((row) => (
            <option key={row.user.id} value={row.user.id}>
              {row.user.name}
            </option>
          ))}
        </select>
        {hasFilters ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            Clear
          </Button>
        ) : null}
      </div>

      {listQuery.isLoading ? (
        <PageLoader label="Loading incidents…" />
      ) : null}

      {listQuery.isError ? <ErrorState error={listQuery.error} onRetry={() => listQuery.refetch()} retrying={listQuery.isFetching} /> : null}

      {listQuery.isSuccess && listQuery.data.total === 0 ? (
        <ModuleEmptyState
          module="incidents"
          state={hasFilters ? "no-results" : "first-use"}
          query={search || undefined}
          onPrimary={openCreate}
          onClearFilters={clearFilters}
        />
      ) : null}

      {listQuery.isSuccess && listQuery.data.items.length > 0 ? (
        <div className="ims-table-wrap">
          <table className="ims-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Title</th>
                <th>Unit</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Raised</th>
                <th>Owner</th>
                <th className="w-12 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {listQuery.data.items.map((incident) => (
                <EntityTableRow
                  key={incident.id}
                  celebrateId={incident.id}
                  onOpen={() => openIncident(incident.id)}
                >
                  <td className="font-mono text-xs text-muted-foreground">
                    {incident.reference}
                  </td>
                  <td className="max-w-[14rem] truncate font-medium">
                    {incident.title}
                  </td>
                  <td className="max-w-[9rem]">
                    <UnitCell unitId={incident.businessUnitId} />
                  </td>
                  <td>
                    <IncidentPriorityBadge priority={incident.priority} />
                  </td>
                  <td>
                    <IncidentStatusBadge status={incident.displayStatus} />
                  </td>
                  <td className="text-muted-foreground whitespace-nowrap">
                    {formatDate(incident.raisedOn)}
                  </td>
                  <td className="max-w-[10rem]">
                    <OwnerCell ownerId={incident.ownerId} />
                  </td>
                  <td className="text-right">
                    <RowActionsMenu
                      label={`Actions for ${incident.title}`}
                      actions={[
                        {
                          id: "details",
                          label: "Details",
                          icon: <Eye />,
                          onSelect: () => openIncident(incident.id),
                        },
                        ...(!incident.resolved.status
                          ? [
                              {
                                id: "delete",
                                label: "Delete",
                                icon: <Trash2 />,
                                variant: "destructive" as const,
                                onSelect: () =>
                                  setPendingDelete({
                                    id: incident.id,
                                    label: incident.title,
                                  }),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </td>
                </EntityTableRow>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {listQuery.isSuccess && listQuery.data.totalPages > 1 ? (
        <div className="ims-pagination">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </Button>
          <span className="ims-text-meta tabular-nums">
            Page {listQuery.data.page} of {listQuery.data.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= listQuery.data.totalPages}
            onClick={() =>
              setPage((current) =>
                Math.min(listQuery.data.totalPages, current + 1)
              )
            }
          >
            Next
          </Button>
        </div>
      ) : null}
        </>
      )}

      <IncidentSheet
        open={sheetOpen}
        mode={sheetMode}
        incidentId={incidentId}
        onOpenChange={(open) => {
          if (!open) closeSheet();
        }}
        onModeChange={handleModeChange}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete this incident?"
        description={
          pendingDelete
            ? `“${pendingDelete.label}” will be removed from the register.`
            : "This incident will be removed from the register."
        }
        confirmLabel="Delete incident"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

function ErrorState({
  error,
  onRetry,
  retrying,
}: {
  error: unknown;
  onRetry: () => unknown;
  retrying: boolean;
}) {
  if (isApiClientError(error)) {
    if (error.status === 403 || error.code === "FORBIDDEN") {
      return (
        <p className="ims-alert ims-alert-error" role="alert">
          You do not have permission to view incidents.
        </p>
      );
    }
  }
  return (
    <QueryErrorState
      what="incidents"
      error={error}
      onRetry={onRetry}
      retrying={retrying}
    />
  );
}
