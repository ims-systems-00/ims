import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  FilePenLine,
  ListTodo,
  Loader2,
  Megaphone,
  ShieldAlert,
  Siren,
  X,
} from "lucide-react";
// Deep imports: the risks, incidents and tasks modules import ALICE too.
import { useEscalateRiskMutation } from "@/modules/risks/hooks/use-risks";
import { useEscalateIncidentMutation } from "@/modules/incidents/hooks/use-incidents";
import { useCreateTaskMutation } from "@/modules/tasks/hooks/use-tasks";
import type { Task } from "@/modules/tasks/types";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { cn } from "@/shared/lib/utils";
import { registerDraftKey, useAliceDraftStore } from "../store/use-alice-draft-store";
import { useAliceChatStore } from "../store/use-alice-chat-store";
import type { AiChatProposal, AliceRegisterDraft } from "../types-chat";

type AliceRegisterProposalCardProps = {
  proposal: AiChatProposal;
  onDismiss: () => void;
  className?: string;
};

function draftOf(proposal: AiChatProposal): AliceRegisterDraft | null {
  const p = proposal.payload as Partial<AliceRegisterDraft>;
  if (!p || typeof p.kind !== "string" || (p.module !== "risks" && p.module !== "incidents")) return null;
  return {
    kind: p.kind,
    module: p.module,
    record: p.record,
    fields: p.fields ?? {},
    labels: p.labels ?? {},
    changes: Array.isArray(p.changes) ? p.changes : [],
    reason: p.reason,
    warnings: Array.isArray(p.warnings) ? p.warnings : [],
    tasks: p.tasks,
  } as AliceRegisterDraft;
}

function heading(d: AliceRegisterDraft): { title: string; subtitle: string; Icon: typeof ShieldAlert } {
  const ref = d.record?.reference ?? "";
  const n = d.tasks?.length ?? 0;
  switch (d.kind) {
    case "raise_risk":
      return { title: "Raise this risk?", subtitle: String(d.fields.title ?? ""), Icon: ShieldAlert };
    case "report_incident":
      return { title: "Report this incident?", subtitle: String(d.fields.title ?? ""), Icon: Siren };
    case "update_risk":
    case "update_incident":
      return { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "escalate":
      return { title: `Escalate ${ref}?`, subtitle: d.record?.title ?? "", Icon: Megaphone };
    case "corrective_tasks":
      return {
        title: `Create ${n === 1 ? "a corrective task" : `${n} corrective tasks`} for ${ref}?`,
        subtitle: d.record?.title ?? "",
        Icon: ListTodo,
      };
  }
}

function shortDate(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? day
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * ALICE's risk / incident draft in the chat. Nothing is saved from here
 * except where the app's own one-click actions exist (escalate, tasks),
 * and those still ask first. Everything else opens the module's own form,
 * prefilled, for the user to check and save; the card then shows what
 * was saved.
 */
export function AliceRegisterProposalCard({ proposal, onDismiss, className }: AliceRegisterProposalCardProps) {
  const draft = draftOf(proposal);
  const key = draft ? registerDraftKey(draft) : "";
  const saved = useAliceDraftStore((s) => (key ? s.saved[key] : undefined));
  const openDraft = useAliceDraftStore((s) => s.open);
  const markSaved = useAliceDraftStore((s) => s.markSaved);
  const closeChat = useAliceChatStore((s) => s.closeChat);
  const navigate = useNavigate();
  const action = useSheetAction();
  const escalateRisk = useEscalateRiskMutation();
  const escalateIncident = useEscalateIncidentMutation();
  const createTask = useCreateTaskMutation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!draft) return null;
  const { title, subtitle, Icon } = heading(draft);
  const base = draft.module === "risks" ? "/risks" : "/incidents";
  const param = draft.module === "risks" ? "risk" : "incident";

  function openForm() {
    if (!draft) return;
    openDraft(key, draft);
    closeChat();
    navigate(
      draft.record
        ? `${base}?${param}=${encodeURIComponent(draft.record.id)}&edit=1`
        : `${base}?create=1`
    );
  }

  async function escalate() {
    if (!draft?.record) return;
    const record = draft.record;
    setBusy(true);
    setError(null);
    const result =
      draft.module === "risks"
        ? await action.run("risk.escalate", {
            save: () => escalateRisk.mutateAsync(record.id),
            record: { ref: record.reference },
            subtitle: record.title,
            errorMessage: "Unable to escalate risk",
            stay: true,
          })
        : await action.run("incident.escalate", {
            save: () => escalateIncident.mutateAsync(record.id),
            record: { ref: record.reference },
            subtitle: record.title,
            errorMessage: "Unable to escalate incident",
            stay: true,
          });
    setBusy(false);
    if (result.status === "saved") markSaved(key, { reference: record.reference, href: record.href });
    else if (result.status === "error") setError("Nothing was changed.");
  }

  async function createTasks() {
    if (!draft?.record || !draft.tasks?.length) return;
    const record = draft.record;
    const tasks = draft.tasks;
    const unitId = typeof draft.fields.businessUnitId === "string" ? draft.fields.businessUnitId : undefined;
    setBusy(true);
    setError(null);
    type Outcome = { created: Task[]; failed: string[] };
    const result = await action.run("task.create.many", {
      save: async (): Promise<Outcome> => {
        const created: Task[] = [];
        const failed: string[] = [];
        for (const t of tasks) {
          try {
            created.push(
              await createTask.mutateAsync({
                name: t.name,
                ...(t.description ? { description: t.description } : {}),
                dueDate: t.dueDate,
                teamPriority: false,
                ...(unitId ? { businessUnitId: unitId } : {}),
                ...(t.assigneeId ? { assigneeIds: [t.assigneeId] } : {}),
                source: { moduleType: draft.module, moduleId: record.id },
              })
            );
          } catch {
            failed.push(t.name);
          }
        }
        if (!created.length) throw new Error("No tasks were created.");
        return { created, failed };
      },
      record: { ref: record.reference, assignees: tasks.some((t) => t.assigneeId) },
      fromSaved: (r: Outcome) => ({
        count: `${r.created.length} task${r.created.length === 1 ? "" : "s"}`,
        createdN: String(r.created.length),
        total: String(r.created.length + r.failed.length),
        list: r.created.map((t) => t.reference).join(", "),
      }),
      subtitle: (r: Outcome) => (r.failed.length ? `Not created: ${r.failed.join(", ")}` : record.title),
      as: (r: Outcome) => (r.failed.length ? "task.create.many.partial" : undefined),
      errorMessage: "Unable to create tasks",
      stay: true,
    });
    setBusy(false);
    if (result.status === "saved") {
      markSaved(key, {
        reference: result.saved.created.map((t) => t.reference).join(", "),
        href: `/tasks`,
      });
    } else if (result.status === "error") setError("No tasks were created.");
  }

  const primary =
    draft.kind === "escalate"
      ? { label: "Escalate", run: () => void escalate(), Icon: Megaphone }
      : draft.kind === "corrective_tasks"
        ? { label: draft.tasks?.length === 1 ? "Create task" : "Create tasks", run: () => void createTasks(), Icon: ListTodo }
        : { label: "Open in form", run: openForm, Icon: FilePenLine };
  const formKind = draft.kind !== "escalate" && draft.kind !== "corrective_tasks";

  return (
    <div
      className={cn("mt-2.5 overflow-hidden rounded-xl border border-border bg-card shadow-sm", className)}
      data-testid="alice-register-proposal"
    >
      <div className="flex items-start gap-2.5 bg-[radial-gradient(120%_120%_at_0%_0%,color-mix(in_srgb,var(--primary)_12%,transparent)_0%,transparent_70%)] px-3 pt-3 pb-2.5">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
          <Icon className="size-3.5" />
        </div>
        <div className="min-w-0">
          <p className="text-[0.8rem] font-semibold leading-tight text-foreground">{title}</p>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[0.72rem] text-muted-foreground" title={subtitle}>
              {draft.record ? (
                <Link to={draft.record.href} className="hover:text-primary">
                  {subtitle}
                </Link>
              ) : (
                subtitle
              )}
            </p>
          ) : null}
        </div>
      </div>

      {draft.kind === "corrective_tasks" && draft.tasks?.length ? (
        <ul className="divide-y divide-border/70 border-t border-border/70">
          {draft.tasks.map((t) => (
            <li key={t.name} className="flex items-baseline gap-2 px-3 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate text-foreground" title={t.name}>
                {t.name}
              </span>
              <span className="shrink-0 text-[0.68rem] text-muted-foreground">
                {[t.assigneeName, `due ${shortDate(t.dueDate)}`].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : draft.changes.length ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2 text-xs">
          {draft.changes.map((c) => (
            <div key={`${c.field}-${c.after}`} className="contents">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="min-w-0 truncate text-foreground" title={c.before ? `${c.before} → ${c.after}` : c.after}>
                {c.before ? (
                  <>
                    <span className="text-muted-foreground line-through decoration-muted-foreground/50">{c.before}</span>
                    <span className="mx-1 text-muted-foreground">→</span>
                  </>
                ) : null}
                {c.after}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {draft.reason ? (
        <p className="border-t border-border/70 px-3 py-1.5 text-[0.7rem] leading-relaxed text-muted-foreground">
          {draft.reason}
        </p>
      ) : null}

      {draft.warnings.length ? (
        <ul className="space-y-1 border-t border-amber-500/20 bg-amber-500/[0.06] px-3 py-1.5 text-[0.7rem] text-amber-900 dark:text-amber-200">
          {draft.warnings.map((w) => (
            <li key={w} className="flex gap-1.5">
              <AlertTriangle className="mt-px size-3 shrink-0" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="border-t border-border/70 px-3 py-2">
        {saved ? (
          <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              {draft.kind === "escalate" ? "Escalated" : formKind ? "Saved as" : "Created"}{" "}
              <Link to={saved.href} className="font-medium underline-offset-2 hover:underline">
                {saved.reference}
              </Link>
            </span>
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" className="h-7 rounded-lg px-2.5 text-xs" disabled={busy} onClick={primary.run}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <primary.Icon className="size-3.5" />}
                {primary.label}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 rounded-lg px-2.5 text-xs"
                disabled={busy}
                onClick={onDismiss}
              >
                <X className="size-3.5" />
                Dismiss
              </Button>
            </div>
            <p className="mt-1.5 text-[0.68rem] text-muted-foreground">
              {formKind
                ? "Nothing is saved until you check the form and save it."
                : "Nothing changes until you confirm."}
            </p>
            {error ? <p className="mt-1 text-[0.68rem] text-destructive">{error}</p> : null}
          </>
        )}
      </div>
    </div>
  );
}
