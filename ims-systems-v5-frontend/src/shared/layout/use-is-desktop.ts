import { useSyncExternalStore } from "react";

const QUERY = "(min-width: 48rem)"; // Tailwind `md`

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(QUERY);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

const snapshot = () => window.matchMedia?.(QUERY)?.matches ?? true;

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}
