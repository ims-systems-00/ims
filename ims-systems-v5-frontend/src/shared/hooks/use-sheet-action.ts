import { createElement, useCallback, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { notify } from "@/shared/lib/toast";
import {
  describeAction,
  outcomePoints,
  specOf,
  type ActionType,
} from "@/shared/lib/actions/registry";
import { deltaTone, metricDeltas, readMetrics, type MetricDelta } from "@/shared/lib/metrics";
import { showOutcome, type OutcomeFact } from "@/shared/components/action-outcome";
import { askConfirm, splitQuestion } from "@/shared/components/confirm-store";
import { applyHighlights, changedUrl } from "@/shared/lib/highlight";
import { showChangedToast } from "@/shared/components/changed-toast";
import { playRaise, RaiseIcon } from "@/shared/celebrate/raise";

export type SheetActionOptions<T> = {
  /** The save itself, usually `() => mutation.mutateAsync(body)`. */
  save: () => Promise<T>;
  /** Values for the action's {placeholders}, known before saving. */
  record?: Record<string, unknown>;
  /** More values from the saved record (e.g. its new reference). */
  fromSaved?: (saved: T) => Record<string, unknown>;
  /** Close the panel on success. Omit to leave it open (inline forms). */
  close?: () => void;
  /** Error toast fallback when the server gives no message. */
  errorMessage?: string;
  /** The whole error toast, when the server's own message needs wording. */
  errorText?: (error: unknown) => string;
  /** Replaces the default in-app confirmation when the action has one. */
  confirm?: (text: string) => boolean | Promise<boolean>;
  /** The page already asked (its own ConfirmDialog): skip the registry confirm. */
  confirmed?: boolean;
  /** Stay on this page even when the numbers moved elsewhere. */
  stay?: boolean;
  /** Outcome popup: the record's own name, under the title. */
  subtitle?: string | ((saved: T) => string | undefined);
  /** Outcome popup: more values to show, e.g. the risk score before and after. */
  facts?: (saved: T) => OutcomeFact[];
  /**
   * Describe the result as another action once the server has answered, e.g.
   * a stock movement that tipped an item to low stock and raised a reorder task.
   */
  as?: (saved: T) => ActionType | undefined;
  /** Runs once the outcome popup closes (or straight away when there is none). */
  afterOutcome?: (saved: T) => void;
};

export type SheetActionResult<T> =
  | { status: "saved"; saved: T; deltas: MetricDelta[] }
  | { status: "cancelled" }
  | { status: "busy" }
  | { status: "error"; error: unknown };

function recordId(saved: unknown): string | undefined {
  const id = (saved as { id?: unknown } | null)?.id;
  return typeof id === "string" && id ? id : undefined;
}

/** Tiles whose number went up: they pop "+1" on a raise. */
export function risenKeys(deltas: readonly { key: string; from: number; to: number }[]): string[] {
  return deltas.filter((d) => d.to > d.from).map((d) => d.key);
}

const EXPLAINED_KEY = "ims-outcome-explained";

function explained(): Set<string> {
  try {
    return new Set<string>(JSON.parse(sessionStorage.getItem(EXPLAINED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

/** `once` outcomes explain themselves the first time per browser session; then the toast is enough. */
function markExplained(type: ActionType): void {
  try {
    const seen = explained();
    seen.add(type);
    sessionStorage.setItem(EXPLAINED_KEY, JSON.stringify([...seen]));
  } catch {
    // Storage blocked: it just explains again next time.
  }
}

/** Delay before moving to the page whose numbers changed. */
export const GO_TO_CHANGES_MS = 650;

/**
 * One pattern for every "complete an action" form (L20 / N2, release 4 Dec 2026):
 *   1. confirm first when the action needs it (in-app dialog, not window.confirm)
 *   2. one save at a time: a second click while saving is ignored
 *   3. on success: close the panel and confirm WHAT changed, with the numbers
 *      that moved ("Open 30 → 31")
 *   4. then show those numbers: outline them here, or go to the page that
 *      shows them (`?changed=`); back to the brief when the user came from it
 *   5. on error: keep the panel open with the values, and say what failed
 *
 * Major actions (an `outcome` in the registry) show a popup instead of the
 * toast: a short animation and, line by line, what the action actually did.
 * The tile highlights and the move to the changed page wait until it closes.
 */
export function useSheetAction() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const fromBrief = searchParams.get("from") === "brief";

  const run = useCallback(
    async <T,>(type: ActionType, options: SheetActionOptions<T>): Promise<SheetActionResult<T>> => {
      if (running.current) return { status: "busy" };
      const spec = specOf(type);
      const before = describeAction(type, options.record);
      if (before.confirm && !options.confirmed) {
        const ask =
          options.confirm ??
          ((text: string) =>
            askConfirm({
              ...splitQuestion(text),
              confirmLabel: spec.confirmLabel ?? "Confirm",
              tone: spec.confirmTone ?? "warning",
            }));
        if (!(await ask(before.confirm))) return { status: "cancelled" };
      }
      running.current = true;
      setPending(true);
      try {
        const keys = spec.metrics ?? [];
        const beforeValues = keys.length ? await readMetrics(queryClient, keys) : {};
        const saved = await options.save();
        const record = {
          ...options.record,
          ...(options.fromSaved ? options.fromSaved(saved) : {}),
        };
        const shownType = options.as?.(saved) ?? type;
        const shownSpec = specOf(shownType);
        const after = describeAction(shownType, record);
        options.close?.();
        const afterValues = keys.length ? await readMetrics(queryClient, keys, { fresh: true }) : {};
        const deltas = metricDeltas(keys, beforeValues, afterValues);

        const onPage = spec.page ? location.pathname === spec.page || location.pathname.startsWith(`${spec.page}/`) : false;
        // N3: a raise also pops the tiles that went up and slides the new row in.
        const anim = "anim" in spec ? spec.anim : undefined;
        const savedId = recordId(saved);
        const raised: Record<string, string> = anim && savedId ? { raised: `${anim}:${savedId}` } : {};
        const goTo = spec.page && deltas.length ? changedUrl(spec.page, deltas, raised) : null;
        const showOnPage = () => {
          if (deltas.length) applyHighlights(document, deltas);
          if (anim) void playRaise(document.body, anim, savedId, risenKeys(deltas));
        };
        const autoGo = Boolean(goTo && !onPage && !options.stay && !fromBrief);

        const subtitle =
          typeof options.subtitle === "function" ? options.subtitle(saved) : options.subtitle;
        const outcome = shownSpec.outcome;
        const skipOutcome = Boolean(outcome?.once && explained().has(shownType));
        const shown = outcome && !skipOutcome
          ? showOutcome({
              tone: outcome.tone,
              eyebrow: outcome.eyebrow,
              title: after.done,
              ...(subtitle ? { subtitle } : {}),
              points: outcomePoints(outcome.points, record),
              facts: [
                ...(options.facts ? options.facts(saved) : []),
                ...deltas.map((d) => ({ label: d.label, from: d.from, to: d.to, tone: deltaTone(d) })),
              ],
              ...(outcome.confetti ? { confetti: true } : {}),
              ...(goTo && !onPage && !autoGo && !fromBrief ? { onSeeChanges: () => navigate(goTo) } : {}),
              onClosed: () => {
                if (onPage && !fromBrief) showOnPage();
                else if (autoGo && goTo) navigate(goTo);
                options.afterOutcome?.(saved);
              },
            })
          : false;
        if (shown && outcome?.once) markExplained(shownType);

        if (!shown) {
          showChangedToast({
            title: after.done,
            deltas,
            ...(goTo && !onPage ? { onSeeChanges: () => navigate(goTo) } : {}),
            ...(anim ? { icon: createElement(RaiseIcon, { kind: anim }) } : {}),
          });
          options.afterOutcome?.(saved);
        }

        if (fromBrief) {
          navigate("/");
        } else if (!shown && onPage) {
          showOnPage();
        } else if (!shown && autoGo && goTo) {
          setTimeout(() => navigate(goTo), GO_TO_CHANGES_MS);
        }
        return { status: "saved", saved, deltas };
      } catch (error) {
        if (options.errorText) notify.error(options.errorText(error));
        else notify.fromError(error, options.errorMessage ?? "Not saved. Please try again");
        return { status: "error", error };
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [fromBrief, navigate, location.pathname, queryClient]
  );

  return { run, pending };
}
