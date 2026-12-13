import { Link } from "react-router-dom";
import { eventsAround, formatDay } from "../lib/timeline";
import { KIND_COLOR, KIND_LABEL, type TimelineEvent } from "../types";

const MAX_SHOWN = 6;

export function EventList({ events, day }: { events: TimelineEvent[]; day: string }) {
  const near = eventsAround(events, day);
  return (
    <section aria-label="Events around this date">
      <h3 className="text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        Events around this date
      </h3>
      {near.length === 0 ? (
        <p className="mt-1 text-[0.75rem] text-muted-foreground">
          No events within 45 days.
        </p>
      ) : (
        <ul className="mt-1 grid gap-x-5 gap-y-1 md:grid-cols-2 xl:grid-cols-3">
          {near.slice(0, MAX_SHOWN).map((event) => {
            const text = (
              <>
                <span
                  className="tm-diamond mr-2 shrink-0"
                  style={{ color: KIND_COLOR[event.kind] }}
                  aria-hidden
                />
                <span className="sr-only">{KIND_LABEL[event.kind]}: </span>
                <span className="mr-1.5 shrink-0 font-semibold tabular-nums">
                  {formatDay(event.day, "short")}
                </span>
                <span className="truncate">{event.title}</span>
              </>
            );
            return (
              <li key={event.id} className="min-w-0 text-[0.75rem]">
                {event.href ? (
                  <Link
                    to={event.href}
                    className="flex items-center rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {text}
                  </Link>
                ) : (
                  <span className="flex items-center">{text}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
