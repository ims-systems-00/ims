import { useRef } from "react";
import { cn } from "@/shared/lib/utils";

/**
 * Timeline dot for lifecycle panels (raised → escalated → mitigated …).
 * When a step turns done while the panel is on screen, the dot pops and a
 * tick draws in. Static otherwise, including on first render.
 */
export function LifecycleStepDot({ done }: { done: boolean }) {
  const initial = useRef(done);
  const justDone = done && !initial.current;

  return (
    <span
      key={justDone ? "done" : "static"}
      className={cn(
        "absolute -left-[1.3rem] top-1 grid size-2.5 place-items-center rounded-full",
        done ? "bg-foreground" : "border border-border bg-surface",
        justDone && "cel-dot-pop size-3.5 -left-[1.42rem] top-0.5 bg-success"
      )}
      aria-hidden
    >
      {justDone ? (
        <svg viewBox="0 0 12 12" className="cel-dot-tick size-2.5">
          <path d="M2.5 6.2l2.3 2.3 4.7-5" />
        </svg>
      ) : null}
    </span>
  );
}
