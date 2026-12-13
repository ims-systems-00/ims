import { useRef } from "react";
import { cn } from "@/shared/lib/utils";

type SidebarEmblemProps = {
  /** Changing this replays the core's pulse. Pass the current pathname. */
  pulseKey?: string;
};

/**
 * Circular iMS OS emblem: "OS" core, counter-rotating dashed rings and
 * three live satellites, 120° apart. Decorative; the link names it.
 */
export function SidebarEmblem({ pulseKey }: SidebarEmblemProps) {
  const firstKey = useRef(pulseKey);

  return (
    <span className="ims-sb-emblem" aria-hidden>
      <span className="ims-sb-emblem-orbit" />
      <span className="ims-sb-emblem-sats">
        <i />
        <i />
        <i />
      </span>
      <span
        key={pulseKey}
        className={cn(
          "ims-sb-emblem-core",
          pulseKey !== firstKey.current && "is-pulse"
        )}
      >
        OS
      </span>
    </span>
  );
}
