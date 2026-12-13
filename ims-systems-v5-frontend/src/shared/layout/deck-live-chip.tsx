import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useLiveActivityQuery, useLiveComplianceEnabled } from "@/modules/live-compliance";
import { useTimeMachineStore } from "@/modules/time-machine";
import { prefersReducedMotion } from "@/shared/celebrate";

const FLYOUT_MS = 2_800;

function age(at: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(at)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Seconds tick here only, so the rest of the deck does not re-render. */
function Ago({ at }: { at: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return <b className="tabular-nums">{age(at, now)}</b>;
}

/**
 * Time since the last recorded activity, or the date being viewed.
 * New activity runs the streak along the deck and shows a short flyout.
 */
export function DeckLiveChip() {
  const day = useTimeMachineStore((s) => s.day);
  const setDay = useTimeMachineStore((s) => s.setDay);
  const enabled = useLiveComplianceEnabled() && import.meta.env.MODE !== "test";
  const latest = useLiveActivityQuery(6, enabled).data?.[0];
  const latestId = latest?.id;
  const latestText = latest?.text;

  const seen = useRef<string | undefined>(undefined);
  const streak = useRef<HTMLElement>(null);
  const [flyout, setFlyout] = useState<string | null>(null);

  useEffect(() => {
    if (!latestId) return;
    const previous = seen.current;
    seen.current = latestId;
    // First load is not news, and the past does not move.
    if (!previous || previous === latestId || day) return;
    setFlyout(latestText ?? null);
    if (!prefersReducedMotion()) {
      streak.current?.animate?.(
        [
          { left: "-30%", opacity: 1 },
          { left: "105%", opacity: 0 },
        ],
        { duration: 1400, easing: "cubic-bezier(.2,.9,.25,1)" }
      );
    }
  }, [latestId, latestText, day]);

  useEffect(() => {
    if (!flyout) return;
    const timer = setTimeout(() => setFlyout(null), FLYOUT_MS);
    return () => clearTimeout(timer);
  }, [flyout]);

  return (
    <>
      {day ? (
        <button type="button" className="deck-live is-past" onClick={() => setDay(null)}>
          <span>Snapshot · {formatDay(day)}</span>
          <b className="deck-live-return">Return to live</b>
        </button>
      ) : enabled && latest ? (
        <span className="deck-live" title={`Latest activity: ${latest.text}`}>
          <i aria-hidden />
          <span>
            Live · <Ago at={latest.at} />
          </span>
        </span>
      ) : null}
      <span className="deck-flyout" data-on={flyout ? "true" : "false"} role="status">
        {flyout ? (
          <>
            <Check aria-hidden />
            <span className="truncate">{flyout}</span>
          </>
        ) : null}
      </span>
      <span className="deck-streak" aria-hidden>
        <i ref={streak} />
      </span>
    </>
  );
}
