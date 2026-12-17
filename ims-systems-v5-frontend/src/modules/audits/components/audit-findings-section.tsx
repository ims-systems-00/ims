import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle2, ChevronRight, Plus, RotateCcw, Trash2 } from "lucide-react";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { askConfirm } from "@/shared/components/confirm-store";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import {
  useEmbeddedRiskMutations,
  useIdentificationMutations,
  useOfiMutations,
} from "../hooks/use-audits";
import {
  embeddedRiskFormSchema,
  identificationFormSchema,
  ofiFormSchema,
} from "../schemas";
import {
  AUDIT_SOURCE_MODULE,
  type Audit,
  type AuditIdentification,
  type CreateIdentificationInput,
} from "../types";
import { formatDate } from "@/shared/lib/format-date";
import { StatusBadge } from "@/shared/components/status-badge";
import { IncidentSheet } from "@/modules/incidents";
import { useIncidentsQuery } from "@/modules/incidents/hooks/use-incidents";
import { IncidentStatusBadge } from "@/modules/incidents/components/incident-badges";
import { RiskSheet } from "@/modules/risks";
import { useRisksQuery } from "@/modules/risks/hooks/use-risks";
import { RiskStatusBadge } from "@/modules/risks/components/risk-badges";
import { OfiSheet } from "@/modules/ofi";
import { useOfisQuery } from "@/modules/ofi/hooks/use-ofi";
import { OfiStatusBadge } from "@/modules/ofi/components/ofi-badges";
import {
  AliceDraftNotice,
  useAliceDraftStore,
  useAuditFindingDraft,
} from "@/modules/ai";
import type { AliceRegisterDraft } from "@/modules/ai/types-chat";

/** An ALICE draft for one block (the user still checks and saves). */
type FindingDraft = { key: string; draft: AliceRegisterDraft } | null;

type FieldErrors = Record<string, string>;

type AuditFindingsSectionProps = {
  audit: Audit;
  editable: boolean;
};

export function AuditFindingsSection({
  audit,
  editable,
}: AuditFindingsSectionProps) {
  const identificationMutations = useIdentificationMutations(audit.id);
  const riskMutations = useEmbeddedRiskMutations(audit.id);
  const ofiMutations = useOfiMutations(audit.id);
  const action = useSheetAction();
  const linked = useLinkedRecords(audit);
  const [openRecord, setOpenRecord] = useState<OpenRecord | null>(null);
  const [recordEditing, setRecordEditing] = useState(false);

  // ALICE drafts for this audit: a finding to add, or an NC to close / reopen.
  const aliceDraft = useAuditFindingDraft(audit.id);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const addDraft = (kind: "nc" | "risk" | "ofi"): FindingDraft =>
    aliceDraft?.draft.kind === "add_finding" && aliceDraft.draft.fields.findingKind === kind ? aliceDraft : null;
  const statusDraft = aliceDraft?.draft.kind === "set_finding_status" ? aliceDraft : null;
  const auditHref = `/audits/${audit.type.toLowerCase()}?audit=${audit.id}`;
  function draftSaved(draft: FindingDraft) {
    if (draft) markDraftSaved(draft.key, { reference: audit.reference, href: auditHref });
  }

  async function closeFinding(id: string, closureNote: string): Promise<boolean> {
    const result = await action.run("audit.finding.close", {
      save: () => identificationMutations.close.mutateAsync({ identificationId: id, closureNote }),
      record: { ref: audit.reference, completed: audit.completed.status },
      subtitle: audit.identifications.find((i) => i.id === id)?.nonConformity ?? audit.title,
      errorMessage: "Unable to close the finding",
      stay: true,
    });
    if (result.status !== "saved") return false;
    if (statusDraft?.draft.fields.identificationId === id) draftSaved(statusDraft);
    return true;
  }

  async function reopenFinding(id: string): Promise<void> {
    const item = audit.identifications.find((i) => i.id === id);
    const result = await action.run("audit.finding.reopen", {
      save: () => identificationMutations.reopen.mutateAsync(id),
      record: { ref: audit.reference, due: Boolean(item?.dueDate) },
      subtitle: item?.nonConformity ?? audit.title,
      errorMessage: "Unable to reopen the finding",
      stay: true,
    });
    if (result.status === "saved" && statusDraft?.draft.fields.identificationId === id) draftSaved(statusDraft);
  }

  function openLinked(record: OpenRecord) {
    setRecordEditing(false);
    setOpenRecord(record);
  }

  function closeLinked(open: boolean) {
    if (open) return;
    setOpenRecord(null);
    setRecordEditing(false);
  }

  const recordMode = recordEditing ? "edit" : "view";

  /**
   * Records a finding. The sheet stays open (the audit is still in progress);
   * the first finding of each kind explains what happens to it on completion.
   */
  async function record(
    type: "audit.finding.nc" | "audit.finding.risk" | "audit.finding.ofi",
    save: () => Promise<unknown>,
    extra: Record<string, unknown> = {}
  ): Promise<boolean> {
    const result = await action.run(type, {
      save,
      record: { ref: audit.reference, ...extra },
      subtitle: audit.title,
      errorMessage: "Unable to add finding",
    });
    return result.status === "saved";
  }

  async function removeFinding(
    kind: string,
    title: string | undefined,
    remove: () => Promise<unknown>,
    becomes: string
  ): Promise<void> {
    const ok = await askConfirm({
      title: `Remove this ${kind}?`,
      description: `${title ? `"${title}" ` : "It "}is taken off the audit and won't become ${becomes} when the audit is completed.`,
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!ok) return;
    await remove();
    notify.success(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} removed`);
  }

  return (
    <div className="space-y-6">
      <IdentificationsBlock
        audit={audit}
        editable={editable}
        pending={
          identificationMutations.add.isPending ||
          identificationMutations.remove.isPending ||
          identificationMutations.close.isPending ||
          identificationMutations.reopen.isPending
        }
        draft={addDraft("nc")}
        statusDraft={statusDraft}
        onAdd={async (values) => {
          const ok = await record("audit.finding.nc", () => identificationMutations.add.mutateAsync(values), {
            clause: values.clause,
          });
          if (ok) draftSaved(addDraft("nc"));
          return ok;
        }}
        onClose={closeFinding}
        onReopen={reopenFinding}
        onRemove={(id) =>
          removeFinding(
            "non-conformity",
            audit.identifications.find((i) => i.id === id)?.nonConformity,
            () => identificationMutations.remove.mutateAsync(id),
            "an incident"
          )
        }
        linked={linked.incidents}
        onOpenLinked={(id) => openLinked({ kind: "incident", id })}
      />
      <RisksBlock
        audit={audit}
        editable={editable}
        pending={
          riskMutations.add.isPending || riskMutations.remove.isPending
        }
        draft={addDraft("risk")}
        onAdd={async (values) => {
          const ok = await record("audit.finding.risk", () => riskMutations.add.mutateAsync(values));
          if (ok) draftSaved(addDraft("risk"));
          return ok;
        }}
        onRemove={(id) =>
          removeFinding(
            "risk",
            audit.risks.find((r) => r.id === id)?.title,
            () => riskMutations.remove.mutateAsync(id),
            "a risk on the register"
          )
        }
        linked={linked.risks}
        onOpenLinked={(id) => openLinked({ kind: "risk", id })}
      />
      <OfisBlock
        audit={audit}
        editable={editable}
        pending={ofiMutations.add.isPending || ofiMutations.remove.isPending}
        draft={addDraft("ofi")}
        onAdd={async (values) => {
          const ok = await record("audit.finding.ofi", () => ofiMutations.add.mutateAsync(values));
          if (ok) draftSaved(addDraft("ofi"));
          return ok;
        }}
        onRemove={(id) =>
          removeFinding(
            "improvement opportunity",
            audit.ofis.find((o) => o.id === id)?.title,
            () => ofiMutations.remove.mutateAsync(id),
            "an improvement"
          )
        }
        linked={linked.ofis}
        onOpenLinked={(id) => openLinked({ kind: "ofi", id })}
      />

      <IncidentSheet
        open={openRecord?.kind === "incident"}
        mode={recordMode}
        incidentId={openRecord?.kind === "incident" ? openRecord.id : null}
        onOpenChange={closeLinked}
        onModeChange={(mode) => setRecordEditing(mode === "edit")}
        onDeleted={() => closeLinked(false)}
      />
      <RiskSheet
        open={openRecord?.kind === "risk"}
        mode={recordMode}
        riskId={openRecord?.kind === "risk" ? openRecord.id : null}
        onOpenChange={closeLinked}
        onModeChange={(mode) => setRecordEditing(mode === "edit")}
        onDeleted={() => closeLinked(false)}
      />
      <OfiSheet
        open={openRecord?.kind === "ofi"}
        mode={recordMode}
        ofiId={openRecord?.kind === "ofi" ? openRecord.id : null}
        onOpenChange={closeLinked}
        onModeChange={(mode) => setRecordEditing(mode === "edit")}
        onDeleted={() => closeLinked(false)}
      />
    </div>
  );
}

type OpenRecord = { kind: "incident" | "risk" | "ofi"; id: string };

/** A record in its own module that an audit finding was promoted into. */
type LinkedRecord = { id: string; reference: string; status: ReactNode };

/** Finding id → linked record; `undefined` while loading or before completion. */
type LinkedMap = Map<string, LinkedRecord> | undefined;

const normalise = (value: string) => value.trim().toLowerCase();

/**
 * Pairs each finding with the record completion created from it. Promotion
 * stores only the audit as the record's source, so findings are matched to
 * the audit's sourced records by title (in order, for duplicate titles).
 */
function matchByTitle<T extends { id: string; title: string }>(
  findings: Array<{ id: string; title: string }>,
  records: T[] | undefined,
  toLinked: (record: T) => LinkedRecord
): LinkedMap {
  if (!records) return undefined;
  const pool = [...records];
  const map = new Map<string, LinkedRecord>();
  for (const finding of findings) {
    const index = pool.findIndex(
      (record) => normalise(record.title) === normalise(finding.title)
    );
    if (index === -1) continue;
    const [record] = pool.splice(index, 1);
    map.set(finding.id, toLinked(record!));
  }
  return map;
}

function useLinkedRecords(audit: Audit) {
  const completed = audit.completed.status;
  const source = {
    page: 1,
    pageSize: 100,
    sourceModuleType: AUDIT_SOURCE_MODULE,
    sourceModuleId: audit.id,
  };
  const options = { enabled: completed };
  const incidentsQuery = useIncidentsQuery(source, options);
  const risksQuery = useRisksQuery(source, options);
  const ofisQuery = useOfisQuery(source, options);

  const incidents = useMemo(
    () =>
      completed
        ? matchByTitle(
            audit.identifications.map((item) => ({
              id: item.id,
              title: item.nonConformity,
            })),
            incidentsQuery.data?.items,
            (record) => ({
              id: record.id,
              reference: record.reference,
              status: <IncidentStatusBadge status={record.displayStatus} />,
            })
          )
        : undefined,
    [completed, audit.identifications, incidentsQuery.data]
  );
  const risks = useMemo(
    () =>
      completed
        ? matchByTitle(audit.risks, risksQuery.data?.items, (record) => ({
            id: record.id,
            reference: record.reference,
            status: <RiskStatusBadge status={record.displayStatus} />,
          }))
        : undefined,
    [completed, audit.risks, risksQuery.data]
  );
  const ofis = useMemo(
    () =>
      completed
        ? matchByTitle(audit.ofis, ofisQuery.data?.items, (record) => ({
            id: record.id,
            reference: record.reference,
            status: <OfiStatusBadge status={record.displayStatus} />,
          }))
        : undefined,
    [completed, audit.ofis, ofisQuery.data]
  );

  return { incidents, risks, ofis };
}

/**
 * Wraps a finding's body: once the audit is completed and the finding has a
 * linked record, the body opens that record, where it is managed.
 */
function FindingBody({
  linked,
  label,
  onOpenLinked,
  children,
}: {
  linked: LinkedRecord | undefined;
  label: string;
  onOpenLinked: (id: string) => void;
  children: ReactNode;
}) {
  if (!linked) return <div className="min-w-0 space-y-1">{children}</div>;
  return (
    <button
      type="button"
      aria-label={`Open ${label} ${linked.reference}`}
      className="group -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-start justify-between gap-2 rounded-sm px-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => onOpenLinked(linked.id)}
    >
      <div className="min-w-0 space-y-1">
        {children}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
          <span className="font-medium text-muted-foreground group-hover:text-foreground">
            {linked.reference}
          </span>
          {linked.status}
        </div>
      </div>
      <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
    </button>
  );
}

function NotLinkedNote() {
  return (
    <p className="pt-1 text-xs text-muted-foreground">
      No linked record found
    </p>
  );
}

type NcState = "open" | "overdue" | "closed";

/** The app's rule: closed, or overdue when open past its due date (UTC day). */
export function ncState(item: AuditIdentification, now = new Date()): NcState {
  if (item.status === "closed") return "closed";
  if (!item.dueDate) return "open";
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(item.dueDate).getTime() < today ? "overdue" : "open";
}

const NC_STATE: Record<NcState, { label: string; tone: "info" | "destructive" | "success" }> = {
  open: { label: "Open", tone: "info" },
  overdue: { label: "Overdue", tone: "destructive" },
  closed: { label: "Closed", tone: "success" },
};

/** State, clause and corrective-action due date of a non-conformity. */
function FindingMeta({ item }: { item: AuditIdentification }) {
  const state = ncState(item);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
        <StatusBadge tone={NC_STATE[state].tone}>{NC_STATE[state].label}</StatusBadge>
        {item.clause ? <StatusBadge>ISO {item.clause}</StatusBadge> : null}
        {state === "closed" && item.closedOn ? (
          <span className="text-muted-foreground">Closed {formatDate(item.closedOn)}</span>
        ) : item.dueDate ? (
          <span className={state === "overdue" ? "text-destructive" : "text-muted-foreground"}>
            Due {formatDate(item.dueDate)}
          </span>
        ) : null}
      </div>
      {state === "closed" ? (
        <p className="pt-1 text-xs text-muted-foreground">
          {item.closureNote ? <>Closure: {item.closureNote}</> : <em>Closed without a closure note</em>}
        </p>
      ) : null}
    </>
  );
}

/** Closure note for one NC: what changed, the evidence, and that it worked. */
function CloseFindingForm({
  initialNote,
  pending,
  onCancel,
  onSubmit,
}: {
  initialNote: string;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (note: string) => Promise<boolean>;
}) {
  const [note, setNote] = useState(initialNote);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => setNote(initialNote), [initialNote]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) {
      setError("Describe the corrective action or evidence to close");
      return;
    }
    setError(undefined);
    if (await onSubmit(note.trim())) onCancel();
  }

  return (
    <form className="mt-2.5 space-y-2.5 border-t border-border pt-2.5" onSubmit={(e) => void handleSubmit(e)}>
      <FormField
        label="Closure note"
        required
        error={error}
        description="What you changed, the evidence it is in place, and that you checked it worked."
      >
        <textarea
          className="ims-field min-h-[4.5rem] py-2"
          value={note}
          disabled={pending}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          Close finding
        </Button>
      </div>
    </form>
  );
}

/** Opens a block's inline form with ALICE's values once per draft. */
function useDraftPrefill<T extends HTMLElement = HTMLDivElement>(
  draft: FindingDraft,
  apply: (fields: Record<string, unknown>) => void
) {
  const applied = useRef<string | null>(null);
  const anchor = useRef<T>(null);
  useEffect(() => {
    if (!draft || applied.current === draft.key) return;
    applied.current = draft.key;
    apply(draft.draft.fields);
    window.requestAnimationFrame(() => anchor.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
    // apply is a fresh closure each render; the key decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.key]);
  return anchor;
}

function IdentificationsBlock({
  audit,
  editable,
  pending,
  draft,
  statusDraft,
  onAdd,
  onRemove,
  onClose,
  onReopen,
  linked,
  onOpenLinked,
}: {
  audit: Audit;
  editable: boolean;
  pending: boolean;
  draft: FindingDraft;
  statusDraft: FindingDraft;
  onAdd: (values: CreateIdentificationInput) => Promise<boolean>;
  onRemove: (id: string) => Promise<void>;
  onClose: (id: string, closureNote: string) => Promise<boolean>;
  onReopen: (id: string) => Promise<void>;
  linked: LinkedMap;
  onOpenLinked: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [nonConformity, setNonConformity] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [clause, setClause] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [closingId, setClosingId] = useState<string | null>(null);

  const formAnchor = useDraftPrefill(draft, (f) => {
    setNonConformity(String(f.nonConformity ?? ""));
    setRootCause(String(f.rootCause ?? ""));
    setClause(String(f.clause ?? ""));
    setDueDate(typeof f.dueDate === "string" ? f.dueDate.slice(0, 10) : "");
    setErrors({});
    setOpen(true);
  });
  const draftFindingId = typeof statusDraft?.draft.fields.identificationId === "string"
    ? statusDraft.draft.fields.identificationId
    : null;
  const draftClosureNote =
    statusDraft?.draft.fields.status === "closed" && typeof statusDraft.draft.fields.closureNote === "string"
      ? statusDraft.draft.fields.closureNote
      : "";
  const statusAnchor = useDraftPrefill<HTMLLIElement>(statusDraft, (f) => {
    if (f.status === "closed" && typeof f.identificationId === "string") setClosingId(f.identificationId);
  });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = identificationFormSchema.safeParse({
      nonConformity,
      rootCause,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    const ok = await onAdd({
      ...parsed.data,
      clause: clause.trim() || undefined,
      dueDate: dueDate || null,
    });
    if (!ok) return;
    setNonConformity("");
    setRootCause("");
    setClause("");
    setDueDate("");
    setErrors({});
    setOpen(false);
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight">Non-conformities</h3>
        {editable ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setOpen((value) => !value)}
          >
            <Plus />
            Add
          </Button>
        ) : null}
      </div>
      {audit.identifications.length === 0 ? (
        <p className="ims-text-meta">No non-conformity found</p>
      ) : (
        <ul className="space-y-2">
          {audit.identifications.map((item) => {
            const closed = item.status === "closed";
            const drafted = draftFindingId === item.id;
            return (
            <li
              key={item.id}
              ref={drafted ? statusAnchor : undefined}
              className={cn(
                "rounded-md border border-border bg-surface px-3 py-2.5",
                drafted && "border-primary/40 ring-1 ring-primary/20"
              )}
              data-testid={`nc-${item.id}`}
            >
              {drafted && statusDraft ? <AliceDraftNotice draft={statusDraft.draft} compact className="mb-2.5" /> : null}
              <div className="flex items-start justify-between gap-2">
                <FindingBody
                  linked={linked?.get(item.id)}
                  label="incident"
                  onOpenLinked={onOpenLinked}
                >
                  <p className="text-sm font-medium">{item.nonConformity}</p>
                  <p className="text-xs text-muted-foreground">
                    Root cause: {item.rootCause}
                  </p>
                  <FindingMeta item={item} />
                  {linked && !linked.has(item.id) ? (
                    <NotLinkedNote />
                  ) : null}
                </FindingBody>
                <div className="flex shrink-0 items-center gap-1">
                {closed ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={pending}
                    onClick={() => void onReopen(item.id)}
                  >
                    <RotateCcw className="size-3.5" />
                    Reopen
                  </Button>
                ) : closingId !== item.id ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={pending}
                    onClick={() => setClosingId(item.id)}
                  >
                    <CheckCircle2 className="size-3.5" />
                    Close
                  </Button>
                ) : null}
                {editable ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove non-conformity ${item.nonConformity}`}
                    disabled={pending}
                    onClick={() => {
                      void onRemove(item.id).catch((error) =>
                        notify.fromError(error, "Unable to remove")
                      );
                    }}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
                </div>
              </div>
              {closingId === item.id && !closed ? (
                <CloseFindingForm
                  initialNote={drafted ? draftClosureNote : ""}
                  pending={pending}
                  onCancel={() => setClosingId(null)}
                  onSubmit={(note) => onClose(item.id, note)}
                />
              ) : null}
            </li>
            );
          })}
        </ul>
      )}
      <div ref={formAnchor} />
      {editable && open ? (
        <form className="space-y-3 rounded-md border border-border p-3" onSubmit={(e) => void handleSubmit(e)}>
          {draft ? <AliceDraftNotice draft={draft.draft} compact className="mb-0" /> : null}
          <FormField label="Non-conformity" required error={errors.nonConformity}>
            <textarea
              className="ims-field min-h-[3.5rem] py-2"
              value={nonConformity}
              disabled={pending}
              onChange={(event) => setNonConformity(event.target.value)}
            />
          </FormField>
          <FormField label="Root cause" required error={errors.rootCause}>
            <textarea
              className="ims-field min-h-[3.5rem] py-2"
              value={rootCause}
              disabled={pending}
              onChange={(event) => setRootCause(event.target.value)}
            />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="ISO clause" description="e.g. 7.2">
              <input
                className="ims-field"
                value={clause}
                maxLength={20}
                disabled={pending}
                onChange={(event) => setClause(event.target.value)}
              />
            </FormField>
            <FormField
              label="Corrective action due"
              description="Tracked live under ISO 10.2."
            >
              <input
                type="date"
                className="ims-field"
                value={dueDate}
                disabled={pending}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              Save
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function RisksBlock({
  audit,
  editable,
  pending,
  draft,
  onAdd,
  onRemove,
  linked,
  onOpenLinked,
}: {
  audit: Audit;
  editable: boolean;
  pending: boolean;
  draft: FindingDraft;
  onAdd: (values: {
    title: string;
    description: string;
    likelihood: number;
    consequence: number;
  }) => Promise<boolean>;
  onRemove: (id: string) => Promise<void>;
  linked: LinkedMap;
  onOpenLinked: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [likelihood, setLikelihood] = useState("3");
  const [consequence, setConsequence] = useState("3");
  const [errors, setErrors] = useState<FieldErrors>({});
  const formAnchor = useDraftPrefill(draft, (f) => {
    setTitle(String(f.title ?? ""));
    setDescription(String(f.description ?? ""));
    setLikelihood(String(f.likelihood ?? 3));
    setConsequence(String(f.consequence ?? 3));
    setErrors({});
    setOpen(true);
  });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = embeddedRiskFormSchema.safeParse({
      title,
      description,
      likelihood,
      consequence,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    const ok = await onAdd(parsed.data);
    if (!ok) return;
    setTitle("");
    setDescription("");
    setLikelihood("3");
    setConsequence("3");
    setErrors({});
    setOpen(false);
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight">Embedded risks</h3>
        {editable ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setOpen((value) => !value)}
          >
            <Plus />
            Add
          </Button>
        ) : null}
      </div>
      {audit.risks.length === 0 ? (
        <p className="ims-text-meta">No risk found</p>
      ) : (
        <ul className="space-y-2">
          {audit.risks.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-border bg-surface px-3 py-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <FindingBody
                  linked={linked?.get(item.id)}
                  label="risk"
                  onOpenLinked={onOpenLinked}
                >
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.description}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    Score {item.total} (L{item.likelihood} × C{item.consequence})
                  </p>
                  {linked && !linked.has(item.id) ? (
                    <NotLinkedNote />
                  ) : null}
                </FindingBody>
                {editable ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove risk ${item.title}`}
                    disabled={pending}
                    onClick={() => {
                      void onRemove(item.id).catch((error) =>
                        notify.fromError(error, "Unable to remove")
                      );
                    }}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div ref={formAnchor} />
      {editable && open ? (
        <form className="space-y-3 rounded-md border border-border p-3" onSubmit={(e) => void handleSubmit(e)}>
          {draft ? <AliceDraftNotice draft={draft.draft} compact className="mb-0" /> : null}
          <FormField label="Title" required error={errors.title}>
            <input
              className="ims-field"
              value={title}
              disabled={pending}
              onChange={(event) => setTitle(event.target.value)}
            />
          </FormField>
          <FormField label="Description" required error={errors.description}>
            <textarea
              className="ims-field min-h-[3.5rem] py-2"
              value={description}
              disabled={pending}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Likelihood" required error={errors.likelihood}>
              <select
                className="ims-select"
                value={likelihood}
                disabled={pending}
                onChange={(event) => setLikelihood(event.target.value)}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Consequence" required error={errors.consequence}>
              <select
                className="ims-select"
                value={consequence}
                disabled={pending}
                onChange={(event) => setConsequence(event.target.value)}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              Save
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function OfisBlock({
  audit,
  editable,
  pending,
  draft,
  onAdd,
  onRemove,
  linked,
  onOpenLinked,
}: {
  audit: Audit;
  editable: boolean;
  pending: boolean;
  draft: FindingDraft;
  onAdd: (values: {
    title: string;
    opportunityForImprovement: string;
  }) => Promise<boolean>;
  onRemove: (id: string) => Promise<void>;
  linked: LinkedMap;
  onOpenLinked: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [opportunity, setOpportunity] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const formAnchor = useDraftPrefill(draft, (f) => {
    setTitle(String(f.title ?? ""));
    setOpportunity(String(f.opportunityForImprovement ?? ""));
    setErrors({});
    setOpen(true);
  });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = ofiFormSchema.safeParse({
      title,
      opportunityForImprovement: opportunity,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    const ok = await onAdd(parsed.data);
    if (!ok) return;
    setTitle("");
    setOpportunity("");
    setErrors({});
    setOpen(false);
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight">
          Opportunities for improvement
        </h3>
        {editable ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setOpen((value) => !value)}
          >
            <Plus />
            Add
          </Button>
        ) : null}
      </div>
      {audit.ofis.length === 0 ? (
        <p className="ims-text-meta">No OFI found</p>
      ) : (
        <ul className="space-y-2">
          {audit.ofis.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-border bg-surface px-3 py-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <FindingBody
                  linked={linked?.get(item.id)}
                  label="OFI"
                  onOpenLinked={onOpenLinked}
                >
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.opportunityForImprovement}
                  </p>
                  {linked && !linked.has(item.id) ? (
                    <NotLinkedNote />
                  ) : null}
                </FindingBody>
                {editable ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove OFI ${item.title}`}
                    disabled={pending}
                    onClick={() => {
                      void onRemove(item.id).catch((error) =>
                        notify.fromError(error, "Unable to remove")
                      );
                    }}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div ref={formAnchor} />
      {editable && open ? (
        <form className="space-y-3 rounded-md border border-border p-3" onSubmit={(e) => void handleSubmit(e)}>
          {draft ? <AliceDraftNotice draft={draft.draft} compact className="mb-0" /> : null}
          <FormField label="Title" required error={errors.title}>
            <input
              className="ims-field"
              value={title}
              disabled={pending}
              onChange={(event) => setTitle(event.target.value)}
            />
          </FormField>
          <FormField
            label="Opportunity for improvement"
            required
            error={errors.opportunityForImprovement}
          >
            <textarea
              className="ims-field min-h-[3.5rem] py-2"
              value={opportunity}
              disabled={pending}
              onChange={(event) => setOpportunity(event.target.value)}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              Save
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
