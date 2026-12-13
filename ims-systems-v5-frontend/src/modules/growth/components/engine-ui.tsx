/** Small building blocks shared by the Growth Engine screens (prototype markup). */
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../styles/growth-engine.css";

export const Check = ({ size = 16 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12l5 5L20 7" />
  </svg>
);

/** Progress ring: same geometry as the prototype's ringSVG. */
export function RingSvg({ pct, size, stroke, color }: { pct: number; size: number; stroke: number; color: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--track)" }} strokeWidth={stroke} />
      <circle
        className="arc"
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0, Math.min(100, pct)) / 100)}
        style={{ transition: "stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)" }}
      />
    </svg>
  );
}


/** Page wrapper: every Growth screen is scoped under .ge. */
export const Ge = ({ children }: { children: ReactNode }) => <div className="ge">{children}</div>;

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ph">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, className = "" }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`seg2 ${className}`} role="tablist">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** Modal rendered at body level, still inside .ge so its styles apply. Escape closes. */
export function Modal({ onClose, wide, children, label }: { onClose: () => void; wide?: boolean; children: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="ge">
      <div className="modal" role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={box} className={`mbox${wide ? " wide" : ""}`}>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Side drawer (the prototype's proof drawer). */
export function Drawer({ onClose, label, children }: { onClose: () => void; label: string; children: ReactNode }) {
  const x = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    x.current?.focus();
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="ge">
      <aside className="proofd" role="dialog" aria-label={label}>
        <button ref={x} type="button" className="x" aria-label="Close" onClick={onClose}>
          ×
        </button>
        {children}
      </aside>
    </div>,
    document.body,
  );
}



/** Browser chrome used for the public-page previews. */
export const BrowserBar = ({ url }: { url: string }) => (
  <div className="bbar">
    <i />
    <i />
    <i />
    <span>{url}</span>
  </div>
);

export function Loading() {
  return (
    <div className="card" style={{ color: "var(--mute)" }}>
      Loading…
    </div>
  );
}

export function Failed({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : "Something went wrong";
  return (
    <div className="card" role="alert">
      <b>Couldn’t load this page.</b>
      <p style={{ color: "var(--mute)", margin: "4px 0 0" }}>{msg}</p>
    </div>
  );
}
