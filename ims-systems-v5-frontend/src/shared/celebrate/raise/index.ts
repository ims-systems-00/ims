/**
 * Raise moments (N3, release 4 Dec 2026). When a risk or an incident is
 * raised: the tiles whose number went up pop with "+1", the new row slides
 * in with a tint, and the toast shows an animated shield (risk) or a ringing
 * warning sign (incident) instead of the tick.
 *
 * Plays only after the server confirmed the save. Reduced motion: nothing
 * moves; the toast and the N2 outline still say what changed.
 */
import { prefersReducedMotion } from "../motion";
import "./raise.css";

export type RaiseKind = "risk" | "incident";

/** How long the row tint and tile pop stay on. */
export const RAISE_MS = 2_500;
/** How long to wait for the new row to render (the list refetches). */
const ROW_WAIT_MS = 4_000;

export function rowSelector(id: string): string {
  return /^[A-Za-z0-9_-]+$/.test(id) ? `[data-celebrate-id="${id}"]` : "";
}

/** Pop the tiles that went up and slide the new row in. */
export function animateRaise(
  kind: RaiseKind,
  row: HTMLElement | null,
  tiles: readonly HTMLElement[] = []
): void {
  if (prefersReducedMotion()) return;
  if (row) {
    row.classList.add("ims-raised", `ims-raised-${kind}`);
    if (typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    setTimeout(() => row.classList.remove("ims-raised", `ims-raised-${kind}`), RAISE_MS);
  }
  for (const tile of tiles) {
    tile.classList.add("ims-tile-pop");
    // The N2 highlight already shows "+1" on the tile: don't show two.
    const plus = tile.querySelector(".ims-delta")
      ? null
      : Object.assign(tile.ownerDocument.createElement("span"), {
          className: `ims-plus ims-plus-${kind}`,
          textContent: "+1",
        });
    if (plus) {
      plus.setAttribute("aria-hidden", "true");
      if (getComputedStyle(tile).position === "static") tile.style.position = "relative";
      tile.appendChild(plus);
    }
    setTimeout(() => {
      tile.classList.remove("ims-tile-pop");
      plus?.remove();
    }, RAISE_MS);
  }
}

/** Resolve with the element once it is in the page, or null after `ms`. */
export function waitForElement(
  root: ParentNode & Node,
  selector: string,
  ms: number = ROW_WAIT_MS
): Promise<HTMLElement | null> {
  if (!selector) return Promise.resolve(null);
  const found = root.querySelector<HTMLElement>(selector);
  if (found) return Promise.resolve(found);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const el = root.querySelector<HTMLElement>(selector);
      if (!el) return;
      observer.disconnect();
      clearTimeout(timer);
      resolve(el);
    });
    observer.observe(root, { childList: true, subtree: true });
    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, ms);
  });
}

/**
 * The whole moment for a raised record: tiles first (they are on screen
 * now), then the row when the refetched list shows it.
 */
export async function playRaise(
  root: ParentNode & Node,
  kind: RaiseKind,
  recordId: string | undefined,
  risenKeys: readonly string[]
): Promise<void> {
  const tiles = risenKeys
    .map((key) => root.querySelector<HTMLElement>(`[data-metric="${key}"]`))
    .filter((el): el is HTMLElement => el !== null);
  animateRaise(kind, null, tiles);
  if (!recordId) return;
  const row = await waitForElement(root, rowSelector(recordId));
  if (row) animateRaise(kind, row);
}

export { RaiseIcon } from "./raise-icon";
