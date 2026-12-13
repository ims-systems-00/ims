import { canAnimate, prefersReducedMotion } from "./motion";
import { playSound } from "./sounds";
import { getScoreTarget } from "./score-target";

/**
 * Imperative DOM effects ported from the iMS OS completion-moments kit.
 * They decorate an existing element and clean up after themselves; React state
 * is never touched, so they are safe to call from mutation callbacks.
 */

const TICK_SVG =
  '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><path d="M20 33l8 8 16-17"/></svg>';

function restartClass(el: HTMLElement, className: string, ms: number) {
  el.classList.remove(className);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(className);
  window.setTimeout(() => el.classList.remove(className), ms);
}

function appendTick(el: HTMLElement, variant: "inline" | "centre", ms: number) {
  el.classList.add("cel-host");
  const tick = document.createElement("div");
  tick.className = `cel-tick cel-tick--${variant}`;
  tick.innerHTML = TICK_SVG;
  el.appendChild(tick);
  window.setTimeout(() => tick.remove(), ms);
}

/** Table rows can't host absolutely positioned children reliably; use the first cell. */
function hostFor(el: HTMLElement): HTMLElement {
  if (el instanceof HTMLTableRowElement) return el.cells[0] ?? el;
  return el;
}

/** Small moment visual: a tick draws in at the start of a row. */
export function tickInline(el: HTMLElement): void {
  if (prefersReducedMotion()) return;
  appendTick(hostFor(el), "inline", 900);
}

/** Row "settles": fades back once it is done (kit: opacity .45 after the tick). */
export function settleRow(el: HTMLElement, holdMs = 2400): void {
  window.setTimeout(() => el.classList.add("cel-settled"), prefersReducedMotion() ? 0 : 500);
  window.setTimeout(() => el.classList.remove("cel-settled"), holdMs);
}

/** Slides an element in, e.g. a status badge that just changed. */
export function slideIn(el: HTMLElement): void {
  if (prefersReducedMotion()) return;
  restartClass(el, "cel-swap", 360);
}

/** Brief scale pulse, e.g. a training-matrix cell turning green. */
export function pulse(el: HTMLElement): void {
  if (prefersReducedMotion()) return;
  restartClass(el, "cel-pulse", 460);
}

/** Medium moment visual: glow plus a centred tick. */
export function glowAndTick(el: HTMLElement): void {
  if (prefersReducedMotion()) return;
  restartClass(el, "cel-glow", 1200);
  appendTick(hostFor(el), "centre", 1100);
}

/** "Renewed" / "Scheduled" rubber stamp in the top-right of a card. */
export function stamp(el: HTMLElement, label: string): void {
  if (prefersReducedMotion()) return;
  const row = el instanceof HTMLTableRowElement;
  const host = row ? (el.cells[1] ?? el.cells[0] ?? el) : el;
  host.classList.add("cel-host");
  host.querySelectorAll(":scope > .cel-stamp").forEach((s) => s.remove());
  const s = document.createElement("div");
  s.className = row ? "cel-stamp cel-stamp--compact" : "cel-stamp";
  s.textContent = label;
  s.setAttribute("aria-hidden", "true");
  host.appendChild(s);
  restartClass(el, "cel-shake", 320);
  window.setTimeout(() => s.remove(), 4000);
}

/** Counts a number in an element from one value to another. */
export function morphNumber(
  el: HTMLElement,
  from: number,
  to: number,
  ms = 900,
  format: (value: number) => string = (v) => String(Math.round(v))
): void {
  if (prefersReducedMotion()) {
    el.textContent = format(to);
    return;
  }
  const t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = format(from + (to - from) * eased);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Moves a ghost of `fromEl` onto `toEl` (e.g. an audit into its calendar day). */
export function flyTo(
  fromEl: HTMLElement,
  toEl: HTMLElement,
  ms = 700
): Promise<void> {
  return new Promise((resolve) => {
    if (prefersReducedMotion() || !canAnimate(fromEl)) return resolve();
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const ghost = fromEl.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${a.left}px`,
      top: `${a.top}px`,
      width: `${a.width}px`,
      height: `${a.height}px`,
      margin: "0",
      zIndex: "65",
      pointerEvents: "none",
      borderRadius: "12px",
    });
    document.body.appendChild(ghost);
    playSound("whoosh");
    const dx = b.left + b.width / 2 - a.left - a.width / 2;
    const dy = b.top + b.height / 2 - a.top - a.height / 2;
    const scale = Math.max(0.08, b.width / Math.max(1, a.width));
    const animation = ghost.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2 },
      ],
      { duration: ms, easing: "cubic-bezier(.5,0,.3,1)" }
    );
    animation.onfinish = () => {
      ghost.remove();
      resolve();
    };
  });
}

/**
 * "+N" chip that rises from `from` and flies to the registered score target.
 * Resolves when the chip lands (or immediately with reduced motion / no target).
 */
export function flyPoints(from: DOMRect, points: number): Promise<void> {
  return new Promise((resolve) => {
    const target = getScoreTarget();
    if (prefersReducedMotion() || !target || points === 0) return resolve();
    const chip = document.createElement("div");
    chip.className = "cel-chip";
    chip.setAttribute("aria-hidden", "true");
    chip.textContent = `${points > 0 ? "+" : ""}${points}`;
    const left = from.left + from.width / 2 - 20;
    const top = from.top + 20;
    chip.style.left = `${left}px`;
    chip.style.top = `${top}px`;
    document.body.appendChild(chip);
    if (!canAnimate(chip)) {
      chip.remove();
      return resolve();
    }
    const b = target.getBoundingClientRect();
    const animation = chip.animate(
      [
        { transform: "translateY(0) scale(.6)", opacity: 0 },
        { transform: "translateY(-30px) scale(1.1)", opacity: 1, offset: 0.3 },
        {
          transform: `translate(${b.left + b.width / 2 - left - 20}px, ${b.top + b.height / 2 - top - 12}px) scale(.8)`,
          opacity: 0.9,
        },
      ],
      { duration: 1100, easing: "cubic-bezier(.5,0,.3,1)" }
    );
    animation.onfinish = () => {
      chip.remove();
      resolve();
    };
  });
}

/** Confetti in theme colours. Skipped entirely with reduced motion. */
export function confetti(ms = 2600): void {
  if (prefersReducedMotion() || typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext?.("2d");
  if (!context) return;
  canvas.className = "cel-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  context.scale(dpr, dpr);

  const css = getComputedStyle(document.documentElement);
  const colours = ["--primary", "--success", "--cel-gold", "--warning"]
    .map((v) => css.getPropertyValue(v).trim())
    .filter(Boolean)
    .concat(["#ffffff"]);
  const particles = Array.from({ length: 160 }, (_, i) => ({
    x: w / 2 + (Math.random() - 0.5) * 120,
    y: h * 0.42,
    vx: (Math.random() - 0.5) * 13,
    vy: -Math.random() * 13 - 4,
    r: Math.random() * 6 + 4,
    a: Math.random() * 6,
    va: (Math.random() - 0.5) * 0.3,
    c: colours[i % colours.length] ?? "#ffffff",
    round: Math.random() < 0.3,
  }));

  const t0 = performance.now();
  const frame = (t: number) => {
    const k = (t - t0) / ms;
    context.clearRect(0, 0, w, h);
    for (const p of particles) {
      p.vy += 0.32;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.a += p.va;
      context.save();
      context.globalAlpha = Math.max(0, 1 - k);
      context.translate(p.x, p.y);
      context.rotate(p.a);
      context.fillStyle = p.c;
      if (p.round) {
        context.beginPath();
        context.arc(0, 0, p.r / 2, 0, Math.PI * 2);
        context.fill();
      } else {
        context.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      }
      context.restore();
    }
    if (k < 1) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
