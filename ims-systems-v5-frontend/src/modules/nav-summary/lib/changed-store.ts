import { create } from "zustand";

export const FLASH_MS = 1_300;
/** The "3 → 2" chip stays a little longer than the sweep so it can be read. */
export const MOVE_MS = 2_600;

/** Badge value before and after a live change. 0 = no badge. */
export type NavMove = { from: number; to: number };

export type NavChange = { id: string; move?: NavMove };

/** Items whose value just changed live. Never set on load or reconnect. */
export const useChangedItems = create<{
  changed: Record<string, number>;
  moves: Record<string, NavMove & { mark: number }>;
}>(() => ({ changed: {}, moves: {} }));

let sequence = 0;

export function markChanged(changes: readonly NavChange[]): void {
  if (!changes.length) return;
  const mark = ++sequence;
  const ids = changes.map((c) => c.id);
  const moved = changes.filter((c) => c.move && c.move.from !== c.move.to);
  useChangedItems.setState(({ changed, moves }) => ({
    changed: { ...changed, ...Object.fromEntries(ids.map((id) => [id, mark])) },
    moves: {
      ...moves,
      ...Object.fromEntries(moved.map((c) => [c.id, { ...c.move!, mark }])),
    },
  }));
  // Cleared, so remounting a row (collapse, expand) does not replay it.
  setTimeout(() => {
    useChangedItems.setState(({ changed, moves }) => ({
      changed: Object.fromEntries(
        Object.entries(changed).filter(([id, at]) => !ids.includes(id) || at !== mark)
      ),
      moves,
    }));
  }, FLASH_MS);
  if (moved.length) {
    setTimeout(() => {
      useChangedItems.setState(({ changed, moves }) => ({
        changed,
        moves: Object.fromEntries(Object.entries(moves).filter(([, m]) => m.mark !== mark)),
      }));
    }, MOVE_MS);
  }
}
