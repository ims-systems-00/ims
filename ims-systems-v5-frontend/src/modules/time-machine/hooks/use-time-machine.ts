import { useQuery } from "@tanstack/react-query";
import { getTimelineEvents, getUpcomingEvents } from "../api/time-machine";

export const timeMachineKeys = {
  all: ["time-machine"] as const,
  events: (from: string, to: string) =>
    [...timeMachineKeys.all, "events", from, to] as const,
};

export function useTimelineEventsQuery(from: string, to: string) {
  return useQuery({
    queryKey: timeMachineKeys.events(from, to),
    queryFn: () => getTimelineEvents(from, to),
    staleTime: 5 * 60_000,
  });
}

export function useUpcomingEventsQuery() {
  return useQuery({
    queryKey: [...timeMachineKeys.all, "upcoming"] as const,
    queryFn: () => getUpcomingEvents(),
    staleTime: 5 * 60_000,
  });
}
