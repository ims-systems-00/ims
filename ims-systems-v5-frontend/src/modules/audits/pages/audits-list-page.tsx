import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ClipboardCheck, Eye, Plus, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { EmptyState } from "@/shared/components/empty-state";
import { ModuleEmptyState } from "@/shared/components/module-empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { RowActionsMenu } from "@/shared/components/row-actions-menu";
import { SearchInput } from "@/shared/components/search-input";
import { PageHeader } from "@/shared/layout";
import { isApiClientError } from "@/shared/lib/http/errors";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { useUserQuery, useUsersQuery } from "@/modules/users/hooks/use-users";
import { AuditSheet, type AuditSheetMode } from "../components/audit-sheet";
import {
  AuditIntervalBadge,
  AuditStatusBadge,
} from "../components/audit-badges";
import { AuditStatsCards } from "../components/audit-stats-cards";
import {
  useAuditsQuery,
  useAuditStatsQuery,
  useDeleteAuditMutation,
} from "../hooks/use-audits";
import {
  AUDIT_STATUS_OPTIONS,
  type AuditDisplayStatus,
  type AuditType,
} from "../types";
import { useSetupSignal } from "@/modules/setup-guide";
import { PageLoader } from "@/shared/components/ims-loader";
import { ModuleComplianceStrip } from "@/modules/live-compliance";
import { useCelebrate } from "@/shared/celebrate";
import type { ScheduleFilter } from "@/shared/lib/schedule-state";
import { ScheduleDateCell } from "@/shared/components/schedule-date-cell";

type PendingDelete = { id: string; label: string };

function AuditorCell({ auditorId }: { auditorId?: string }) {
  const query = useUserQuery(auditorId, Boolean(auditorId));
  if (!auditorId) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="truncate">
      {query.data?.user.name ?? auditorId.slice(0, 8)}
    </span>
  );
}

function UnitCell({ unitId }: { unitId?: string }) {
  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  if (!unitId) return <span className="text-muted-foreground">—</span>;
  const name = unitsQuery.data?.items.find((u) => u.id === unitId)?.name;
  return <span className="truncate">{name ?? unitId.slice(0, 8)}</span>;
}

type AuditsListPageProps = {
  auditType: AuditType;
};

/**
 * URL sheet state:
 * - `?create=1` → schedule sheet
 * - `?audit=<id>` → view (edit is in-sheet local mode)
 */
export function AuditsListPage({ auditType }: AuditsListPageProps) {
  const c = useCelebrate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<AuditDisplayStatus | "">("");
  const [schedule, setSchedule] = useState<ScheduleFilter | "">("");
  const [businessUnitId, setBusinessUnitId] = useState("");
  const [auditorId, setAuditorId] = useState("");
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

  const createOpen = searchParams.get("create") === "1";
  const auditId = searchParams.get("audit");
  const sheetOpen = createOpen || Boolean(auditId);
  const sheetMode: AuditSheetMode = createOpen
    ? "create"
    : editMode
      ? "edit"
      : "view";

  useSetupSignal("audits.create-opened", createOpen);

  const queryParams = useMemo(
    () => ({
      page,
      pageSize: 10,
      type: auditType,
      search: search || undefined,
      status: schedule ? undefined : status || undefined,
      schedule: schedule || undefined,
      businessUnitIds: businessUnitId ? [businessUnitId] : undefined,
      auditorIds: auditorId ? [auditorId] : undefined,
      sort: "startDate" as const,
      sortDir: "desc" as const,
    }),
    [page, auditType, search, status, schedule, businessUnitId, auditorId]
  );

  const listQuery = useAuditsQuery(queryParams);
  const statsQuery = useAuditStatsQuery(auditType);
  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const deleteMutation = useDeleteAuditMutation();
  const action = useSheetAction();

  const hasFilters = Boolean(
    search || status || schedule || businessUnitId || auditorId
  );

  function openCreate() {
    setEditMode(false);
    setSearchParams({ create: "1" });
  }

  function openAudit(id: string) {
    setEditMode(false);
    setSearchParams({ audit: id });
  }

  function closeSheet() {
    setEditMode(false);
    setSearchParams({});
  }

  function handleModeChange(mode: AuditSheetMode) {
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
    setSchedule("");
    setBusinessUnitId("");
    setAuditorId("");
    setPage(1);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, label } = pendingDelete;
    const row = listQuery.data?.items.find((item) => item.id === id);
    const result = await action.run("audit.delete", {
      save: () => deleteMutation.mutateAsync(id),
      confirmed: true,
      record: { ref: row?.reference },
      subtitle: row?.title ?? label,
      close: () => {
        setPendingDelete(null);
        if (auditId === id) closeSheet();
      },
      errorMessage: "Unable to delete audit",
    });
    if (result.status === "error") setPendingDelete(null);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${auditType} Audits`}
        description={`Organisation ${auditType.toLowerCase()} audit register — schedule, conduct, and complete audits.`}
        actions={
          <Button type="button" data-tour="audits.create" onClick={openCreate}>
            <Plus />
            Schedule audit
          </Button>
        }
      />
      <ModuleComplianceStrip module="audits" />

      {statsQuery.isSuccess ? (
        <AuditStatsCards
          stats={statsQuery.data}
          metricPrefix={auditType === "Internal" ? "audits" : undefined}
          active={schedule || status}
          onSelect={(next) => {
            setPage(1);
            if (next === "" || next === "Scheduled" || next === "Completed") {
              setStatus(next);
              setSchedule("");
            } else {
              setSchedule(next);
              setStatus("");
            }
          }}
        />
      ) : null}

      <div className="ims-toolbar">
        <SearchInput
          placeholder="Search reference, title, or focus area"
          aria-label="Search audits"
          containerClassName="min-w-[16rem] flex-1"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <select
          className="ims-select ims-field-sm w-auto min-w-[9rem]"
          value={status}
          aria-label="Filter by status"
          disabled={Boolean(schedule)}
          onChange={(event) => {
            setPage(1);
            setStatus(event.target.value as AuditDisplayStatus | "");
          }}
        >
          <option value="">All statuses</option>
          {AUDIT_STATUS_OPTIONS.map((option) => (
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
          value={auditorId}
          aria-label="Filter by auditor"
          onChange={(event) => {
            setPage(1);
            setAuditorId(event.target.value);
          }}
        >
          <option value="">All auditors</option>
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
        <PageLoader label="Loading audits…" />
      ) : null}

      {listQuery.isError ? <ErrorState error={listQuery.error} /> : null}

      {listQuery.isSuccess && listQuery.data.total === 0 ? (
        auditType === "Internal" ? (
          <ModuleEmptyState
            module="audits"
            state={hasFilters ? "no-results" : "first-use"}
            query={search || undefined}
            onPrimary={openCreate}
            primaryTourId="audits.create"
            onClearFilters={clearFilters}
          />
        ) : (
          <EmptyState
            icon={<ClipboardCheck />}
            title={
              hasFilters
                ? "No audits match your filters"
                : `No ${auditType.toLowerCase()} audits scheduled yet`
            }
            description={
              hasFilters
                ? "Try clearing filters or adjusting your search."
                : "Schedule an audit to start the register."
            }
            action={
              hasFilters ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  data-tour="audits.create"
                  onClick={openCreate}
                >
                  <Plus />
                  Schedule audit
                </Button>
              )
            }
          />
        )
      ) : null}

      {listQuery.isSuccess && listQuery.data.items.length > 0 ? (
        <div className="ims-table-wrap">
          <table className="ims-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Title</th>
                <th>Unit</th>
                <th>Compliance body</th>
                <th>Auditor</th>
                <th>Status</th>
                <th>Schedule</th>
                <th>Interval</th>
                <th className="w-12 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {listQuery.data.items.map((audit) => (
                <EntityTableRow
                  key={audit.id}
                  celebrateId={audit.id}
                  onOpen={() => openAudit(audit.id)}
                >
                  <td className="font-mono text-xs text-muted-foreground">
                    {audit.reference}
                  </td>
                  <td className="max-w-[14rem] truncate font-medium">
                    {audit.title}
                  </td>
                  <td className="max-w-[9rem]">
                    <UnitCell unitId={audit.businessUnitId} />
                  </td>
                  <td className="max-w-[9rem]">
                    <UnitCell unitId={audit.complianceBodyId} />
                  </td>
                  <td className="max-w-[10rem]">
                    <AuditorCell auditorId={audit.auditorId} />
                  </td>
                  <td>
                    <AuditStatusBadge status={audit.displayStatus} />
                  </td>
                  <td className="text-muted-foreground whitespace-nowrap">
                    <ScheduleDateCell
                      completed={audit.completed.status}
                      date={audit.startDate}
                    />
                  </td>
                  <td>
                    <AuditIntervalBadge interval={audit.interval} />
                  </td>
                  <td className="text-right">
                    <RowActionsMenu
                      label={`Actions for ${audit.title}`}
                      actions={[
                        {
                          id: "details",
                          label: "Details",
                          icon: <Eye />,
                          onSelect: () => openAudit(audit.id),
                        },
                        ...(!audit.completed.status
                          ? [
                              {
                                id: "delete",
                                label: "Delete",
                                icon: <Trash2 />,
                                variant: "destructive" as const,
                                onSelect: () =>
                                  setPendingDelete({
                                    id: audit.id,
                                    label: audit.title,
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

      <AuditSheet
        open={sheetOpen}
        mode={sheetMode}
        auditId={auditId}
        auditType={auditType}
        onOpenChange={(open) => {
          if (!open) closeSheet();
        }}
        onModeChange={handleModeChange}
        onCreated={(_count, ids) => {
          // Runs once the "Audit scheduled" popup closes: stamp the new row.
          void c.nextFrame().then(() =>
            c.medium(c.target(ids[0]), { stamp: "Scheduled", points: true, silent: true })
          );
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete this audit?"
        description={
          pendingDelete
            ? `“${pendingDelete.label}” will be removed from the register.`
            : "This audit will be removed from the register."
        }
        confirmLabel="Delete audit"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

function ErrorState({ error }: { error: unknown }) {
  if (isApiClientError(error)) {
    if (error.status === 403 || error.code === "FORBIDDEN") {
      return (
        <p className="ims-alert ims-alert-error" role="alert">
          You do not have permission to view audits.
        </p>
      );
    }
    return (
      <p className="ims-alert ims-alert-error" role="alert">
        {error.message}
      </p>
    );
  }
  return (
    <p className="ims-alert ims-alert-error" role="alert">
      Unable to load audits.
    </p>
  );
}

export function InternalAuditsListPage() {
  return <AuditsListPage auditType="Internal" />;
}

export function ExternalAuditsListPage() {
  return <AuditsListPage auditType="External" />;
}
