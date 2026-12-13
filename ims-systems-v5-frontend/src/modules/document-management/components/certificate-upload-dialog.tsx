import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, GraduationCap, Loader2, Wrench, type LucideIcon } from "lucide-react";
import { FileDropZone, deleteStoredFile, type FileMetaInfo } from "@/modules/files";
import {
  useInventoryAssetsQuery,
  useInventoryCategoriesQuery,
  useInventorySettingsQuery,
  useRecordInventoryCheckMutation,
} from "@/modules/inventory/hooks/use-inventory";
import { encodeInventoryFileId } from "@/modules/inventory/lib/file-id";
import { useRefreshRelyableMutation } from "@/modules/relyable/hooks/use-relyable";
import { useUpsertTenderCertificateMutation } from "@/modules/tender/hooks/use-tender";
import {
  useCompetenciesQuery,
  useCreateRecordMutation,
  usePeopleQuery,
} from "@/modules/training/hooks/use-training";
import { encodeTrainingFileId } from "@/modules/training/lib/file-id";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { useCertificateAreas } from "../hooks/use-certificate-areas";
import { documentManagementKeys } from "../hooks/use-document-management";
import {
  CERTIFICATE_AREA_META,
  COMPANY_CERTIFICATE_TYPES,
  EMPTY_CERTIFICATE_FORM,
  validateCertificate,
  type CertificateArea,
  type CertificateErrors,
  type CertificateForm,
  type CompanyCertificateType,
} from "../lib/certificates";
import { CertificateSuccess, type SavedCertificate } from "./certificate-success";

const AREA_ICONS: Record<CertificateArea, LucideIcon> = {
  company: Building2,
  training: GraduationCap,
  equipment: Wrench,
};

type UploadedFile = { meta: FileMetaInfo; size: number };
type SetField = <K extends keyof CertificateForm>(key: K, value: CertificateForm[K]) => void;
type FieldsProps = { form: CertificateForm; errors: CertificateErrors; set: SetField };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Start on a company certificate of this type (e.g. from the rating panel). */
  initialType?: CompanyCertificateType;
};

/** Mounted only while open, so every upload starts from a clean form. */
export function CertificateUploadDialog({ open, onOpenChange, initialType }: Props) {
  return open ? (
    <UploadDialog onClose={() => onOpenChange(false)} initialType={initialType} />
  ) : null;
}

function UploadDialog({
  onClose,
  initialType,
}: {
  onClose: () => void;
  initialType?: CompanyCertificateType;
}) {
  const areas = useCertificateAreas();
  const [form, setForm] = useState<CertificateForm>(() =>
    initialType && areas.includes("company")
      ? {
          ...EMPTY_CERTIFICATE_FORM,
          area: "company",
          companyType: initialType,
          name: initialType === "other" ? "" : COMPANY_CERTIFICATE_TYPES[initialType].label,
        }
      : { ...EMPTY_CERTIFICATE_FORM, area: areas[0] ?? "company" }
  );
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [errors, setErrors] = useState<CertificateErrors>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedCertificate | null>(null);

  const queryClient = useQueryClient();
  const saveCompany = useUpsertTenderCertificateMutation();
  const saveTraining = useCreateRecordMutation();
  const saveCheck = useRecordInventoryCheckMutation(form.assetId);
  const refreshRating = useRefreshRelyableMutation();

  const set: SetField = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  function requestClose() {
    if (busy) return;
    // A file uploaded but never saved belongs to nothing: remove it.
    if (file && !saved) {
      void deleteStoredFile({
        key: file.meta.Key || file.meta.key,
        bucket: file.meta.Bucket,
      }).catch(() => undefined);
    }
    onClose();
  }

  async function saveRecord(
    uploaded: UploadedFile
  ): Promise<Omit<SavedCertificate, "rating">> {
    const { meta, size } = uploaded;
    if (form.area === "training") {
      await saveTraining.mutateAsync({
        personId: form.personId,
        cid: form.competencyId,
        date: form.issued,
        result: "Pass",
        provider: form.issuer.trim() || undefined,
        ref: form.number.trim() || undefined,
        fileId: encodeTrainingFileId(meta),
      });
      return {
        label: "The training certificate",
        savedTo: "Training",
        href: "/documents/modules/training",
      };
    }
    if (form.area === "equipment") {
      await saveCheck.mutateAsync({
        checkName: form.checkName,
        date: form.issued,
        result: "Pass",
        by: form.issuer.trim(),
        ref: form.number.trim(),
        fileId: encodeInventoryFileId(meta),
      });
      return {
        label: `The ${form.checkName} certificate`,
        savedTo: "Inventory",
        href: "/documents/modules/inventory",
      };
    }
    const type = form.companyType as CompanyCertificateType;
    const def = COMPANY_CERTIFICATE_TYPES[type];
    const fileMeta = {
      Name: meta.Name,
      Bucket: meta.Bucket,
      Key: meta.Key || meta.key,
      key: meta.key || meta.Key,
      Size: size,
    };
    await saveCompany.mutateAsync({
      name: form.name.trim(),
      kind: def.kind,
      evidenceType: type === "other" ? undefined : type,
      standard: def.standard,
      coverType: def.coverType,
      coverAmount: def.kind === "insurance" ? Number(form.coverAmount) : null,
      currency: def.kind === "insurance" ? "GBP" : undefined,
      body: form.issuer.trim() || undefined,
      number: form.number.trim() || undefined,
      issued: form.issued,
      expires: form.expires,
      fileId: JSON.stringify(fileMeta),
      fileName: meta.Name,
      fileMeta,
    });
    return {
      label: form.name.trim(),
      savedTo: "Tender certificates",
      href: "/tender?view=evidence",
    };
  }

  async function handleSave() {
    const now = new Date();
    const today = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    const found = validateCertificate(form, Boolean(file), today);
    setErrors(found);
    if (!file || Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const record = await saveRecord(file);
      // The certificate is stored now; a failed recompute must not look like a failed upload.
      let rating: SavedCertificate["rating"];
      try {
        rating = (await refreshRating.mutateAsync()).rating;
      } catch {
        rating = undefined;
      }
      void queryClient.invalidateQueries({ queryKey: documentManagementKeys.all });
      setSaved({ ...record, rating });
    } catch (error) {
      notify.fromError(error, "Unable to save certificate");
    } finally {
      setBusy(false);
    }
  }

  function addAnother() {
    setForm((current) => ({ ...EMPTY_CERTIFICATE_FORM, area: current.area }));
    setFile(null);
    setErrors({});
    setSaved(null);
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : requestClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {saved ? (
          <CertificateSuccess saved={saved} onAddAnother={addAnother} onClose={onClose} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add certificate</DialogTitle>
              <DialogDescription>
                Choose what it relates to. It is saved to that area and counts
                towards your Relyable rating where it applies.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Certificate relates to">
                {areas.map((area) => {
                  const Icon = AREA_ICONS[area];
                  const selected = form.area === area;
                  return (
                    <button
                      key={area}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy}
                      onClick={() => {
                        if (selected) return;
                        // Keep only what every area shares.
                        setForm((current) => ({
                          ...EMPTY_CERTIFICATE_FORM,
                          area,
                          issued: current.issued,
                          number: current.number,
                        }));
                        setErrors({});
                      }}
                      className={cn(
                        "rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "border-primary bg-primary/[0.06]"
                          : "border-border-subtle hover:border-primary/40"
                      )}
                    >
                      <Icon className={cn("size-4", selected ? "text-primary" : "text-muted-foreground")} />
                      <span className="mt-2 block text-sm font-medium">
                        {CERTIFICATE_AREA_META[area].label}
                      </span>
                      <span className="ims-text-meta block">{CERTIFICATE_AREA_META[area].hint}</span>
                    </button>
                  );
                })}
              </div>

              {form.area === "company" ? <CompanyFields form={form} errors={errors} set={set} /> : null}
              {form.area === "training" ? <TrainingFields form={form} errors={errors} set={set} /> : null}
              {form.area === "equipment" ? <EquipmentFields form={form} errors={errors} set={set} /> : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  label={form.area === "company" ? "Issue date" : "Date completed"}
                  htmlFor="cert-issued"
                  required
                  error={errors.issued}
                >
                  <Input
                    id="cert-issued"
                    type="date"
                    value={form.issued}
                    onChange={(e) => set("issued", e.target.value)}
                  />
                </FormField>
                {form.area === "company" ? (
                  <FormField label="Expiry date" htmlFor="cert-expires" required error={errors.expires}>
                    <Input
                      id="cert-expires"
                      type="date"
                      value={form.expires}
                      onChange={(e) => set("expires", e.target.value)}
                    />
                  </FormField>
                ) : null}
                <FormField label="Certificate number" htmlFor="cert-number">
                  <Input
                    id="cert-number"
                    maxLength={200}
                    value={form.number}
                    onChange={(e) => set("number", e.target.value)}
                  />
                </FormField>
                {form.area !== "equipment" ? (
                  <FormField
                    label={form.area === "company" ? "Issued by" : "Training provider"}
                    htmlFor="cert-issuer"
                  >
                    <Input
                      id="cert-issuer"
                      maxLength={200}
                      value={form.issuer}
                      onChange={(e) => set("issuer", e.target.value)}
                    />
                  </FormField>
                ) : null}
              </div>

              <FormField label="Certificate file" required error={errors.file} description="PDF or image. One file.">
                <FileDropZone
                  path={CERTIFICATE_AREA_META[form.area].filePath}
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  multiple={false}
                  disabled={busy || Boolean(file)}
                  onUploaded={(meta, source) => {
                    setFile({ meta, size: source.size });
                    setErrors((current) => ({ ...current, file: undefined }));
                  }}
                  onRemoved={() => setFile(null)}
                />
              </FormField>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} onClick={() => void handleSave()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                Save certificate
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CompanyFields({ form, errors, set }: FieldsProps) {
  const type = form.companyType;
  const insurance = type !== "" && COMPANY_CERTIFICATE_TYPES[type].kind === "insurance";
  return (
    <>
      <FormField
        label="Certificate type"
        htmlFor="cert-type"
        required
        error={errors.companyType}
        description={type === "other" ? "Other certificates are stored but do not change the rating." : undefined}
      >
        <select
          id="cert-type"
          className="ims-select ims-field"
          value={type}
          onChange={(e) => {
            const next = e.target.value as CompanyCertificateType | "";
            const previousLabel = type ? COMPANY_CERTIFICATE_TYPES[type].label : "";
            if (!form.name.trim() || form.name === previousLabel) {
              set("name", next && next !== "other" ? COMPANY_CERTIFICATE_TYPES[next].label : "");
            }
            set("companyType", next);
          }}
        >
          <option value="">Choose a type</option>
          {Object.entries(COMPANY_CERTIFICATE_TYPES).map(([id, def]) => (
            <option key={id} value={id}>
              {def.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Certificate name" htmlFor="cert-name" required error={errors.name}>
        <Input
          id="cert-name"
          maxLength={300}
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
        />
      </FormField>
      {insurance ? (
        <FormField label="Cover amount (£)" htmlFor="cert-cover" required error={errors.coverAmount}>
          <Input
            id="cert-cover"
            type="number"
            min={1}
            placeholder="10000000"
            value={form.coverAmount}
            onChange={(e) => set("coverAmount", e.target.value)}
          />
        </FormField>
      ) : null}
    </>
  );
}

function TrainingFields({ form, errors, set }: FieldsProps) {
  const people = usePeopleQuery();
  const competencies = useCompetenciesQuery();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label="Person" htmlFor="cert-person" required error={errors.personId}>
        <select
          id="cert-person"
          className="ims-select ims-field"
          value={form.personId}
          onChange={(e) => set("personId", e.target.value)}
        >
          <option value="">{people.isLoading ? "Loading…" : "Choose a person"}</option>
          {(people.data ?? [])
            .filter((p) => p.status !== "Leaver")
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </FormField>
      <FormField label="Competency" htmlFor="cert-competency" required error={errors.competencyId}>
        <select
          id="cert-competency"
          className="ims-select ims-field"
          value={form.competencyId}
          onChange={(e) => set("competencyId", e.target.value)}
        >
          <option value="">{competencies.isLoading ? "Loading…" : "Choose a competency"}</option>
          {(competencies.data ?? [])
            .filter((c) => !c.archived)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </FormField>
    </div>
  );
}

function EquipmentFields({ form, errors, set }: FieldsProps) {
  const [search, setSearch] = useState("");
  const assets = useInventoryAssetsQuery({ page: 1, pageSize: 100, search: search.trim() || undefined });
  const categories = useInventoryCategoriesQuery();
  const competent = useInventorySettingsQuery().data?.competentPersons ?? [];
  const [picked, setPicked] = useState<{ id: string; label: string; category: string } | null>(null);

  const options = (assets.data?.items ?? []).map((a) => ({
    id: a.id,
    label: `${a.tag} · ${a.name}`,
    category: a.category,
  }));
  // Keep the chosen asset listed when a new search no longer matches it.
  if (picked && !options.some((o) => o.id === picked.id)) options.unshift(picked);

  const checks = (categories.data ?? [])
    .find((c) => c.name === picked?.category)
    ?.checks.filter((c) => c.intervalMonths > 0) ?? [];
  const gated =
    competent.length > 0 && Boolean(checks.find((c) => c.name === form.checkName)?.requiresCompetence);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label="Find equipment" htmlFor="cert-asset-search">
        <Input
          id="cert-asset-search"
          placeholder="Tag or name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </FormField>
      <FormField label="Equipment" htmlFor="cert-asset" required error={errors.assetId}>
        <select
          id="cert-asset"
          className="ims-select ims-field"
          value={form.assetId}
          onChange={(e) => {
            setPicked(options.find((o) => o.id === e.target.value) ?? null);
            set("assetId", e.target.value);
            set("checkName", "");
            set("issuer", "");
          }}
        >
          <option value="">{assets.isLoading ? "Loading…" : "Choose equipment"}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField
        label="Passed check"
        htmlFor="cert-check"
        required
        error={errors.checkName}
        description={
          picked && categories.data && checks.length === 0
            ? "This equipment has no scheduled checks."
            : "Record failed checks in Inventory."
        }
      >
        <select
          id="cert-check"
          className="ims-select ims-field"
          value={form.checkName}
          disabled={!picked}
          onChange={(e) => {
            set("checkName", e.target.value);
            set("issuer", "");
          }}
        >
          <option value="">Choose the check</option>
          {checks.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Carried out by" htmlFor="cert-by" required error={errors.issuer}>
        {gated ? (
          <select
            id="cert-by"
            className="ims-select ims-field"
            value={form.issuer}
            onChange={(e) => set("issuer", e.target.value)}
          >
            <option value="">Choose a competent person</option>
            {competent.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id="cert-by"
            maxLength={200}
            placeholder="Competent person or lab"
            value={form.issuer}
            onChange={(e) => set("issuer", e.target.value)}
          />
        )}
      </FormField>
    </div>
  );
}
