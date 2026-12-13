/**
 * The element "+N" points chips fly to (the navbar Relyable chip), and the
 * origin of the most recent medium moment that asked to show points.
 */
type ScoreTarget = { el: HTMLElement };

let target: ScoreTarget | null = null;
let pendingOrigin: { rect: DOMRect; at: number } | null = null;

/** How long after an action a rating change still counts as "caused" by it. */
const ORIGIN_TTL_MS = 20_000;

export function setScoreTarget(el: HTMLElement | null): void {
  target = el ? { el } : null;
}

export function getScoreTarget(): HTMLElement | null {
  return target?.el.isConnected ? target.el : null;
}

export function notePointsOrigin(el: HTMLElement): void {
  pendingOrigin = { rect: el.getBoundingClientRect(), at: Date.now() };
}

/** Returns and clears the recent origin, or null if none / expired. */
export function consumePointsOrigin(): DOMRect | null {
  const origin = pendingOrigin;
  pendingOrigin = null;
  if (!origin || Date.now() - origin.at > ORIGIN_TTL_MS) return null;
  return origin.rect;
}
