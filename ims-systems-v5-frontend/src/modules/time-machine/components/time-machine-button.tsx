import { History } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useRelyableDashboardQuery } from "@/modules/relyable";
import { formatDay } from "../lib/timeline";
import { useTimeMachineStore } from "../store/time-machine-store";

export function TimeMachineButton() {
  const open = useTimeMachineStore((s) => s.open);
  const day = useTimeMachineStore((s) => s.day);
  const toggle = useTimeMachineStore((s) => s.toggle);
  // Hidden for people who cannot read the rating, like the Relyable chip.
  const { data } = useRelyableDashboardQuery();
  if (!data) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(
        "deck-tm gap-1.5 p-0",
        open && "bg-info/15 text-foreground ring-1 ring-info"
      )}
      aria-label="Time machine"
      aria-pressed={open}
      title="Time machine"
      onClick={toggle}
    >
      <History
        className={cn(
          "size-4 transition-transform duration-300 ease-out motion-reduce:transition-none",
          open && "-rotate-[360deg]"
        )}
        aria-hidden
      />
      <span className="deck-tm-label">{day ? formatDay(day, "short") : "Time machine"}</span>
    </Button>
  );
}
