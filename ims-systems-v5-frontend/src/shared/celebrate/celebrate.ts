import toast from "react-hot-toast";
import {
  confetti,
  flyPoints,
  flyTo,
  glowAndTick,
  morphNumber,
  pulse,
  settleRow,
  slideIn,
  stamp,
  tickInline,
} from "./effects";
import { prefersReducedMotion } from "./motion";
import { hasMilestoneFired, markMilestoneFired } from "./milestone-registry";
import { useMilestoneQueue, type MilestonePayload } from "./milestone-store";
import { notePointsOrigin } from "./score-target";
import { playSound, type CelebrateSound } from "./sounds";

export type CelebrateLevel = "small" | "medium" | "big";

export type SmallOptions = {
  /** Toast text. Omit for a silent tick (e.g. ticking a row in a list). */
  toast?: string;
  /** Fade the row to 45% after the tick, as it is about to leave the list. */
  settle?: boolean;
};

export type MediumOptions = {
  /** Rubber-stamp label, e.g. "Renewed", "Scheduled". Adds a stamp thud. */
  stamp?: string;
  toast?: string;
  /** Sound when there is no stamp. Defaults to "chime". */
  sound?: CelebrateSound;
  /**
   * Fly the real Relyable rating change from this card to the navbar chip
   * once the rating refetches. Use with `useCelebrate()`, which triggers the
   * refetch. No chip is shown when the rating did not change.
   */
  points?: boolean;
  /** No sound: the moment already had one (e.g. the action outcome popup). */
  silent?: boolean;
};

function showToast(text: string) {
  toast.success(text, { id: `cel:${text}`, className: "ims-toast cel-toast" });
}

/**
 * Completion and milestone moments. Call only after the server confirms.
 *
 * Which level for which action:
 * - small:  routine completions (task ticked, training recorded, document acknowledged)
 * - medium: meaningful completions (risk mitigated, audit scheduled, policy renewed, incident closed)
 * - big:    milestones only (module 100%, Relyable band up, nothing overdue); once per org
 *
 * Reduced motion skips ticks, stamps, glow and confetti; toasts still appear.
 */
export const celebrate = {
  small(el: HTMLElement | null | undefined, options: SmallOptions = {}): void {
    if (el) {
      tickInline(el);
      if (options.settle) settleRow(el);
    }
    playSound("pip");
    if (options.toast) showToast(options.toast);
  },

  medium(el: HTMLElement | null | undefined, options: MediumOptions = {}): void {
    if (el) {
      glowAndTick(el);
      if (options.stamp) stamp(el, options.stamp);
      if (options.points) notePointsOrigin(el);
    }
    if (options.silent) {
      // Sound already played by whatever announced the action.
    } else if (options.stamp) {
      playSound("stamp");
      window.setTimeout(() => playSound("chime"), 220);
    } else {
      playSound(options.sound ?? "chime");
    }
    if (options.toast) showToast(options.toast);
  },

  /**
   * Big moment: confetti, medal banner and fanfare. Fires once per milestone
   * per organisation; returns false when it was already celebrated.
   */
  milestone(payload: MilestonePayload): boolean {
    if (hasMilestoneFired(payload.id)) return false;
    markMilestoneFired(payload.id);
    useMilestoneQueue.getState().enqueue(payload);
    return true;
  },

  /**
   * Element marked with `data-celebrate-id={id}` (a list row or card), so a
   * sheet can celebrate on the row behind it.
   */
  target(id: string | null | undefined): HTMLElement | null {
    if (!id || typeof document === "undefined") return null;
    return document.querySelector<HTMLElement>(`[data-celebrate-id="${id.replace(/"/g, "")}"]`);
  },

  /**
   * Resolves after the moment has had time to play, so callers can hold a
   * refetch that would remove the celebrated row. Instant with reduced motion.
   */
  settle(ms = 650): Promise<void> {
    return new Promise((resolve) =>
      window.setTimeout(resolve, prefersReducedMotion() ? 0 : ms)
    );
  },

  /** Resolves after the next paint, e.g. once a sheet has switched to view mode. */
  nextFrame(): Promise<void> {
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame !== "function") return resolve();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  },

  pulse,
  slideIn,
  toast: showToast,
  sound: playSound,
  morphNumber,
  flyTo,
  flyPoints,
  confetti,
};

export type Celebrate = typeof celebrate;
