import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  CircleHelp,
  ExternalLink,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { daysLeft, formatDay, formatRegions, formatValue, plural, webUrl } from "../lib/format";
import {
  PASS_REASONS,
  type GrowthOpportunity,
  type GrowthReason,
  type PassReason,
} from "../types";

const STATE = {
  met: { icon: Check, label: "Met", tone: "text-emerald-700 dark:text-emerald-400" },
  partial: { icon: AlertTriangle, label: "Partly met", tone: "text-amber-700 dark:text-amber-400" },
  missing: { icon: X, label: "Not met", tone: "text-destructive" },
  unknown: { icon: CircleHelp, label: "Check by hand", tone: "text-muted-foreground" },
} as const;

function Reason({ reason }: { reason: GrowthReason }) {
  const { icon: Icon, label, tone } = STATE[reason.state];
  return (
    <li className="flex items-start gap-2 text-sm" title={reason.quote}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-label={label} />
      <span>
        {reason.text}
        {reason.level === "desirable" ? (
          <span className="text-muted-foreground"> (desirable)</span>
        ) : null}
        {reason.evidence ? (
          <>
            {" · "}
            <Link
              to={reason.evidence.href}
              className="text-primary underline-offset-2 hover:underline"
            >
              {reason.evidence.label}
            </Link>
          </>
        ) : null}
      </span>
    </li>
  );
}

function FitRing({ fit }: { fit: GrowthOpportunity["fit"] }) {
  const { score } = fit;
  if (score === null) {
    return (
      <div className="w-20 shrink-0 self-start rounded-lg border border-dashed border-border-subtle p-2 text-center text-[11px] leading-tight text-muted-foreground">
        Not enough information to score fit
      </div>
    );
  }
  const r = 33;
  const c = 2 * Math.PI * r;
  return (
    <div className="w-20 shrink-0 text-center">
      <div
        className="relative mx-auto size-[72px]"
        role="img"
        aria-label={`${score}% fit`}
      >
        <svg viewBox="0 0 74 74" aria-hidden>
          <circle cx="37" cy="37" r={r} fill="none" strokeWidth={5} className="stroke-border-subtle" />
          <circle
            cx="37"
            cy="37"
            r={r}
            fill="none"
            strokeWidth={5}
            strokeLinecap="round"
            stroke="currentColor"
            strokeDasharray={`${(c * score) / 100} ${c}`}
            transform="rotate(-90 37 37)"
            className={cn(
              "transition-[stroke-dasharray] duration-700 motion-reduce:transition-none",
              score >= 85
                ? "text-emerald-600 dark:text-emerald-400"
                : score >= 70
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-destructive"
            )}
          />
        </svg>
        <span
          aria-hidden
          className="absolute inset-0 grid place-items-center text-base font-semibold tabular-nums"
        >
          {score}%
        </span>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {fit.known} of {fit.total} checked
      </p>
    </div>
  );
}

function BidPanel({
  o,
  canEdit,
  onStart,
}: {
  o: GrowthOpportunity;
  canEdit: boolean;
  onStart: () => void;
}) {
  const bid = o.bid!;
  const qid = encodeURIComponent(bid.questionnaireId ?? "");
  // A ready bid opens in Growth › Tenders; the pack upload lives in the tender workspace.
  const href = `/growth/tenders?id=${qid}`;
  const packHref = `/tender?q=${qid}&tab=pack`;
  const portal = webUrl(o.portalUrl);
  const failed = bid.files.filter((f) => f.state === "failed");
  return (
    <div className="space-y-2 text-sm" aria-live="polite">
      <p className="font-medium">
        {bid.state === "importing"
          ? "Creating your bid…"
          : bid.state === "ready"
            ? `Bid ready: ${bid.drafted} of ${bid.questions} answers drafted`
            : bid.state === "needs-pack"
              ? "Bid created. Add the tender pack to draft answers."
              : bid.error}
      </p>
      {bid.files.length ? (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {bid.files.map((f, i) => (
            <li key={i} className="flex items-start gap-1.5">
              {f.state === "added" ? (
                <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-label="Added" />
              ) : f.state === "failed" ? (
                <X className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="Failed" />
              ) : (
                <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-label="Waiting" />
              )}
              <span className="min-w-0 break-words">
                {f.url && webUrl(f.url) ? (
                  <a
                    href={webUrl(f.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    {f.name}
                  </a>
                ) : (
                  f.name
                )}
                {f.error ? `: ${f.error}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {bid.state !== "importing" ? (
        <div className="flex flex-col gap-2">
          {bid.state !== "ready" && portal ? (
            <Button asChild size="sm" variant="outline">
              <a href={portal} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-3.5" />
                Open portal
              </a>
            </Button>
          ) : null}
          {bid.questionnaireId ? (
            <Button asChild size="sm">
              <Link to={bid.state === "ready" ? href : packHref}>
                {bid.state === "ready" ? "Open in Tender Autopilot" : "Upload pack"}
              </Link>
            </Button>
          ) : null}
          {canEdit &&
          bid.state !== "ready" &&
          (bid.state === "failed" || failed.length) ? (
            <Button type="button" size="sm" variant="outline" onClick={onStart}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type Props = {
  o: GrowthOpportunity;
  canEdit: boolean;
  busy: boolean;
  onStart: () => void;
  onPass: (reason: PassReason) => void;
  onRestore: () => void;
};

export function OpportunityCard({
  o,
  canEdit,
  busy,
  onStart,
  onPass,
  onRestore,
}: Props) {
  const [asking, setAsking] = useState(false);
  const days = daysLeft(o.deadline);
  const notice = webUrl(o.noticeUrl);
  const moved =
    o.deadlineChangedFrom &&
    o.deadlineChangedFrom.slice(0, 10) !== o.deadline?.slice(0, 10);

  return (
    <article
      aria-label={o.title}
      className="grid gap-4 rounded-xl border border-border-subtle bg-card p-4 sm:grid-cols-[5rem_minmax(0,1fr)] xl:grid-cols-[5rem_minmax(0,1fr)_16rem]"
    >
      <FitRing fit={o.fit} />
      <div className="min-w-0 space-y-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {o.source}
            {o.workType ? ` · ${o.workType}` : ""}
          </p>
          <h3 className="text-base font-semibold leading-snug">{o.title}</h3>
          <p className="text-sm text-muted-foreground">{o.buyer}</p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Value</dt>
            <dd>{formatValue(o.value)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Deadline</dt>
            <dd>
              {formatDay(o.deadline)}
              {days === null ? "" : days < 0 ? " · closed" : ` · ${plural(days, "day")}`}
              {moved ? (
                <span className="block text-xs text-amber-700 dark:text-amber-400">
                  Moved from {formatDay(o.deadlineChangedFrom)}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Location</dt>
            <dd>{formatRegions(o.regions)}</dd>
          </div>
        </dl>
        {o.fit.reasons.length ? (
          <ul className="space-y-1.5">
            {o.fit.reasons.map((r, i) => (
              <Reason key={i} reason={r} />
            ))}
          </ul>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {o.matchReasons.map((m) => (
              <li key={m} className="rounded-md bg-muted px-2 py-0.5 text-xs">
                {m}
              </li>
            ))}
          </ul>
        )}
        {notice ? (
          <a
            href={notice}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
          >
            View notice <ExternalLink className="size-3" />
          </a>
        ) : null}
      </div>

      <div className="space-y-3 sm:col-start-2 xl:col-start-auto">
        <p className="flex gap-2 rounded-lg bg-muted/50 p-3 text-sm">
          {o.whySource === "alice" ? (
            <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-label="ALICE" />
          ) : null}
          <span>{o.why}</span>
        </p>
        {o.bid ? (
          <BidPanel o={o} canEdit={canEdit} onStart={onStart} />
        ) : !canEdit ? null : o.status === "passed" ? (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRestore}>
            Undo
          </Button>
        ) : asking ? (
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Why is it not for you?</legend>
            <div className="flex flex-wrap gap-1.5">
              {PASS_REASONS.map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onPass(id)}
                >
                  {label}
                </Button>
              ))}
              <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
            </div>
          </fieldset>
        ) : (
          <div className="flex flex-col gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={onStart}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              Start bid
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
              Not for us
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
