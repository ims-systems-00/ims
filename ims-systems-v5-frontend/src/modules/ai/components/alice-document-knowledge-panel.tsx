import { Loader2, RefreshCw } from "lucide-react";
import { askConfirm } from "@/shared/components/confirm-store";
import { Button } from "@/shared/components/ui/button";
import { formatDateLong } from "@/shared/lib/format-date";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import {
  useOrganisationKnowledgeStatusQuery,
  useReindexOrganisationKnowledgeMutation,
  useSetOrganisationKnowledgeEnabledMutation,
} from "../hooks/use-ai";
import type { AiOrganisationKnowledgeStatus } from "../types-chat";

type Counts = AiOrganisationKnowledgeStatus["documents"];

function sum(counts: Counts, keys: Array<keyof Counts>): number {
  return keys.reduce((n, k) => n + (counts[k] ?? 0), 0);
}

function totals(data: AiOrganisationKnowledgeStatus) {
  const both = (keys: Array<keyof Counts>) => sum(data.documents, keys) + sum(data.attachments, keys);
  return {
    readable: both(["indexed"]),
    reading: both(["pending"]),
    unreadable: both(["scan_unreadable", "unsupported", "too_large", "empty"]),
    failed: both(["failed"]),
    documents: sum(data.documents, ["indexed"]),
    attachments: sum(data.attachments, ["indexed"]),
  };
}

/**
 * Organisation settings: ALICE reading the organisation's documents and the
 * files attached to records. Admins only (hidden when the server says no).
 */
export function AliceDocumentKnowledgePanel({ canManage }: { canManage: boolean }) {
  const query = useOrganisationKnowledgeStatusQuery(canManage);
  const reindex = useReindexOrganisationKnowledgeMutation();
  const setEnabled = useSetOrganisationKnowledgeEnabledMutation();
  const data = query.data;
  if (!canManage || !data) return null;

  const on = data.available && !data.disabled;
  const t = totals(data);
  const busy = reindex.isPending || setEnabled.isPending;

  async function handleReindex() {
    try {
      const result = await reindex.mutateAsync();
      notify.success(
        result.toIndex
          ? `ALICE is reading ${result.toIndex} file${result.toIndex === 1 ? "" : "s"}`
          : "Every file is up to date"
      );
    } catch (error) {
      notify.fromError(error, "Unable to start reading files");
    }
  }

  async function handleToggle() {
    if (on) {
      const ok = await askConfirm({
        title: "Turn off ALICE document reading?",
        description:
          "Everything ALICE has read from your files is deleted and no file text is sent to the AI provider. ALICE still answers from document details such as title, owner and review date. Turning it back on reads every file again.",
        confirmLabel: "Turn off",
        tone: "danger",
      });
      if (!ok) return;
    }
    try {
      await setEnabled.mutateAsync(!on);
      notify.success(on ? "ALICE document reading turned off" : "ALICE is reading your files again");
    } catch (error) {
      notify.fromError(error, "Unable to change ALICE document reading");
    }
  }

  const stats = [
    { label: "Readable", value: t.readable, hint: `${t.documents} documents · ${t.attachments} attachments` },
    { label: "Being read", value: t.reading + data.queue.queued + data.queue.running, hint: null },
    { label: "Can't read", value: t.unreadable, hint: "Scans, images, old Office formats" },
    { label: "Failed", value: t.failed, hint: t.failed ? "Check all files to try again" : null },
  ];

  return (
    <section className="ims-panel overflow-hidden" data-testid="alice-document-knowledge">
      <div className="ims-panel-header flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold tracking-tight">ALICE document reading</h3>
        <span className="inline-flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
          <span
            className={cn("size-1.5 rounded-full", on ? "bg-success" : "bg-muted-foreground/50")}
            aria-hidden
          />
          {!data.available ? "Not set up on this server" : on ? "On" : "Off"}
        </span>
      </div>
      <div className="space-y-4 px-4 py-4">
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          ALICE reads the text of your documents and of files attached to risks, incidents, audits and
          other records, so she can answer from them with section and page references. She only uses
          files the person asking is allowed to open. Scanned files without a text layer can't be read.
        </p>

        {on ? (
          <dl className="grid grid-cols-2 divide-border-subtle rounded-md border border-border-subtle sm:grid-cols-4 sm:divide-x">
            {stats.map((s) => (
              <div key={s.label} className="px-3 py-2.5">
                <dt className="text-[0.7rem] font-semibold text-muted-foreground">{s.label}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{s.value}</dd>
                {s.hint ? <dd className="text-[0.68rem] text-muted-foreground">{s.hint}</dd> : null}
              </div>
            ))}
          </dl>
        ) : null}

        {data.available ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[0.75rem] text-muted-foreground">
              {on && data.lastReconciledAt
                ? `Last checked for new files ${formatDateLong(data.lastReconciledAt)}`
                : on
                  ? "New files are read within a minute of upload."
                  : "ALICE answers from document details only."}
            </p>
            <div className="flex items-center gap-2">
              {on ? (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleReindex()}>
                  {reindex.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  Check all files
                </Button>
              ) : null}
              <Button
                type="button"
                variant={on ? "ghost" : "default"}
                size="sm"
                disabled={busy}
                className={on ? "text-destructive hover:text-destructive" : undefined}
                onClick={() => void handleToggle()}
              >
                {setEnabled.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {on ? "Turn off" : "Turn on"}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
