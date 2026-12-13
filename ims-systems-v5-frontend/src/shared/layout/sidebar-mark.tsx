import { useRef, type CSSProperties } from "react";
import { OS_PATH } from "@/shared/components/ims-loader";
import { cn } from "@/shared/lib/utils";
import { IMS_WORDMARK_PATH } from "./sidebar-wordmark";

/** Node positions on the r=94 orbit (top, bottom-left, bottom-right). */
const NODES: ReadonlyArray<readonly [number, number]> = [
  [0, -94],
  [-81.41, 47],
  [81.41, 47],
];

type SidebarMarkProps = {
  /** Show the "iMS OS™" wordmark to the right of the mark. */
  wordmark?: boolean;
  /**
   * Changing this replays the navigation pulse (ring burst, core pop,
   * ripple). Pass the current pathname.
   */
  pulseKey?: string;
  className?: string;
};

/**
 * Live iMS OS mark for the sidebar. It plays a short intro on mount
 * (orbit draws in, nodes arrive, core pops), idles with a slow orbit and
 * spinning ring arc, and pulses whenever `pulseKey` changes.
 * Colours come from the sidebar theme tokens.
 */
export function SidebarMark({
  wordmark = false,
  pulseKey,
  className,
}: SidebarMarkProps) {
  // The first key is the mount: the entrance already covers it, so the
  // pulse only plays for keys after that.
  const firstKey = useRef(pulseKey);
  const pulsing = pulseKey !== firstKey.current;

  const fg = "var(--sidebar-foreground)";
  const primary = "var(--sidebar-primary)";

  return (
    <svg
      viewBox={wordmark ? "-122 -122 832 244" : "-122 -122 244 244"}
      className={cn("ims-sb-mark shrink-0 overflow-visible", className)}
      aria-hidden
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g className="ims-sb-m-orbit">
        <circle
          className="ims-sb-m-orbit-line"
          r="94"
          fill="none"
          stroke={fg}
          strokeOpacity=".28"
          strokeWidth="3"
          transform="rotate(-90)"
        />
        {NODES.map(([cx, cy], i) => (
          <g
            key={`${cx},${cy}`}
            className="ims-sb-m-node"
            style={{ "--i": i } as CSSProperties}
          >
            <circle
              className="ims-sb-m-halo"
              cx={cx}
              cy={cy}
              r="16"
              fill={primary}
              style={{ transformBox: "fill-box", transformOrigin: "center" }}
            />
            <circle cx={cx} cy={cy} r="9.5" fill={primary} />
          </g>
        ))}
      </g>

      <g key={`burst-${pulseKey}`} className={cn("ims-sb-m-burst", pulsing && "is-pulse")}>
        <g className="ims-sb-m-ring">
          <circle
            r="70"
            fill="none"
            stroke={primary}
            strokeOpacity=".35"
            strokeWidth="3"
          />
          <circle
            r="70"
            fill="none"
            stroke={primary}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray="64 376"
          />
        </g>
      </g>

      {pulsing ? (
        <circle
          key={`ripple-${pulseKey}`}
          className="ims-sb-m-ripple"
          r="46"
          fill="none"
          stroke={primary}
          strokeWidth="3"
          opacity="0"
        />
      ) : null}

      <g key={`core-${pulseKey}`} className={cn("ims-sb-m-core", pulsing && "is-pulse")}>
        <circle
          r="44"
          fill={fg}
          fillOpacity=".08"
          stroke={primary}
          strokeWidth="7"
        />
        <path
          transform="scale(0.3858) translate(-69.4,35)"
          d={OS_PATH}
          fill={fg}
        />
      </g>

      {wordmark ? (
        <g className="ims-sb-m-word">
          <path
            transform="translate(150 50) scale(1.22)"
            d={IMS_WORDMARK_PATH}
            fill={fg}
          />
        </g>
      ) : null}
    </svg>
  );
}
