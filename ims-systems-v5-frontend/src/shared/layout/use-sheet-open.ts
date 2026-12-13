import { useSyncExternalStore } from "react";

const OVERLAY = ".ims-sheet-overlay";

/** Sheets portal straight into <body>, so direct children are enough. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { childList: true });
  return () => observer.disconnect();
}

/** True while a sheet's overlay covers the page (and the sidebar). */
export function useSheetOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => document.querySelector(OVERLAY) !== null,
    () => false
  );
}
