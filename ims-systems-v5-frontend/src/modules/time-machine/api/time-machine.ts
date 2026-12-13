import { apiRequest } from "@/shared/lib/http";
import type { TimelineResult } from "../types";

export function getTimelineEvents(
  from: string,
  to: string
): Promise<TimelineResult> {
  return apiRequest<TimelineResult>(
    `/time-machine/events?${new URLSearchParams({ from, to })}`
  );
}

/** Dates already scheduled over the forecast window. */
export function getUpcomingEvents(): Promise<TimelineResult> {
  return apiRequest<TimelineResult>("/time-machine/upcoming");
}
