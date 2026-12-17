import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Pencil, Plus, Scale, Trash2 } from "lucide-react";
import {
  ALICE_DRAFT_RING,
  AliceDraftNotice,
  useAliceDraftPrefill,
  useAliceDraftStore,
  useLegalDraft,
} from "@/modules/ai";
import { EmptyState } from "@/shared/components/empty-state";
import { FormField } from "@/shared/components/form-field";
import { PageLoader } from "@/shared/components/ims-loader";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { PageHeader } from "@/shared/layout";
import { formatDate } from "@/shared/lib/format-date";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { ModuleComplianceStrip } from "@/modules/live-compliance";
import { useLegalRegisterMutations, useLegalRegisterQuery } from "../hooks/use-legal-register";
import type { LegalDuty, LegalRegister, UpdateLegalDutyInput } from "../types";
import { useCelebrate } from "@/shared/celebrate";

/** Months the interval select always offers. */
const INTERVALS = [3, 6, 12, 24];
/** One-shot URL flags (ALICE's draft links); the duty stays for the highlight. */
const ONE_SHOT = ["create", "edit", "evidence", "interval"];

const dutyHref = (id: string) => `/compliance/legal-register?duty=${encodeURIComponent(id)}`;
const dutiesText = (n: number) => `${n} ${n === 1 ? "duty" : "duties"}`;

/**
 * Legal register at `/compliance/legal-register` (ISO 14001 / 45001):
 * the legal duties that apply (6.1.3) and evidence each is met (9.1.2).
 *
 * ALICE's drafts open here: `?create=1` (add a duty), `?duty=<id>&edit=1`
 * (edit a duty), `?duty=<id>&evidence=1` (link evidence) and `?interval=1`
 * (review interval). Each fills the page's own form; the user saves it.
 */
export function LegalRegisterPage() {
  const query = useLegalRegisterQuery();
  const mutations = useLegalRegisterMutations();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusDutyId = searchParams.get("duty");
  const createDraft = useLegalDraft(["create_legal_duty"]);
  const editDraft = useLegalDraft(["update_legal_duty"]);
  const evidenceDraft = useLegalDraft(["legal_evidence"]);
  const intervalDraft = useLegalDraft(["legal_review_interval"]);
  const [adding, setAdding] = useState(() => searchParams.get("create") === "1" || Boolean(createDraft));
  const [editingId, setEditingId] = useState<string | null>(() =>
    searchParams.get("edit") === "1" ? focusDutyId : (editDraft?.draft.record?.id ?? null)
  );

  // Drop the one-shot flags once read, so a refresh does not reopen the form.
  useEffect(() => {
    if (!ONE_SHOT.some((k) => searchParams.has(k))) return;
    const next = new URLSearchParams(searchParams);
    ONE_SHOT.forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // A draft opened while the page is already showing.
  useEffect(() => {
    if (createDraft) {
      setEditingId(null);
      setAdding(true);
    }
  }, [createDraft?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (editDraft?.draft.record) {
      setAdding(false);
      setEditingId(editDraft.draft.record.id);
    }
  }, [editDraft?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const register = query.data;
  const without = register ? register.duties.filter((d) => !d.evidence.length).length : 0;
  const editing = register && editingId ? (register.duties.find((d) => d.id === editingId) ?? null) : null;

  return (
    <div className="mx-auto max-w-8xl space-y-5">
      <PageHeader
        title="Legal register"
        description="The legal duties that apply to you and the evidence that each one is met. Review the register at planned intervals."
        actions={
          <Button
            type="button"
            onClick={() => {
              setEditingId(null);
              setAdding((v) => !v);
            }}
          >
            <Plus />
            Add duty
          </Button>
        }
      />
      <ModuleComplianceStrip module="compliance" />

      {query.isLoading ? <PageLoader label="Loading legal register…" /> : null}
      {query.isError ? (
        <p className="ims-alert ims-alert-error" role="alert">
          Unable to load the legal register.
        </p>
      ) : null}

      {adding ? (
        <DutyForm
          mode="create"
          duty={null}
          draft={createDraft}
          withoutEvidence={without}
          onDone={() => setAdding(false)}
        />
      ) : null}
      {editing ? (
        <DutyForm
          key={editing.id}
          mode="edit"
          duty={editing}
          draft={editDraft?.draft.record?.id === editing.id ? editDraft : null}
          withoutEvidence={without}
          onDone={() => setEditingId(null)}
        />
      ) : null}

      {register ? (
        <>
          {intervalDraft ? <AliceDraftNotice draft={intervalDraft.draft} /> : null}
          <ReviewPanel register={register} />
          {evidenceDraft && register.duties.some((d) => d.id === evidenceDraft.draft.record?.id) ? (
            <AliceDraftNotice draft={evidenceDraft.draft} />
          ) : null}
          {register.duties.length ? (
            <DutiesTable
              duties={register.duties}
              focusDutyId={focusDutyId}
              withoutEvidence={without}
              onEdit={(id) => {
                setAdding(false);
                setEditingId(id);
              }}
            />
          ) : (
            <EmptyState
              icon={<Scale />}
              title="No legal duties recorded yet"
              description="Start from the common UK duties for workplaces and remove any that do not apply, or add your own."
              action={
                <Button
                  type="button"
                  size="sm"
                  disabled={mutations.addCommon.isPending}
                  onClick={() =>
                    mutations.addCommon.mutate(undefined, {
                      onSuccess: (r) => notify.success(`${r.added} duties added`),
                      onError: (e) => notify.fromError(e, "Unable to add duties"),
                    })
                  }
                >
                  Add common UK duties
                </Button>
              }
            />
          )}
        </>
      ) : null}
    </div>
  );
}

function ReviewPanel({ register }: { register: LegalRegister }) {
  const { markReviewed, updateSettings } = useLegalRegisterMutations();
  const c = useCelebrate();
  const action = useSheetAction();
  const draft = useLegalDraft(["legal_review_interval"]);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const { lastReviewedOn, reviewIntervalMonths } = register.settings;
  /** ALICE's interval, shown until the user saves or clears it (never saved on its own). */
  const [pending, setPending] = useState<number | null>(null);
  const anchor = useAliceDraftPrefill<HTMLElement>(draft, (f) => {
    if (typeof f.reviewIntervalMonths === "number") setPending(f.reviewIntervalMonths);
  });
  useEffect(() => {
    if (!draft) setPending(null);
  }, [draft]);

  const overdue =
    register.nextReviewDue !== null &&
    register.nextReviewDue.slice(0, 10) < new Date().toISOString().slice(0, 10);
  const missing = register.duties.filter((d) => !d.evidence.length).length;
  const shown = pending ?? reviewIntervalMonths;
  // A stored or drafted interval outside the usual list is still shown as itself.
  const drafted = typeof draft?.draft.fields.reviewIntervalMonths === "number" ? draft.draft.fields.reviewIntervalMonths : null;
  const options = [...new Set([...INTERVALS, reviewIntervalMonths, shown, ...(drafted ? [drafted] : [])])].sort((a, b) => a - b);
  const unsaved = pending !== null && pending !== reviewIntervalMonths;

  async function saveInterval(months: number) {
    const result = await action.run("legal.interval", {
      save: () => updateSettings.mutateAsync(months),
      record: { months: String(months) },
      errorMessage: "Unable to save",
      stay: true,
    });
    if (result.status === "saved") {
      if (draft) markDraftSaved(draft.key, { reference: `Every ${months} months`, href: "/compliance/legal-register" });
      setPending(null);
    }
  }

  return (
    <section
      ref={anchor}
      aria-label="Register review"
      data-celebrate-id="legal-register-review"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-card px-4 py-3"
    >
      <div className="space-y-0.5 text-[0.8125rem]">
        <p className="font-medium text-foreground">
          {lastReviewedOn ? `Last reviewed ${formatDate(lastReviewedOn)}` : "Never reviewed"}
          {register.nextReviewDue ? (
            <span className={cn("ml-2", overdue ? "text-destructive" : "text-muted-foreground")}>
              · next review {overdue ? "overdue since" : "due"} {formatDate(register.nextReviewDue)}
            </span>
          ) : null}
        </p>
        <p className="text-muted-foreground">
          {register.duties.length} duties · {missing} without evidence
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Review every
          <select
            className={cn("ims-select h-8 w-auto", unsaved && "border-primary/50")}
            value={shown}
            disabled={updateSettings.isPending}
            onChange={(e) => {
              const months = Number(e.target.value);
              // With a draft open, nothing is saved until Save interval.
              if (draft) setPending(months);
              else void saveInterval(months);
            }}
          >
            {options.map((m) => (
              <option key={m} value={m}>
                {m} months
              </option>
            ))}
          </select>
        </label>
        {draft ? (
          <Button
            type="button"
            size="sm"
            className={cn(unsaved && ALICE_DRAFT_RING)}
            disabled={!unsaved || updateSettings.isPending}
            onClick={() => void saveInterval(shown)}
          >
            Save interval
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={markReviewed.isPending || !register.duties.length}
          onClick={() =>
            markReviewed.mutate(undefined, {
              onSuccess: () =>
                void c.mediumAt("legal-register-review", {
                  stamp: "Reviewed",
                  points: true,
                  toast: "Legal register marked reviewed",
                }),
              onError: (e) => notify.fromError(e, "Unable to mark reviewed"),
            })
          }
        >
          Mark register reviewed
        </Button>
      </div>
    </section>
  );
}

function DutiesTable({
  duties,
  focusDutyId,
  withoutEvidence,
  onEdit,
}: {
  duties: LegalDuty[];
  focusDutyId: string | null;
  withoutEvidence: number;
  onEdit: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
      <table className="w-full min-w-[720px] text-[0.8125rem]">
        <thead>
          <tr className="border-b border-border-subtle text-left text-[0.6875rem] uppercase tracking-[0.08em] text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-medium">Duty</th>
            <th scope="col" className="px-3 py-2 font-medium">Legislation</th>
            <th scope="col" className="px-3 py-2 font-medium">Evidence</th>
            <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {duties.map((duty) => (
            <DutyRow
              key={duty.id}
              duty={duty}
              focused={duty.id === focusDutyId}
              withoutEvidence={withoutEvidence}
              onEdit={() => onEdit(duty.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DutyRow({
  duty,
  focused,
  withoutEvidence,
  onEdit,
}: {
  duty: LegalDuty;
  focused: boolean;
  withoutEvidence: number;
  onEdit: () => void;
}) {
  const { addEvidence, removeEvidence, removeDuty } = useLegalRegisterMutations();
  const action = useSheetAction();
  const draft = useLegalDraft(["legal_evidence"], duty.id);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const [adding, setAdding] = useState((focused && !duty.evidence.length) || Boolean(draft));
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const busy = addEvidence.isPending || removeEvidence.isPending || removeDuty.isPending;
  const anchor = useAliceDraftPrefill<HTMLTableRowElement>(draft, (f) => {
    setAdding(true);
    setLabel(typeof f.label === "string" ? f.label : "");
    setUrl(typeof f.url === "string" ? f.url : "");
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!label.trim()) return;
    const first = !duty.evidence.length;
    const result = await action.run("legal.evidence.link", {
      save: () => addEvidence.mutateAsync({ id: duty.id, label: label.trim(), url: url.trim() || undefined }),
      record: {
        name: duty.name,
        label: label.trim(),
        first,
        missing: dutiesText(first ? withoutEvidence - 1 : withoutEvidence),
      },
      subtitle: duty.name,
      errorMessage: "Unable to link evidence",
      stay: true,
    });
    if (result.status === "saved") {
      if (draft) markDraftSaved(draft.key, { reference: duty.name, href: dutyHref(duty.id) });
      setLabel("");
      setUrl("");
      setAdding(false);
    }
  }

  return (
    <tr
      ref={anchor}
      className={cn(
        "border-b border-border-subtle/60 align-top last:border-0",
        (focused || draft) && "bg-primary/[0.04]"
      )}
    >
      <td className="px-3 py-2.5">
        <p className="font-medium text-foreground">{duty.name}</p>
        {duty.appliesTo ? <p className="text-xs text-muted-foreground">{duty.appliesTo}</p> : null}
      </td>
      <td className="px-3 py-2.5 text-muted-foreground">
        {duty.legislation}
        {duty.reference ? ` · ${duty.reference}` : ""}
      </td>
      <td className="px-3 py-2.5">
        {duty.evidence.length ? (
          <ul className="space-y-1">
            {duty.evidence.map((e) => (
              <li key={e.id} className="flex items-center gap-1.5">
                <StatusBadge tone="success">Linked</StatusBadge>
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
                    {e.label}
                  </a>
                ) : (
                  <span>{e.label}</span>
                )}
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-destructive"
                  aria-label={`Remove evidence ${e.label}`}
                  disabled={busy}
                  onClick={() => removeEvidence.mutate({ id: duty.id, evidenceId: e.id })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <StatusBadge tone="info">Missing</StatusBadge>
        )}
        {adding ? (
          <form className="mt-2 flex flex-wrap gap-2" onSubmit={submit}>
            <input
              className="ims-field h-8 min-w-[12rem] flex-1"
              aria-label={`Evidence for ${duty.name}`}
              placeholder="e.g. Waste transfer notes 2026"
              value={label}
              autoFocus={focused || Boolean(draft)}
              onChange={(e) => setLabel(e.target.value)}
            />
            <input
              className="ims-field h-8 min-w-[10rem] flex-1"
              type="url"
              aria-label={`Link for ${duty.name}`}
              placeholder="Link (optional)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <Button type="submit" size="sm" className={cn(draft && ALICE_DRAFT_RING)} disabled={busy || !label.trim()}>
              Link
            </Button>
          </form>
        ) : null}
      </td>
      <td className="px-3 py-2.5 text-right">
        <div className="flex justify-end gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => setAdding((v) => !v)}>
            Link evidence
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Edit duty ${duty.name}`} onClick={onEdit}>
            <Pencil />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove duty ${duty.name}`}
            disabled={busy}
            onClick={() =>
              removeDuty.mutate(duty.id, {
                onError: (e) => notify.fromError(e, "Unable to remove duty"),
              })
            }
          >
            <Trash2 />
          </Button>
        </div>
      </td>
    </tr>
  );
}

type DutyFormProps = {
  mode: "create" | "edit";
  duty: LegalDuty | null;
  draft: ReturnType<typeof useLegalDraft>;
  withoutEvidence: number;
  onDone: () => void;
};

/** Add a duty, or edit one (name, legislation, reference, applies to). */
function DutyForm({ mode, duty, draft, withoutEvidence, onDone }: DutyFormProps) {
  const { createDuty, updateDuty } = useLegalRegisterMutations();
  const action = useSheetAction();
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const [name, setName] = useState(duty?.name ?? "");
  const [legislation, setLegislation] = useState(duty?.legislation ?? "");
  const [reference, setReference] = useState(duty?.reference ?? "");
  const [appliesTo, setAppliesTo] = useState(duty?.appliesTo ?? "");
  const anchor = useAliceDraftPrefill<HTMLFormElement>(draft, (f) => {
    // null means "clear" (edit drafts); absent keeps the current value.
    const set = (v: unknown, fn: (s: string) => void) => {
      if (typeof v === "string") fn(v);
      else if (v === null) fn("");
    };
    set(f.name, setName);
    set(f.legislation, setLegislation);
    set(f.reference, setReference);
    set(f.appliesTo, setAppliesTo);
  });
  const pending = createDuty.isPending || updateDuty.isPending;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !legislation.trim()) return;
    if (mode === "create") {
      const result = await action.run("legal.duty.create", {
        save: () =>
          createDuty.mutateAsync({
            name: name.trim(),
            legislation: legislation.trim(),
            reference: reference.trim() || undefined,
            appliesTo: appliesTo.trim() || undefined,
          }),
        record: { name: name.trim(), legislation: legislation.trim(), missing: dutiesText(withoutEvidence + 1) },
        subtitle: name.trim(),
        errorMessage: "Unable to add duty",
        stay: true,
      });
      if (result.status === "saved") {
        if (draft) markDraftSaved(draft.key, { reference: result.saved.name, href: dutyHref(result.saved.id) });
        onDone();
      }
      return;
    }
    if (!duty) return;
    const body: UpdateLegalDutyInput = {};
    if (name.trim() !== duty.name) body.name = name.trim();
    if (legislation.trim() !== duty.legislation) body.legislation = legislation.trim();
    if (reference.trim() !== (duty.reference ?? "")) body.reference = reference.trim() || null;
    if (appliesTo.trim() !== (duty.appliesTo ?? "")) body.appliesTo = appliesTo.trim() || null;
    if (!Object.keys(body).length) {
      onDone();
      return;
    }
    const result = await action.run("legal.duty.update", {
      save: () => updateDuty.mutateAsync({ id: duty.id, body }),
      record: { name: name.trim() },
      errorMessage: "Unable to save duty",
      stay: true,
    });
    if (result.status === "saved") {
      if (draft) markDraftSaved(draft.key, { reference: result.saved.name, href: dutyHref(duty.id) });
      onDone();
    }
  }

  const saveLabel = mode === "create" ? "Save duty" : "Save changes";
  return (
    <form
      ref={anchor}
      onSubmit={submit}
      aria-label={mode === "create" ? "Add legal duty" : `Edit legal duty ${duty?.name ?? ""}`}
      className="rounded-xl border border-border-subtle bg-card p-4"
    >
      {draft ? <AliceDraftNotice draft={draft.draft} currentUpdatedAt={duty?.updatedAt ?? null} /> : null}
      {mode === "edit" ? <p className="mb-3 text-sm font-semibold text-foreground">Edit duty</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <FormField label="Duty" required>
          <input className="ims-field" value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Legislation" required>
          <input className="ims-field" value={legislation} onChange={(e) => setLegislation(e.target.value)} />
        </FormField>
        <FormField label="Regulation / article">
          <input className="ims-field" value={reference} onChange={(e) => setReference(e.target.value)} />
        </FormField>
        <FormField label="Applies to">
          <input className="ims-field" value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)} />
        </FormField>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          className={cn(draft && ALICE_DRAFT_RING)}
          disabled={pending || !name.trim() || !legislation.trim()}
        >
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}
