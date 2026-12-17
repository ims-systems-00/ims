import { useEffect, useState } from "react";
import { AliceDraftNotice, useAliceDraftPrefill, useAliceDraftStore, useInventoryDraft } from "@/modules/ai";
import { EmptyState } from "@/shared/components/empty-state";
import { cn } from "@/shared/lib/utils";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import {
  useInventoryCategoriesQuery,
  useInventorySettingsQuery,
  useUpdateInventorySettingsMutation,
} from "../hooks/use-inventory";
import type { InventoryCheckDef } from "../types";
import { PageLoader } from "@/shared/components/ims-loader";

type InventorySettingsPanelProps = {
  canEdit?: boolean;
};

export function InventorySettingsPanel({
  canEdit = true,
}: InventorySettingsPanelProps) {
  const settingsQuery = useInventorySettingsQuery();
  const categoriesQuery = useInventoryCategoriesQuery();
  const updateMutation = useUpdateInventorySettingsMutation();

  const [leadDays, setLeadDays] = useState(30);
  const [requireLogin, setRequireLogin] = useState(false);
  const [scanBase, setScanBase] = useState("");
  const [competentText, setCompetentText] = useState("");
  const [overrides, setOverrides] = useState<
    Record<string, InventoryCheckDef[]>
  >({});

  // ALICE's competent-persons change: the whole new list, for the user to check and save.
  const draft = useInventoryDraft(["update_competent_persons"]);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const draftList = Array.isArray(draft?.draft.fields.competentPersons)
    ? (draft.draft.fields.competentPersons as string[])
    : null;

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    setLeadDays(s.leadDays);
    setRequireLogin(s.requireLoginForScanActions);
    setScanBase(s.scanBase ?? "");
    // A refetch must not wipe ALICE's suggested list before it is saved.
    if (!draftList) setCompetentText((s.competentPersons ?? []).join("\n"));
    setOverrides(s.categoryOverrides ?? {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsQuery.data]);

  const competentAnchor = useAliceDraftPrefill(settingsQuery.data ? draft : null, (f) => {
    if (Array.isArray(f.competentPersons)) setCompetentText((f.competentPersons as string[]).join("\n"));
  });

  if (settingsQuery.isLoading) {
    return (
      <PageLoader label="Loading settings…" />
    );
  }

  if (!settingsQuery.data) {
    return (
      <EmptyState
        title="Settings unavailable"
        description="Could not load inventory settings."
      />
    );
  }

  const categories = categoriesQuery.data ?? [];

  async function handleSave() {
    try {
      const competentPersons = competentText
        .split(/\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
      await updateMutation.mutateAsync({
        leadDays,
        requireLoginForScanActions: requireLogin,
        scanBase: scanBase.trim() || null,
        categoryOverrides: overrides,
        competentPersons,
      });
      notify.success("Settings saved");
      if (draft) markDraftSaved(draft.key, { reference: "Competent persons", href: "/inventory?view=settings" });
    } catch (error) {
      notify.fromError(error, "Unable to save settings");
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Settings</h2>
        <p className="text-sm text-muted-foreground">
          Lead days for due-soon, scan login policy, competent persons, and
          category interval overrides.
        </p>
      </div>

      <FormSection title="General">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Lead days (due soon)">
            <input
              type="number"
              min={1}
              max={365}
              className="ims-field"
              value={leadDays}
              disabled={!canEdit || updateMutation.isPending}
              onChange={(e) => setLeadDays(Number(e.target.value) || 30)}
            />
          </FormField>
          <FormField label="Scan base URL override (optional)">
            <input
              className="ims-field"
              value={scanBase}
              disabled={!canEdit || updateMutation.isPending}
              placeholder="Leave blank to use app URL"
              onChange={(e) => setScanBase(e.target.value)}
            />
          </FormField>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={requireLogin}
            disabled={!canEdit || updateMutation.isPending}
            onChange={(e) => setRequireLogin(e.target.checked)}
          />
          Require login for scan actions
        </label>
      </FormSection>

      <div
        ref={competentAnchor}
        className={cn(draft && "-mx-3 rounded-xl border border-primary/25 px-3 pt-3 pb-1")}
      >
      <FormSection title="Competent persons">
        {draft ? <AliceDraftNotice draft={draft.draft} className="mb-3" /> : null}
        <p className="mb-2 text-xs text-muted-foreground">
          One name per line. When this list is non-empty, checks marked as
          requiring competence (e.g. Thorough examination, Calibration) must
          use a matching name in the By field.
        </p>
        <textarea
          className="ims-field min-h-[100px]"
          value={competentText}
          disabled={!canEdit || updateMutation.isPending}
          placeholder={"D. Brooks\nCalderdale Calibration"}
          onChange={(e) => setCompetentText(e.target.value)}
        />
      </FormSection>
      </div>

      <FormSection title="Category interval overrides">
        <p className="mb-3 text-xs text-muted-foreground">
          Change interval months for a check. Empty override uses the default
          catalogue.
        </p>
        <div className="space-y-4">
          {categories.map((cat) => {
            const rows = overrides[cat.name]?.length
              ? overrides[cat.name]!
              : cat.checks;
            return (
              <div
                key={cat.id}
                className="rounded-lg border border-border-subtle p-3"
              >
                <div className="mb-2 text-sm font-medium">{cat.name}</div>
                <div className="space-y-2">
                  {rows.map((check, idx) => (
                    <div
                      key={`${cat.name}-${check.name}`}
                      className="grid gap-2 sm:grid-cols-[1fr_6rem_auto]"
                    >
                      <div className="text-sm">
                        {check.name}
                        <div className="text-xs text-muted-foreground">
                          {check.basis}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={120}
                        className="ims-field"
                        value={check.intervalMonths}
                        disabled={!canEdit || updateMutation.isPending}
                        aria-label={`${check.name} interval months`}
                        onChange={(e) => {
                          const months = Number(e.target.value) || 0;
                          setOverrides((prev) => {
                            const base = prev[cat.name]?.length
                              ? [...prev[cat.name]!]
                              : cat.checks.map((c) => ({ ...c }));
                            base[idx] = {
                              ...base[idx]!,
                              intervalMonths: months,
                            };
                            return { ...prev, [cat.name]: base };
                          });
                        }}
                      />
                      <label className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(check.requiresCompetence)}
                          disabled={!canEdit || updateMutation.isPending}
                          onChange={(e) => {
                            const requiresCompetence = e.target.checked;
                            setOverrides((prev) => {
                              const base = prev[cat.name]?.length
                                ? [...prev[cat.name]!]
                                : cat.checks.map((c) => ({ ...c }));
                              base[idx] = {
                                ...base[idx]!,
                                requiresCompetence,
                              };
                              return { ...prev, [cat.name]: base };
                            });
                          }}
                        />
                        Competence
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </FormSection>

      {canEdit ? (
        <Button
          type="button"
          disabled={updateMutation.isPending}
          onClick={() => void handleSave()}
        >
          Save settings
        </Button>
      ) : null}
    </div>
  );
}
