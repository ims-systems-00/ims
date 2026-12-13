import { ArrowUpRight, Eye } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { LIVE_MODULE_NAMES } from "../../../types";
import type { FixerProps } from "./kit";

/**
 * Guided handoff: for fixes that need the full module screen. iMS opens it
 * at the right record, keeps an eye on the item and shows what changed once
 * it is fixed.
 */
export function HandoffFixer({ issue, onHandoff }: FixerProps) {
  const module = LIVE_MODULE_NAMES[issue.module];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{issue.why}</p>
      <ol className="space-y-2 text-sm">
        <li className="flex gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary">1</span>
          <span>
            iMS opens <strong className="font-medium">{module}</strong> at the right record, ready for you to{" "}
            {issue.action.label.toLowerCase()}.
          </span>
        </li>
        <li className="flex gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary">2</span>
          <span>It keeps watching this issue while you work.</span>
        </li>
        <li className="flex gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary">3</span>
          <span>Once it is fixed, you see what it did for your audit readiness.</span>
        </li>
      </ol>
      <div className="acx-fix-foot flex justify-end">
        <Button type="button" onClick={onHandoff}>
          <Eye className="size-4" aria-hidden />
          {issue.action.label} in {module}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
