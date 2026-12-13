import { RefreshCw } from "lucide-react";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

/** The verdict of a hash-chain check (document audit trail, Activity Log). */
export type ChainIntegrity =
  | { status: "empty"; checked: 0 }
  | { status: "intact"; checked: number }
  | { status: "broken"; checked: number; brokenAtSeq: number; reason: string };

type IntegrityBannerProps = {
  integrity: ChainIntegrity;
  /** "event" / "entry": how one item of the chain is called. */
  noun?: { one: string; many: string; capitalMany: string };
  onRecheck?: () => unknown;
  rechecking?: boolean;
  className?: string;
};

const EVENT = { one: "event", many: "events", capitalMany: "Events" };

/**
 * "Chain verified: all N events are intact" or a tampering warning naming
 * the first entry that can no longer be trusted.
 */
export function IntegrityBanner({
  integrity,
  noun = EVENT,
  onRecheck,
  rechecking = false,
  className,
}: IntegrityBannerProps) {
  const recheck = onRecheck ? (
    <Button type="button" size="sm" variant="ghost" disabled={rechecking} onClick={() => void onRecheck()}>
      <RefreshCw className={cn("size-3.5", rechecking ? "animate-spin" : null)} aria-hidden />
      Check again
    </Button>
  ) : null;

  if (integrity.status === "empty") return null;
  if (integrity.status === "intact") {
    return (
      <div className={cn("flex flex-wrap items-center gap-2 text-sm text-muted-foreground", className)}>
        <StatusBadge tone="success">Chain verified</StatusBadge>
        <span>
          All {integrity.checked} {integrity.checked === 1 ? noun.one : noun.many} are intact and in order.
        </span>
        {recheck}
      </div>
    );
  }
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm",
        className
      )}
    >
      <StatusBadge tone="destructive">Tampering detected</StatusBadge>
      <span className="min-w-0 flex-1">
        {integrity.reason}. {noun.capitalMany} from #{integrity.brokenAtSeq} onward cannot be trusted.
      </span>
      {recheck}
    </div>
  );
}
