import { useEffect, useRef } from "react";
import { getActiveOrganisationId } from "@/shared/lib/active-organisation";
import { celebrate } from "../celebrate";
import type { MilestonePayload } from "../milestone-store";

/**
 * Last value each milestone was seen at in this browser session, per org.
 * Shared across mounts so a transition still counts when the user clears the
 * last item on one page and comes back to another.
 */
const seenThisSession = new Map<string, boolean>();

/** Test hook: forget what this session has seen. */
export function resetMilestoneSession(): void {
  seenThisSession.clear();
}

/**
 * Fires a big moment when `reached` turns from false to true during this
 * session. Never fires on a first observation (so old achievements don't
 * replay on a new device), and only once per organisation overall.
 * Pass `undefined` while the data is loading.
 */
export function useMilestone(
  reached: boolean | undefined,
  payload: MilestonePayload
): void {
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const id = payload.id;

  useEffect(() => {
    if (reached === undefined) return;
    const key = `${getActiveOrganisationId() ?? "no-org"}:${id}`;
    const previous = seenThisSession.get(key);
    seenThisSession.set(key, reached);
    if (previous === false && reached) {
      celebrate.milestone(payloadRef.current);
    }
  }, [reached, id]);
}
