import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField, FormSection } from "@/shared/components/form-field";
import { PageLoader } from "@/shared/components/ims-loader";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { useGrowthSettingsQuery, useUpdateGrowthSettings } from "../hooks/use-growth";
import { toList } from "../lib/format";
import type { GrowthProfile } from "../types";

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

type Form = {
  enabled: boolean;
  cpv: string;
  keywords: string;
  regions: string[];
  minValue: string;
  maxValue: string;
  minDays: string;
  exclude: string;
  competences: GrowthProfile["competences"];
};

const amount = (s: string) => (s.trim() ? Number(s) : null);

export function GrowthProfileSheet({ open, onOpenChange }: Props) {
  const query = useGrowthSettingsQuery(open);
  const save = useUpdateGrowthSettings();
  const [form, setForm] = useState<Form | null>(null);

  useEffect(() => {
    if (!open) setForm(null);
  }, [open]);
  useEffect(() => {
    const d = query.data;
    // Fill once per opening: a background refetch must not undo typing.
    if (!open || !d || query.isFetching) return;
    setForm(
      (current) =>
        current ?? {
          enabled: d.settings.confirmedBy ? d.settings.enabled : true,
          cpv: d.settings.cpv.join(", "),
          keywords: (d.settings.confirmedBy
            ? d.settings.keywords
            : d.suggestedKeywords
          ).join(", "),
          regions: d.settings.regions,
          minValue: d.settings.minValue?.toString() ?? "",
          maxValue: d.settings.maxValue?.toString() ?? "",
          minDays: String(d.settings.minDays),
          exclude: d.settings.excludeKeywords.join(", "),
          competences: d.settings.competences,
        }
    );
  }, [open, query.data, query.isFetching]);

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  async function submit() {
    if (!form) return;
    const body: GrowthProfile = {
      enabled: form.enabled,
      cpv: toList(form.cpv),
      keywords: toList(form.keywords),
      regions: form.regions,
      minValue: amount(form.minValue),
      maxValue: amount(form.maxValue),
      minDays: Number(form.minDays || 0),
      excludeKeywords: toList(form.exclude),
      competences: form.competences.filter((c) => c.term.trim() && c.competencyKey),
    };
    if (body.enabled && !body.cpv.length && !body.keywords.length) {
      notify.error("Add at least one CPV code or keyword");
      return;
    }
    if (body.cpv.some((c) => !/^\d{2,8}$/.test(c))) {
      notify.error("CPV codes are 2 to 8 digits");
      return;
    }
    if (
      body.minValue !== null &&
      body.maxValue !== null &&
      body.minValue > body.maxValue
    ) {
      notify.error("Minimum value is above the maximum");
      return;
    }
    try {
      await save.mutateAsync(body);
      notify.success("Profile saved");
      onOpenChange(false);
    } catch (error) {
      notify.fromError(error, "Unable to save profile");
    }
  }

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Growth profile"
      description="Tell ALICE what work you want. Only tenders that match are shown."
      className="sm:max-w-xl"
    >
      {query.isError ? (
        <p className="text-sm text-destructive">The profile could not be loaded.</p>
      ) : !form || !query.data ? (
        <PageLoader label="Loading profile…" compact />
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => set({ enabled: e.target.checked })}
            />
            Find tenders for this organisation
          </label>

          <FormSection title="Work">
            <FormField label="Keywords (comma separated)">
              <textarea
                className="ims-field min-h-[70px]"
                value={form.keywords}
                placeholder="lift maintenance, LOLER, boiler servicing"
                onChange={(e) => set({ keywords: e.target.value })}
              />
            </FormField>
            <FormField label="CPV codes (comma separated)">
              <Input
                value={form.cpv}
                placeholder="50750000, 5072"
                onChange={(e) => set({ cpv: e.target.value })}
              />
            </FormField>
            <FormField label="Hide tenders mentioning">
              <Input
                value={form.exclude}
                onChange={(e) => set({ exclude: e.target.value })}
              />
            </FormField>
          </FormSection>

          <FormSection title="Where and how big">
            <fieldset>
              <legend className="mb-1 text-sm">Regions (none selected: all of the UK)</legend>
              <div className="grid grid-cols-2 gap-1">
                {query.data.regions.map((r) => (
                  <label key={r.code} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.regions.includes(r.code)}
                      onChange={(e) =>
                        set({
                          regions: e.target.checked
                            ? [...form.regions, r.code]
                            : form.regions.filter((c) => c !== r.code),
                        })
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label="Minimum value (£)">
                <Input type="number" min={0} value={form.minValue} onChange={(e) => set({ minValue: e.target.value })} />
              </FormField>
              <FormField label="Maximum value (£)">
                <Input type="number" min={0} value={form.maxValue} onChange={(e) => set({ maxValue: e.target.value })} />
              </FormField>
              <FormField label="Days needed to bid">
                <Input type="number" min={0} max={120} step={1} value={form.minDays} onChange={(e) => set({ minDays: e.target.value })} />
              </FormField>
            </div>
          </FormSection>

          <FormSection title="Staff competences">
            <p className="text-xs text-muted-foreground">
              Link wording used in tenders to a competency in Training, so people
              with a verified, in-date record count towards fit.
            </p>
            {form.competences.map((c, i) => {
              const update = (patch: Partial<typeof c>) =>
                set({
                  competences: form.competences.map((x, j) =>
                    j === i ? { ...x, ...patch } : x
                  ),
                });
              return (
                <div key={i} className="flex gap-2">
                  <Input
                    aria-label="Wording in tenders"
                    value={c.term}
                    placeholder="Gas Safe"
                    onChange={(e) => update({ term: e.target.value })}
                  />
                  <select
                    aria-label="Training competency"
                    className="ims-field"
                    value={c.competencyKey}
                    onChange={(e) => update({ competencyKey: e.target.value })}
                  >
                    <option value="">Choose…</option>
                    {query.data.competencies.map((k) => (
                      <option key={k.key} value={k.key}>
                        {k.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Remove link"
                    onClick={() =>
                      set({ competences: form.competences.filter((_, j) => j !== i) })
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                set({
                  competences: [...form.competences, { term: "", competencyKey: "" }],
                })
              }
            >
              <Plus className="size-3.5" />
              Add link
            </Button>
          </FormSection>

          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Save profile
          </Button>
        </form>
      )}
    </AppSheet>
  );
}
