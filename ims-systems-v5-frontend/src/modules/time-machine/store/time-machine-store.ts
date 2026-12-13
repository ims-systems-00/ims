import { create } from "zustand";
import type { TimelineKind } from "../types";

type TimeMachineState = {
  open: boolean;
  /**
   * Committed past day, or null for today. Panels fetch for this. The top bar
   * reads it as "viewing the past", so a forecast date is kept separately.
   */
  day: string | null;
  /** Committed forecast day. Never set together with `day`. */
  future: string | null;
  /** Today, with the steps that would stop the forecast drop. */
  preventing: boolean;
  hiddenKinds: TimelineKind[];
  toggle: () => void;
  close: () => void;
  setDay: (day: string | null) => void;
  setFuture: (day: string) => void;
  prevent: () => void;
  toggleKind: (kind: TimelineKind) => void;
  reset: () => void;
};

const live = { day: null, future: null, preventing: false };
const initial = { ...live, open: false, hiddenKinds: [] as TimelineKind[] };

export const useTimeMachineStore = create<TimeMachineState>((set) => ({
  ...initial,
  toggle: () => set((s) => ({ ...live, open: !s.open })),
  close: () => set({ ...live, open: false }),
  setDay: (day) => set({ ...live, day }),
  setFuture: (future) => set({ ...live, future }),
  prevent: () => set({ ...live, preventing: true, open: true }),
  toggleKind: (kind) =>
    set((s) => ({
      hiddenKinds: s.hiddenKinds.includes(kind)
        ? s.hiddenKinds.filter((k) => k !== kind)
        : [...s.hiddenKinds, kind],
    })),
  reset: () => set(initial),
}));
