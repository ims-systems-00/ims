import { useCelebratePreferences } from "./preferences";

/**
 * Completion sounds synthesised with the Web Audio API (no audio files to host
 * or license). Ported from the iMS OS completion-moments kit.
 */
export type CelebrateSound = "pip" | "chime" | "stamp" | "whoosh" | "fanfare";

type AudioContextCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor })
      .webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  return ctx;
}

function tone(
  a: AudioContext,
  vol: number,
  freq: number,
  start: number,
  dur: number,
  type: OscillatorType = "sine",
  gain = 0.25,
  glideTo?: number
) {
  const o = a.createOscillator();
  const g = a.createGain();
  const t = a.currentTime + start;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain * vol), t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(
  a: AudioContext,
  vol: number,
  start: number,
  dur: number,
  gain = 0.3,
  from = 1800,
  to = 300
) {
  const n = Math.floor(a.sampleRate * dur);
  const buffer = a.createBuffer(1, n, a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = a.createBufferSource();
  const f = a.createBiquadFilter();
  const g = a.createGain();
  const t = a.currentTime + start;
  s.buffer = buffer;
  f.type = "bandpass";
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(Math.max(0.0001, gain * vol), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(a.destination);
  s.start(t);
}

const SOUNDS: Record<CelebrateSound, (a: AudioContext, v: number) => void> = {
  pip: (a, v) => tone(a, v, 1320, 0, 0.12, "sine", 0.18),
  chime: (a, v) => {
    tone(a, v, 784, 0, 0.35, "sine", 0.22);
    tone(a, v, 1175, 0.11, 0.5, "sine", 0.2);
    tone(a, v, 2350, 0.11, 0.3, "sine", 0.04);
  },
  stamp: (a, v) => {
    tone(a, v, 140, 0, 0.18, "triangle", 0.45, 60);
    noise(a, v, 0, 0.12, 0.25, 900, 200);
  },
  whoosh: (a, v) => noise(a, v, 0, 0.35, 0.18, 400, 2600),
  fanfare: (a, v) => {
    [523, 659, 784, 1047].forEach((f, i) => {
      tone(a, v, f, i * 0.11, 0.5, "triangle", 0.16);
      tone(a, v, f * 2, i * 0.11, 0.35, "sine", 0.05);
    });
    tone(a, v, 1047, 0.48, 0.9, "sine", 0.15);
    tone(a, v, 1319, 0.48, 0.9, "sine", 0.12);
    tone(a, v, 1568, 0.48, 0.9, "sine", 0.1);
  },
};

/** Plays a sound unless the user muted sounds. Never throws. */
export function playSound(name: CelebrateSound): void {
  const { soundOn, volume } = useCelebratePreferences.getState();
  if (!soundOn || volume <= 0 || typeof window === "undefined") return;
  try {
    const a = audio();
    if (!a) return;
    if (a.state === "suspended") void a.resume();
    SOUNDS[name](a, volume);
  } catch {
    // Audio is decoration; never break the action that triggered it.
  }
}
