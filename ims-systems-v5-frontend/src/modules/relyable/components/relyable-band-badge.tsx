import { cn } from "@/shared/lib/utils";
import { bandTone } from "../lib/band-tone";

export function RelyableBandBadge({ band, name }: { band: string; name: string }) {
  const tone = bandTone(band);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full px-3 py-1 text-[0.8125rem] font-bold",
        tone === "success" &&
          "bg-success/12 text-success",
        tone === "info" && "bg-info/12 text-info",
        tone === "warning" &&
          "bg-warning/18 text-warning-foreground",
        tone === "destructive" &&
          "bg-destructive/12 text-destructive",
        tone === "neutral" &&
          "bg-surface-muted text-muted-foreground"
      )}
    >
      {band} · {name}
    </span>
  );
}
