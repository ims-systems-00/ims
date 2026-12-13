import { useMemo, useState } from "react";
import { FileDropZone, type FileMetaInfo } from "@/modules/files";
import {
  useAddAslDocumentMutation,
  useAddAslEvaluationMutation,
  useAslSettingsQuery,
  useAslSupplierQuery,
  useNotifyAslMutation,
  useUpdateAslDocumentMutation,
} from "@/modules/supplier/hooks/use-asl-supplier";
import { DEFAULT_ASL_CRITERIA, type AslFileMeta } from "@/modules/supplier/types";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { notify } from "@/shared/lib/toast";
import { DateField, FixFooter, FixSteps, HandoffLink, Prefilled, Suggestion, type FixerProps } from "./kit";
import { day, param, todayValue } from "./params";

/** Ask the supplier for a missing document by email, from the ASL chase. */
export function SupplierRequestFixer({ issue, onDone, onHandoff }: FixerProps) {
  const supplierId = param(issue, "supplierId");
  const supplier = useAslSupplierQuery(supplierId);
  const send = useNotifyAslMutation();
  const name = supplier.data?.name ?? param(issue, "supplierName");
  const docType = param(issue, "docType");
  const email = supplier.data?.email?.trim() ?? "";

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Supplier", name],
          ["Missing", docType],
          ["Send to", supplier.isLoading ? "…" : email || "No email on record"],
        ]}
      />
      <Suggestion>
        They get a secure link to upload it straight into your approved supplier list. If they do not reply, iMS
        follows up on your chase schedule.
      </Suggestion>
      {!supplier.isLoading && !email ? (
        <p className="text-xs text-destructive">Add a contact email for {name} first, or upload the document yourself.</p>
      ) : null}
      <FixFooter
        busy={send.isPending}
        disabled={!email}
        label="Send the request"
        onSubmit={() =>
          send.mutate([supplierId], {
            onSuccess: (results) => {
              const mine = results.find((r) => r.supplierId === supplierId);
              if (mine && !mine.sent) {
                notify.error(mine.error ?? `The request to ${name} could not be sent.`);
                return;
              }
              onDone(`${docType || "Document"} requested from ${name} (${mine?.email ?? email}).`);
            },
            onError: (error) => notify.fromError(error, "Unable to send the request"),
          })
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the supplier" />}
      />
    </div>
  );
}

/** Upload a supplier's renewed document (insurance, certificate…). */
export function SupplierUploadFixer({ issue, onDone, onHandoff }: FixerProps) {
  const supplierId = param(issue, "supplierId");
  const docId = param(issue, "docId");
  const docType = param(issue, "docType");
  const supplier = useAslSupplierQuery(supplierId);
  const add = useAddAslDocumentMutation(supplierId);
  const update = useUpdateAslDocumentMutation(supplierId);
  const doc = supplier.data?.docs.find((d) => d.id === docId);
  const today = todayValue();
  const [exp, setExp] = useState("");
  const [ref, setRef] = useState<string | null>(null);
  const [file, setFile] = useState<FileMetaInfo | null>(null);
  const name = supplier.data?.name ?? param(issue, "supplierName");
  const busy = add.isPending || update.isPending;
  const refValue = ref ?? doc?.ref ?? "";

  function submit() {
    const storageInfo: AslFileMeta | null = file
      ? { Name: file.Name, Key: file.Key, key: file.key, Bucket: file.Bucket }
      : (doc?.file ?? null);
    const body = { type: doc?.type ?? docType, exp, ref: refValue.trim(), req: doc?.req ?? true, storageInfo };
    const handlers = {
      onSuccess: () => onDone(`${body.type} for ${name} recorded, valid until ${day(exp)}.`),
      onError: (error: unknown) => notify.fromError(error, "Unable to save the document"),
    };
    if (doc) update.mutate({ docId: doc.id, body }, handlers);
    else add.mutate(body, handlers);
  }

  return (
    <div className="space-y-4">
      <FixSteps steps={["New expiry", "Document"]} current={file ? 1 : 0} />
      <Prefilled
        rows={[
          ["Supplier", name],
          ["Document", doc?.type ?? docType],
          ["Current expiry", doc?.exp ? day(doc.exp) : null],
        ]}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <DateField id="acx-sup-exp" label="New expiry" value={exp} min={today} onChange={setExp} />
        <div className="space-y-1.5">
          <label htmlFor="acx-sup-ref" className="ims-text-label block">
            Policy or certificate number
          </label>
          <Input id="acx-sup-ref" value={refValue} onChange={(e) => setRef(e.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="ims-text-label">The document (recommended)</p>
        <FileDropZone
          path="supplier"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple={false}
          disabled={busy || Boolean(file)}
          onUploaded={(meta) => setFile(meta)}
          onRemoved={() => setFile(null)}
        />
        <p className="text-[0.6875rem] text-muted-foreground">An auditor samples suppliers and asks to see the copy on file.</p>
      </div>
      <FixFooter
        busy={busy}
        disabled={!exp || exp <= today || supplier.isLoading}
        label="Save document"
        onSubmit={submit}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the supplier" />}
      />
    </div>
  );
}

const SCORE_MEANING: Record<number, string> = {
  1: "Poor",
  2: "Below expectations",
  3: "Meets requirements",
  4: "Good",
  5: "Excellent",
};

/** Score a supplier against your evaluation criteria (ISO 8.4.1). */
export function SupplierEvaluateFixer({ issue, onDone, onHandoff }: FixerProps) {
  const supplierId = param(issue, "supplierId");
  const settings = useAslSettingsQuery();
  const save = useAddAslEvaluationMutation(supplierId);
  const criteria = settings.data?.criteria?.length ? settings.data.criteria : DEFAULT_ASL_CRITERIA;
  const [scores, setScores] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const name = param(issue, "supplierName");
  const value = (k: string) => scores[k] ?? 3;

  const overall = useMemo(() => {
    const weight = criteria.reduce((sum, c) => sum + c.w, 0);
    return weight ? criteria.reduce((sum, c) => sum + (scores[c.k] ?? 3) * c.w, 0) / weight : 0;
  }, [criteria, scores]);

  return (
    <div className="space-y-4">
      <Prefilled rows={[["Supplier", name]]} />
      <ul className="space-y-2.5" aria-label="Scores">
        {criteria.map((c) => (
          <li key={c.k} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-foreground">
              {c.n} <span className="text-xs text-muted-foreground">({c.w}%)</span>
            </span>
            <div role="radiogroup" aria-label={`${c.n} score`} className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={value(c.k) === n}
                  title={SCORE_MEANING[n]}
                  onClick={() => setScores((prev) => ({ ...prev, [c.k]: n }))}
                  className={cn(
                    "size-8 rounded-md border text-sm font-medium tabular-nums transition-colors",
                    value(c.k) === n
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border-subtle hover:bg-muted/50"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between rounded-lg border border-border-subtle px-3 py-2 text-sm">
        <span className="text-muted-foreground">Overall</span>
        <span className={cn("font-semibold tabular-nums", overall < 3 && "text-destructive")}>
          {overall.toFixed(1)} / 5
        </span>
      </div>
      {overall < 3 ? (
        <Suggestion>Below 3 keeps them flagged. Note what you will do about it (improvement plan, or find an alternative).</Suggestion>
      ) : null}
      <div className="space-y-1.5">
        <label htmlFor="acx-sup-note" className="ims-text-label block">
          Notes
        </label>
        <Textarea
          id="acx-sup-note"
          rows={2}
          value={note}
          placeholder="Deliveries, quality issues, complaints since the last evaluation"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <FixFooter
        busy={save.isPending}
        disabled={settings.isLoading}
        label="Save evaluation"
        onSubmit={() =>
          save.mutate(
            { scores: Object.fromEntries(criteria.map((c) => [c.k, value(c.k)])), note: note.trim() || undefined },
            {
              onSuccess: () => onDone(`${name} evaluated: ${overall.toFixed(1)} / 5.`),
              onError: (error) => notify.fromError(error, "Unable to save the evaluation"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the supplier" />}
      />
    </div>
  );
}
