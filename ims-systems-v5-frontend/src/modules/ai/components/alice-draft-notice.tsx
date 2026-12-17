import { AlertTriangle, Sparkles, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { useAliceDraftStore } from "../store/use-alice-draft-store";
import type { AliceRegisterDraft } from "../types-chat";

const NOUN: Record<AliceRegisterDraft["module"], string> = {
  risks: "risk",
  incidents: "incident",
  audits: "audit",
  ofi: "OFI",
  inventory: "asset",
  suppliers: "supplier",
  training: "record",
  legal_register: "duty",
  management_reviews: "review",
  kpi_objectives: "objective",
  tasks: "task",
};

const STATUS_HEADING: Record<string, string> = {
  suspend: "ALICE suggests suspending this supplier",
  remove: "ALICE suggests removing this supplier",
  reinstate: "ALICE suggests reinstating this supplier",
};

/** Supplier drafts: what ALICE filled in, in the hub's own words. */
function supplierHeading(draft: AliceRegisterDraft): string | null {
  switch (draft.kind) {
    case "create_supplier":
      return "ALICE filled in this supplier";
    case "update_supplier":
      return "ALICE suggested these changes";
    case "supplier_document":
      return `ALICE filled in this ${String(draft.fields.type ?? "document")} entry`;
    case "supplier_status":
      return STATUS_HEADING[String(draft.fields.action)] ?? "ALICE suggests a status change";
    case "asl_settings":
      return "ALICE suggests changing the supplier settings";
    case "supplier_evaluation":
      return "ALICE gathered the evidence for this evaluation";
    case "supplier_chase": {
      const n = Array.isArray(draft.fields.ids) ? draft.fields.ids.length : 0;
      return `ALICE selected ${n === 1 ? "this supplier" : `these ${n} suppliers`}`;
    }
    default:
      return null;
  }
}

/** Inventory drafts: what ALICE filled in, in the form's own words. */
function inventoryHeading(draft: AliceRegisterDraft): string | null {
  switch (draft.kind) {
    case "record_check":
      return `ALICE filled in this ${String(draft.fields.checkName ?? "check")} result`;
    case "asset_lifecycle":
      return draft.fields.action === "report_fault"
        ? "ALICE drafted this fault report"
        : draft.fields.action === "move_location"
          ? "ALICE suggests this move"
          : `ALICE suggests moving it to ${String(draft.fields.stage ?? "a new stage")}`;
    case "create_asset":
      return "ALICE filled in this asset";
    case "create_stock_item":
      return "ALICE filled in this stock item";
    case "update_competent_persons":
      return "ALICE suggests changing the competent-persons list";
    default:
      return null;
  }
}
/** Training drafts: what ALICE filled in, in the hub's own words. */
function trainingHeading(draft: AliceRegisterDraft): string | null {
  switch (draft.kind) {
    case "training_record":
      return "ALICE filled in this result";
    case "add_training_person":
      return "ALICE filled in this person";
    case "update_training_person":
    case "update_training_session":
    case "update_training_course":
      return "ALICE suggested these changes";
    case "external_attendee":
      return "ALICE filled in this external attendee";
    case "training_leaver":
      return "ALICE suggests marking this person as a leaver";
    case "training_exemption":
      return draft.fields.action === "apply_again"
        ? "ALICE suggests making this course apply again"
        : "ALICE suggests making this course not applicable";
    case "book_training_session":
      return "ALICE filled in this session";
    case "cancel_training_session":
      return "ALICE suggests cancelling this session";
    case "complete_training_session":
      return "ALICE filled in each attendee's result";
    case "create_training_course":
      return "ALICE filled in this course";
    case "update_training_role":
      return "ALICE suggests changing the courses on this role";
    case "training_settings":
      return "ALICE suggests changing the training settings";
    case "training_invite":
      return "ALICE selected who to invite";
    default:
      return null;
  }
}

/** Legal register drafts: what ALICE filled in, in the page's own words. */
function legalHeading(draft: AliceRegisterDraft): string | null {
  switch (draft.kind) {
    case "create_legal_duty":
      return "ALICE filled in this duty from what you told her";
    case "update_legal_duty":
      return "ALICE suggested these changes";
    case "legal_evidence":
      return "ALICE filled in this evidence from what you told her";
    case "legal_review_interval":
      return "ALICE suggests changing how often the register is reviewed";
    default:
      return null;
  }
}

/** Management review and KPI drafts: what ALICE filled in, in the pages' own words. */
function reviewHeading(draft: AliceRegisterDraft): string | null {
  switch (draft.kind) {
    case "create_management_review":
      return "ALICE filled in this review from what you told her";
    case "update_management_review":
    case "update_kpi_objective":
      return "ALICE suggested these changes";
    case "management_review_inputs":
      return "ALICE ticked the inputs you named";
    case "review_action_task":
      return "ALICE filled in this action from what you told her";
    case "create_kpi_objective":
      return "ALICE filled in this objective from what you told her";
    case "kpi_objective_measures":
      return "ALICE filled in the figures you gave her";
    case "create_task":
      return "ALICE filled in this task from what you told her";
    case "update_task":
      return "ALICE suggested these changes";
    case "complete_task":
      return "ALICE suggests marking this task complete";
    case "nudge_task":
      return "ALICE suggests nudging the assignees";
    default:
      return null;
  }
}

const STATUS_BUTTON: Record<string, string> = { suspend: "Suspend", remove: "Remove", reinstate: "Reinstate" };

function instruction(draft: AliceRegisterDraft): string {
  switch (draft.kind) {
    case "supplier_status":
      return `Nothing changes until you press ${STATUS_BUTTON[String(draft.fields.action)] ?? "the button"} below and confirm.`;
    case "supplier_chase":
      return "Nothing is sent until you press Send link.";
    case "supplier_evaluation":
      return "Score each criterion yourself. Nothing is saved until you press Save evaluation.";
    case "training_record":
      return "Attach the evidence and choose who verifies it. Nothing is saved until you press Save record.";
    case "training_leaver":
      // Already a leaver: the draft only adds the last day.
      return draft.changes.find((c) => c.field === "status")?.before === "Leaver"
        ? "Nothing changes until you press Record last day and confirm."
        : "Nothing changes until you press Mark leaver and confirm.";
    case "training_exemption":
      return draft.fields.action === "apply_again"
        ? "Nothing changes until you press Restore requirement."
        : "Check the reason. Nothing changes until you press Mark N/A.";
    case "cancel_training_session":
      return "Nothing changes until you press Cancel session.";
    case "complete_training_session":
      return "Check each result. Nothing is recorded until you press Complete session.";
    case "training_invite":
      return "Nothing is sent until you press Send invitations.";
    case "create_legal_duty":
      return "Check the legislation and reference yourself. Nothing is saved until you press Save duty.";
    case "update_legal_duty":
      return "Nothing is saved until you press Save changes.";
    case "legal_evidence":
      return "Nothing is linked until you press Link.";
    case "legal_review_interval":
      return "Nothing changes until you press Save interval.";
    case "create_management_review":
      return "Add the agenda yourself. Nothing is saved until you press Schedule review.";
    case "update_management_review":
      return "Nothing is saved until you press Save.";
    case "management_review_inputs":
      return "ALICE has not checked the material. Nothing is saved until you press Save inputs.";
    case "review_action_task":
      return draft.tasks?.[0]?.description
        ? "Nothing is created until you press Create task."
        : "Write the description yourself: the task form needs one. Nothing is created until you press Create task.";
    case "create_kpi_objective":
      return "Nothing is saved until you press Add KPI.";
    case "update_kpi_objective":
    case "kpi_objective_measures":
      return "Nothing is saved until you press Update.";
    case "create_task":
      return typeof draft.fields.description === "string" && draft.fields.description
        ? "Check the assignees and due date. Nothing is created until you press Create task."
        : "Write the description yourself: the task form needs one. Nothing is created until you press Create task.";
    case "update_task":
      return "Nothing is saved until you press Save.";
    case "complete_task":
      return "Nothing changes until you press Complete and confirm.";
    case "nudge_task":
      return "Nothing is sent until you press Nudge.";
    default:
      return "Check each value and change anything that is not right. Nothing is saved until you press save.";
  }
}
const FINDING_NOUN: Record<string, string> = { nc: "non-conformity", risk: "risk", ofi: "improvement opportunity" };

type AliceDraftNoticeProps = {
  draft: AliceRegisterDraft;
  /** updatedAt of the record as loaded now (edit forms). */
  currentUpdatedAt?: string | null;
  /** Inline forms that already show every value: leave out the change list. */
  compact?: boolean;
  /** Each change on two lines (label, then the value wrapping): long values such as a chase's document list. */
  stacked?: boolean;
  /** Leave out the clear button (inside a dialog that has its own Cancel). */
  hideClear?: boolean;
  className?: string;
};

/**
 * Sits above a form that ALICE prefilled (risk, incident, audit, finding, OFI): what she filled
 * in, anything to check, and a warning when the record changed after she
 * drafted it. The user still checks, edits and saves the form.
 */
export function AliceDraftNotice({
  draft,
  currentUpdatedAt,
  compact = false,
  stacked = false,
  hideClear = false,
  className,
}: AliceDraftNoticeProps) {
  const clear = useAliceDraftStore((s) => s.clear);
  const stale = Boolean(
    draft.record?.updatedAt &&
      currentUpdatedAt &&
      new Date(currentUpdatedAt).getTime() !== new Date(draft.record.updatedAt).getTime()
  );
  const noun = draft.kind === "update_stock_item" || draft.kind === "create_stock_item" ? "stock item" : NOUN[draft.module];
  const isEdit =
    draft.kind === "update_risk" ||
    draft.kind === "update_incident" ||
    draft.kind === "update_ofi" ||
    draft.kind === "update_asset" ||
    draft.kind === "update_stock_item" ||
    draft.kind === "update_supplier";
  const heading =
    supplierHeading(draft) ??
    trainingHeading(draft) ??
    legalHeading(draft) ??
    reviewHeading(draft) ??
    inventoryHeading(draft) ??
    (draft.kind === "add_finding"
      ? `ALICE filled in this ${FINDING_NOUN[String(draft.fields.findingKind)] ?? "finding"}`
      : draft.kind === "set_finding_status"
        ? draft.fields.status === "closed"
          ? "ALICE suggests closing this non-conformity"
          : "ALICE suggests reopening this non-conformity"
        : draft.kind === "update_ofi" && typeof draft.fields.progressNote === "string" && Object.keys(draft.fields).length === 1
          ? "ALICE drafted this progress note"
          : isEdit
            ? "ALICE suggested these changes"
            : `ALICE filled in this ${noun}`);

  return (
    <div
      className={cn("mb-4 overflow-hidden rounded-xl border border-primary/20 bg-primary/[0.04]", className)}
      data-testid="alice-draft-notice"
    >
      <div className="flex items-start gap-2.5 px-3 pt-2.5 pb-2">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
          <Sparkles className="size-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[0.8rem] font-semibold leading-tight text-foreground">
            {heading}
          </p>
          <p className="mt-0.5 text-[0.72rem] text-muted-foreground">
            {instruction(draft)}
          </p>
        </div>
        {hideClear ? null : (
        <button
          type="button"
          onClick={clear}
          className="-mr-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Clear ALICE's suggestions"
          title="Clear ALICE's suggestions"
        >
          <X className="size-3.5" />
        </button>
        )}
      </div>

      {draft.changes.length && !compact && stacked ? (
        <ul className="divide-y divide-primary/10 border-t border-primary/10 text-[0.72rem]">
          {draft.changes.map((c) => (
            <li key={`${c.field}-${c.after}`} className="px-3 py-1.5">
              <p className="font-medium text-foreground">{c.label}</p>
              <p className="mt-0.5 text-muted-foreground">{c.after}</p>
            </li>
          ))}
        </ul>
      ) : draft.changes.length && !compact ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-primary/10 px-3 py-2 text-[0.72rem]">
          {draft.changes.map((c) => (
            <div key={`${c.field}-${c.after}`} className="contents">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="min-w-0 truncate text-foreground" title={c.after}>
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

      {stale || draft.warnings.length ? (
        <ul className="space-y-1 border-t border-amber-500/20 bg-amber-500/[0.06] px-3 py-2 text-[0.72rem] text-amber-900 dark:text-amber-200">
          {stale ? (
            <li className="flex gap-1.5">
              <AlertTriangle className="mt-px size-3.5 shrink-0" />
              <span>
                This {noun} changed after ALICE drafted this. The form shows the latest record with her
                suggestions on top.
              </span>
            </li>
          ) : null}
          {draft.warnings.map((w) => (
            <li key={w} className="flex gap-1.5">
              <AlertTriangle className="mt-px size-3.5 shrink-0" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
