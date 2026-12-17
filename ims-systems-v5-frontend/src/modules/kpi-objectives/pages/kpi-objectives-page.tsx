import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2, Target } from "lucide-react";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { EmptyState } from "@/shared/components/empty-state";
import { PageHeader } from "@/shared/layout";
import { cn } from "@/shared/lib/utils";
import { isApiClientError } from "@/shared/lib/http/errors";
import { notify } from "@/shared/lib/toast";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useAliceDraftStore, useKpiDraft } from "@/modules/ai";
import { useSessionSubjectId } from "@/security";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { KpiCard } from "../components/kpi-card";
import { KpiCreateForm } from "../components/kpi-create-form";
import {
  useCreateKpiObjectiveMutation,
  useDeleteKpiObjectiveMutation,
  useKpiObjectivesQuery,
  useUpdateKpiObjectiveMutation,
} from "../hooks/use-kpi-objectives";
import {
  kpiMeasureText,
  type CreateKpiObjectiveInput,
  type KpiObjective,
  type UpdateKpiObjectiveInput,
} from "../types";

type TabId = "organisation" | "business-units" | "add";

type PendingDelete = { id: string; label: string };

/** Flags read once, then dropped from the URL (`objective` stays: it is the link to the card). */
const ONE_SHOT = ["add", "edit"] as const;
const objectiveHref = (id: string) => `/kpi-objectives?objective=${encodeURIComponent(id)}`;

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "organisation", label: "Organisation" },
  { id: "business-units", label: "Business units" },
  { id: "add", label: "Add KPI" },
];

/**
 * Reviews → KPI/Objectives.
 * Spec: docs/module-specifications/kpi-objective.md
 *
 * URL: `?add=1` opens Add KPI; `?objective=<id>` shows that objective's
 * tab and rings its card; `&edit=1` opens its edit form. ALICE drafts land
 * in these same forms; nothing is saved until the user presses Add KPI or
 * Update.
 */
export function KpiObjectivesPage() {
  const subjectId = useSessionSubjectId() ?? "";
  const [searchParams, setSearchParams] = useSearchParams();
  const focusId = searchParams.get("objective");
  const createDraft = useKpiDraft(["create_kpi_objective"]);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const action = useSheetAction();
  const [tab, setTab] = useState<TabId>(() =>
    searchParams.get("add") === "1" || createDraft ? "add" : "organisation"
  );
  const [editId, setEditId] = useState<string | null>(() =>
    searchParams.get("edit") === "1" ? focusId : null
  );
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null
  );
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const listQuery = useKpiObjectivesQuery({
    page: 1,
    pageSize: 200,
    sort: "createdOn",
    sortDir: "desc",
  });
  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  const createMutation = useCreateKpiObjectiveMutation();
  const updateMutation = useUpdateKpiObjectiveMutation();
  const deleteMutation = useDeleteKpiObjectiveMutation();

  // Drop the one-shot flags once read, so a refresh does not reopen a form.
  useEffect(() => {
    if (!ONE_SHOT.some((k) => searchParams.has(k))) return;
    if (searchParams.get("add") === "1") setTab("add");
    if (searchParams.get("edit") === "1") setEditId(searchParams.get("objective"));
    const next = new URLSearchParams(searchParams);
    ONE_SHOT.forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // An add draft opened while the page is already showing.
  useEffect(() => {
    if (createDraft) setTab("add");
  }, [createDraft?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // A linked objective: show the tab it lives on.
  const focused = useMemo(
    () => (focusId ? (listQuery.data?.items ?? []).find((k) => k.id === focusId) : undefined),
    [focusId, listQuery.data]
  );
  useEffect(() => {
    if (!focused) return;
    if (focused.privacy === "Organisational") setTab("organisation");
    else {
      setTab("business-units");
      setSelectedUnitId("");
    }
  }, [focused?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const unitNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const unit of unitsQuery.data?.items ?? []) {
      map.set(unit.id, unit.name);
    }
    return map;
  }, [unitsQuery.data]);

  const organisational = useMemo(
    () =>
      (listQuery.data?.items ?? []).filter(
        (kpi) => kpi.privacy === "Organisational"
      ),
    [listQuery.data]
  );

  const businessUnitKpis = useMemo(
    () =>
      (listQuery.data?.items ?? []).filter(
        (kpi) =>
          kpi.privacy === "Business unit" &&
          (!selectedUnitId || kpi.businessUnitId === selectedUnitId)
      ),
    [listQuery.data, selectedUnitId]
  );

  async function handleCreate(values: CreateKpiObjectiveInput): Promise<boolean> {
    const unitName = values.businessUnitId ? unitNameById.get(values.businessUnitId) : undefined;
    const result = await action.run("kpi.create", {
      save: () => createMutation.mutateAsync(values),
      record: { unitName },
      fromSaved: (saved: KpiObjective) => ({
        ref: saved.reference,
        target: saved.targetValue > 0 ? `${saved.targetValue}${saved.unit ? ` ${saved.unit}` : ""}` : undefined,
      }),
      subtitle: (saved: KpiObjective) => saved.value.slice(0, 120),
      errorMessage: "Unable to add KPI/Objective",
      stay: true,
    });
    if (result.status !== "saved") return false;
    if (createDraft) {
      markDraftSaved(createDraft.key, { reference: result.saved.reference, href: objectiveHref(result.saved.id) });
    }
    setTab(
      values.privacy === "Business unit" ? "business-units" : "organisation"
    );
    if (values.privacy === "Business unit" && values.businessUnitId) {
      setSelectedUnitId(values.businessUnitId);
    }
    return true;
  }

  async function handleUpdate(
    kpi: KpiObjective,
    body: UpdateKpiObjectiveInput,
    draftKey: string | null
  ): Promise<boolean> {
    setUpdatingId(kpi.id);
    // The wording changed → "updated"; only the figures → "now shows 12 of 20 audits".
    const result = await action.run("value" in body ? "kpi.update" : "kpi.measures", {
      save: () => updateMutation.mutateAsync({ id: kpi.id, body }),
      record: { ref: kpi.reference },
      fromSaved: (saved: KpiObjective) => ({ measure: kpiMeasureText(saved) ?? "no target" }),
      errorMessage: "Unable to update KPI/Objective",
      stay: true,
    });
    setUpdatingId(null);
    if (result.status !== "saved") return false;
    if (draftKey) markDraftSaved(draftKey, { reference: kpi.reference, href: objectiveHref(kpi.id) });
    if (editId === kpi.id) setEditId(null);
    return true;
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    try {
      await deleteMutation.mutateAsync(pendingDelete.id);
      notify.success("KPI/Objective removed");
      setPendingDelete(null);
    } catch (error) {
      notify.fromError(error, "Unable to delete KPI/Objective");
    }
  }

  function renderCards(items: KpiObjective[], emptyTitle: string, emptyDescription?: string) {
    if (listQuery.isLoading) {
      return (
        <div
          className="flex items-center gap-2 py-10 text-sm text-muted-foreground"
          aria-busy="true"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading KPI/Objectives…
        </div>
      );
    }

    if (listQuery.isError) {
      return (
        <p className="ims-alert ims-alert-error" role="alert">
          {isApiClientError(listQuery.error)
            ? listQuery.error.message
            : "Unable to load KPI/Objectives."}
        </p>
      );
    }

    if (items.length === 0) {
      return (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      );
    }

    return (
      <ul className="space-y-3" aria-label="KPI objectives">
        {items.map((kpi) => (
          <li key={kpi.id}>
            <KpiCardWithDraft
              kpi={kpi}
              highlighted={kpi.id === focusId}
              startEditing={kpi.id === editId}
              canManage={kpi.createdBy === subjectId}
              unitName={
                kpi.businessUnitId
                  ? unitNameById.get(kpi.businessUnitId)
                  : undefined
              }
              pendingUpdate={
                updateMutation.isPending && updatingId === kpi.id
              }
              pendingDelete={
                deleteMutation.isPending && pendingDelete?.id === kpi.id
              }
              onUpdate={(body, draftKey) => handleUpdate(kpi, body, draftKey)}
              onDelete={() =>
                setPendingDelete({
                  id: kpi.id,
                  label: kpi.reference,
                })
              }
            />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="KPI/Objectives"
        description="Organisation and business-unit objective statements used across Reviews, Audits, and reporting."
      />

      <div
        className="flex flex-wrap gap-1 border-b border-border-subtle"
        role="tablist"
        aria-label="KPI/Objectives views"
      >
        {TABS.map((item) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={cn(
                "relative px-3.5 py-2.5 text-sm font-medium transition-colors",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {selected ? (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
      </div>

      {tab === "organisation" ? (
        <section aria-label="Organisation KPIs" className="space-y-3">
          <div className="flex items-center gap-2 text-[0.75rem] text-muted-foreground">
            <Target className="size-3.5" aria-hidden />
            Organisational statements
          </div>
          {renderCards(
            organisational,
            "Your organisation has no KPI/Objective(s) set up.",
            "Use Add KPI to create an organisational objective."
          )}
        </section>
      ) : null}

      {tab === "business-units" ? (
        <section aria-label="Business unit KPIs" className="space-y-4">
          <div className="max-w-sm">
            <label htmlFor="kpi-unit-filter" className="ims-text-label mb-1.5 block">
              Business unit
            </label>
            <select
              id="kpi-unit-filter"
              className="ims-select"
              value={selectedUnitId}
              onChange={(event) => setSelectedUnitId(event.target.value)}
            >
              <option value="">All business units</option>
              {(unitsQuery.data?.items ?? []).map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </div>
          {renderCards(
            businessUnitKpis,
            selectedUnitId
              ? "The business unit currently have no KPI/Objective setup for them."
              : "No business-unit KPI/Objectives yet.",
            "Use Add KPI with Business unit privacy to create one."
          )}
        </section>
      ) : null}

      {tab === "add" ? (
        <section aria-label="Add KPI">
          <KpiCreateForm
            pending={createMutation.isPending}
            onSubmit={handleCreate}
            draft={createDraft}
          />
        </section>
      ) : null}

      <ConfirmDialog
        open={pendingDelete != null}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null);
        }}
        title="Delete KPI/Objective?"
        description={
          pendingDelete
            ? `Permanently remove ${pendingDelete.label}. This cannot be undone.`
            : ""
        }
        pending={deleteMutation.isPending}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}

type KpiCardWithDraftProps = Omit<ComponentProps<typeof KpiCard>, "draft" | "onUpdate"> & {
  onUpdate: (body: UpdateKpiObjectiveInput, draftKey: string | null) => Promise<boolean>;
};

/** A card with the open ALICE wording or measures draft for it, if any. */
function KpiCardWithDraft({ onUpdate, ...props }: KpiCardWithDraftProps) {
  const draft = useKpiDraft(["update_kpi_objective", "kpi_objective_measures"], props.kpi.id);
  return <KpiCard {...props} draft={draft} onUpdate={(body) => onUpdate(body, draft?.key ?? null)} />;
}
