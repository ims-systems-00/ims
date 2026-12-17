import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Eye,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { ModuleEmptyState } from "@/shared/components/module-empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { celebrate } from "@/shared/celebrate";
import { RowActionsMenu } from "@/shared/components/row-actions-menu";
import { SearchInput } from "@/shared/components/search-input";
import { PageHeader } from "@/shared/layout";
import { isApiClientError } from "@/shared/lib/http/errors";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useSessionSubjectId } from "@/security";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { UserLabel } from "@/modules/users";
import { TaskSheet, type TaskSheetMode } from "../components/task-sheet";
import {
  TaskPriorityBadge,
  TaskStatusBadge,
  TaskDueBadge,
} from "../components/task-badges";
import { taskDueState } from "../lib/task-due";
import {
  useCompleteTaskMutation,
  useDeleteTaskMutation,
  useTasksQuery,
} from "../hooks/use-tasks";
import {
  LIST_STATUS_PRESET_LABELS,
  LIST_STATUS_PRESETS,
  TASK_PRIORITIES,
  type ListStatusPreset,
  type TaskPriority,
} from "../types";
import { formatDate } from "@/shared/lib/format-date";
import { PageLoader } from "@/shared/components/ims-loader";
import {
  ALICE_DRAFT_RING,
  AliceDraftNotice,
  useAliceDraftStore,
  useTaskDraft,
} from "@/modules/ai";
import type { TaskCreateDefaults } from "../components/task-form";
import type { Task, TaskSource } from "../types";

type PendingDelete = { id: string; label: string };
type PendingComplete = { id: string; label: string };

function AssigneeSummary({
  assignees,
}: {
  assignees: Array<{ userId: string }>;
}) {
  if (assignees.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  if (assignees.length === 1) {
    return <UserLabel userId={assignees[0]!.userId} className="truncate" />;
  }
  return (
    <span className="text-muted-foreground">
      {assignees.length} assignees
    </span>
  );
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** An ALICE create or edit draft's fields, in the task form's shape. */
function draftDefaults(fields: Record<string, unknown>): TaskCreateDefaults {
  return {
    name: str(fields.name),
    description: str(fields.description),
    dueDate: str(fields.dueDate),
    priority: str(fields.priority) as TaskPriority | undefined,
    assigneeIds: Array.isArray(fields.assigneeIds) ? fields.assigneeIds.map(String) : undefined,
    teamPriority: typeof fields.teamPriority === "boolean" ? fields.teamPriority : undefined,
    businessUnitId: str(fields.businessUnitId),
  };
}

function draftSource(fields: Record<string, unknown>): TaskSource | undefined {
  const src = fields.source as Partial<TaskSource> | undefined;
  return src && str(src.moduleType) && str(src.moduleId)
    ? { moduleType: String(src.moduleType), moduleId: String(src.moduleId) }
    : undefined;
}

const DRAFT_ACTION = { update_task: "edit", complete_task: "complete", nudge_task: "nudge" } as const;
/** One-shot entry flags ALICE's card adds; the draft itself says what to do. */
const ENTRY_FLAGS = ["edit", "complete", "nudge"] as const;

/**
 * URL sheet state:
 * - `?create=1` → create sheet (prefilled from an ALICE create draft, if open)
 * - `?task=<id>` → view (edit is in-sheet local mode)
 * - `?task=<id>&edit=1|complete=1|nudge=1` → ALICE's card: edit opens the form,
 *   complete and nudge ring that button. The flag is dropped once read.
 */
export function TasksListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [statusPreset, setStatusPreset] = useState<ListStatusPreset | "">(
    ""
  );
  const [priority, setPriority] = useState<TaskPriority | "">("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueBefore, setDueBefore] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null
  );
  const [pendingComplete, setPendingComplete] =
    useState<PendingComplete | null>(null);

  const subjectId = useSessionSubjectId() ?? "";

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  const createOpen = searchParams.get("create") === "1";
  const taskId = searchParams.get("task");

  // ALICE drafts: create for the create sheet, the rest for this task only.
  const createDraft = useTaskDraft(["create_task"]);
  const taskDraft = useTaskDraft(["update_task", "complete_task", "nudge_task"], taskId ?? null);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const savedDraft = (key: string) => (task: Task) =>
    markDraftSaved(key, { reference: task.reference, href: `/tasks?task=${encodeURIComponent(task.id)}` });

  useEffect(() => {
    if (!ENTRY_FLAGS.some((f) => searchParams.has(f))) return;
    if (searchParams.get("edit") === "1") setEditMode(true);
    const next = new URLSearchParams(searchParams);
    for (const f of ENTRY_FLAGS) next.delete(f);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // A new edit draft for the open task puts the sheet in edit mode.
  useEffect(() => {
    if (taskDraft?.draft.kind === "update_task") setEditMode(true);
  }, [taskDraft?.key, taskDraft?.draft.kind]);
  const sheetOpen = createOpen || Boolean(taskId);
  const sheetMode: TaskSheetMode = createOpen
    ? "create"
    : editMode
      ? "edit"
      : "view";

  const queryParams = useMemo(
    () => ({
      page,
      pageSize: 10,
      search: search || undefined,
      statusPreset: statusPreset || undefined,
      priority: priority || undefined,
      assigneeId: assigneeId || undefined,
      dueBefore: dueBefore
        ? new Date(`${dueBefore}T23:59:59.999Z`).toISOString()
        : undefined,
      sort: "createdOn" as const,
      sortDir: "desc" as const,
    }),
    [page, search, statusPreset, priority, assigneeId, dueBefore]
  );

  const listQuery = useTasksQuery(queryParams);
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const deleteMutation = useDeleteTaskMutation();
  const action = useSheetAction();
  const completeMutation = useCompleteTaskMutation({
    onConfirmed: async (task) => {
      // Tick the row and let it settle before the refetch moves it.
      setPendingComplete(null);
      celebrate.small(celebrate.target(task.id), { settle: true });
      await celebrate.settle();
    },
  });

  const hasFilters = Boolean(
    search || statusPreset || priority || assigneeId || dueBefore
  );

  function openCreate() {
    setEditMode(false);
    setSearchParams({ create: "1" });
  }

  function openTask(id: string) {
    setEditMode(false);
    setSearchParams({ task: id });
  }

  function closeSheet() {
    setEditMode(false);
    setSearchParams({});
  }

  function handleModeChange(mode: TaskSheetMode) {
    if (mode === "edit") {
      setEditMode(true);
      return;
    }
    if (mode === "view") {
      setEditMode(false);
    }
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setStatusPreset("");
    setPriority("");
    setAssigneeId("");
    setDueBefore("");
    setPage(1);
  }

  function rowRecord(id: string) {
    return listQuery.data?.items.find((item) => item.id === id);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, label } = pendingDelete;
    const row = rowRecord(id);
    const result = await action.run("task.delete", {
      save: () => deleteMutation.mutateAsync(id),
      confirmed: true,
      record: { ref: row?.reference },
      subtitle: row?.name ?? label,
      close: () => {
        setPendingDelete(null);
        if (taskId === id) closeSheet();
      },
      errorMessage: "Unable to delete task",
    });
    if (result.status === "error") setPendingDelete(null);
  }

  async function confirmComplete() {
    if (!pendingComplete) return;
    const { id, label } = pendingComplete;
    const row = rowRecord(id);
    // The row ticks first (onConfirmed), then the popup says what happened.
    const result = await action.run("task.complete", {
      save: () => completeMutation.mutateAsync(id),
      confirmed: true,
      record: { ref: row?.reference },
      subtitle: row?.name ?? label,
      close: () => setPendingComplete(null),
      errorMessage: "Unable to complete task",
    });
    if (result.status === "error") setPendingComplete(null);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tasks"
        description="Create, assign, accept, and complete work items across the organisation."
        actions={
          <Button type="button" onClick={openCreate}>
            <Plus />
            Create task
          </Button>
        }
      />

      <div className="ims-toolbar">
        <SearchInput
          placeholder="Search reference, name, or description"
          aria-label="Search tasks"
          containerClassName="min-w-[16rem] flex-1"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <select
          className="ims-select ims-field-sm w-auto min-w-[10rem]"
          value={statusPreset}
          aria-label="Filter by status preset"
          onChange={(event) => {
            setPage(1);
            setStatusPreset(event.target.value as ListStatusPreset | "");
          }}
        >
          <option value="">All statuses</option>
          {LIST_STATUS_PRESETS.map((preset) => (
            <option key={preset} value={preset}>
              {LIST_STATUS_PRESET_LABELS[preset]}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto min-w-[8rem]"
          value={priority}
          aria-label="Filter by priority"
          onChange={(event) => {
            setPage(1);
            setPriority(event.target.value as TaskPriority | "");
          }}
        >
          <option value="">All priorities</option>
          {TASK_PRIORITIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto min-w-[10rem]"
          value={assigneeId}
          aria-label="Filter by assignee"
          onChange={(event) => {
            setPage(1);
            setAssigneeId(event.target.value);
          }}
        >
          <option value="">All assignees</option>
          {(usersQuery.data?.items ?? []).map((row) => (
            <option key={row.user.id} value={row.user.id}>
              {row.user.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          className="ims-field ims-field-sm w-auto"
          value={dueBefore}
          aria-label="Due before"
          onChange={(event) => {
            setPage(1);
            setDueBefore(event.target.value);
          }}
        />
        {hasFilters ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            Clear
          </Button>
        ) : null}
      </div>

      {listQuery.isLoading ? (
        <PageLoader label="Loading tasks…" />
      ) : null}

      {listQuery.isError ? <ErrorState error={listQuery.error} /> : null}

      {listQuery.isSuccess && listQuery.data.total === 0 ? (
        <ModuleEmptyState
          module="tasks"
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
                <th>Task</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Due</th>
                <th>Assignees</th>
                <th className="w-12 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {listQuery.data.items.map((task) => {
                const canDelete = task.createdBy === subjectId;
                const canComplete =
                  task.status !== "Complete" &&
                  (task.createdBy === subjectId ||
                    task.assignees.some((a) => a.userId === subjectId));

                return (
                  <EntityTableRow
                    key={task.id}
                    celebrateId={task.id}
                    onOpen={() => openTask(task.id)}
                  >
                    <td className="font-mono text-xs text-muted-foreground">
                      {task.reference}
                    </td>
                    <td className="max-w-[16rem]">
                      <div className="truncate font-medium">{task.name}</div>
                      {task.teamPriority ? (
                        <div className="ims-text-meta">Team</div>
                      ) : null}
                    </td>
                    <td>
                      <TaskPriorityBadge priority={task.priority} />
                    </td>
                    <td>
                      <TaskStatusBadge status={task.status} />
                    </td>
                    <td className="text-muted-foreground whitespace-nowrap">
                      {formatDate(task.dueDate)}
                      {taskDueState(task) === "overdue" ? (
                        <span className="ml-2 align-middle">
                          <TaskDueBadge task={task} />
                        </span>
                      ) : null}
                    </td>
                    <td className="max-w-[10rem]">
                      <AssigneeSummary assignees={task.assignees} />
                    </td>
                    <td className="text-right">
                      <RowActionsMenu
                        label={`Actions for ${task.name}`}
                        actions={[
                          {
                            id: "details",
                            label: "Details",
                            icon: <Eye />,
                            onSelect: () => openTask(task.id),
                          },
                          ...(canComplete
                            ? [
                                {
                                  id: "complete",
                                  label: "Complete",
                                  icon: <CheckCircle2 />,
                                  onSelect: () =>
                                    setPendingComplete({
                                      id: task.id,
                                      label: task.name,
                                    }),
                                },
                              ]
                            : []),
                          ...(canDelete
                            ? [
                                {
                                  id: "delete",
                                  label: "Delete",
                                  icon: <Trash2 />,
                                  variant: "destructive" as const,
                                  onSelect: () =>
                                    setPendingDelete({
                                      id: task.id,
                                      label: task.name,
                                    }),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </td>
                  </EntityTableRow>
                );
              })}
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

      <TaskSheet
        open={sheetOpen}
        mode={sheetMode}
        taskId={taskId}
        subjectId={subjectId}
        onOpenChange={(open) => {
          if (!open) closeSheet();
        }}
        onModeChange={handleModeChange}
        createDefaults={createOpen && createDraft ? draftDefaults(createDraft.draft.fields) : undefined}
        createSource={createOpen && createDraft ? draftSource(createDraft.draft.fields) : undefined}
        createNotice={createOpen && createDraft ? <AliceDraftNotice draft={createDraft.draft} /> : undefined}
        createSubmitClassName={createOpen && createDraft ? ALICE_DRAFT_RING : undefined}
        createKey={createDraft?.key}
        onCreated={createDraft ? savedDraft(createDraft.key) : undefined}
        draft={
          taskDraft && !createOpen
            ? {
                key: taskDraft.key,
                action: DRAFT_ACTION[taskDraft.draft.kind as keyof typeof DRAFT_ACTION],
                notice: (
                  <AliceDraftNotice draft={taskDraft.draft} compact={taskDraft.draft.kind !== "update_task"} />
                ),
                ringClassName: ALICE_DRAFT_RING,
                editDefaults:
                  taskDraft.draft.kind === "update_task" ? draftDefaults(taskDraft.draft.fields) : undefined,
                onDone: savedDraft(taskDraft.key),
              }
            : undefined
        }
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete this task?"
        description={
          pendingDelete
            ? `“${pendingDelete.label}” will be removed from the register.`
            : "This task will be removed from the register."
        }
        confirmLabel="Delete task"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={Boolean(pendingComplete)}
        onOpenChange={(open) => {
          if (!open) setPendingComplete(null);
        }}
        title="Mark task complete?"
        tone="default"
        description={
          pendingComplete
            ? `“${pendingComplete.label}” will be locked from further edits.`
            : "Completed tasks cannot be edited."
        }
        confirmLabel="Mark complete"
        pending={completeMutation.isPending}
        onConfirm={() => void confirmComplete()}
      />
    </div>
  );
}

function ErrorState({ error }: { error: unknown }) {
  if (isApiClientError(error)) {
    if (error.status === 403 || error.code === "FORBIDDEN") {
      return (
        <p className="ims-alert ims-alert-error" role="alert">
          You do not have permission to view tasks.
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
      Unable to load tasks.
    </p>
  );
}
