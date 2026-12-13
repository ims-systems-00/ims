import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import {
  useRelyableScopeQuery,
  useUpdateRelyableScopeMutation,
} from "../hooks/use-relyable";
import {
  ATTR_OPTIONS,
  FAMILY_OPTIONS,
  SIZE_OPTIONS,
  familyLabel,
  sizeBandLabel,
} from "../lib/scope-labels";
import type { RelyableScope, RelyableScopeView } from "../types";

type Draft = Pick<RelyableScope, "family" | "sizeBand" | "attrs">;

function toDraft(scope: RelyableScope): Draft {
  return {
    family: scope.family,
    sizeBand: scope.sizeBand,
    attrs: { ...scope.attrs },
  };
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** One plain sentence on where the suggested scope came from. */
function basisText(view: RelyableScopeView): string {
  const { basis } = view;
  const parts: string[] = [];
  if (basis.sizeBand === "people" && basis.activePeople) {
    parts.push(plural(basis.activePeople, "active person", "active people"));
  } else if (basis.sizeBand === "filed-accounts") {
    parts.push("employees in filed accounts");
  } else if (basis.sizeBand === "sign-up") {
    parts.push("the size given at sign-up");
  }
  if (basis.premises) parts.push(plural(basis.premises, "premises", "premises"));
  if (basis.businessUnits) {
    parts.push(plural(basis.businessUnits, "business unit"));
  }
  if (basis.family === "sic") parts.push("your SIC codes");
  else if (basis.family === "industry" && basis.industry) {
    parts.push(`your industry (${basis.industry})`);
  }
  if (!parts.length) {
    return "Nothing recorded yet to work this out from. Add people and premises, or set it here.";
  }
  const last = parts.pop();
  return `Worked out from ${parts.length ? `${parts.join(", ")} and ${last}` : last}.`;
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.family === b.family &&
    a.sizeBand === b.sizeBand &&
    ATTR_OPTIONS.every(([k]) => (a.attrs[k] ?? 0) === (b.attrs[k] ?? 0))
  );
}

/**
 * D6 · The rating's scope (sector, size, what the work involves). Until it is
 * confirmed it follows People, Business premises and the sign-up industry;
 * confirming fixes it and recalculates which evidence is required.
 */
export function RelyableScopeCard({ canManage }: { canManage: boolean }) {
  const query = useRelyableScopeQuery();
  const mutation = useUpdateRelyableScopeMutation();
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (query.data) setDraft(toDraft(query.data.scope));
  }, [query.data]);

  // Arriving from the rating panel's "Confirm" link: bring the card into view.
  const loaded = !!query.data;
  useEffect(() => {
    if (loaded && window.location.hash === "#rating-scope") {
      document
        .getElementById("rating-scope")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [loaded]);

  const view = query.data;
  const confirmed = view?.scope.confirmed ?? false;
  const dirty = useMemo(
    () => (view && draft ? !sameDraft(draft, toDraft(view.scope)) : false),
    [view, draft]
  );
  const suggestionDiffers =
    !!view && confirmed && !sameDraft(toDraft(view.suggested), toDraft(view.scope));

  async function save() {
    if (!draft) return;
    try {
      await mutation.mutateAsync({ ...draft, confirmed: true });
      notify.success(
        confirmed
          ? "Scope updated. Required evidence and the rating were recalculated."
          : "Scope confirmed. Required evidence and the rating were recalculated."
      );
    } catch (error) {
      notify.fromError(error, "Unable to save the rating scope");
    }
  }

  return (
    <section className="ims-panel overflow-hidden">
      <div className="ims-panel-header">
        <h3 className="text-sm font-semibold tracking-tight">Rating scope</h3>
        {view ? (
          <StatusBadge tone={confirmed ? "success" : "warning"}>
            {confirmed ? "Confirmed" : "Not confirmed"}
          </StatusBadge>
        ) : null}
      </div>
      <div className="space-y-4 px-4 py-4">
        {query.isLoading || !draft || !view ? (
          query.isError ? (
            <p className="text-[0.8125rem] text-muted-foreground">
              The rating scope could not be loaded.
            </p>
          ) : (
            <span className="inline-flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading…
            </span>
          )
        ) : (
          <>
            <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
              Sector, size and the kind of work you do decide which evidence
              your rating requires. {basisText(view)}{" "}
              {confirmed
                ? null
                : "Check it and confirm, so it stops following your records."}
            </p>

            {suggestionDiffers ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-[0.8125rem]">
                <span>
                  Your records now suggest{" "}
                  <strong>
                    {familyLabel(view.suggested.family)} ·{" "}
                    {sizeBandLabel(view.suggested.sizeBand)}
                  </strong>
                  .
                </span>
                {canManage ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDraft(toDraft(view.suggested))}
                  >
                    Use suggestion
                  </Button>
                ) : null}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  Sector
                </span>
                <select
                  className="ims-select"
                  value={draft.family}
                  disabled={!canManage || mutation.isPending}
                  onChange={(e) =>
                    setDraft({ ...draft, family: e.target.value })
                  }
                >
                  {FAMILY_OPTIONS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  Size
                </span>
                <select
                  className="ims-select"
                  value={draft.sizeBand}
                  disabled={!canManage || mutation.isPending}
                  onChange={(e) =>
                    setDraft({ ...draft, sizeBand: e.target.value })
                  }
                >
                  {SIZE_OPTIONS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-muted-foreground">
                Your work involves
              </legend>
              <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
                {ATTR_OPTIONS.map(([id, label]) => {
                  const contradiction = view.scope.declarations.find(
                    (d) => d.attr === id && d.contradicted
                  );
                  return (
                    <label
                      key={id}
                      className="flex items-start gap-2 text-[0.8125rem]"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={draft.attrs[id] === 1}
                        disabled={!canManage || mutation.isPending}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            attrs: { ...draft.attrs, [id]: e.target.checked ? 1 : 0 },
                          })
                        }
                      />
                      <span>
                        {label}
                        {contradiction ? (
                          <span className="block text-[0.75rem] text-warning">
                            Records disagree: {contradiction.reason}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
              <p className="text-[0.75rem] text-muted-foreground">
                Under the saved scope: {view.evidence.required} required and{" "}
                {view.evidence.expected} expected evidence items.
              </p>
              {canManage ? (
                <Button
                  size="sm"
                  onClick={save}
                  disabled={mutation.isPending || (confirmed && !dirty)}
                >
                  {mutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  {confirmed ? "Save changes" : "Confirm scope"}
                </Button>
              ) : (
                <p className="text-[0.75rem] text-muted-foreground">
                  An admin can confirm the scope.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
