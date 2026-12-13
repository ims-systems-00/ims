import { create } from "zustand";
import type { ConfirmTone } from "./confirm-dialog";

export type ConfirmRequest = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
};

type PendingConfirm = ConfirmRequest & { resolve: (ok: boolean) => void };

type ConfirmState = {
  current: PendingConfirm | null;
  hosts: number;
};

export const useConfirmStore = create<ConfirmState>(() => ({ current: null, hosts: 0 }));

/**
 * The in-app replacement for `window.confirm`: resolves true when the user
 * confirms. Falls back to the browser prompt only when no <ConfirmHost> is
 * mounted (tests, error screens).
 */
export function askConfirm(request: ConfirmRequest | string): Promise<boolean> {
  const req: ConfirmRequest = typeof request === "string" ? splitQuestion(request) : request;
  const state = useConfirmStore.getState();
  if (state.hosts < 1) {
    const text = [req.title, req.description].filter(Boolean).join(" ");
    return Promise.resolve(typeof window !== "undefined" && window.confirm(text));
  }
  // A second ask while one is open cancels the first.
  state.current?.resolve(false);
  return new Promise((resolve) => {
    useConfirmStore.setState({ current: { ...req, resolve } });
  });
}

/**
 * "Escalate risk RSK-1? The owner is told." → title "Escalate risk RSK-1?",
 * description "The owner is told."
 */
export function splitQuestion(text: string): ConfirmRequest {
  const at = text.indexOf("?");
  if (at < 0 || at === text.length - 1) return { title: text.trim() };
  return {
    title: text.slice(0, at + 1).trim(),
    description: text.slice(at + 1).trim(),
  };
}
