import toast from "react-hot-toast";
import { deltaTone, type MetricDelta } from "@/shared/lib/metrics";
import { cn } from "@/shared/lib/utils";

/**
 * The success confirmation with what moved (N2): the title, one line per
 * number that changed ("Open 30 → 31"), and "See what changed".
 */
export function showChangedToast(input: {
  title: string;
  deltas: MetricDelta[];
  onSeeChanges?: () => void;
  icon?: React.JSX.Element | string;
}) {
  const { title, deltas, onSeeChanges, icon } = input;
  if (!deltas.length) {
    toast.success(title, { id: title, ...(icon ? { icon } : {}) });
    return;
  }
  toast.success(
    (t) => (
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        <ul className="space-y-0.5 text-xs">
          {deltas.map((d) => {
            const tone = deltaTone(d);
            return (
              <li key={d.key} className="tabular-nums">
                {d.label}{" "}
                <span className="text-muted-foreground">{d.from}</span> →{" "}
                <span
                  className={cn(
                    "font-semibold",
                    tone === "good" ? "text-success" : tone === "bad" ? "text-destructive" : "text-info"
                  )}
                >
                  {d.to}
                </span>
              </li>
            );
          })}
        </ul>
        {onSeeChanges ? (
          <button
            type="button"
            className="text-xs font-medium text-info underline-offset-2 hover:underline"
            onClick={() => {
              toast.dismiss(t.id);
              onSeeChanges();
            }}
          >
            See what changed
          </button>
        ) : null}
      </div>
    ),
    { id: title, duration: 6_000, ...(icon ? { icon } : {}) }
  );
}
