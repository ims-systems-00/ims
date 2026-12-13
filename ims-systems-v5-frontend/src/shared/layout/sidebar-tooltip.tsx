import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { healthTone } from "@/modules/nav-summary";

type Tip = { label: string; sub?: string; health?: number; top: number; left: number };

/**
 * Label for collapsed items. Listens on the sidebar (one tooltip for all items)
 * so hovering never re-renders the sidebar itself. Decorative: items carry
 * their own accessible name.
 */
export function SidebarTooltip({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const hide = () => setTip(null);
    const show = (event: Event) => {
      const item =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-nav-label]")
          : null;
      // An open flyout already names its group.
      if (!item || item.getAttribute("aria-expanded") === "true") return hide();
      const rect = item.getBoundingClientRect();
      setTip({
        label: item.dataset.navLabel ?? "",
        sub: item.dataset.navSub,
        health:
          item.dataset.navHealth === undefined
            ? undefined
            : Number(item.dataset.navHealth),
        top: rect.top + rect.height / 2,
        left: rect.right + 20,
      });
    };
    root.addEventListener("pointerover", show);
    root.addEventListener("focusin", show);
    root.addEventListener("pointerleave", hide);
    // Captured: scroll does not bubble.
    for (const name of ["focusout", "scroll", "click"]) {
      root.addEventListener(name, hide, true);
    }
    return () => {
      root.removeEventListener("pointerover", show);
      root.removeEventListener("focusin", show);
      root.removeEventListener("pointerleave", hide);
      for (const name of ["focusout", "scroll", "click"]) {
        root.removeEventListener(name, hide, true);
      }
    };
  }, [rootRef]);

  if (!tip) return null;
  return createPortal(
    <div className="ims-sb-tip" style={{ top: tip.top, left: tip.left }} aria-hidden>
      {tip.label}
      {tip.sub ? <span className="ims-sb-sub">{tip.sub}</span> : null}
      {tip.health !== undefined ? (
        <span className={`ims-sb-tip-health is-${healthTone(tip.health)}`}>
          <i>
            <b style={{ width: `${tip.health}%` }} />
          </i>
          Health {tip.health}%
        </span>
      ) : null}
    </div>,
    document.body
  );
}
