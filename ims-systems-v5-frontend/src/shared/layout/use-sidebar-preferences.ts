import { useEffect } from "react";
import { create } from "zustand";

const STORAGE_KEY = "ims.sidebar.collapsed";
/** Below this width the expanded sidebar squeezes tables. */
const ROOMY_WIDTH_PX = 1280;

function readCollapsed(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null) return stored === "1";
  } catch {
    /* private mode */
  }
  return typeof window !== "undefined" && window.innerWidth < ROOMY_WIDTH_PX;
}

type SidebarPreferences = {
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
};

/** Desktop collapse state, remembered per browser. */
export const useSidebarPreferences = create<SidebarPreferences>((set) => ({
  collapsed: readCollapsed(),
  setCollapsed: (collapsed) => {
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      /* ignore quota / private mode */
    }
    set({ collapsed });
  },
}));

export function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
    ) !== null
  );
}

/** `[` toggles the sidebar, except while typing or in a dialog. */
export function useSidebarShortcut(): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "[" || event.repeat || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      const { collapsed, setCollapsed } = useSidebarPreferences.getState();
      setCollapsed(!collapsed);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
