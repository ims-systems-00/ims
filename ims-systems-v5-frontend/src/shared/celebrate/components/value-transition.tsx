import { useRef, type ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type ValueTransitionProps = {
  /** When this key changes, the content re-enters with the animation. */
  value: string | number;
  children?: ReactNode;
  className?: string;
};

function useHasChanged(value: string | number): boolean {
  const first = useRef(value);
  return first.current !== value;
}

/** Flips a value into place when it changes (v8 → v9, review date rolls forward). */
export function FlipText({ value, children, className }: ValueTransitionProps) {
  const changed = useHasChanged(value);
  return (
    <span key={value} className={cn(changed && "cel-flip", className)}>
      {children ?? value}
    </span>
  );
}

/** Slides a status in when it changes (Actions open → Closed). Wrap a badge. */
export function StatusSwap({ value, children, className }: ValueTransitionProps) {
  const changed = useHasChanged(value);
  return (
    <span key={value} className={cn(changed && "cel-swap", className)}>
      {children ?? value}
    </span>
  );
}
