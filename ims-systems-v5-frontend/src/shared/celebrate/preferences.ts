import { create } from "zustand";

/** Same storage keys as the iMS OS completion-moments kit. */
const SOUND_KEY = "ims.sound";
const VOLUME_KEY = "ims.vol";
const DEFAULT_VOLUME = 0.6;

function readSoundOn(): boolean {
  try {
    return (localStorage.getItem(SOUND_KEY) ?? "1") === "1";
  } catch {
    return true;
  }
}

function readVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const value = raw === null ? DEFAULT_VOLUME : Number(raw);
    return Number.isFinite(value) ? clampVolume(value) : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

function clampVolume(value: number): number {
  return Math.max(0, Math.min(1, value));
}

type CelebratePreferences = {
  soundOn: boolean;
  volume: number;
  setSoundOn: (on: boolean) => void;
  setVolume: (volume: number) => void;
};

/**
 * Per-user sound preference for completion moments. Sounds default to on;
 * the switch lives in the navbar user menu.
 */
export const useCelebratePreferences = create<CelebratePreferences>((set) => ({
  soundOn: readSoundOn(),
  volume: readVolume(),
  setSoundOn: (on) => {
    try {
      localStorage.setItem(SOUND_KEY, on ? "1" : "0");
    } catch {
      // ignore quota / private mode
    }
    set({ soundOn: on });
  },
  setVolume: (volume) => {
    const next = clampVolume(volume);
    try {
      localStorage.setItem(VOLUME_KEY, String(next));
    } catch {
      // ignore quota / private mode
    }
    set({ volume: next });
  },
}));
