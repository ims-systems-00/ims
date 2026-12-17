import { useEffect, useState, type ReactNode } from "react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http/errors";
import { notify } from "@/shared/lib/toast";
import { formatDate } from "@/shared/lib/format-date";
import { celebrate } from "@/shared/celebrate";
import { useSessionSubjectId } from "@/security";
import {
  ActivityTimeline,
  SheetPanelTabs,
} from "@/modules/activities";
import {
  useAcceptTaskMutation,
  useCompleteTaskMutation,
  useCreateTaskMutation,
  useDeclineTaskMutation,
  useDeleteTaskMutation,
  useNudgeTaskMutation,
  useRemoveTaskAttachmentMutation,
  useTaskQuery,
  useUpdateTaskMutation,
} from "../hooks/use-tasks";
import type {
  CreateTaskInput,
  Task,
  TaskSource,
  UpdateTaskInput,
} from "../types";
import { TaskDetails, TaskDetailsLoading } from "./task-details";
import {
  TaskForm,
  TaskFormActions,
  type TaskCreateDefaults,
  type TaskEditDefaults,
} from "./task-form";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";

export type TaskSheetMode = "create" | "view" | "edit";

type TaskSheetProps = {
  open: boolean;
  mode: TaskSheetMode;
  taskId?: string | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: TaskSheetMode) => void;
  /** Called with the saved task once it is created. */
  onCreated?: (task: Task) => void;
  onDeleted?: () => void;
  /** Override current subject for tests / future auth wiring. */
  subjectId?: string;
  /** Optional source link when creating a task from another module. */
  createSource?: TaskSource;
  /** Optional default business unit when creating from another module. */
  createBusinessUnitId?: string;
  /** Prefill create form fields (e.g. Alice suggestion text, or an ALICE draft). */
  createDefaults?: TaskCreateDefaults;
  /** Shown above the create form (e.g. what ALICE filled in). */
  createNotice?: ReactNode;
  /** Extra classes for the Create task button (e.g. the ALICE draft ring). */
  createSubmitClassName?: string;
  /** Remounts the create form when it changes (a new ALICE draft while it is open). */
  createKey?: string;
  /**
   * An ALICE draft on an existing task: edit prefills the form, complete and
   * nudge ring that button. Nothing happens until the user presses it.
   */
  draft?: {
    key: string;
    action: "edit" | "complete" | "nudge";
    notice: ReactNode;
    ringClassName: string;
    editDefaults?: TaskEditDefaults;
    /** Called with the saved task once the drafted action is done. */
    onDone: (task: Task) => void;
  };
};

function isCreator(task: Task, subjectId: string): boolean {
  return task.createdBy === subjectId;
}

function isAssignee(task: Task, subjectId: string): boolean {
  return task.assignees.some((a) => a.userId === subjectId);
}

function pendingAssignee(task: Task, subjectId: string): boolean {
  return task.assignees.some(
    (a) => a.userId === subjectId && a.acceptance === "Pending"
  );
}

function nudgeCooling(task: Task): boolean {
  return (
    task.nextNudgeAt != null &&
    new Date(task.nextNudgeAt).getTime() > Date.now()
  );
}

/**
 * Reusable create / view / edit sheet for Tasks.
 * Prefer this from the Tasks list and any future module embeddings.
 */
function peopleCount(n: number): string | undefined {
  if (n <= 0) return undefined;
  return n === 1 ? "1 person" : `${n} people`;
}

/** "management-reviews" → "management review". */
/** Source module types whose plain name is not the type with the "s" dropped. */
const SOURCE_LABELS: Record<string, string> = { managementreviews: "management review" };

function sourceLabel(moduleType: string | undefined): string | undefined {
  if (!moduleType) return undefined;
  if (SOURCE_LABELS[moduleType]) return SOURCE_LABELS[moduleType];
  return moduleType.replace(/[-_]/g, " ").replace(/s$/, "");
}

export function TaskSheet({
  open,
  mode,
  taskId,
  onOpenChange,
  onModeChange,
  onCreated,
  onDeleted,
  subjectId: subjectIdProp,
  createSource,
  createBusinessUnitId,
  createDefaults,
  createNotice,
  createSubmitClassName,
  createKey,
  draft,
}: TaskSheetProps) {
  const sessionSubjectId = useSessionSubjectId();
  const subjectId = subjectIdProp ?? sessionSubjectId ?? "";
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("details");

  useEffect(() => {
    if (!open || mode !== "view") setPanelTab("details");
  }, [open, mode, taskId]);

  const taskQuery = useTaskQuery(
    mode === "create" ? undefined : (taskId ?? undefined)
  );
  const action = useSheetAction();
  const createMutation = useCreateTaskMutation();
  const updateMutation = useUpdateTaskMutation(taskId ?? "");
  const deleteMutation = useDeleteTaskMutation();
  const acceptMutation = useAcceptTaskMutation();
  const declineMutation = useDeclineTaskMutation();
  const completeMutation = useCompleteTaskMutation({
    // Pip + tick on the list row behind the sheet (if it is on screen).
    onConfirmed: (completedTask) => {
      celebrate.small(celebrate.target(completedTask.id));
    },
  });
  const nudgeMutation = useNudgeTaskMutation();
  const removeAttachmentMutation = useRemoveTaskAttachmentMutation(
    taskId ?? ""
  );

  const task = taskQuery.data;
  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    acceptMutation.isPending ||
    declineMutation.isPending ||
    completeMutation.isPending ||
    nudgeMutation.isPending ||
    removeAttachmentMutation.isPending;

  const completed = task?.status === "Complete";
  const creator = task ? isCreator(task, subjectId) : false;
  const assignee = task ? isAssignee(task, subjectId) : false;
  const canAcceptDecline = task
    ? !completed && pendingAssignee(task, subjectId)
    : false;
  const canComplete = task ? !completed && (creator || assignee) : false;
  const canDelete = task ? creator : false;
  const canEdit = task ? !completed : false;
  const canEditAssignment = task ? creator : true;
  const canNudge = task ? !completed && !nudgeCooling(task) : false;

  async function handleCreate(values: CreateTaskInput | UpdateTaskInput) {
    const payload: CreateTaskInput = {
      ...(values as CreateTaskInput),
      ...(createSource ? { source: createSource } : {}),
      ...(createBusinessUnitId && !(values as CreateTaskInput).businessUnitId
        ? { businessUnitId: createBusinessUnitId }
        : {}),
    };
    const result = await action.run("task.create", {
      save: () => createMutation.mutateAsync(payload),
      fromSaved: (saved: Task) => ({
        ref: saved.reference,
        assignees: peopleCount(saved.assignees.length),
        due: saved.dueDate ? formatDate(saved.dueDate) : undefined,
        source: sourceLabel(saved.source?.moduleType),
      }),
      subtitle: (saved) => saved.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to create task",
    });
    if (result.status === "saved") onCreated?.(result.saved);
  }

  async function handleUpdate(values: CreateTaskInput | UpdateTaskInput) {
    const result = await action.run("task.update", {
      save: () => updateMutation.mutateAsync(values as UpdateTaskInput),
      close: () => onModeChange("view"),
      errorMessage: "Unable to update task",
    });
    if (result.status === "saved" && draft?.action === "edit") draft.onDone(result.saved);
  }

  async function confirmDelete() {
    if (!taskId) return;
    const result = await action.run("task.delete", {
      save: () => deleteMutation.mutateAsync(taskId),
      confirmed: true,
      record: { ref: task?.reference },
      subtitle: task?.name,
      close: () => {
        setDeleteOpen(false);
        onDeleted?.();
        onOpenChange(false);
      },
      errorMessage: "Unable to delete task",
      stay: true,
    });
    if (result.status === "error") setDeleteOpen(false);
  }

  async function confirmComplete() {
    if (!taskId) return;
    // The ConfirmDialog has already asked; done closes the panel (R5 / L20).
    const result = await action.run("task.complete", {
      save: () => completeMutation.mutateAsync(taskId),
      confirmed: true,
      record: { ref: task?.reference },
      subtitle: task?.name,
      close: () => {
        setCompleteOpen(false);
        onOpenChange(false);
      },
      errorMessage: "Unable to complete task",
    });
    if (result.status === "error") setCompleteOpen(false);
    if (result.status === "saved" && draft?.action === "complete") draft.onDone(result.saved);
  }

  async function handleAccept() {
    if (!taskId) return;
    await action.run("task.accept", {
      save: () => acceptMutation.mutateAsync(taskId),
      record: { title: task?.name },
      subtitle: task?.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to accept assignment",
    });
  }

  async function handleDecline() {
    if (!taskId) return;
    await action.run("task.decline", {
      save: () => declineMutation.mutateAsync(taskId),
      record: { title: task?.name },
      subtitle: task?.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to decline assignment",
    });
  }

  async function handleNudge() {
    if (!taskId) return;
    const result = await action.run("task.nudge", {
      save: () => nudgeMutation.mutateAsync(taskId),
      record: { ref: task?.reference },
      subtitle: task?.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to nudge assignees",
    });
    if (result.status === "saved" && draft?.action === "nudge") draft.onDone(result.saved);
  }

  async function handleRemoveAttachment(attachmentId: string) {
    if (!taskId) return;
    try {
      await removeAttachmentMutation.mutateAsync(attachmentId);
      notify.success("Attachment removed");
    } catch (error) {
      notify.fromError(error, "Unable to remove attachment");
    }
  }

  const title =
    mode === "create"
      ? "Create task"
      : mode === "edit"
        ? "Edit task"
        : task
          ? task.name
          : "Task";

  const description =
    mode === "create"
      ? "Define work, assign people or a unit, and set a due date."
      : mode === "edit"
        ? completed
          ? "Completed tasks cannot be edited."
          : "Update task details. Assignment fields are limited for non-creators."
        : task?.reference;

  const formId = mode === "create" ? "task-create" : "task-edit";
  const ring = (which: "edit" | "complete" | "nudge") =>
    draft?.action === which ? draft.ringClassName : undefined;

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        footer={
          mode === "create" ? (
            <TaskFormActions
              formId={formId}
              submitLabel="Create task"
              pending={pending}
              onCancel={() => onOpenChange(false)}
              submitClassName={createSubmitClassName}
            />
          ) : mode === "edit" ? (
            completed ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onModeChange("view")}
              >
                Back
              </Button>
            ) : (
              <TaskFormActions
                formId={formId}
                submitLabel="Save"
                pending={pending}
                onCancel={() => onModeChange("view")}
                submitClassName={ring("edit")}
              />
            )
          ) : task ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              {canAcceptDecline ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => void handleDecline()}
                  >
                    Decline
                  </Button>
                  <Button
                    type="button"
                    disabled={pending}
                    onClick={() => void handleAccept()}
                  >
                    Accept
                  </Button>
                </>
              ) : null}
              {canNudge ? (
                <Button
                  type="button"
                  variant="outline"
                  className={ring("nudge")}
                  disabled={pending}
                  onClick={() => void handleNudge()}
                >
                  Nudge
                </Button>
              ) : null}
              {canComplete ? (
                <Button
                  type="button"
                  variant="outline"
                  className={ring("complete")}
                  disabled={pending}
                  onClick={() => setCompleteOpen(true)}
                >
                  Complete
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={pending}
                  onClick={() => setDeleteOpen(true)}
                >
                  Delete
                </Button>
              ) : null}
              {canEdit ? (
                <Button type="button" onClick={() => onModeChange("edit")}>
                  Edit
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {mode === "create" ? (
          <TaskForm
            key={createKey ?? "create"}
            mode="create"
            formId={formId}
            pending={pending}
            hideActions
            createDefaults={createDefaults}
            notice={createNotice}
            submitLabel="Create task"
            onSubmit={handleCreate}
          />
        ) : null}

        {mode !== "create" && taskQuery.isLoading ? (
          <TaskDetailsLoading />
        ) : null}

        {mode !== "create" && taskQuery.isError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {isApiClientError(taskQuery.error)
              ? taskQuery.error.message
              : "Unable to load task"}
          </p>
        ) : null}

        {mode === "view" && task ? (
          <>
            {draft && draft.action !== "edit" ? draft.notice : null}
            <SheetPanelTabs
              tabs={[
                { id: "details", label: "Details" },
                { id: "activity", label: "Activity" },
              ]}
              value={panelTab}
              onChange={setPanelTab}
            />
            {panelTab === "details" ? (
              <TaskDetails
                task={task}
                onRemoveAttachment={
                  !completed
                    ? (id) => handleRemoveAttachment(id)
                    : undefined
                }
              />
            ) : null}
            {panelTab === "activity" ? (
              <ActivityTimeline
                moduleType="tasks"
                moduleId={task.id}
                readOnly={completed}
                subjectId={subjectId}
                title="Activity"
              />
            ) : null}
          </>
        ) : null}

        {mode === "edit" && task ? (
          completed ? (
            <p className="ims-alert ims-alert-info" role="status">
              This task is complete and cannot be updated.
            </p>
          ) : (
            <TaskForm
              key={draft?.action === "edit" ? draft.key : "task"}
              mode="edit"
              formId={formId}
              editDefaults={draft?.action === "edit" ? draft.editDefaults : undefined}
              notice={draft?.action === "edit" ? draft.notice : undefined}
              pending={pending}
              hideActions
              initialTask={task}
              canEditAssignment={canEditAssignment}
              submitLabel="Save"
              onSubmit={handleUpdate}
            />
          )
        ) : null}
      </AppSheet>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this task?"
        description="The task will be removed from your register. This cannot be undone from the UI."
        confirmLabel="Delete task"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="Mark task complete?"
        description="Completed tasks cannot be edited. Assignees will no longer be able to accept or decline."
        confirmLabel="Mark complete"
        tone="default"
        pending={completeMutation.isPending || action.pending}
        onConfirm={() => void confirmComplete()}
      />
    </>
  );
}

/** Alias matching the reusable details sheet naming used across modules. */
export { TaskSheet as TaskDetailsSheet };
