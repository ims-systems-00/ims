import { Loader2 } from "lucide-react";
import { useActionCentreStore } from "../../lib/action-centre";
import { impactTitle } from "../../lib/issue-copy";
import { ImpactDetails } from "./impact-view";
import "./action-centre.css";

/**
 * Registered into the module's "what this did" popup while the Action Centre
 * watches a handoff fix. When that action fixed the issue, the popup also
 * shows the readiness change, so the user sees one popup, not two. While iMS
 * re-checks it holds the popup's countdown (`ao-hold`).
 */
export function OutcomeImpactAddon({ outcomeKey }: { outcomeKey: number }) {
  const merged = useActionCentreStore((s) => s.merged);
  if (!merged || merged.outcomeKey !== outcomeKey) return null;

  if (!merged.result) {
    return (
      <p className="ao-hold flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        Checking what this did for your audit readiness…
      </p>
    );
  }
  if (merged.result.outcome === "unchanged") return null;

  return (
    <section
      aria-label="Action centre"
      className="acx-rise border-t border-border-subtle pt-3.5"
      role="status"
    >
      <p className="acx-eyebrow">Action centre</p>
      <p className="mb-3 mt-0.5 text-sm font-semibold leading-snug text-foreground">
        <span className="text-success">{impactTitle(merged.issue, merged.result)}:</span> {merged.issue.title}
      </p>
      <ImpactDetails issue={merged.issue} before={merged.before} result={merged.result} />
    </section>
  );
}
