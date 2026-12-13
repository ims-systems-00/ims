import { AlertTriangle, Sparkles, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { useAliceDraftStore } from "../store/use-alice-draft-store";
import type { AliceRegisterDraft } from "../types-chat";

type AliceDraftNoticeProps = {
  draft: AliceRegisterDraft;
  /** updatedAt of the record as loaded now (edit forms). */
  currentUpdatedAt?: string | null;
  className?: string;
};

/**
 * Sits above a risk or incident form that ALICE prefilled: what she filled
 * in, anything to check, and a warning when the record changed after she
 * drafted it. The user still checks, edits and saves the form.
 */
export function AliceDraftNotice({ draft, currentUpdatedAt, className }: AliceDraftNoticeProps) {
  const clear = useAliceDraftStore((s) => s.clear);
  const stale = Boolean(
    draft.record?.updatedAt &&
      currentUpdatedAt &&
      new Date(currentUpdatedAt).getTime() !== new Date(draft.record.updatedAt).getTime()
  );
  const noun = draft.module === "risks" ? "risk" : "incident";
  const isEdit = draft.kind === "update_risk" || draft.kind === "update_incident";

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
            {isEdit ? "ALICE suggested these changes" : `ALICE filled in this ${noun}`}
          </p>
          <p className="mt-0.5 text-[0.72rem] text-muted-foreground">
            Check each value and change anything that is not right. Nothing is saved until you press save.
          </p>
        </div>
        <button
          type="button"
          onClick={clear}
          className="-mr-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Clear ALICE's suggestions"
          title="Clear ALICE's suggestions"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {draft.changes.length ? (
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
