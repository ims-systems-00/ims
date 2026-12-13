import type { ComponentType } from "react";
import { create } from "zustand";

/**
 * Look of the "what this did" popup:
 * - success:  finished something (mitigated, resolved, completed, accepted)
 * - raise:    a new risk / task on the register
 * - alert:    a new incident reported
 * - escalate: escalated to the organisation
 * - notify:   someone was reminded (nudge)
 * - progress: work started (investigation)
 * - remove:   deleted / declined
 */
export type OutcomeTone =
  | "success"
  | "raise"
  | "alert"
  | "escalate"
  | "notify"
  | "progress"
  | "remove";

export type OutcomeFact = {
  label: string;
  from?: number | string;
  to: number | string;
  tone?: "good" | "bad" | "neutral";
};

export type OutcomePayload = {
  tone: OutcomeTone;
  /** Small caps line above the title, e.g. "Risk mitigated". */
  eyebrow?: string;
  /** e.g. "Risk RSK-0042 mitigated". */
  title: string;
  /** The record's own name, shown under the title. */
  subtitle?: string;
  /** "What happened" lines, in plain words. */
  points: string[];
  /** Numbers that moved ("Open 30 → 29"). */
  facts?: OutcomeFact[];
  /** Confetti burst as it opens (big finishes only). */
  confetti?: boolean;
  /** Shown as a secondary button. */
  onSeeChanges?: () => void;
  /** Runs once the popup has closed (e.g. highlight the tiles behind it). */
  onClosed?: () => void;
};

export type QueuedOutcome = OutcomePayload & { key: number };

/**
 * A section another feature adds to the popup, under "What happened". It
 * gets the popup's key and renders null when it has nothing to say. The
 * Action Centre uses it to put the readiness change into the module's own
 * popup, so one action never shows two popups.
 */
export type OutcomeAddon = ComponentType<{ outcomeKey: number }>;

type OutcomeState = {
  queue: QueuedOutcome[];
  hosts: number;
  addons: OutcomeAddon[];
  enqueue: (payload: OutcomePayload) => void;
  dismiss: () => void;
  mount: () => () => void;
};

let nextKey = 1;

export const useOutcomeQueue = create<OutcomeState>((set) => ({
  queue: [],
  hosts: 0,
  addons: [],
  enqueue: (payload) =>
    set((state) => ({ queue: [...state.queue, { ...payload, key: nextKey++ }] })),
  dismiss: () => set((state) => ({ queue: state.queue.slice(1) })),
  mount: () => {
    set((state) => ({ hosts: state.hosts + 1 }));
    return () => set((state) => ({ hosts: Math.max(0, state.hosts - 1) }));
  },
}));

/**
 * Shows the "what this did" popup. Returns false when no
 * <ActionOutcomeHost> is mounted, so callers can fall back to a toast.
 */
/** Register a popup section; returns the unregister function. */
export function registerOutcomeAddon(addon: OutcomeAddon): () => void {
  useOutcomeQueue.setState((state) => ({ addons: [...state.addons, addon] }));
  return () =>
    useOutcomeQueue.setState((state) => ({ addons: state.addons.filter((a) => a !== addon) }));
}

export function showOutcome(payload: OutcomePayload): boolean {
  const state = useOutcomeQueue.getState();
  if (state.hosts < 1) return false;
  state.enqueue(payload);
  return true;
}
