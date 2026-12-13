import { create } from "zustand";
import type { AliceRegisterDraft } from "../types-chat";

/**
 * The ALICE draft the user chose to open in a risk or incident form.
 *
 * The chat card puts it here and navigates; the register sheet reads it
 * to prefill its form and, once the user saves through the normal path,
 * records the saved reference so the card can say "Saved as RK-0042".
 * Nothing is saved by ALICE.
 */
export type SavedDraft = { reference: string; href: string };

type AliceDraftState = {
  active: { key: string; draft: AliceRegisterDraft } | null;
  /** Saved drafts by key (this browser session). */
  saved: Record<string, SavedDraft>;
  open: (key: string, draft: AliceRegisterDraft) => void;
  clear: () => void;
  markSaved: (key: string, saved: SavedDraft) => void;
};

export const useAliceDraftStore = create<AliceDraftState>((set) => ({
  active: null,
  saved: {},
  open: (key, draft) => set({ active: { key, draft } }),
  clear: () => set({ active: null }),
  markSaved: (key, saved) =>
    set((state) => ({
      active: state.active?.key === key ? null : state.active,
      saved: { ...state.saved, [key]: saved },
    })),
}));

/** Stable key for a draft (the chat has no proposal ids). */
export function registerDraftKey(draft: AliceRegisterDraft): string {
  const text = JSON.stringify([draft.kind, draft.record?.id ?? null, draft.fields, draft.tasks ?? null]);
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return `${draft.kind}:${(hash >>> 0).toString(36)}`;
}

/**
 * The open draft for this sheet, if it belongs here: a create draft for
 * the create form, or an edit draft for this very record.
 */
export function useRegisterDraft(
  module: "risks" | "incidents",
  mode: "create" | "edit" | "view",
  recordId?: string | null
): { key: string; draft: AliceRegisterDraft } | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== module) return null;
  const { draft } = active;
  if (mode === "create") {
    return draft.kind === "raise_risk" || draft.kind === "report_incident" ? active : null;
  }
  if (mode === "edit") {
    return (draft.kind === "update_risk" || draft.kind === "update_incident") && draft.record?.id === recordId
      ? active
      : null;
  }
  return null;
}
