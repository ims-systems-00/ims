import { useEffect } from "react";
import { useIsFetching, useIsMutating } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  consumeSignInSummary,
  hasPendingSignInSummary,
} from "@/shared/lib/sign-in-summary";
import { cn } from "@/shared/lib/utils";
import { useTopIssuesQuery } from "../hooks/use-live-compliance";
import { useActionCentreStore, useLiveComplianceEnabled } from "../lib/action-centre";
import { useMilestone } from "@/shared/celebrate";
import { useSessionSubjectId } from "@/security";
import { ActionCentreDialog } from "./action-centre/action-centre-dialog";
import { FixHandoffPill } from "./action-centre/fix-handoff-pill";

/**
 * Navbar entry: a checklist icon with a badge for anything overdue or due
 * this week. Opens the Action Centre: the top issues, each with a guided fix.
 */
export function ActionCentreButton() {
  return <ActionCentreButtonInner enabled={useLiveComplianceEnabled() && import.meta.env.MODE !== "test"} />;
}

export function ActionCentreButtonInner({ enabled = true }: { enabled?: boolean }) {
  const openAt = useActionCentreStore((s) => s.openAt);
  const query = useTopIssuesQuery(enabled);
  const subjectId = useSessionSubjectId();
  // Personal "all clear": the user's own list goes from something overdue to nothing.
  useMilestone(
    enabled && query.data && subjectId ? query.data.counts.now === 0 : undefined,
    {
      id: `all-clear:${subjectId ?? "me"}`,
      title: "All clear",
      text: "Nothing on your list is overdue. iMS OS will tell you before anything lapses.",
      medal: "✓",
    }
  );
  if (!enabled) return null;
  const data = query.data;
  const urgent = data ? data.counts.now + data.counts.week : 0;
  const badge = urgent > 99 ? "99+" : urgent > 0 ? String(urgent) : null;

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="relative"
      aria-label={badge ? `Action centre, ${urgent} need attention` : "Action centre"}
      title="Action centre"
      onClick={() => openAt()}
    >
      <ListChecks className="size-4" />
      {badge ? (
        <span
          className={cn(
            "absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1",
            "text-[0.625rem] font-semibold leading-none",
            data && data.counts.now > 0
              ? "bg-destructive text-destructive-foreground"
              : "bg-warning text-warning-foreground"
          )}
        >
          {badge}
        </span>
      ) : null}
    </Button>
  );
}

/**
 * Hosts the Action Centre (mounted once in the shell): the dialog, the
 * guided-handoff pill, and the sign-in moment. Every time the user enters an
 * organisation (sign-in org picker or org switcher), once the app has loaded
 * and the intro animation has finished, the Action Centre opens with a
 * greeting and the issues that matter most.
 */
export function SignInActionSummary() {
  return (
    <SignInActionSummaryInner
      enabled={useLiveComplianceEnabled() && import.meta.env.MODE !== "test"}
    />
  );
}

/**
 * How long the app must stay quiet (nothing loading) before the sign-in
 * summary opens, so it never covers a page that is still loading.
 */
const SETTLE_MS = 700;

export function SignInActionSummaryInner({ enabled = true }: { enabled?: boolean }) {
  const query = useTopIssuesQuery(enabled);
  const openAt = useActionCentreStore((s) => s.openAt);
  // After an org switch the cache is refetched: wait for the fresh result.
  const ready = Boolean(query.data) && !query.isFetching;
  // ...and for the rest of the new organisation (its dashboard) to load: the
  // switch is a mutation that refetches every query, so wait for both to end.
  const busy = useIsFetching() + useIsMutating() > 0;

  useEffect(() => {
    if (!enabled || !ready || busy || !hasPendingSignInSummary()) return;
    // Quiet for a moment (anything loading again restarts the wait), then
    // also wait for the post-login intro overlay to finish.
    const timer = setInterval(() => {
      if (document.getElementById("imsi")) return;
      clearInterval(timer);
      consumeSignInSummary();
      openAt({ greeting: true });
    }, SETTLE_MS);
    return () => clearInterval(timer);
  }, [enabled, ready, busy, openAt]);

  return (
    <>
      <ActionCentreDialog enabled={enabled} />
      <FixHandoffPill enabled={enabled} />
    </>
  );
}
