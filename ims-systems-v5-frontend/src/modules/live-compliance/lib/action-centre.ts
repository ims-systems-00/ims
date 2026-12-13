import { create } from "zustand";
import { loadPublicEnv } from "@/shared/lib/env";
import { useCurrentOrganisationQuery } from "@/modules/organisation/hooks/use-organisations";
import {
  LIVE_MODULE_NAMES,
  LIVE_STANDARDS,
  type ActionBucket,
  type ActionCentreItem,
  type ReadinessRow,
  type TopIssue,
  type VerifyFixResponse,
} from "../types";
import { formatDay } from "./health";

export const ACTION_BUCKET_LABELS: Record<ActionBucket, string> = {
  now: "Overdue",
  week: "Due this week",
  later: "Coming up",
};

/** "Training · ISO 7.2 · Due 29 Nov 2026" */
export function actionMeta(item: ActionCentreItem): string {
  return [
    LIVE_MODULE_NAMES[item.module],
    item.clause ? `ISO ${item.clause}` : null,
    item.due ? `${item.bucket === "now" ? "Was due" : "Due"} ${formatDay(item.due)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Action Centre v2 views:
 * top    the few issues that matter most
 * fix    a guided fix for one issue, inside the dialog
 * impact what the fix changed (verified on the server)
 * all    everything, grouped by urgency
 */
export type ActionCentreView =
  | { name: "top" }
  | { name: "fix"; issue: TopIssue }
  | {
      name: "impact";
      issue: TopIssue;
      done: string;
      /** null while the server re-checks. */
      result: VerifyFixResponse | null;
      error?: boolean;
    }
  | { name: "all" };

/** A fix the user went to finish in its module (guided handoff). */
export type FixHandoff = {
  issue: TopIssue;
  before: ReadinessRow[];
  /** Evaluation time when the user left, to notice the next one. */
  since: string | null;
};

/**
 * The readiness change of a handoff fix, shown inside the module's own
 * "what this did" popup (keyed by that popup), so one action shows one popup.
 * `result` is null while iMS re-checks.
 */
export type MergedImpact = {
  outcomeKey: number;
  issue: TopIssue;
  before: ReadinessRow[];
  result: VerifyFixResponse | null;
};

type ActionCentreState = {
  open: boolean;
  /** Opened at sign-in: greet the user. */
  greeting: boolean;
  view: ActionCentreView;
  /** Readiness when the fix started: the impact view compares with it. */
  before: ReadinessRow[] | null;
  handoff: FixHandoff | null;
  merged: MergedImpact | null;
  setOpen: (open: boolean) => void;
  openAt: (options?: { greeting?: boolean; view?: ActionCentreView }) => void;
  startFix: (issue: TopIssue, before: ReadinessRow[]) => void;
  finishFix: (issue: TopIssue, done: string) => void;
  setImpactResult: (result: VerifyFixResponse | null, error?: boolean) => void;
  showTop: () => void;
  showAll: () => void;
  startHandoff: (handoff: FixHandoff) => void;
  clearHandoff: () => void;
  setMerged: (merged: MergedImpact | null) => void;
};

/** Shared open state so the sign-in summary can open the navbar panel. */
export const useActionCentreStore = create<ActionCentreState>((set) => ({
  open: false,
  greeting: false,
  view: { name: "top" },
  before: null,
  handoff: null,
  merged: null,
  setOpen: (open) =>
    set(open ? { open } : { open, greeting: false, view: { name: "top" } }),
  openAt: (options = {}) =>
    set({
      open: true,
      greeting: Boolean(options.greeting),
      view: options.view ?? { name: "top" },
    }),
  startFix: (issue, before) => set({ view: { name: "fix", issue }, before }),
  finishFix: (issue, done) => set({ view: { name: "impact", issue, done, result: null } }),
  setImpactResult: (result, error = false) =>
    set((state) =>
      state.view.name === "impact" ? { view: { ...state.view, result, error } } : {}
    ),
  showTop: () => set({ view: { name: "top" } }),
  showAll: () => set({ view: { name: "all" } }),
  startHandoff: (handoff) =>
    set({ handoff, before: handoff.before, open: false, view: { name: "top" } }),
  clearHandoff: () => set({ handoff: null }),
  setMerged: (merged) => set({ merged }),
}));

/** Live compliance is available when an ISO 9001/14001/45001 toolkit is licensed. */
export function useLiveComplianceEnabled(): boolean {
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  const licenceGated = provider === "auth0-openfga";
  const orgQuery = useCurrentOrganisationQuery(licenceGated);
  const tools = orgQuery.data?.licences.complianceTools ?? [];
  return (
    !licenceGated ||
    tools.some((name) => (LIVE_STANDARDS as readonly string[]).includes(name))
  );
}
