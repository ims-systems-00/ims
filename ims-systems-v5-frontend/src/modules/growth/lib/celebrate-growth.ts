/**
 * Growth Engine celebrations: certificate added, bid signed off, contract won.
 * Ported from the handover's celebrate.js. One overlay; click, Escape or Enter
 * skips; reduced motion gets a calm fade with no confetti. Call only after the
 * server has confirmed the change.
 */
import { fmtD } from "./engine-format";

type Kind = "cert" | "bid" | "win";
export type CelebrateData = {
  title?: string;
  buyer?: string;
  by?: string;
  line?: string;
  checks?: string[];
  kicker?: string;
  amount?: number;
  chips?: string[];
  label?: string;
  issuer?: string | null;
  validTo?: string | null;
  before?: number;
  after?: number;
};

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const CHECK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>`;
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** The organisation's theme colours, read live so confetti matches the chosen palette. */
function themeColours() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { primary: v("--primary", "#0040a3"), success: v("--success", "#0f9d6b"), warning: v("--warning", "#e7a33e"), accent: v("--chart-2", v("--info", "#3f8cff")) };
}

function confetti(cv: HTMLCanvasElement, { n = 160, colors = [] as string[], from = "sides", ms = 3400 } = {}) {
  if (!colors.length) {
    const t = themeColours();
    colors = [t.primary, t.accent, t.success, t.warning, "#ffffff"];
  }
  if (reduced()) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const s = window.devicePixelRatio || 1;
  const W = (cv.width = window.innerWidth * s);
  const H = (cv.height = window.innerHeight * s);
  const P = Array.from({ length: n }, (_, i) => {
    const top = from === "top";
    const left = i % 2 === 0;
    const x = top ? Math.random() * W : left ? -10 : W + 10;
    const y = top ? -20 - Math.random() * H * 0.3 : H * (0.55 + Math.random() * 0.3);
    const a = top ? Math.PI / 2 + (Math.random() - 0.5) * 0.6 : left ? -Math.PI / 3 - Math.random() * 0.5 : (-Math.PI * 2) / 3 + Math.random() * 0.5;
    const v = (top ? 2 + Math.random() * 3 : 14 + Math.random() * 10) * s;
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: (6 + Math.random() * 8) * s, h: (8 + Math.random() * 10) * s, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: colors[i % colors.length]!, circle: Math.random() < 0.3 };
  });
  const t0 = performance.now();
  const f = (t: number) => {
    const p = (t - t0) / ms;
    ctx.clearRect(0, 0, W, H);
    for (const q of P) {
      q.vy += 0.32 * s;
      q.vx *= 0.985;
      q.vy *= 0.985;
      q.x += q.vx;
      q.y += q.vy;
      q.r += q.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, p - 0.7) / 0.3);
      ctx.translate(q.x, q.y);
      ctx.rotate(q.r);
      ctx.fillStyle = q.c;
      if (q.circle) {
        ctx.beginPath();
        ctx.arc(0, 0, q.w / 2, 0, 7);
        ctx.fill();
      } else ctx.fillRect(-q.w / 2, -q.h / 2, q.w, q.h * Math.abs(Math.cos(q.r * 2)));
      ctx.restore();
    }
    if (p < 1) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}

const A = (el: Element | null, kf: Keyframe[], o: KeyframeAnimationOptions = {}) =>
  el && "animate" in el ? (el as HTMLElement).animate(kf, { fill: "both", easing: "cubic-bezier(.16,1,.3,1)", ...o }) : null;

const STAGE: Record<Kind, (d: CelebrateData) => string> = {
  bid: (d) => `<div class="sheet"><div class="sh-top"><b>${esc(d.title || "Bid response")}</b><small>${esc(d.buyer)}</small></div>${Array.from({ length: 7 }, (_, i) => `<i style="width:${92 - ((i * 13) % 34)}%"></i>`).join("")}
      <ul class="sh-checks">${(d.checks || []).map((c) => `<li>${CHECK}${esc(c)}</li>`).join("")}</ul><div class="stamp"><span>SIGNED OFF</span><small>${esc(d.by)}</small></div></div>
    <div class="cmsg"><h2>Bid signed off</h2><p>${esc(d.line)}</p></div><div class="trail"></div>`,
  win: (d) => `<div class="rays"></div><svg class="trophy" viewBox="0 0 120 120"><defs><linearGradient id="ge-tg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#e7a33e"/></linearGradient></defs>
      <path d="M36 18h48v22a24 24 0 01-48 0z" fill="url(#ge-tg)"/><path d="M36 24H20v6a16 16 0 0016 16M84 24h16v6a16 16 0 01-16 16" fill="none" stroke="#e7a33e" stroke-width="6" stroke-linecap="round"/><rect x="54" y="62" width="12" height="18" fill="#e7a33e"/><rect x="38" y="80" width="44" height="12" rx="4" fill="url(#ge-tg)"/><rect x="32" y="92" width="56" height="10" rx="4" fill="#c9861f"/><path d="M50 30l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z" fill="#fff" opacity=".9" transform="translate(6 -2)"/></svg>
    <div class="cmsg"><small class="ckick">${esc(d.kicker || "Contract won")}</small><div class="camt" data-to="${Number(d.amount) || 0}">£0</div><p><b>${esc(d.buyer)}</b> · ${esc(d.title)}</p><div class="cchips">${(d.chips || []).map((c) => `<span>${esc(c)}</span>`).join("")}</div></div>`,
  cert: (d) => `<div class="cert-card"><div class="ribbon"></div><svg class="shield" viewBox="0 0 64 64"><path d="M32 6l20 7v15c0 13-8.5 23.5-20 28C20.5 51.5 12 41 12 28V13z" style="fill:var(--success)"/><path class="tick" d="M22 32l7 7 14-15" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <b>${esc(d.label || "Certificate")}</b><small>${esc([d.issuer, d.validTo ? `valid to ${fmtD(d.validTo)}` : ""].filter(Boolean).join(" · "))}</small><span class="added">Added to your Trust Centre</span></div>
    <div class="cmsg"><div class="cring"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="10"/><circle class="arc2" cx="60" cy="60" r="50" fill="none" style="stroke:var(--success)" stroke-width="10" stroke-linecap="round" stroke-dasharray="314" stroke-dashoffset="${314 * (1 - (d.before ?? 0) / 100)}" transform="rotate(-90 60 60)"/></svg><b class="rnum">${d.before ?? 0}%</b><small>tender-ready</small></div>
      <div class="cchips">${(d.chips || []).map((c) => `<span>${esc(c)}</span>`).join("")}</div></div>`,
};

const PLAY: Record<Kind, (o: HTMLElement, d: CelebrateData) => number> = {
  bid(o) {
    const sh = o.querySelector(".sheet");
    A(sh, [{ transform: "translateY(60px) scale(.8) rotate(-4deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 700 });
    o.querySelectorAll(".sh-checks li").forEach((li, i) => A(li, [{ opacity: 0, transform: "translateX(-14px)" }, { opacity: 1, transform: "none" }], { duration: 400, delay: 500 + i * 220 }));
    A(o.querySelector(".stamp"), [{ transform: "scale(3) rotate(-30deg)", opacity: 0 }, { transform: "scale(.92) rotate(-14deg)", opacity: 1, offset: 0.7 }, { transform: "scale(1) rotate(-12deg)", opacity: 1 }], { duration: 420, delay: 1350, easing: "cubic-bezier(.5,0,.75,0)" });
    A(sh, [{ transform: "none" }, { transform: "translate(3px,2px)" }, { transform: "translate(-2px,-1px)" }, { transform: "none" }], { duration: 180, delay: 1700, fill: "none" });
    window.setTimeout(() => {
      A(sh, [{ transform: "none", opacity: 1 }, { transform: "translate(40px,-20px) rotate(8deg) scale(.7)", opacity: 1, offset: 0.35 }, { transform: "translate(620px,-420px) rotate(28deg) scale(.15)", opacity: 0 }], { duration: 950, easing: "cubic-bezier(.6,0,.4,1)" });
      const trail = o.querySelector(".trail");
      for (let i = 0; i < 18; i++) {
        const dot = document.createElement("i");
        dot.className = "tdot";
        trail?.append(dot);
        A(dot, [{ transform: `translate(${i * 32}px,${-i * 22}px) scale(1)`, opacity: 0.9 }, { transform: `translate(${i * 32 + 10}px,${-i * 22 - 6}px) scale(0)`, opacity: 0 }], { duration: 900, delay: 300 + i * 30 });
      }
    }, 2300);
    A(o.querySelector(".cmsg"), [{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: 600, delay: 2900 });
    window.setTimeout(() => confetti(o.querySelector("canvas")!, { n: 110, from: "top", colors: (({ primary, accent, success }) => [primary, accent, "#ffffff", success])(themeColours()) }), 2900);
    return 4600;
  },
  win(o) {
    A(o.querySelector(".rays"), [{ transform: "rotate(0) scale(.4)", opacity: 0 }, { transform: "rotate(90deg) scale(1)", opacity: 1 }], { duration: 3800, easing: "ease-out" });
    A(o.querySelector(".trophy"), [{ transform: "translateY(80px) scale(.3)", opacity: 0 }, { transform: "translateY(-8px) scale(1.08)", opacity: 1, offset: 0.7 }, { transform: "none", opacity: 1 }], { duration: 800 });
    A(o.querySelector(".cmsg"), [{ opacity: 0, transform: "translateY(20px)" }, { opacity: 1, transform: "none" }], { duration: 600, delay: 450 });
    const amt = o.querySelector<HTMLElement>(".camt")!;
    const to = Number(amt.dataset.to);
    const t0 = performance.now() + 600;
    const f = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - t0) / 1400));
      amt.textContent = "£" + Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString("en-GB");
      if (p < 1) requestAnimationFrame(f);
      else A(amt, [{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: 420 });
    };
    requestAnimationFrame(f);
    o.querySelectorAll(".cchips span").forEach((s, i) => A(s, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: 2000 + i * 160 }));
    window.setTimeout(() => confetti(o.querySelector("canvas")!, { n: 200 }), 500);
    window.setTimeout(() => confetti(o.querySelector("canvas")!, { n: 90, from: "top", colors: ["#ffe08a", "#e7a33e", themeColours().success, themeColours().primary, "#ffffff"] }), 1500);
    return 4800;
  },
  cert(o, d) {
    A(o.querySelector(".cert-card"), [{ transform: "translateY(-260px) rotate(-12deg)", opacity: 0 }, { transform: "translateY(10px) rotate(3deg)", opacity: 1, offset: 0.75 }, { transform: "rotate(0)", opacity: 1 }], { duration: 750 });
    const tk = o.querySelector<SVGPathElement>(".tick");
    if (tk) {
      const L = tk.getTotalLength?.() ?? 30;
      tk.style.strokeDasharray = String(L);
      A(tk, [{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: 500, delay: 700, easing: "ease-out" });
    }
    A(o.querySelector(".shield"), [{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: 400, delay: 1150, fill: "none" });
    A(o.querySelector(".added"), [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 400, delay: 1200 });
    A(o.querySelector(".cmsg"), [{ opacity: 0, transform: "translateX(30px)" }, { opacity: 1, transform: "none" }], { duration: 500, delay: 1000 });
    const arc = o.querySelector<SVGCircleElement>(".arc2");
    const num = o.querySelector(".rnum");
    const b = d.before ?? 0;
    const a = d.after ?? b;
    window.setTimeout(() => {
      if (arc) {
        arc.style.transition = "stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)";
        arc.style.strokeDashoffset = String(314 * (1 - a / 100));
      }
      const t0 = performance.now();
      const f = (t: number) => {
        const p = Math.min(1, (t - t0) / 1100);
        if (num) num.textContent = Math.round(b + (a - b) * (1 - Math.pow(1 - p, 3))) + "%";
        if (p < 1) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }, 1400);
    o.querySelectorAll(".cchips span").forEach((s, i) => A(s, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: 2200 + i * 180 }));
    window.setTimeout(() => confetti(o.querySelector("canvas")!, { n: 70, from: "top", colors: (({ primary, success }) => [success, primary, "#ffffff"])(themeColours()), ms: 2600 }), 1150);
    return 4000;
  },
};

export function celebrateGrowth(kind: Kind, d: CelebrateData = {}): Promise<void> {
  return new Promise((resolve) => {
    document.querySelector(".ge-cel")?.remove();
    const root = document.createElement("div");
    root.className = "ge-cel";
    const o = document.createElement("div");
    o.className = `cel cel-${kind}`;
    o.setAttribute("role", "status");
    o.setAttribute("aria-live", "assertive");
    o.innerHTML = `<canvas></canvas><div class="cstage">${STAGE[kind](d)}</div><small class="cskip">Click to continue</small>`;
    root.append(o);
    document.body.append(root);
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      window.removeEventListener("keydown", key);
      const anim = A(o, [{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: "ease-in" });
      const finish = () => {
        root.remove();
        resolve();
      };
      if (anim) anim.onfinish = finish;
      else finish();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") close();
    };
    window.addEventListener("keydown", key);
    o.onclick = close;
    A(o, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
    const ms = reduced() ? 1600 : PLAY[kind](o, d) || 3800;
    window.setTimeout(close, ms);
  });
}
