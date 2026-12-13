import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../motion";

type Options = {
  duration?: number;
  /** Count up from `from` on first render. Off by default: only changes animate. */
  animateOnMount?: boolean;
  from?: number;
};

/** Eased count from the previously shown value to `target`. */
export function useAnimatedValue(
  target: number,
  { duration = 900, animateOnMount = false, from = 0 }: Options = {}
): number {
  const initial = animateOnMount && !prefersReducedMotion() ? from : target;
  const [value, setValue] = useState(initial);
  const shownRef = useRef(initial);

  useEffect(() => {
    const start = shownRef.current;
    if (start === target) return;
    if (prefersReducedMotion()) {
      shownRef.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    let t0: number | null = null;
    const tick = (now: number) => {
      t0 ??= now;
      const k = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const next = start + (target - start) * eased;
      shownRef.current = next;
      setValue(next);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}
