import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { StatusBadge } from "@/shared/components/status-badge";

export function PanelChrome({
  children,
  actions,
  subtitle,
  live = true,
  forecast = false,
}: {
  children: ReactNode;
  actions?: ReactNode;
  subtitle?: string;
  live?: boolean;
  /** Dashed and labelled, so it cannot be mistaken for real data. */
  forecast?: boolean;
}) {
  return (
    <section
      className={cn(
        "ld-card col-span-12 overflow-hidden",
        forecast && "rly-forecast"
      )}
      aria-label="Relyable rating"
    >
      <header className="relative flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2f4fd8] to-[#1b2f7a] text-white shadow-[0_6px_16px_rgba(47,79,216,0.35)]">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="ld-eyebrow">
                Relyable rating
              </h2>
              {live ? (
              <StatusBadge tone="success">
                <span className="ld-live-dot mr-1 !size-1.5" />
                Live
              </StatusBadge>
              ) : (
                <StatusBadge tone="info">
                  {forecast ? "Forecast" : "Read only"}
                </StatusBadge>
              )}
              {subtitle ? (
                <span className="rounded-md border border-border bg-surface/80 px-2 py-0.5 text-[0.6875rem] text-muted-foreground">
                  {subtitle}
                </span>
              ) : null}
            </div>
            <p className="max-w-xl text-[0.8125rem] leading-relaxed text-muted-foreground">
              Trust score from module evidence and public registers — re-rated
              as evidence changes.
            </p>
          </div>
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </header>
      <div className="relative">{children}</div>
    </section>
  );
}
