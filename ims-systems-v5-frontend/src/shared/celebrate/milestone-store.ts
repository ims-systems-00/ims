import { create } from "zustand";

export type MilestonePayload = {
  /** Stable id, e.g. "training-matrix-100" or "relyable-band-D". */
  id: string;
  title: string;
  text: string;
  /** Short text inside the medal: a band letter, "100", "✓". */
  medal?: string;
  /** Button label. Defaults to "Brilliant". */
  button?: string;
};

type MilestoneQueue = {
  queue: MilestonePayload[];
  enqueue: (payload: MilestonePayload) => void;
  dismiss: () => void;
};

/** Banners are shown one at a time so two milestones never overlap. */
export const useMilestoneQueue = create<MilestoneQueue>((set) => ({
  queue: [],
  enqueue: (payload) =>
    set((state) =>
      state.queue.some((m) => m.id === payload.id)
        ? state
        : { queue: [...state.queue, payload] }
    ),
  dismiss: () => set((state) => ({ queue: state.queue.slice(1) })),
}));
