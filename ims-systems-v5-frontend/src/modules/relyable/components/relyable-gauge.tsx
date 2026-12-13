import { useEffect, useRef, useState, type CSSProperties } from "react";
import "./relyable-gauge.css";

/** Gauge stroke follows band semantics using theme CSS variables. */
function bandStrokeVars(band: string): { from: string; to: string } {
  if (band === "A" || band === "B") {
    return { from: "var(--success)", to: "var(--primary)" };
  }
  if (band === "C") {
    return { from: "var(--info)", to: "var(--primary)" };
  }
  if (band === "D") {
    return { from: "var(--warning)", to: "var(--primary)" };
  }
  if (band === "E") {
    return { from: "var(--destructive)", to: "var(--primary)" };
  }
  return { from: "var(--primary)", to: "var(--sidebar)" };
}

const REDUCED_MOTION =
  typeof window !== "undefined" &&
  (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/** Counts from the previous value to `target` with an ease-out curve. */
function useCountUp(target: number, duration = 1400): number {
  const [value, setValue] = useState(REDUCED_MOTION ? target : 0);
  const fromRef = useRef(REDUCED_MOTION ? target : 0);

  useEffect(() => {
    if (REDUCED_MOTION) {
      setValue(target);
      return;
    }
    const from = fromRef.current;
    let raf = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      const next = Math.round(from + (target - from) * eased);
      fromRef.current = next;
      setValue(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

export function Gauge({ rating, band }: { rating: number; band: string }) {
  const pct = Math.max(0, Math.min(100, rating / 10));
  const r = 58;
  const c = 2 * Math.PI * r;
  const { from, to } = bandStrokeVars(band);
  const id = `rly-gauge-${band}`;
  const shown = useCountUp(rating);

  // Start empty, then sweep to the score on the next frame.
  const [drawn, setDrawn] = useState(REDUCED_MOTION);
  useEffect(() => {
    if (drawn) return;
    const raf = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(raf);
  }, [drawn]);

  const fill = drawn ? pct : 0;
  const offset = c - (fill / 100) * c;

  return (
    <div
      className="rly-gauge relative mx-auto h-[11rem] w-[11rem]"
      style={{ "--rly-from": from } as CSSProperties}
    >
      <div className="rly-gauge-halo" aria-hidden />
      <div className="rly-gauge-halo is-late" aria-hidden />
      <div
        className="rly-gauge-face pointer-events-none absolute inset-[16%] rounded-full bg-gradient-to-b from-surface to-surface-muted shadow-inner ring-1 ring-border-subtle"
        aria-hidden
      />
      <svg
        viewBox="0 0 140 140"
        className="relative h-full w-full -rotate-90 overflow-visible"
        aria-hidden
      >
        <defs>
          <linearGradient id={id} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={from} />
            <stop offset="100%" stopColor={to} />
          </linearGradient>
        </defs>
        <circle
          cx="70"
          cy="70"
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth="10"
        />
        <circle
          className="rly-gauge-arc"
          cx="70"
          cy="70"
          r={r}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
        {pct > 0 ? (
          <g
            className="rly-gauge-tip"
            style={{ transform: `rotate(${(fill / 100) * 360}deg)` }}
          >
            <circle className="rly-gauge-tip-halo" cx={70 + r} cy="70" r="9" fill={from} />
            <circle cx={70 + r} cy="70" r="3.25" fill="var(--surface)" />
          </g>
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="rly-gauge-score text-[2.35rem] font-semibold leading-none tracking-tight text-foreground tabular-nums"
          aria-label={`${rating} of 1,000`}
        >
          {shown}
        </span>
        <span className="mt-1.5 text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          of 1,000
        </span>
      </div>
    </div>
  );
}
