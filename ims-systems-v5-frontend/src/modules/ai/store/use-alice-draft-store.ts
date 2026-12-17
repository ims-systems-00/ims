import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { AliceDraftModule, AliceRegisterDraft, AliceRegisterDraftKind } from "../types-chat";

/**
 * The ALICE draft the user chose to open in a module's own form (risk,
 * incident, audit, audit finding, OFI, inventory, supplier, training,
 * legal register, management review or KPI / objective).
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

const CREATE_KINDS = new Set<AliceRegisterDraftKind>(["raise_risk", "report_incident", "schedule_audit", "raise_ofi"]);
const EDIT_KINDS = new Set<AliceRegisterDraftKind>(["update_risk", "update_incident", "update_ofi"]);

/**
 * The open draft for this sheet, if it belongs here: a create draft for
 * the create form, or an edit draft for this very record.
 */
export function useRegisterDraft(
  module: AliceDraftModule,
  mode: "create" | "edit" | "view",
  recordId?: string | null
): { key: string; draft: AliceRegisterDraft } | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== module) return null;
  const { draft } = active;
  if (mode === "create") return CREATE_KINDS.has(draft.kind) ? active : null;
  if (mode === "edit") return EDIT_KINDS.has(draft.kind) && draft.record?.id === recordId ? active : null;
  return null;
}

/** A finding draft (add, close or reopen) for this audit, if one is open. */
export function useAuditFindingDraft(auditId: string | null | undefined): { key: string; draft: AliceRegisterDraft } | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || !auditId || active.draft.module !== "audits") return null;
  const { draft } = active;
  return (draft.kind === "add_finding" || draft.kind === "set_finding_status") && draft.record?.id === auditId
    ? active
    : null;
}

/** A progress-note-only OFI draft for this OFI (opens the activity composer). */
export function useOfiNoteDraft(ofiId: string | null | undefined): { key: string; draft: AliceRegisterDraft } | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || !ofiId || active.draft.kind !== "update_ofi" || active.draft.record?.id !== ofiId) return null;
  return typeof active.draft.fields.progressNote === "string" ? active : null;
}

type ActiveDraft = { key: string; draft: AliceRegisterDraft };

/** The open inventory draft of these kinds, optionally for one record. */
export function useInventoryDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "inventory" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open supplier (ASL) draft of these kinds, optionally for one supplier. */
export function useSupplierDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "suppliers" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open training draft of these kinds, optionally for one record (person, session, course or role). */
export function useTrainingDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "training" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open legal register draft of these kinds, optionally for one duty. */
export function useLegalDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "legal_register" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open management review draft of these kinds, optionally for one review. */
export function useReviewDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "management_reviews" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open KPI / objective draft of these kinds, optionally for one objective. */
export function useKpiDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "kpi_objectives" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/** The open task draft of these kinds, optionally for one task. */
export function useTaskDraft(
  kinds: readonly AliceRegisterDraftKind[],
  recordId?: string | null
): ActiveDraft | null {
  const active = useAliceDraftStore((s) => s.active);
  if (!active || active.draft.module !== "tasks" || !kinds.includes(active.draft.kind)) return null;
  if (recordId !== undefined && active.draft.record?.id !== recordId) return null;
  return active;
}

/**
 * Applies a draft's fields to a form once per draft (by key) and returns an
 * anchor that is scrolled into view. The user still checks and saves.
 */
export function useAliceDraftPrefill<T extends HTMLElement = HTMLDivElement>(
  draft: ActiveDraft | null,
  apply: (fields: Record<string, unknown>, draft: AliceRegisterDraft) => void
) {
  const applied = useRef<string | null>(null);
  const anchor = useRef<T>(null);
  useEffect(() => {
    if (!draft || applied.current === draft.key) return;
    applied.current = draft.key;
    apply(draft.draft.fields, draft.draft);
    window.requestAnimationFrame(() => anchor.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
    // apply is a fresh closure each render; the key decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.key]);
  return anchor;
}
