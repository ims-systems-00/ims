import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BadgeCheck,
  BellRing,
  Ban,
  BookPlus,
  Boxes,
  CalendarX,
  FileCheck2,
  Scale,
  CalendarClock,
  CircleSlash,
  GraduationCap,
  UserMinus,
  UserPlus,
  UserRoundPlus,
  Undo2,
  Users,
  CalendarCheck,
  CalendarPlus,
  ClipboardCheck,
  CheckCircle2,
  ClipboardPlus,
  FilePenLine,
  Lightbulb,
  ListTodo,
  Loader2,
  Mail,
  Megaphone,
  MessageSquarePlus,
  PackagePlus,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Siren,
  Star,
  Trash2,
  Truck,
  UserCheck,
  FileUp,
  Gauge,
  Target,
  Wrench,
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
import type { AiChatProposal, AliceDraftModule, AliceRegisterDraft } from "../types-chat";

const DRAFT_MODULES = new Set<AliceDraftModule>([
  "risks",
  "incidents",
  "audits",
  "ofi",
  "inventory",
  "suppliers",
  "training",
  "legal_register",
  "management_reviews",
  "kpi_objectives",
  "tasks",
]);
const SUPPLIER_STATUS: Record<string, { title: string; label: string; verb: string; Icon: typeof ShieldAlert }> = {
  suspend: { title: "Suspend", label: "Open to suspend", verb: "Suspended", Icon: Ban },
  remove: { title: "Remove", label: "Open to remove", verb: "Removed", Icon: Trash2 },
  reinstate: { title: "Reinstate", label: "Open to reinstate", verb: "Reinstated", Icon: RotateCcw },
};
const LIFECYCLE_TITLE: Record<string, string> = {
  report_fault: "Report a fault on",
  move_location: "Move",
  quarantine: "Quarantine",
  maintenance: "Put under maintenance:",
  return_to_service: "Return to service:",
  retire: "Retire",
  dispose: "Dispose of",
  reinstate: "Reinstate",
  procure: "Mark procured:",
  commission: "Commission",
};
const OFI_FORM_FIELDS = ["title", "opportunityForImprovement", "ownerId", "businessUnitId", "cost"];
const FINDING_NOUN: Record<string, string> = { nc: "non-conformity", risk: "risk", ofi: "improvement opportunity" };
/** Training drafts whose changes read better one per row (a person and their result). */
const STACKED_KINDS = new Set(["supplier_chase", "complete_training_session", "training_invite"]);
/** Training drafts that land on the session's Actions tab. */
const SESSION_ACTION_KINDS = new Set(["cancel_training_session", "complete_training_session", "training_invite"]);

const label = (d: AliceRegisterDraft, id: unknown) => (typeof id === "string" ? (d.labels[id] ?? "") : "");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type AliceRegisterProposalCardProps = {
  proposal: AiChatProposal;
  onDismiss: () => void;
  className?: string;
};

function draftOf(proposal: AiChatProposal): AliceRegisterDraft | null {
  const p = proposal.payload as Partial<AliceRegisterDraft>;
  if (!p || typeof p.kind !== "string" || !p.module || !DRAFT_MODULES.has(p.module)) return null;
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
    case "add_finding":
      return {
        title: `Add a ${FINDING_NOUN[String(d.fields.findingKind)] ?? "finding"} to ${ref}?`,
        subtitle: d.record?.title ?? "",
        Icon: ClipboardPlus,
      };
    case "set_finding_status":
      return d.fields.status === "closed"
        ? { title: `Close a non-conformity on ${ref}?`, subtitle: String(d.fields.nonConformity ?? d.record?.title ?? ""), Icon: CheckCircle2 }
        : { title: `Reopen a non-conformity on ${ref}?`, subtitle: String(d.fields.nonConformity ?? d.record?.title ?? ""), Icon: RotateCcw };
    case "schedule_audit":
      return { title: `Schedule this ${String(d.fields.type ?? "").toLowerCase()} audit?`, subtitle: String(d.fields.title ?? ""), Icon: CalendarPlus };
    case "raise_ofi":
      return { title: "Raise this improvement?", subtitle: String(d.fields.title ?? ""), Icon: Lightbulb };
    case "update_ofi":
      return OFI_FORM_FIELDS.some((k) => k in d.fields)
        ? { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine }
        : { title: `Add a progress note to ${ref}?`, subtitle: d.record?.title ?? "", Icon: MessageSquarePlus };
    case "implement_ofi":
      return { title: `Mark ${ref} implemented?`, subtitle: d.record?.title ?? "", Icon: BadgeCheck };
    case "record_check":
      return { title: `Record ${String(d.fields.checkName ?? "a check")} on ${ref}?`, subtitle: d.record?.title ?? "", Icon: ClipboardCheck };
    case "asset_lifecycle":
      return {
        title: `${LIFECYCLE_TITLE[String(d.fields.action)] ?? "Change"} ${ref}?`,
        subtitle: d.record?.title ?? "",
        Icon: Wrench,
      };
    case "create_asset":
      return { title: `Add ${String(d.fields.tag ?? "this asset")} to the register?`, subtitle: String(d.fields.name ?? ""), Icon: PackagePlus };
    case "update_asset":
    case "update_stock_item":
      return { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "create_stock_item":
      return { title: `Add stock item ${String(d.fields.code ?? "")}?`, subtitle: String(d.fields.name ?? ""), Icon: Boxes };
    case "update_competent_persons":
      return { title: "Change the competent-persons list?", subtitle: "Who may sign gated checks", Icon: UserCheck };
    case "inspection_tasks":
      return {
        title: `Create ${n === 1 ? "a task" : `${n} tasks`} to book inspections?`,
        subtitle: [...new Set((d.tasks ?? []).map((t) => t.sourceRef).filter(Boolean))].join(", "),
        Icon: CalendarCheck,
      };
    case "create_supplier":
      return { title: "Add this supplier to the list?", subtitle: String(d.fields.name ?? ""), Icon: Truck };
    case "update_supplier":
      return { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "supplier_document":
      return { title: `Record ${String(d.fields.type ?? "a document")} for ${ref}?`, subtitle: d.record?.title ?? "", Icon: FileUp };
    case "supplier_status": {
      const s = SUPPLIER_STATUS[String(d.fields.action)];
      return { title: `${s?.title ?? "Change"} ${ref}?`, subtitle: d.record?.title ?? "", Icon: s?.Icon ?? FilePenLine };
    }
    case "asl_settings":
      return { title: "Change the supplier settings?", subtitle: "Applies to every supplier", Icon: Settings2 };
    case "supplier_evaluation":
      return { title: `Evaluate ${ref}?`, subtitle: d.record?.title ?? "", Icon: Star };
    case "supplier_chase": {
      const n = Array.isArray(d.fields.ids) ? d.fields.ids.length : 0;
      return {
        title: `Send an upload link to ${n === 1 ? "1 supplier" : `${n} suppliers`}?`,
        subtitle: Object.values(d.labels).join(", "),
        Icon: Mail,
      };
    }
    case "training_record":
      return {
        title: `Record ${label(d, d.fields.cid) || "a result"} for ${d.record?.title ?? "this person"}?`,
        subtitle: [d.fields.result, d.fields.date ? shortDate(String(d.fields.date)) : null].filter(Boolean).join(" · "),
        Icon: GraduationCap,
      };
    case "add_training_person":
      return { title: "Add this person to the training matrix?", subtitle: String(d.fields.name ?? ""), Icon: UserPlus };
    case "update_training_person":
      return { title: `Change ${d.record?.title ?? "this person"}?`, subtitle: "Training matrix", Icon: FilePenLine };
    case "external_attendee":
      return { title: "Add this external attendee?", subtitle: [d.fields.name, d.fields.company].filter(Boolean).join(" · "), Icon: UserRoundPlus };
    case "training_leaver":
      return {
        title: `Mark ${d.record?.title ?? "this person"} as a leaver?`,
        subtitle: d.fields.date ? `Last day ${shortDate(String(d.fields.date))}` : "",
        Icon: UserMinus,
      };
    case "training_exemption":
      return d.fields.action === "apply_again"
        ? { title: `Make ${label(d, d.fields.cid) || "this course"} apply again?`, subtitle: d.record?.title ?? "", Icon: Undo2 }
        : { title: `Make ${label(d, d.fields.cid) || "this course"} not applicable?`, subtitle: d.record?.title ?? "", Icon: CircleSlash };
    case "book_training_session": {
      const n = Array.isArray(d.fields.attendees) ? d.fields.attendees.length : 0;
      return {
        title: `Book ${label(d, d.fields.cid) || "a session"}?`,
        subtitle: [d.fields.date ? shortDate(String(d.fields.date)) : null, count(n, "attendee")].filter(Boolean).join(" · "),
        Icon: CalendarPlus,
      };
    }
    case "update_training_session":
      return { title: `Change the ${d.record?.title ?? "session"} session?`, subtitle: "Training session", Icon: FilePenLine };
    case "cancel_training_session":
      return { title: `Cancel the ${d.record?.title ?? ""} session?`, subtitle: String(d.fields.reason ?? ""), Icon: CalendarX };
    case "complete_training_session":
      return { title: `Complete the ${d.record?.title ?? ""} session?`, subtitle: "Records a result for each attendee", Icon: CalendarCheck };
    case "create_training_course":
      return { title: "Add this course?", subtitle: String(d.fields.name ?? ""), Icon: BookPlus };
    case "update_training_course":
      return { title: `Change ${d.record?.title ?? "this course"}?`, subtitle: "Training course", Icon: FilePenLine };
    case "update_training_role":
      return { title: `Change the courses on ${d.record?.title ?? "this role"}?`, subtitle: "Applies to everyone with this role", Icon: Users };
    case "training_settings":
      return { title: "Change the training settings?", subtitle: "Applies to everyone in the matrix", Icon: Settings2 };
    case "training_invite": {
      const n = Array.isArray(d.fields.personIds) ? d.fields.personIds.length : 0;
      return { title: `Invite ${count(n, "person", "people")} to ${d.record?.title ?? "the session"}?`, subtitle: Object.values(d.labels).join(", "), Icon: Mail };
    }
    case "create_legal_duty":
      return { title: "Add this legal duty?", subtitle: String(d.fields.name ?? ""), Icon: Scale };
    case "update_legal_duty":
      return { title: "Change this legal duty?", subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "legal_evidence":
      return { title: "Link this evidence?", subtitle: d.record?.title ?? "", Icon: FileCheck2 };
    case "legal_review_interval":
      return { title: "Change how often the legal register is reviewed?", subtitle: "Applies to the whole register", Icon: CalendarClock };
    case "create_management_review":
      return { title: "Schedule this management review?", subtitle: String(d.fields.title ?? ""), Icon: CalendarPlus };
    case "update_management_review":
      return { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "management_review_inputs":
      return { title: `Update the inputs on ${ref}?`, subtitle: d.record?.title ?? "", Icon: ClipboardCheck };
    case "review_action_task":
      return { title: `Add an action from ${ref}?`, subtitle: d.record?.title ?? "", Icon: ListTodo };
    case "create_kpi_objective":
      return { title: "Add this objective?", subtitle: String(d.fields.value ?? ""), Icon: Target };
    case "update_kpi_objective":
      return { title: `Change the wording of ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "kpi_objective_measures":
      return { title: `Set the target and current on ${ref}?`, subtitle: d.record?.title ?? "", Icon: Gauge };
    case "create_task":
      return { title: "Create this task?", subtitle: String(d.fields.name ?? ""), Icon: ListTodo };
    case "update_task":
      return { title: `Change ${ref}?`, subtitle: d.record?.title ?? "", Icon: FilePenLine };
    case "complete_task":
      return { title: `Complete ${ref}?`, subtitle: d.record?.title ?? "", Icon: CheckCircle2 };
    case "nudge_task":
      return { title: `Nudge the assignees of ${ref}?`, subtitle: d.record?.title ?? "", Icon: BellRing };
  }
}

/** The Tasks page: the create sheet, or the task with a one-shot entry flag. */
function taskHref(d: AliceRegisterDraft): string {
  if (!d.record) return "/tasks?create=1";
  const flag = d.kind === "complete_task" ? "complete" : d.kind === "nudge_task" ? "nudge" : "edit";
  return `/tasks?task=${encodeURIComponent(d.record.id)}&${flag}=1`;
}

/** The management reviews page's own place for each draft. */
function reviewHref(d: AliceRegisterDraft): string {
  const id = d.record ? encodeURIComponent(d.record.id) : "";
  switch (d.kind) {
    case "update_management_review":
      return `/management-reviews?review=${id}&edit=1`;
    case "management_review_inputs":
      return `/management-reviews?review=${id}&inputs=1`;
    case "review_action_task":
      return `/management-reviews?review=${id}&action=1`;
    default:
      return "/management-reviews?create=1";
  }
}

/** The KPIs & objectives page: the add tab, or the objective's own card in edit. */
function kpiHref(d: AliceRegisterDraft): string {
  return d.record ? `/kpi-objectives?objective=${encodeURIComponent(d.record.id)}&edit=1` : "/kpi-objectives?add=1";
}

/** The legal register page's own place for each draft. */
function legalHref(d: AliceRegisterDraft): string {
  const id = d.record ? encodeURIComponent(d.record.id) : "";
  switch (d.kind) {
    case "create_legal_duty":
      return "/compliance/legal-register?create=1";
    case "update_legal_duty":
      return `/compliance/legal-register?duty=${id}&edit=1`;
    case "legal_evidence":
      return `/compliance/legal-register?duty=${id}&evidence=1`;
    default:
      return "/compliance/legal-register?interval=1";
  }
}

/** The training hub's own place for each draft. */
function trainingHref(d: AliceRegisterDraft): string {
  const id = d.record ? encodeURIComponent(d.record.id) : "";
  const f = d.fields;
  switch (d.kind) {
    case "training_record":
      return `/training?view=people&person=${id}&record=${encodeURIComponent(String(f.cid ?? ""))}`;
    case "add_training_person":
      return "/training?view=people&create=1";
    case "update_training_person":
    case "training_leaver":
      return `/training?view=people&person=${id}${d.kind === "update_training_person" ? "&edit=1" : ""}`;
    case "external_attendee":
      return "/training?view=people&external=1";
    case "training_exemption":
      return `/training?view=matrix&cell=${id}:${encodeURIComponent(String(f.cid ?? ""))}`;
    case "book_training_session": {
      const attendees = Array.isArray(f.attendees) ? f.attendees.join(",") : "";
      return `/training?view=sessions&createSession=1&cid=${encodeURIComponent(String(f.cid ?? ""))}${attendees ? `&attendees=${attendees}` : ""}`;
    }
    case "update_training_session":
      return `/training?view=sessions&session=${id}&edit=1`;
    case "cancel_training_session":
    case "complete_training_session":
    case "training_invite":
      return `/training?view=sessions&session=${id}`;
    case "create_training_course":
      return "/training?view=courses&createCourse=1";
    case "update_training_course":
      return `/training?view=courses&course=${id}&edit=1`;
    case "update_training_role":
      return `/training?view=roles&role=${id}&edit=1`;
    default:
      return "/training?view=settings";
  }
}

/** Where the app's own form for this draft lives. */
function formHref(d: AliceRegisterDraft): string {
  const id = d.record ? encodeURIComponent(d.record.id) : "";
  switch (d.module) {
    case "risks":
      return d.record ? `/risks?risk=${id}&edit=1` : "/risks?create=1";
    case "incidents":
      return d.record ? `/incidents?incident=${id}&edit=1` : "/incidents?create=1";
    case "audits":
      // Findings and their status live on the audit itself.
      return d.record
        ? d.record.href
        : `/audits/${d.fields.type === "External" ? "external" : "internal"}?create=1`;
    case "ofi":
      if (!d.record) return "/ofi?create=1";
      return d.kind === "update_ofi" && OFI_FORM_FIELDS.some((k) => k in d.fields)
        ? `/ofi?ofi=${id}&edit=1`
        : `/ofi?ofi=${id}`;
    case "inventory":
      switch (d.kind) {
        case "create_asset":
          return "/inventory?view=register&create=1";
        case "update_asset":
          return `/inventory?view=register&asset=${id}&edit=1`;
        case "create_stock_item":
          return "/inventory?view=stock";
        default:
          // record_check, lifecycle, stock edit and settings: the server sent the exact place.
          return d.record?.href ?? "/inventory";
      }
    case "suppliers":
      switch (d.kind) {
        case "create_supplier":
          return "/suppliers?view=asl&create=1";
        case "update_supplier":
          return `/suppliers?supplier=${id}&edit=1`;
        case "asl_settings":
          return "/suppliers?view=settings";
        case "supplier_chase":
          // The hub opens its Send upload link dialog with these suppliers.
          return "/suppliers?view=documents";
        default:
          // Document, evaluation and status: the server sent the supplier's tab.
          return d.record?.href ?? "/suppliers";
      }
    case "training":
      return trainingHref(d);
    case "legal_register":
      return legalHref(d);
    case "management_reviews":
      return reviewHref(d);
    case "kpi_objectives":
      return kpiHref(d);
    case "tasks":
      return taskHref(d);
  }
}

function primaryLabel(d: AliceRegisterDraft): string {
  switch (d.kind) {
    case "add_finding":
      return "Open audit";
    case "set_finding_status":
      return d.fields.status === "closed" ? "Open to close" : "Open to reopen";
    case "implement_ofi":
      return "Mark implemented";
    case "record_check":
      return "Open to record";
    case "asset_lifecycle":
      return "Open asset";
    case "update_competent_persons":
      return "Open settings";
    case "update_ofi":
      return OFI_FORM_FIELDS.some((k) => k in d.fields) ? "Open in form" : "Open to add note";
    case "supplier_status":
      return SUPPLIER_STATUS[String(d.fields.action)]?.label ?? "Open supplier";
    case "asl_settings":
      return "Open settings";
    case "supplier_evaluation":
      return "Open to evaluate";
    case "supplier_chase":
      return "Open to send";
    case "training_record":
      return "Open to record";
    case "training_leaver":
      return "Open to mark leaver";
    case "training_exemption":
      return d.fields.action === "apply_again" ? "Open to restore" : "Open to mark N/A";
    case "book_training_session":
      return "Open to book";
    case "cancel_training_session":
      return "Open to cancel";
    case "complete_training_session":
      return "Open to complete";
    case "training_invite":
      return "Open to send";
    case "training_settings":
      return "Open settings";
    case "legal_evidence":
      return "Open to link";
    case "legal_review_interval":
      return "Open register";
    case "create_management_review":
      return "Open to schedule";
    case "management_review_inputs":
      return "Open checklist";
    case "review_action_task":
      return "Open task form";
    case "kpi_objective_measures":
      return "Open to set";
    case "create_task":
      return "Open task form";
    case "complete_task":
      return "Open to complete";
    case "nudge_task":
      return "Open to nudge";
    default:
      return "Open in form";
  }
}

function primaryIcon(d: AliceRegisterDraft): typeof ShieldAlert {
  switch (d.kind) {
    case "implement_ofi":
      return BadgeCheck;
    case "supplier_status":
      return SUPPLIER_STATUS[String(d.fields.action)]?.Icon ?? FilePenLine;
    case "supplier_evaluation":
      return Star;
    case "supplier_chase":
      return Mail;
    case "asl_settings":
    case "training_settings":
      return Settings2;
    case "training_invite":
      return Mail;
    case "training_record":
      return GraduationCap;
    case "training_leaver":
      return UserMinus;
    case "training_exemption":
      return d.fields.action === "apply_again" ? Undo2 : CircleSlash;
    case "book_training_session":
      return CalendarPlus;
    case "cancel_training_session":
      return CalendarX;
    case "complete_training_session":
      return CalendarCheck;
    case "legal_evidence":
      return FileCheck2;
    case "legal_review_interval":
      return CalendarClock;
    case "create_management_review":
      return CalendarPlus;
    case "management_review_inputs":
      return ClipboardCheck;
    case "review_action_task":
      return ListTodo;
    case "create_kpi_objective":
      return Target;
    case "kpi_objective_measures":
      return Gauge;
    case "create_task":
      return ListTodo;
    case "complete_task":
      return CheckCircle2;
    case "nudge_task":
      return BellRing;
    default:
      return FilePenLine;
  }
}

function savedVerb(d: AliceRegisterDraft): string {
  switch (d.kind) {
    case "escalate":
      return "Escalated";
    case "corrective_tasks":
      return "Created";
    case "add_finding":
      return "Added to";
    case "set_finding_status":
      return d.fields.status === "closed" ? "Closed on" : "Reopened on";
    case "schedule_audit":
      return "Scheduled as";
    case "implement_ofi":
      return "Implemented";
    case "record_check":
      return "Recorded on";
    case "asset_lifecycle":
    case "update_asset":
    case "update_stock_item":
      return "Updated";
    case "create_asset":
    case "create_stock_item":
      return "Added as";
    case "update_competent_persons":
      return "Saved";
    case "inspection_tasks":
      return "Created";
    case "create_supplier":
      return "Added as";
    case "update_supplier":
    case "asl_settings":
      return "Saved";
    case "supplier_document":
      return "Recorded on";
    case "supplier_status":
      return SUPPLIER_STATUS[String(d.fields.action)]?.verb ?? "Updated";
    case "supplier_evaluation":
      return "Evaluated";
    case "supplier_chase":
    case "training_invite":
      return "Sent to";
    case "training_record":
    case "complete_training_session":
      return "Recorded";
    case "add_training_person":
    case "external_attendee":
    case "create_training_course":
      return "Added";
    case "update_training_person":
    case "update_training_session":
    case "update_training_course":
    case "update_training_role":
    case "training_settings":
      return "Saved";
    case "training_leaver":
      return "Marked as leaver:";
    case "training_exemption":
      return d.fields.action === "apply_again" ? "Applies again:" : "Not applicable:";
    case "book_training_session":
      return "Booked";
    case "cancel_training_session":
      return "Cancelled";
    case "create_legal_duty":
      return "Added";
    case "update_legal_duty":
    case "legal_review_interval":
      return "Saved";
    case "legal_evidence":
      return "Linked to";
    case "create_management_review":
      return "Scheduled as";
    case "update_management_review":
    case "management_review_inputs":
    case "update_kpi_objective":
    case "kpi_objective_measures":
      return "Saved";
    case "review_action_task":
      return "Created";
    case "create_kpi_objective":
      return "Added as";
    case "create_task":
      return "Created";
    case "update_task":
      return "Saved";
    case "complete_task":
      return "Completed";
    case "nudge_task":
      return "Nudged";
    default:
      return "Saved as";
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

  function openForm() {
    if (!draft) return;
    openDraft(key, draft);
    closeChat();
    navigate(formHref(draft));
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
    if (result.status === "saved") markSaved(key, { reference: record.reference ?? record.title, href: record.href });
    else if (result.status === "error") setError("Nothing was changed.");
  }

  async function createTasks() {
    if (!draft?.tasks?.length) return;
    // Inspection tasks each link to their own asset; corrective tasks to one record.
    const inspection = draft.kind === "inspection_tasks";
    if (!inspection && !draft.record) return;
    const assets = [...new Set(draft.tasks.map((t) => t.sourceRef).filter(Boolean))].join(", ");
    const record = draft.record ?? { id: "", reference: assets, title: "", updatedAt: null, href: "/inventory?view=schedule" };
    const tasks = draft.tasks;
    const unitId = typeof draft.fields.businessUnitId === "string" ? draft.fields.businessUnitId : undefined;
    setBusy(true);
    setError(null);
    type Outcome = { created: Task[]; failed: string[] };
    const result = await action.run(inspection ? "inventory.inspection.tasks" : "task.create.many", {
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
                source: { moduleType: draft.module, moduleId: t.sourceId ?? record.id },
              })
            );
          } catch {
            failed.push(t.name);
          }
        }
        if (!created.length) throw new Error("No tasks were created.");
        return { created, failed };
      },
      record: { ref: record.reference, assets, assignees: tasks.some((t) => t.assigneeId) },
      fromSaved: (r: Outcome) => ({
        count: `${r.created.length} task${r.created.length === 1 ? "" : "s"}`,
        createdN: String(r.created.length),
        total: String(r.created.length + r.failed.length),
        list: r.created.map((t) => t.reference).join(", "),
      }),
      subtitle: (r: Outcome) => (r.failed.length ? `Not created: ${r.failed.join(", ")}` : record.title || assets),
      as: (r: Outcome) =>
        r.failed.length ? (inspection ? "inventory.inspection.tasks.partial" : "task.create.many.partial") : undefined,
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
      : draft.kind === "corrective_tasks" || draft.kind === "inspection_tasks"
        ? { label: draft.tasks?.length === 1 ? "Create task" : "Create tasks", run: () => void createTasks(), Icon: ListTodo }
        : {
            label: primaryLabel(draft),
            run: openForm,
            Icon: primaryIcon(draft),
          };
  const formKind =
    draft.kind !== "escalate" &&
    draft.kind !== "corrective_tasks" &&
    draft.kind !== "inspection_tasks" &&
    draft.kind !== "implement_ofi";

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

      {(draft.kind === "corrective_tasks" || draft.kind === "inspection_tasks") && draft.tasks?.length ? (
        <ul className="divide-y divide-border/70 border-t border-border/70">
          {draft.tasks.map((t) => (
            <li key={t.name} className="flex items-baseline gap-2 px-3 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate text-foreground" title={t.name}>
                {t.name}
              </span>
              <span className="shrink-0 text-[0.68rem] text-muted-foreground">
                {[t.assigneeName ?? (draft.kind === "inspection_tasks" ? "Unassigned" : undefined), `due ${shortDate(t.dueDate)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : STACKED_KINDS.has(draft.kind) && draft.changes.length ? (
        // One row per supplier: who, then what the email will ask for (wraps).
        <ul className="divide-y divide-border/70 border-t border-border/70">
          {draft.changes.map((c) => (
            <li key={c.field} className="px-3 py-1.5 text-xs">
              <p className="truncate font-medium text-foreground" title={c.label}>
                {c.label}
              </p>
              <p className="mt-0.5 text-[0.7rem] text-muted-foreground">{c.after}</p>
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
              {savedVerb(draft)}{" "}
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
              {draft.kind === "set_finding_status" && draft.fields.status === "closed"
                ? "Nothing is saved until you check the closure note and close it."
                : draft.kind === "supplier_chase"
                  ? "Nothing is sent until you press Send link."
                  : draft.kind === "training_invite"
                    ? "Nothing is sent until you press Send invitations."
                  : draft.kind === "training_exemption"
                    ? `Nothing changes until you press ${draft.fields.action === "apply_again" ? "Restore requirement" : "Mark N/A"}.`
                  : draft.kind === "cancel_training_session"
                    ? "Nothing changes until you press Cancel session."
                  : draft.kind === "management_review_inputs"
                    ? "Nothing is saved until you press Save inputs."
                  : draft.kind === "review_action_task" || draft.kind === "create_task"
                    ? "Nothing is created until you press Create task."
                  : draft.kind === "complete_task"
                    ? "Nothing changes until you press Complete and confirm."
                  : draft.kind === "nudge_task"
                    ? "Nothing is sent until you press Nudge."
                  : draft.kind === "supplier_status" || draft.kind === "training_leaver" || SESSION_ACTION_KINDS.has(draft.kind)
                    ? "Nothing changes until you press the button and confirm."
                    : draft.kind === "supplier_evaluation"
                      ? "You score each criterion. Nothing is saved until you save it."
                : formKind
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
