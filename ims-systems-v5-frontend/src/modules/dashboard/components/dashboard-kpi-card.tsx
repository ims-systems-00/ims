import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { AnimatedValue } from "@/shared/celebrate";

type DashboardKpiCardProps = {
  label: string;
  value: string | number;
  hint?: string;
  href?: string;
  className?: string;
};

export function DashboardKpiCard({
  label,
  value,
  hint,
  href,
  className,
}: DashboardKpiCardProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="ld-mini">
          {label}
        </p>
        {href ? (
          <ArrowUpRight
            className="size-3.5 shrink-0 text-muted-foreground/70"
            aria-hidden
          />
        ) : null}
      </div>
      <p
        className="ld-value mt-1.5 text-foreground"
      >
        <AnimatedValue value={value} />
      </p>
      {hint ? (
        <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </>
  );

  const shell = cn(
    "ld-card block p-[1.125rem]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
    className
  );

  if (href) {
    return (
      <Link to={href} className={shell}>
        {body}
      </Link>
    );
  }

  return <div className={shell}>{body}</div>;
}
