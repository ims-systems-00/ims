import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { UserLabel } from "@/modules/users";
import { formatDay } from "../lib/health";
import { useSnoozedAdviceQuery, useUnsnoozeAdviceMutation } from "../hooks/use-live-compliance";

/**
 * "Snoozed" (L30): what is hidden, why, by whom and until when, with a way
 * to bring it back early. Collapsed by default; loads when opened.
 */
export function SnoozedList() {
  const [open, setOpen] = useState(false);
  const query = useSnoozedAdviceQuery(open);
  const resume = useUnsnoozeAdviceMutation();
  const items = query.data?.items ?? [];

  return (
    <section className="mt-3 border-t border-border-subtle px-2 pt-2">
      <button
        type="button"
        className="flex w-full items-center gap-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDown className={`size-3 transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
        Snoozed{open && query.data ? ` (${items.length})` : ""}
      </button>
      {open ? (
        query.isLoading ? (
          <p className="py-2 text-xs text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="py-2 text-xs text-muted-foreground">Nothing is snoozed.</p>
        ) : (
          <ul className="space-y-2 py-1">
            {items.map((item) => (
              <li key={item.adviceId} className="flex items-start gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-medium text-foreground">{item.title}</p>
                  <p className="text-muted-foreground">
                    Until {formatDay(item.snoozedUntil.slice(0, 10))} · by <UserLabel userId={item.snoozedBy} />
                    {item.reason ? ` · “${item.reason}”` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 rounded-full px-2.5 text-[0.6875rem]"
                  disabled={resume.isPending}
                  onClick={() =>
                    resume.mutate(item.adviceId, {
                      onSuccess: () => notify.success("Back in your brief"),
                      onError: (error) => notify.fromError(error, "Unable to resume"),
                    })
                  }
                >
                  Resume
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
