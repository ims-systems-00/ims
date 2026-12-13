import type { RaiseKind } from "./index";

/** Animated toast icon: a shield drawing itself, or a ringing warning sign. */
export function RaiseIcon({ kind }: { kind: RaiseKind }) {
  if (kind === "incident") {
    return (
      <svg
        className="ims-raise-icon ims-ring"
        data-raise-icon="incident"
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="#be123c"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path className="ims-draw" d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
        <path d="M12 9v4M12 17v.5" />
      </svg>
    );
  }
  return (
    <svg
      className="ims-raise-icon"
      data-raise-icon="risk"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="#c2410c"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path className="ims-draw" d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z" />
      <path d="M12 8v5M12 16.5v.5" />
    </svg>
  );
}
