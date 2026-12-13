import { useState } from "react";
import { BadgeCheck, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import {
  useEvidenceCoverageQuery,
  useSuggestEvidenceMutation,
} from "../hooks/use-document-management";
import {
  DOCUMENT_EVIDENCE_LABELS,
  type DocumentEvidenceKind,
} from "../types";
import { EvidenceReviewSheet } from "./evidence-review-sheet";

/** The types most ratings hinge on, always shown even at 0. */
const KEY_TYPES: DocumentEvidenceKind[] = [
  "policy.hs",
  "fire.risk.assessment",
  "fin.insurance.el",
  "fin.insurance.pl",
];

/**
 * "Documents X of N count as evidence", with the backlog and ALICE actions.
 * Admins run ALICE over untyped documents, then confirm in the review sheet.
 */
export function EvidenceCoverageCard() {
  const coverageQuery = useEvidenceCoverageQuery();
  const suggestMutation = useSuggestEvidenceMutation();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const data = coverageQuery.data;
  if (!data || data.total === 0) return null;

  const otherTypes = (
    Object.entries(data.byType) as Array<[DocumentEvidenceKind, number]>
  ).filter(([type, count]) => count > 0 && !KEY_TYPES.includes(type));
  const pct = Math.round((data.evidence / data.total) * 100);

  async function runAlice() {
    setProgress("ALICE is reading document names…");
    try {
      const result = await suggestMutation.mutateAsync((done, remaining) =>
        setProgress(`${done} suggested · ${remaining} to go`)
      );
      if (result.suggested === 0) {
        notify.success("Every document already has a type or a suggestion");
      } else {
        notify.success(
          result.source === "alice"
            ? `ALICE suggested types for ${result.suggested} documents`
            : `ALICE is not configured, so ${result.suggested} documents were matched by name`
        );
        setReviewOpen(true);
      }
    } catch (error) {
      notify.fromError(error, "Unable to get suggestions");
    } finally {
      setProgress(null);
    }
  }

  return (
    <section className="rounded-xl border border-border-subtle bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
            <BadgeCheck className="size-4 text-primary" aria-hidden />
            Relyable evidence
          </h2>
          <p className="text-[0.8125rem] text-muted-foreground">
            <span className="font-semibold tabular-nums text-foreground">
              {data.evidence}
            </span>{" "}
            of{" "}
            <span className="tabular-nums">{data.total}</span> published
            documents count as evidence
            {data.notEvidence > 0
              ? ` · ${data.notEvidence} confirmed not evidence`
              : ""}
            .
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.suggested > 0 ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setReviewOpen(true)}
            >
              Review {data.suggested} suggestion
              {data.suggested === 1 ? "" : "s"}
            </Button>
          ) : null}
          {data.canConfirm && data.unclassified > 0 ? (
            <Button
              type="button"
              size="sm"
              variant={data.suggested > 0 ? "outline" : "default"}
              disabled={suggestMutation.isPending}
              onClick={() => void runAlice()}
            >
              {suggestMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              Ask ALICE to organise {data.unclassified} document
              {data.unclassified === 1 ? "" : "s"}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary/70"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ul className="mt-4 flex flex-wrap gap-2">
        {KEY_TYPES.map((type) => {
          const count = data.byType[type] ?? 0;
          return (
            <li
              key={type}
              className={cn(
                "rounded-md border px-2.5 py-1 text-[0.75rem]",
                count > 0
                  ? "border-success/30 bg-success/10 text-foreground"
                  : "border-warning/40 bg-warning/10 text-foreground"
              )}
            >
              {DOCUMENT_EVIDENCE_LABELS[type]}{" "}
              <span className="font-semibold tabular-nums">{count}</span>
            </li>
          );
        })}
        {otherTypes.map(([type, count]) => (
          <li
            key={type}
            className="rounded-md border border-border-subtle px-2.5 py-1 text-[0.75rem] text-muted-foreground"
          >
            {DOCUMENT_EVIDENCE_LABELS[type]}{" "}
            <span className="font-semibold tabular-nums text-foreground">
              {count}
            </span>
          </li>
        ))}
      </ul>

      {progress ? (
        <p className="mt-3 text-[0.75rem] text-muted-foreground" aria-live="polite">
          {progress}
        </p>
      ) : data.unclassified > 0 && !data.canConfirm ? (
        <p className="mt-3 text-[0.75rem] text-muted-foreground">
          {data.unclassified} documents have no type yet. A Super Admin or Head
          of Service can ask ALICE to suggest types and confirm them.
        </p>
      ) : null}

      <EvidenceReviewSheet
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        coverage={data}
      />
    </section>
  );
}
