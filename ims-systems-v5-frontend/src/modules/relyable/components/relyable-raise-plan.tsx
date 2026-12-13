import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FileCheck2, Loader2, Sparkles, Upload } from "lucide-react";
import { CertificateUploadDialog } from "@/modules/document-management/components/certificate-upload-dialog";
import {
  useConfirmEvidenceMutation,
  useEvidenceCoverageQuery,
} from "@/modules/document-management/hooks/use-document-management";
import type { CompanyCertificateType } from "@/modules/document-management/lib/certificates";
import type { DocumentEvidenceType } from "@/modules/document-management/types";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { relyableKeys, useRefreshRelyableMutation } from "../hooks/use-relyable";
import type { RelyableDashboard, RelyableRaiseItItem, RelyableRaiseMatch } from "../types";

/** Steps shown before "Show more": keeps the panel compact. */
const VISIBLE_STEPS = 2;

/**
 * "What would raise it": the fewest steps that reach the next band (tested
 * together on the server), then more ways to raise it. Each step is a task in
 * plain words with the button that does it. Only the first two show until the
 * user asks for more.
 */
export function RelyableRaisePlan({ data }: { data: RelyableDashboard }) {
  const queryClient = useQueryClient();
  const [uploadType, setUploadType] = useState<CompanyCertificateType | null>(null);
  const [expanded, setExpanded] = useState(false);
  const items = data.raiseIt.filter((item) => (item.planGain ?? item.delta) > 0);
  const planCount = Math.min(data.plan?.steps ?? 0, items.length);
  const visible = expanded ? items : items.slice(0, VISIBLE_STEPS);
  const hidden = items.length - visible.length;

  const step = (item: RelyableRaiseItItem, index: number) => (
    <RaiseStep
      key={item.type}
      item={item}
      step={index + 1}
      onUpload={(type) => setUploadType(type as CompanyCertificateType)}
    />
  );

  return (
    <div>
      <h3 className="text-[0.75rem] font-semibold text-muted-foreground">
        What would raise it
      </h3>
      <p className="mt-1 text-[0.75rem] leading-snug text-foreground">
        {planSummary(data, planCount)}
      </p>

      {data.plan && planCount ? (
        <PlanBar
          from={data.rating}
          to={data.plan.to}
          target={data.nextBand?.min ?? null}
          name={data.nextBand?.name ?? null}
        />
      ) : null}

      {items.length ? (
        <>
          <ol className="mt-4 space-y-2.5">{visible.map(step)}</ol>
          {hidden > 0 || expanded ? (
            <button
              type="button"
              onClick={() => setExpanded((open) => !open)}
              className="mt-2 text-[0.75rem] font-medium text-primary underline-offset-2 hover:underline"
            >
              {expanded ? "Show fewer" : `Show ${hidden} more ${hidden === 1 ? "step" : "steps"}`}
            </button>
          ) : null}
        </>
      ) : (
        <p className="mt-4 rounded-lg border border-dashed border-border bg-surface-muted/40 px-3 py-4 text-[0.8125rem] leading-relaxed text-muted-foreground">
          Nothing to add right now. Your evidence covers everything iMS can
          track for your scope.
        </p>
      )}

      <CertificateUploadDialog
        open={uploadType !== null}
        initialType={uploadType ?? undefined}
        onOpenChange={(open) => {
          if (open) return;
          setUploadType(null);
          // The dialog recomputed the rating; show the new list.
          void queryClient.invalidateQueries({ queryKey: relyableKeys.dashboard() });
        }}
      />
    </div>
  );
}

function planSummary(data: RelyableDashboard, planCount: number): string {
  const next = data.nextBand;
  if (!next) return "You are in the top band. Keep your evidence current to stay there.";
  const plan = data.plan;
  if (!plan || !planCount) {
    return `You are ${next.min - data.rating} points from ${next.name} (${next.min}).`;
  }
  const steps = planCount === 1 ? "1 step" : `${planCount} steps`;
  if (plan.reaches) {
    return `${steps} would take you to ${next.name}: ${data.rating} → ${plan.to}.`;
  }
  return `These steps would take you to ${plan.to}, ${next.min - plan.to} short of ${next.name} (${next.min}).`;
}

/** Where the steps take the rating, against the next band's threshold. */
function PlanBar({
  from,
  to,
  target,
  name,
}: {
  from: number;
  to: number;
  target: number | null;
  name: string | null;
}) {
  const pct = (value: number) => `${Math.min(100, Math.max(0, value / 10))}%`;
  return (
    <div
      className="relative mt-3 h-2 rounded-full bg-surface-muted ring-1 ring-inset ring-border-subtle"
      role="img"
      aria-label={`Rating ${from} now, ${to} after these steps${target ? `; ${name} starts at ${target}` : ""}`}
    >
      <div className="absolute inset-y-0 left-0 rounded-full bg-primary/30" style={{ width: pct(to) }} />
      <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: pct(from) }} />
      {target ? (
        <span
          className="absolute -inset-y-1 w-0.5 rounded bg-foreground/70"
          style={{ left: pct(target) }}
          title={`${name} starts at ${target}`}
        />
      ) : null}
    </div>
  );
}

function RaiseStep({
  item,
  step,
  onUpload,
}: {
  item: RelyableRaiseItItem;
  step: number;
  onUpload: (evidenceType: string) => void;
}) {
  const { action } = item;
  const gain = item.planGain ?? item.delta;
  const showScopeLink = item.requirement === "required" || item.requirement === "expected";

  return (
    <li className="rounded-lg border border-border bg-surface px-3.5 py-3 shadow-[var(--shadow-xs)]">
      <div className="flex items-start gap-2.5">
        <span
          className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary"
          aria-hidden
        >
          {step}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[0.8125rem] font-medium leading-snug text-foreground">
              {item.title}
            </p>
            <span
              className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-primary"
              title={
                item.planGain != null
                  ? "What this step adds after the steps before it"
                  : `Rating ${item.from} → ${item.to}`
              }
            >
              +{gain}
            </span>
          </div>

          <p className="mt-1 text-[0.75rem] leading-snug text-muted-foreground">{item.how}</p>

          {item.progress ? <Progress ok={item.progress.ok} total={item.progress.total} /> : null}

          {item.gap ? (
            <p className="mt-1.5 text-[0.75rem] leading-snug text-foreground">
              {joinNames(item.gap.names, item.gap.more)}
            </p>
          ) : null}

          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem] leading-snug text-muted-foreground">
            {item.liftsCap != null ? (
              <span className="rounded border border-success/25 bg-success/10 px-1 py-px font-medium text-success">
                Lifts the {item.liftsCap} cap
              </span>
            ) : null}
            {item.optional ? (
              <span className="rounded border border-border px-1 py-px">Optional</span>
            ) : null}
            <span>{item.why}</span>
          </p>

          {item.match ? <DocumentMatch item={item} match={item.match} /> : null}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {action.kind === "certificate" ? (
              <Button
                type="button"
                size="sm"
                variant={item.match ? "outline" : "default"}
                className="h-7 rounded-full px-3 text-xs"
                onClick={() => onUpload(action.evidenceType)}
              >
                <Upload className="size-3.5" aria-hidden />
                {action.cta}
              </Button>
            ) : (
              <Button
                asChild
                size="sm"
                variant={item.match ? "outline" : "default"}
                className="h-7 rounded-full px-3 text-xs"
              >
                <Link to={action.href}>
                  {action.cta}
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </Button>
            )}
            {showScopeLink && item.state === "missing" ? (
              <Link
                to="/organisation#rating-scope"
                className="text-[0.6875rem] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                Not relevant to us?
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

/** A library document that looks like this evidence; an admin confirms it here. */
function DocumentMatch({ item, match }: { item: RelyableRaiseItItem; match: RelyableRaiseMatch }) {
  const queryClient = useQueryClient();
  const coverage = useEvidenceCoverageQuery();
  const confirm = useConfirmEvidenceMutation();
  const refresh = useRefreshRelyableMutation();
  const box = useRef<HTMLDivElement>(null);
  const canConfirm = coverage.data?.canConfirm ?? false;
  const busy = confirm.isPending || refresh.isPending;
  const strength = match.confidence >= 0.7 ? "Strong match" : "Possible match";

  async function confirmMatch() {
    try {
      await confirm.mutateAsync([
        { nodeId: match.documentId, evidenceType: item.type as DocumentEvidenceType },
      ]);
    } catch (error) {
      notify.fromError(error, "Unable to confirm the document");
      return;
    }
    let message = `"${match.name}" now counts as evidence.`;
    try {
      const { rating } = await refresh.mutateAsync();
      if (rating) message = `Added as evidence: rating ${rating.before} → ${rating.after}.`;
    } catch {
      // Saved; the rating catches up on its own within seconds.
    }
    notify.celebrate("medium", message, { el: box.current, points: true });
    void queryClient.invalidateQueries({ queryKey: relyableKeys.dashboard() });
  }

  return (
    <div
      ref={box}
      className="mt-2.5 rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2.5"
    >
      <p className="flex items-start gap-1.5 text-[0.75rem] leading-snug text-foreground">
        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
        <span>
          <span className="font-medium">&ldquo;{match.name}&rdquo;</span> in your documents
          looks like this.{" "}
          <span className="text-muted-foreground">
            {strength}. {match.reason}.
          </span>
        </span>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-5">
        {canConfirm ? (
          <Button
            type="button"
            size="sm"
            className="h-7 rounded-full px-3 text-xs"
            disabled={busy}
            onClick={() => void confirmMatch()}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <FileCheck2 className="size-3.5" aria-hidden />
            )}
            Use as evidence
          </Button>
        ) : coverage.isSuccess ? (
          <span className="text-[0.6875rem] text-muted-foreground">
            A Super Admin or Head of Service can confirm it.
          </span>
        ) : null}
        <Link
          to={`/documents/repositories/${match.repositoryId}/nodes/${match.documentId}`}
          className="text-[0.6875rem] font-medium text-primary underline-offset-2 hover:underline"
        >
          View document
        </Link>
      </div>
    </div>
  );
}

function Progress({ ok, total }: { ok: number; total: number }) {
  const pct = total > 0 ? Math.round((ok / total) * 100) : 0;
  return (
    <div className="mt-2 flex items-center gap-2">
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted ring-1 ring-inset ring-border-subtle">
        <div
          className={cn("h-full rounded-full", pct >= 90 ? "bg-primary" : "bg-warning")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
        {ok} of {total}
      </span>
    </div>
  );
}

function joinNames(names: string[], more: number): string {
  if (more > 0) return `${names.join(", ")} and ${more} more`;
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
