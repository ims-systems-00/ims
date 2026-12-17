import { useEffect, useRef, useState } from "react";
import { Eye, Plus } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { TaskSheet, type TaskSheetMode } from "@/modules/tasks";
import { useTasksQuery } from "@/modules/tasks/hooks/use-tasks";
import { MANAGEMENT_REVIEWS_SOURCE_MODULE } from "../types";
import { PageLoader } from "@/shared/components/ims-loader";
import {
  ALICE_DRAFT_RING,
  AliceDraftNotice,
  useAliceDraftStore,
  useReviewDraft,
} from "@/modules/ai";
import type { TaskPriority } from "@/modules/tasks/types";

type ReviewRelatedTasksProps = {
  reviewId: string;
  businessUnitId?: string;
};

/**
 * Tasks linked via source.moduleType = managementreviews.
 */
export function ReviewRelatedTasks({
  reviewId,
  businessUnitId,
}: ReviewRelatedTasksProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  // An ALICE follow-up action for this review opens the create form, prefilled.
  const draft = useReviewDraft(["review_action_task"], reviewId);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const openedFor = useRef<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!draft || openedFor.current === draft.key) return;
    openedFor.current = draft.key;
    setTaskId(null);
    setEditMode(false);
    setCreateOpen(true);
    window.requestAnimationFrame(() =>
      sectionRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
    );
  }, [draft]);
  const drafted = draft?.draft.tasks?.[0];
  const draftDefaults = draft
    ? {
        name: drafted?.name ?? String(draft.draft.fields.name ?? ""),
        description: drafted?.description,
        dueDate: drafted?.dueDate,
        priority:
          typeof draft.draft.fields.priority === "string"
            ? (draft.draft.fields.priority as TaskPriority)
            : undefined,
        assigneeIds: drafted?.assigneeId ? [drafted.assigneeId] : undefined,
      }
    : undefined;

  const tasksQuery = useTasksQuery({
    page: 1,
    pageSize: 20,
    sourceModuleType: MANAGEMENT_REVIEWS_SOURCE_MODULE,
    sourceModuleId: reviewId,
    sort: "dueDate",
    sortDir: "asc",
  });

  const sheetOpen = createOpen || Boolean(taskId);
  const sheetMode: TaskSheetMode = createOpen
    ? "create"
    : editMode
      ? "edit"
      : "view";

  function openCreate() {
    setEditMode(false);
    setTaskId(null);
    setCreateOpen(true);
  }

  function openTask(id: string) {
    setCreateOpen(false);
    setEditMode(false);
    setTaskId(id);
  }

  function closeSheet() {
    setCreateOpen(false);
    setEditMode(false);
    setTaskId(null);
  }

  return (
    <section ref={sectionRef} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight">Linked tasks</h3>
        <Button type="button" size="sm" variant="outline" onClick={openCreate}>
          <Plus />
          Link task
        </Button>
      </div>

      {tasksQuery.isLoading ? (
        <PageLoader label="Loading tasks…" compact />
      ) : null}

      {tasksQuery.isError ? (
        <p className="ims-text-meta" role="alert">
          Unable to load linked tasks.
        </p>
      ) : null}

      {tasksQuery.isSuccess && tasksQuery.data.total === 0 ? (
        <p className="ims-text-meta">
          No tasks linked to this management review.
        </p>
      ) : null}

      {tasksQuery.isSuccess && tasksQuery.data.items.length > 0 ? (
        <ul className="space-y-2">
          {tasksQuery.data.items.map((task) => (
            <li
              key={task.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{task.name}</p>
                <p className="ims-text-meta">
                  {task.reference} · {task.status}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Open task ${task.name}`}
                onClick={() => openTask(task.id)}
              >
                <Eye />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <TaskSheet
        open={sheetOpen}
        mode={sheetMode}
        taskId={taskId}
        createSource={{
          moduleType: MANAGEMENT_REVIEWS_SOURCE_MODULE,
          moduleId: reviewId,
        }}
        createBusinessUnitId={businessUnitId}
        onOpenChange={(open) => {
          if (!open) closeSheet();
        }}
        onModeChange={(mode) => {
          if (mode === "edit") setEditMode(true);
          if (mode === "view") setEditMode(false);
        }}
        createDefaults={createOpen ? draftDefaults : undefined}
        createNotice={
          createOpen && draft ? <AliceDraftNotice draft={draft.draft} /> : undefined
        }
        createSubmitClassName={createOpen && draft ? ALICE_DRAFT_RING : undefined}
        onCreated={(task) => {
          if (draft) {
            markDraftSaved(draft.key, {
              reference: task.reference,
              href: `/tasks?task=${encodeURIComponent(task.id)}`,
            });
          }
          void tasksQuery.refetch();
        }}
      />
    </section>
  );
}
