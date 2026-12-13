import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { EmptyState } from "@/shared/components/empty-state";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import {
  useConfirmEvidenceMutation,
  useEvidenceSuggestionsQuery,
} from "../hooks/use-document-management";
import type {
  DocumentEvidenceCoverage,
  DocumentEvidenceType,
  EvidenceSuggestionRow,
} from "../types";
import { EvidenceTypeSelect } from "./evidence-type-select";
import { FileTypeIcon } from "./file-type-icon";

type Tab = "evidence" | "none";
type RowState = { checked: boolean; type: DocumentEvidenceType };

const PAGE_SIZE = 100;
/** Below this, ALICE's evidence guesses start unticked. */
const AUTO_TICK_CONFIDENCE = 0.6;

function initialRow(row: EvidenceSuggestionRow, tab: Tab): RowState {
  return {
    type: row.suggestion.type,
    checked:
      tab === "none" || row.suggestion.confidence >= AUTO_TICK_CONFIDENCE,
  };
}

type EvidenceReviewSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coverage: DocumentEvidenceCoverage | undefined;
};

/**
 * Admin review of ALICE's evidence-type suggestions. Real evidence and
 * "not evidence" are separate tabs: the first deserves a careful look, the
 * second is usually confirmed in bulk.
 */
export function EvidenceReviewSheet({
  open,
  onOpenChange,
  coverage,
}: EvidenceReviewSheetProps) {
  const suggestedEvidence = coverage?.suggestedEvidence ?? 0;
  const suggestedNone = (coverage?.suggested ?? 0) - suggestedEvidence;
  const [tab, setTab] = useState<Tab>("evidence");
  const query = useEvidenceSuggestionsQuery(
    { page: 1, pageSize: PAGE_SIZE, kind: tab },
    open
  );
  const confirmMutation = useConfirmEvidenceMutation();
  const canConfirm = coverage?.canConfirm ?? false;

  const rows = useMemo(() => query.data?.items ?? [], [query.data]);
  const [state, setState] = useState<Record<string, RowState>>({});

  useEffect(() => {
    if (open) setTab(suggestedEvidence > 0 ? "evidence" : "none");
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    setState(
      Object.fromEntries(rows.map((row) => [row.id, initialRow(row, tab)]))
    );
  }, [rows, tab]);

  const selected = rows.filter((row) => state[row.id]?.checked);
  const allChecked = rows.length > 0 && selected.length === rows.length;

  function patch(id: string, next: Partial<RowState>) {
    setState((current) => ({
      ...current,
      [id]: { ...current[id]!, ...next },
    }));
  }

  async function handleConfirm() {
    if (selected.length === 0) return;
    try {
      const result = await confirmMutation.mutateAsync(
        selected.map((row) => ({
          nodeId: row.id,
          evidenceType: state[row.id]!.type,
        }))
      );
      notify.success(
        result.evidence > 0
          ? `${result.confirmed} confirmed · ${result.evidence} now count as evidence`
          : `${result.confirmed} confirmed as not evidence`
      );
    } catch (error) {
      notify.fromError(error, "Unable to confirm evidence types");
    }
  }

  const total = query.data?.total ?? 0;

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Review ALICE's suggestions"
      description="ALICE read each document's name and folder, not its contents. Nothing counts until you confirm it."
      className="sm:max-w-2xl"
      footer={
        canConfirm ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={confirmMutation.isPending}
            >
              Close
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={confirmMutation.isPending || selected.length === 0}
            >
              {confirmMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check className="size-3.5" />
              )}
              Confirm {selected.length}
              {total > rows.length ? ` of ${total}` : ""}
            </Button>
          </>
        ) : (
          <p className="text-[0.75rem] text-muted-foreground">
            A Super Admin or Head of Service confirms these.
          </p>
        )
      }
    >
      <div className="space-y-4">
        <div
          role="tablist"
          className="inline-flex rounded-lg border border-border-subtle bg-muted/30 p-0.5"
        >
          {(
            [
              ["evidence", `Evidence (${suggestedEvidence})`],
              ["none", `Not evidence (${suggestedNone})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "rounded-md px-3 py-1 text-[0.75rem] font-medium transition-colors",
                tab === id
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="Nothing to review"
            description={
              tab === "evidence"
                ? "ALICE has no evidence suggestions waiting."
                : "No documents are waiting to be marked as not evidence."
            }
          />
        ) : (
          <>
            {canConfirm ? (
              <label className="flex items-center gap-2 text-[0.75rem] text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary"
                  checked={allChecked}
                  onChange={(event) =>
                    setState((current) =>
                      Object.fromEntries(
                        rows.map((row) => [
                          row.id,
                          { ...current[row.id]!, checked: event.target.checked },
                        ])
                      )
                    )
                  }
                />
                Select all {rows.length}
                {total > rows.length
                  ? ` (showing ${rows.length} of ${total}; the rest load after you confirm)`
                  : ""}
              </label>
            ) : null}
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
              {rows.map((row) => {
                const rowState = state[row.id];
                if (!rowState) return null;
                const changed = rowState.type !== row.suggestion.type;
                return (
                  <li key={row.id} className="flex items-start gap-3 px-3 py-3">
                    {canConfirm ? (
                      <input
                        type="checkbox"
                        aria-label={`Confirm ${row.name}`}
                        className="mt-1 size-3.5 accent-primary"
                        checked={rowState.checked}
                        onChange={(event) =>
                          patch(row.id, { checked: event.target.checked })
                        }
                      />
                    ) : null}
                    <FileTypeIcon type="document" fileName={row.name} size="sm" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="min-w-0">
                        <p
                          className="truncate text-[0.8125rem] font-medium text-foreground"
                          title={row.name}
                        >
                          {row.name}
                        </p>
                        <p className="truncate text-[0.6875rem] text-muted-foreground">
                          {[row.repositoryName, row.path]
                            .filter(Boolean)
                            .join(" / ")}
                        </p>
                      </div>
                      <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                        <Sparkles className="size-3 text-primary" aria-hidden />
                        <span>
                          {row.suggestion.source === "alice" ? "ALICE" : "Name match"}
                          {" · "}
                          {Math.round(row.suggestion.confidence * 100)}%
                          {row.suggestion.reason
                            ? ` · ${row.suggestion.reason}`
                            : ""}
                        </span>
                      </p>
                      {canConfirm ? (
                        <div className="max-w-xs">
                          <EvidenceTypeSelect
                            id={`evidence-${row.id}`}
                            value={rowState.type}
                            placeholder={false}
                            onChange={(next) => {
                              if (!next || next === "later") return;
                              patch(row.id, { type: next, checked: true });
                            }}
                          />
                          {changed ? (
                            <p className="mt-1 text-[0.6875rem] text-primary">
                              Changed from ALICE's suggestion
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </AppSheet>
  );
}
