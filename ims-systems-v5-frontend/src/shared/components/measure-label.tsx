import { Info } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  COMPLIANCE_MEASURES,
  type ComplianceMeasure,
} from "@/shared/lib/compliance-measures";

/**
 * The name of a compliance percentage with its explanation on hover and for
 * screen readers (L14). Use wherever one of the two measures is shown.
 */
export function MeasureLabel({
  measure,
  prefix,
  className,
}: {
  measure: ComplianceMeasure;
  /** Text before the name, e.g. "72%". */
  prefix?: string;
  className?: string;
}) {
  const { label, hint } = COMPLIANCE_MEASURES[measure];
  return (
    <span className={cn("inline-flex items-center gap-1", className)} title={hint}>
      {prefix ? `${prefix} ` : null}
      {label}
      <Info className="size-3 shrink-0 opacity-60" aria-hidden />
      <span className="sr-only">: {hint}</span>
    </span>
  );
}
