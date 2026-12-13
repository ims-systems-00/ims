import { ArrowRight, Award } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useCertificatesQuery } from "../hooks/use-document-management";
import { CERTIFICATE_CATEGORY_META } from "../lib/certificate-categories";
import type { CertificateCategory } from "../types";

const CATEGORIES: CertificateCategory[] = ["company", "training", "equipment"];
const EXPIRING_MS = 60 * 24 * 60 * 60 * 1000;

/** Overview card: certificates uploaded so far, and the way to the full list. */
export function CertificatesSummaryCard() {
  const query = useCertificatesQuery();
  const data = query.data;
  const total = data?.items.length ?? 0;

  const now = Date.now();
  let expired = 0;
  let soon = 0;
  for (const row of data?.items ?? []) {
    if (!row.expires) continue;
    const at = new Date(row.expires).getTime();
    if (Number.isNaN(at)) continue;
    if (at < now) expired += 1;
    else if (at - now <= EXPIRING_MS) soon += 1;
  }

  return (
    <section className="rounded-xl border border-border-subtle bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
            <Award className="size-4 text-success" aria-hidden />
            Your certificates
          </h2>
          <p className="text-[0.8125rem] text-muted-foreground">
            {query.isLoading
              ? "Loading certificates…"
              : total === 0
                ? "Certificates you upload here or in Tender, Training and Inventory are listed in one place."
                : `${total} ${total === 1 ? "certificate" : "certificates"} uploaded across modules: see what each is and where it is filed.`}
            {expired + soon > 0 ? (
              <span className="ml-1 font-medium text-warning-foreground">
                {[
                  expired ? `${expired} expired` : null,
                  soon ? `${soon} expiring soon` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                .
              </span>
            ) : null}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" asChild>
          <Link to="/documents/certificates">
            View certificates
            <ArrowRight className="size-3.5" />
          </Link>
        </Button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {CATEGORIES.map((key) => {
          const meta = CERTIFICATE_CATEGORY_META[key];
          const Icon = meta.icon;
          return (
            <Link
              key={key}
              to={`/documents/certificates?category=${key}`}
              className="group flex items-center gap-3 rounded-lg border border-border-subtle px-3 py-2.5 transition-colors hover:border-primary/30 hover:bg-muted/30"
            >
              <span
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-md",
                  meta.soft,
                  meta.accent
                )}
              >
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8125rem] font-medium text-foreground">
                  {meta.label}
                </span>
                <span className="block truncate text-[0.6875rem] text-muted-foreground">
                  {meta.hint}
                </span>
              </span>
              <span className="text-lg font-semibold tabular-nums text-foreground">
                {data?.counts[key] ?? 0}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
