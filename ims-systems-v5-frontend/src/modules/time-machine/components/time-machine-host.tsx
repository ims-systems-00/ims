import { Suspense, lazy, useEffect, useState } from "react";
import { useTimeMachineStore } from "../store/time-machine-store";

const TimeMachineDock = lazy(() => import("./time-machine-dock"));

/** Slightly longer than the exit transition in time-machine.css. */
const EXIT_MS = 340;

/** Loads the dock on first open and keeps it mounted until its exit ends. */
export function TimeMachineHost() {
  const open = useTimeMachineStore((s) => s.open);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const timer = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [open, mounted]);

  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <TimeMachineDock closing={!open} />
    </Suspense>
  );
}
