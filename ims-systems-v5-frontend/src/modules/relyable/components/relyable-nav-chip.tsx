import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AnimatedNumber,
  ProgressRing,
  celebrate,
  consumePointsOrigin,
  setScoreTarget,
} from "@/shared/celebrate";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/components/ui/popover";
import { useRelyableDashboardQuery, useRelyableHistoryQuery } from "../hooks/use-relyable";
import type { RelyableBand, RelyableDashboard } from "../types";

const BAND_RANK: Record<RelyableBand, number> = { E: 0, D: 1, C: 2, B: 3, A: 4 };

function bandColor(band: RelyableBand): string {
  if (band === "A" || band === "B") return "var(--success)";
  if (band === "C") return "var(--info)";
  if (band === "D") return "var(--warning)";
  return "var(--destructive)";
}

/**
 * Compact Relyable rating in the navbar. It is the landing target for "+N"
 * points after medium moments, and fires the band-up milestone when the
 * rating crosses into a better band while the user is signed in.
 */
export function RelyableNavChip() {
  const query = useRelyableDashboardQuery();
  const data = query.data;
  const chipRef = useRef<HTMLButtonElement>(null);
  const previous = useRef<{ rating: number; band: RelyableBand } | null>(null);
  const [open, setOpen] = useState(false);
  const [shownRating, setShownRating] = useState<number | null>(null);

  useEffect(() => {
    const el = chipRef.current;
    setScoreTarget(el);
    return () => setScoreTarget(null);
  }, [data !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!data) return;
    const prev = previous.current;
    previous.current = { rating: data.rating, band: data.band };

    if (!prev) {
      setShownRating(data.rating);
      return;
    }

    const delta = Math.round(data.rating - prev.rating);
    const origin = delta !== 0 ? consumePointsOrigin() : null;
    if (origin) {
      // Count the score only once the chip lands, as in the kit.
      void celebrate.flyPoints(origin, delta).then(() => setShownRating(data.rating));
    } else {
      setShownRating(data.rating);
    }

    if (BAND_RANK[data.band] > BAND_RANK[prev.band]) {
      celebrate.milestone({
        id: `relyable-band-${data.band}`,
        title: `You're now Relyable ${data.band}`,
        text: `Your rating is now ${Math.round(data.rating)} (${data.bandName}). Buyers and insurers checking your Relyable now see band ${data.band}.`,
        medal: data.band,
      });
    }
  }, [data]);

  if (!data || shownRating === null) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={chipRef}
          type="button"
          className="hidden h-8 items-center gap-1.5 rounded-md border border-border pr-2.5 pl-1 text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          title={`Relyable ${data.band} · ${data.bandName}`}
          aria-label={`Relyable rating ${Math.round(data.rating)}, band ${data.band}`}
        >
          <ProgressRing
            value={shownRating / 10}
            size={26}
            stroke={7}
            color={bandColor(data.band)}
          >
            <span className="text-[0.625rem] font-bold leading-none">{data.band}</span>
          </ProgressRing>
          <AnimatedNumber
            value={shownRating}
            className="text-[0.8125rem] font-semibold"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} className="w-[min(21rem,calc(100vw-2rem))] rounded-2xl p-3">
        <RatingSummary data={data} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Rating, why it is capped, its recent trend, and what would raise it. */
function RatingSummary({ data, onClose }: { data: RelyableDashboard; onClose: () => void }) {
  const [range] = useState(() => ({ from: day(-90), to: day(0) }));
  const points = useRelyableHistoryQuery(range.from, range.to).data?.points ?? [];
  const scores = points.map((point) => point.score);
  const low = Math.min(...scores);
  const span = Math.max(...scores) - low || 1;
  const line = scores
    .map((score, i) => `${(i / (scores.length - 1)) * 86 + 2},${32 - ((score - low) / span) * 28}`)
    .join(" ");
  const raises = data.raiseIt
    .filter((item) => (item.planGain ?? item.delta) > 0)
    .slice(0, 2);

  return (
    <div className="space-y-3 text-[0.8125rem]">
      <div className="flex items-center gap-3">
        <p className="text-3xl font-bold leading-none tracking-tight">{Math.round(data.rating)}</p>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {data.band} · {data.bandName}
          </p>
          <p className="text-xs text-muted-foreground">
            Tier {data.tier} · of 1,000 · {Math.round(data.verifiedRatio * 100)}% verified
          </p>
        </div>
        {scores.length > 1 ? (
          <svg viewBox="0 0 90 36" className="h-9 w-20 shrink-0" role="img" aria-label="Rating, last 90 days">
            <polyline
              points={line}
              fill="none"
              stroke="var(--ring)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </div>
      {data.caps.map((cap) => (
        <p
          key={cap.reason}
          className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
        >
          {cap.limit !== null ? `Capped at ${cap.limit}: ` : ""}
          {cap.reason}
        </p>
      ))}
      {raises.length ? (
        <div>
          <p className="mb-1 text-xs font-semibold text-muted-foreground">What would raise it</p>
          <ul className="space-y-1">
            {raises.map((item) => (
              <li key={item.type}>
                <Link
                  // Certificate uploads open from the rating panel on the dashboard.
                  to={item.action.kind === "link" ? item.action.href : "/"}
                  onClick={onClose}
                  className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent"
                >
                  <b className="rounded-md bg-success/12 px-1.5 text-xs text-success">
                    +{Math.round(item.planGain ?? item.delta)}
                  </b>
                  <span className="min-w-0 truncate">{item.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Link
        to="/"
        onClick={onClose}
        className="block rounded-lg px-2 py-1.5 text-center font-medium hover:bg-accent"
      >
        Open Relyable rating
      </Link>
    </div>
  );
}
