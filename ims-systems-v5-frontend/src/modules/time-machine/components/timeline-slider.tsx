import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { RelyableForecast, RelyableHistory } from "@/modules/relyable";
import {
  addDays,
  clampDay,
  dayAtPosition,
  dayNumber,
  formatDay,
  forecastPath,
  groupByDay,
  monthTicks,
  positionOf,
  ratingPath,
  TODAY_AT,
  type Scale,
} from "../lib/timeline";
import { KIND_COLOR, KIND_LABEL, type TimelineEvent } from "../types";

type TimelineSliderProps = {
  scale: Scale;
  day: string;
  history: RelyableHistory | undefined;
  forecast: RelyableForecast | undefined;
  events: TimelineEvent[];
  /** Every movement; must stay cheap (no requests). */
  onPreview: (day: string) => void;
  /** Movement finished. */
  onCommit: (day: string) => void;
};

const KEY_STEP: Record<string, number> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
  PageDown: -30,
  PageUp: 30,
};

const pct = (n: number) => `${n * 100}%`;

export function TimelineSlider({
  scale,
  day,
  history,
  forecast,
  events,
  onPreview,
  onCommit,
}: TimelineSliderProps) {
  const { from, to, today } = scale;
  const isFuture = day > today;
  const railRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  const position = positionOf(day, scale);

  function fractionAt(clientX: number): number {
    const box = railRef.current!.getBoundingClientRect();
    return box.width > 0 ? (clientX - box.left) / box.width : 0;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onPreview(dayAtPosition(fractionAt(event.clientX), scale));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const fraction = Math.max(0, Math.min(1, fractionAt(event.clientX)));
    const hovered = dayAtPosition(fraction, scale);
    setTip({
      x: fraction,
      text: `${formatDay(hovered, "short")}${hovered > today ? " · forecast" : ""}`,
    });
    if (dragging.current) onPreview(hovered);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return;
    dragging.current = false;
    onCommit(dayAtPosition(fractionAt(event.clientX), scale));
  }

  function onPointerCancel() {
    if (!dragging.current) return;
    dragging.current = false;
    onCommit(day);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = KEY_STEP[event.key];
    const next = step
      ? addDays(day, step)
      : event.key === "Home"
        ? from
        : event.key === "End"
          ? to
          : null;
    if (next === null) return;
    event.preventDefault();
    onCommit(clampDay(next, from, to));
  }

  const path = history ? ratingPath(history) : "";
  const ahead = forecast ? forecastPath(forecast) : "";
  const fill = {
    left: pct(Math.min(position, TODAY_AT)),
    width: pct(Math.abs(position - TODAY_AT)),
  };

  return (
    <div className="tm-slider">
      {tip ? (
        <span className="tm-tip" style={{ left: pct(tip.x) }} aria-hidden>
          {tip.text}
        </span>
      ) : null}

      <div className="tm-markers" role="group" aria-label="Events">
        {groupByDay(events).map(({ day: eventDay, events: list }) => {
          const first = list[0]!;
          const text = `${formatDay(eventDay, "short")}: ${list.map((e) => e.title).join(", ")}`;
          const x = positionOf(eventDay, scale);
          return (
            <button
              key={eventDay}
              type="button"
              className="tm-marker"
              data-future={eventDay > today}
              style={{
                left: pct(x),
                color: KIND_COLOR[first.kind],
                // Markers appear in date order, left to right.
                animationDelay: `${Math.round(160 + x * 320)}ms`,
              }}
              aria-label={`${KIND_LABEL[first.kind]}, ${text}`}
              onClick={() => onCommit(eventDay)}
              onPointerEnter={() => setTip({ x, text })}
              onPointerLeave={() => setTip(null)}
              onFocus={() => setTip({ x, text })}
              onBlur={() => setTip(null)}
            >
              <span className="tm-diamond" aria-hidden />
              {list.length > 1 ? (
                <span className="tm-count" aria-hidden>
                  {list.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        ref={railRef}
        className="tm-rail"
        role="slider"
        tabIndex={0}
        aria-label="Date"
        aria-valuemin={0}
        aria-valuemax={dayNumber(to) - dayNumber(from)}
        aria-valuenow={dayNumber(day) - dayNumber(from)}
        aria-valuetext={
          isFuture ? `Forecast for ${formatDay(day)}` : formatDay(day)
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => setTip(null)}
        onKeyDown={onKeyDown}
      >
        {path ? (
          <svg
            className="tm-line"
            style={{ width: pct(TODAY_AT) }}
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <path
              d={path}
              fill="none"
              stroke="var(--info)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        {ahead ? (
          <svg
            className="tm-line tm-line-ahead"
            style={{ left: pct(TODAY_AT), width: pct(1 - TODAY_AT) }}
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <path
              d={ahead}
              fill="none"
              stroke="var(--info)"
              strokeWidth="1.75"
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        <span className="tm-track" style={{ width: pct(TODAY_AT) }} aria-hidden />
        <span
          className="tm-track tm-track-ahead"
          style={{ left: pct(TODAY_AT) }}
          aria-hidden
        />
        <span
          className="tm-fill"
          data-future={isFuture}
          style={fill}
          aria-hidden
        />
        <span className="tm-today" style={{ left: pct(TODAY_AT) }} aria-hidden />
        <span
          className="tm-handle"
          data-mode={isFuture ? "future" : day < today ? "past" : "live"}
          style={{ left: pct(position) }}
          aria-hidden
        />
      </div>

      <div className="tm-months" aria-hidden>
        <b style={{ left: pct(TODAY_AT) }}>Today</b>
        {monthTicks(from, to)
          // Leave room for the Today label.
          .filter((t) => Math.abs(positionOf(t.day, scale) - TODAY_AT) > 0.06)
          .map((tick) => (
          <span key={tick.day} style={{ left: pct(positionOf(tick.day, scale)) }}>
            {tick.label}
          </span>
        ))}
      </div>

      <div className="tm-zones" aria-hidden>
        <span>◀ Past · recorded ratings</span>
        <span>Forecast · if nothing changes ▶</span>
      </div>
    </div>
  );
}
