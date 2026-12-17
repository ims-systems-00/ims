import { Loader2 } from "lucide-react";
import { AliceDraftNotice, useAliceDraftStore } from "@/modules/ai";
import type { AliceRegisterDraft } from "@/modules/ai/types-chat";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useAslSettingsQuery, useNotifyAslMutation } from "../hooks/use-asl-supplier";
import type { AslNotifyResult } from "../types";

type AslNotifyDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ids: string[];
  label?: string;
  onDone?: (results: AslNotifyResult[]) => void;
  /** ALICE's chase draft that chose these suppliers (shown above the buttons). */
  draft?: { key: string; draft: AliceRegisterDraft } | null;
};

/**
 * Confirm + email a no-login document upload link to selected suppliers.
 */
export function AslNotifyDialog({
  open,
  onOpenChange,
  ids,
  label,
  onDone,
  draft,
}: AslNotifyDialogProps) {
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const mutation = useNotifyAslMutation();
  const settingsQuery = useAslSettingsQuery();
  const action = useSheetAction();
  const count = ids.length;

  async function handleConfirm() {
    if (!count) return;
    const result = await action.run("supplier.notify", {
      // The dialog itself is the confirmation.
      confirmed: true,
      save: () => mutation.mutateAsync(ids),
      as: (results) => (results.some((r) => r.sent) ? undefined : "supplier.notify.none"),
      fromSaved: (results) => {
        const sent = results.filter((r) => r.sent);
        const failed = results.filter((r) => !r.sent);
        const reasons = [...new Set(failed.map((r) => r.error || "send failed"))];
        return {
          sentTo: sent.length === 1 ? sent[0]!.name || "1 supplier" : `${sent.length} suppliers`,
          sent: sent.length
            ? sent.length === 1
              ? `${sent[0]!.name || "The supplier"} was`
              : `${sent.length} suppliers were`
            : "",
          failed: failed.length
            ? failed.length === 1
              ? failed[0]!.name || "1 supplier"
              : `${failed.length} suppliers`
            : "",
          reasons: reasons.join(", ").replace(/^./, (c) => c.toLowerCase()),
          noEmail: failed.some((r) => /no email/i.test(r.error ?? "")),
          esc: String(settingsQuery.data?.esc ?? 14),
        };
      },
      close: () => onOpenChange(false),
      afterOutcome: (results) => onDone?.(results),
      errorMessage: "Unable to send upload links",
    });
    if (draft && result.status === "saved") {
      const sent = result.saved.filter((r) => r.sent);
      if (sent.length) {
        markDraftSaved(draft.key, {
          reference: sent.length === 1 ? sent[0]!.name || "1 supplier" : `${sent.length} suppliers`,
          href: "/suppliers?view=comms",
        });
      }
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Send upload link"
      description={
        label ??
        (count === 1
          ? "Email this supplier a secure link to upload insurance or other documents. They do not need to log in — the uploaded file is saved on their ASL record."
          : `Email ${count} suppliers a secure no-login upload link for insurance or other documents. Uploads are saved on each supplier’s ASL record.`)
      }
      confirmLabel={mutation.isPending ? "Sending…" : "Send link"}
      pending={mutation.isPending}
      destructive={false}
      onConfirm={() => {
        void handleConfirm();
      }}
    >
      {draft ? <AliceDraftNotice draft={draft.draft} stacked hideClear className="mb-0" /> : null}
    </ConfirmDialog>
  );
}

type AslNotifyResultsProps = {
  results: AslNotifyResult[];
  onClear?: () => void;
};

export function AslNotifyResults({ results, onClear }: AslNotifyResultsProps) {
  if (!results.length) return null;
  return (
    <div className="space-y-2 rounded-md border border-border-subtle bg-muted/30 p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Upload link results</p>
        {onClear ? (
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>
            Dismiss
          </Button>
        ) : null}
      </div>
      <ul className="space-y-1">
        {results.map((r) => (
          <li key={r.supplierId} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{r.name || r.supplierId}</span>
            <span className={r.sent ? "text-emerald-700" : "text-destructive"}>
              {r.sent ? "Sent" : r.error || "Failed"}
            </span>
            {r.subject ? (
              <span className="text-muted-foreground truncate">{r.subject}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AslNotifyBusy({ pending }: { pending: boolean }) {
  if (!pending) return null;
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" /> Sending…
    </span>
  );
}
