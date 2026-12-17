import { useEffect, useMemo, useRef, useState } from "react";
import { askConfirm } from "@/shared/components/confirm-store";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { CheckCircle2, Copy, FileText, Link2, Pencil } from "lucide-react";
import { FileDropZone } from "@/modules/files";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { SheetPanelTabs } from "@/modules/activities";
import { notify } from "@/shared/lib/toast";
import {
  useCompetenciesQuery,
  useCreatePersonMutation,
  useCreateRecordMutation,
  useIssueSelfTokenMutation,
  useMarkLeaverMutation,
  usePersonQuery,
  useRecordsQuery,
  useRolesQuery,
  useTrainingSettingsQuery,
  useUpdatePersonMutation,
  useVerifyRecordMutation,
} from "../hooks/use-training";
import {
  encodeTrainingFileId,
  openTrainingEvidence,
} from "../lib/file-id";
import { formatDate, formatWhen, todayIso } from "../lib/training-display";
import { cannotVerifyReason, recordVerification } from "../lib/verification";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { useSessionSubjectId } from "@/security";
import { qrDataUrl } from "../lib/qr";
import { personFormSchema } from "../schemas";
import {
  TRAINING_PERSON_STATUSES,
  type CreatePersonInput,
  type UpdatePersonInput,
} from "../types";
import { TrainingPersonStatusBadge } from "./training-badges";
import { PageLoader } from "@/shared/components/ims-loader";
import { cn } from "@/shared/lib/utils";
import {
  AliceDraftNotice,
  useAliceDraftPrefill,
  useAliceDraftStore,
  useTrainingDraft,
} from "@/modules/ai";
import { ALICE_DRAFT_RING, draftIds, draftString } from "../lib/alice-draft";

export type TrainingPersonSheetMode = "create" | "view" | "edit";

type TrainingPersonSheetProps = {
  open: boolean;
  mode: TrainingPersonSheetMode;
  personId?: string | null;
  /** Course to record a result for (link from the brief): opens Records with it chosen. */
  recordCid?: string | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: TrainingPersonSheetMode) => void;
  canCreate?: boolean;
};

const TABS = [
  { id: "details", label: "Details" },
  { id: "records", label: "Records" },
  { id: "self", label: "Self-service" },
  { id: "history", label: "History" },
];

export function TrainingPersonSheet({
  open,
  mode,
  personId,
  recordCid,
  onOpenChange,
  onModeChange,
  canCreate = true,
}: TrainingPersonSheetProps) {
  const [tab, setTab] = useState("details");
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [manager, setManager] = useState("");
  const [start, setStart] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<(typeof TRAINING_PERSON_STATUSES)[number]>(
    "Active"
  );
  const [roles, setRoles] = useState<string[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [company, setCompany] = useState("");
  const [selfUrl, setSelfUrl] = useState("");
  const [qr, setQr] = useState("");
  const [recCid, setRecCid] = useState("");
  const [recDate, setRecDate] = useState(todayIso());
  const [recResult, setRecResult] = useState<
    "Pass" | "Pass with observations" | "Fail"
  >("Pass");
  const [recProvider, setRecProvider] = useState("");
  const [recRef, setRecRef] = useState("");
  const [recFileId, setRecFileId] = useState<string | null>(null);
  const [recVerifier, setRecVerifier] = useState("");
  const [recDropKey, setRecDropKey] = useState(0);

  const personQuery = usePersonQuery(
    mode === "create" ? undefined : (personId ?? undefined)
  );
  const rolesQuery = useRolesQuery();
  const compsQuery = useCompetenciesQuery();
  const settingsQuery = useTrainingSettingsQuery();
  const recordsQuery = useRecordsQuery(
    mode === "create" ? undefined : (personId ?? undefined)
  );
  const createMutation = useCreatePersonMutation();
  const updateMutation = useUpdatePersonMutation(personId ?? "");
  const leaverMutation = useMarkLeaverMutation();
  const selfTokenMutation = useIssueSelfTokenMutation();
  const createRecordMutation = useCreateRecordMutation();
  const me = useSessionSubjectId();
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const verifyRecordMutation = useVerifyRecordMutation();
  const action = useSheetAction();
  // ALICE's drafts for this sheet (the user still saves each one).
  const formDraft = useTrainingDraft(
    mode === "create" ? ["add_training_person"] : mode === "edit" ? ["update_training_person"] : [],
    mode === "create" ? undefined : (personId ?? null)
  );
  const recordDraft = useTrainingDraft(["training_record"], personId ?? null);
  const leaverDraft = useTrainingDraft(["training_leaver"], personId ?? null);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);

  const person = personQuery.data;
  const allRoles = rolesQuery.data ?? [];
  const comps = (compsQuery.data ?? []).filter((c) => !c.archived);
  const sites = useMemo(() => settingsQuery.data?.sites ?? [], [settingsQuery.data?.sites]);
  const records = recordsQuery.data ?? [];
  // R2: anyone but me and the person trained can verify.
  const verifierOptions = useMemo(
    () =>
      (usersQuery.data?.items ?? [])
        .map((row) => ({ id: row.user.id, label: row.user.name?.trim() || row.user.email }))
        .filter((u) => u.id !== me && u.id !== person?.userId),
    [usersQuery.data, me, person?.userId]
  );

  useEffect(() => {
    if (!open) return;
    if (recordCid) {
      setTab("records");
      setRecCid(recordCid);
    } else {
      setTab("details");
    }
  }, [open, personId, recordCid]);

  // Initialise once per opening (same defect as L18): before, a new `sites`
  // array and every 20 s refetch of the person reset the form while typing.
  const initKey = !open
    ? null
    : mode === "create"
      ? "create"
      : person
        ? `${mode}|${person.id}|${mode === "view" ? person.updatedAt : ""}`
        : null;
  const initialisedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initialisedFor.current = null;
      return;
    }
    if (!initKey || initialisedFor.current === initKey) return;
    initialisedFor.current = initKey;
    if (mode === "create") {
      setName("");
      setSite("");
      setManager("");
      setStart(todayIso());
      setEmail("");
      setStatus("Active");
      setRoles([]);
      setExtra([]);
      setCompany("");
      return;
    }
    if (!person) return;
    setName(person.name);
    setSite(person.site);
    setManager(person.manager ?? "");
    setStart(person.start ?? "");
    setEmail(person.email ?? "");
    setStatus(person.status);
    setRoles(person.roles ?? []);
    setExtra(person.extra ?? []);
    setCompany(person.company ?? "");
  }, [open, initKey, mode, person]);

  /** ALICE's values on top of the form (after it is initialised). */
  function applyFormDraft(f: Record<string, unknown>) {
    const v = (k: string) => draftString(f, k);
    if (v("name") !== undefined) setName(v("name")!);
    if (v("site") !== undefined) setSite(v("site")!);
    if (v("manager") !== undefined) setManager(v("manager")!);
    if (v("start") !== undefined) setStart(v("start")!);
    if (v("email") !== undefined) setEmail(v("email")!);
    const st = v("status");
    if (st && (TRAINING_PERSON_STATUSES as readonly string[]).includes(st)) {
      setStatus(st as (typeof TRAINING_PERSON_STATUSES)[number]);
    }
    const r = draftIds(f, "roles");
    if (r) setRoles(r);
    const x = draftIds(f, "extra");
    if (x) setExtra(x);
  }
  const formAnchor = useAliceDraftPrefill(
    open && (mode === "create" || (mode === "edit" && person)) ? formDraft : null,
    applyFormDraft
  );

  function applyRecordDraft(f: Record<string, unknown>) {
    if (draftString(f, "cid")) setRecCid(draftString(f, "cid")!);
    if (draftString(f, "date")) setRecDate(draftString(f, "date")!);
    const r = draftString(f, "result");
    if (r === "Pass" || r === "Pass with observations" || r === "Fail") setRecResult(r);
    setRecProvider(draftString(f, "provider") ?? "");
    setRecRef(draftString(f, "ref") ?? "");
  }
  const recordAnchor = useAliceDraftPrefill(
    open && person && tab === "records" ? recordDraft : null,
    applyRecordDraft
  );

  // The first site arrives with the settings: fill it only if still blank.
  useEffect(() => {
    if (!open || mode !== "create" || !sites[0]) return;
    setSite((current) => current || sites[0]!);
  }, [open, mode, sites]);

  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    leaverMutation.isPending;

  function buildBody(): CreatePersonInput | UpdatePersonInput | null {
    const parsed = personFormSchema.safeParse({
      name,
      site,
      manager,
      start,
      email,
      status,
      roles,
      company,
    });
    if (!parsed.success) {
      notify.error(parsed.error.issues[0]?.message ?? "Invalid form");
      return null;
    }
    return {
      name: parsed.data.name,
      site: parsed.data.site,
      manager: parsed.data.manager || undefined,
      start: parsed.data.start || undefined,
      email: parsed.data.email || undefined,
      status: parsed.data.status,
      roles: parsed.data.roles,
      company: parsed.data.company || undefined,
      ...(mode === "create" ? (extra.length ? { extra } : {}) : { extra }),
    };
  }

  async function handleSave() {
    const body = buildBody();
    if (!body) return;
    if (mode === "create") {
      const roleNames = (body.roles ?? [])
        .map((id) => allRoles.find((r) => r.id === id || r.key === id)?.name)
        .filter(Boolean);
      const draftKey = formDraft?.key;
      const result = await action.run("training.person.add", {
        save: () => createMutation.mutateAsync(body as CreatePersonInput),
        record: {
          name: body.name,
          roles: roleNames.length
            ? roleNames.length === 1
              ? `the ${roleNames[0]} role`
              : `their ${roleNames.length} roles`
            : undefined,
        },
        close: () => onOpenChange(false),
        errorMessage: "Unable to save person",
      });
      if (result.status === "saved" && draftKey) {
        markDraftSaved(draftKey, { reference: result.saved.name, href: `/training?view=people&person=${result.saved.id}` });
      }
      return;
    }
    try {
      await updateMutation.mutateAsync(body);
      notify.success("Person updated");
      if (formDraft && personId) {
        markDraftSaved(formDraft.key, { reference: body.name ?? person?.name ?? "Person", href: `/training?view=people&person=${personId}` });
      }
      onModeChange("view");
    } catch (error) {
      notify.fromError(error, "Unable to save person");
    }
  }

  async function handleLeaver() {
    if (!personId) return;
    // ALICE's draft carries the last day the user gave; otherwise today.
    const day = (leaverDraft && draftString(leaverDraft.draft.fields, "date")) || todayIso();
    const alreadyLeaver = person?.status === "Leaver";
    if (
      !(await askConfirm({
        title: alreadyLeaver ? "Record this leaver's last day?" : "Mark this person as a leaver?",
        description: alreadyLeaver
          ? `Their last day is recorded as ${formatDate(day)}. Their training records are kept.`
          : day === todayIso()
            ? "Their status changes to Leaver from today. Their training records are kept."
            : `Their status changes to Leaver now, with ${formatDate(day)} as their last day. Their training records are kept.`,
        confirmLabel: alreadyLeaver ? "Record last day" : "Mark as leaver",
      }))
    )
      return;
    const draftKey = leaverDraft?.key;
    const result = await action.run("training.person.leaver", {
      save: () => leaverMutation.mutateAsync({ id: personId, date: day }),
      confirmed: true,
      record: { name: person?.name ?? "This person", date: formatDate(day) },
      subtitle: person?.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to mark leaver",
    });
    if (result.status === "saved" && draftKey) {
      markDraftSaved(draftKey, { reference: person?.name ?? "Leaver", href: `/training?view=people&person=${personId}` });
    }
  }

  async function handleSelfToken() {
    if (!personId) return;
    try {
      const result = await selfTokenMutation.mutateAsync(personId);
      setSelfUrl(result.url);
      setQr(await qrDataUrl(result.url, 160));
      notify.success(`Self-service link issued (${result.expiresInDays} days)`);
    } catch (error) {
      notify.fromError(error, "Unable to issue link");
    }
  }

  async function copySelfUrl() {
    if (!selfUrl) return;
    try {
      await navigator.clipboard.writeText(selfUrl);
      notify.success("Link copied");
    } catch {
      notify.error("Unable to copy");
    }
  }

  async function handleRecord() {
    if (!personId || !recCid) {
      notify.error("Choose a competency");
      return;
    }
    const course = comps.find((c) => c.id === recCid);
    if (
      course?.evidence === "Certificate" &&
      recResult !== "Fail" &&
      !recRef.trim() &&
      !recFileId
    ) {
      notify.error("Certificate courses need a reference or uploaded file");
      return;
    }
    const draftKey = recordDraft && recordDraft.draft.fields.cid === recCid ? recordDraft.key : null;
    const result = await action.run("training.result", {
      save: () =>
        createRecordMutation.mutateAsync({
          personId,
          cid: recCid,
          date: recDate,
          result: recResult,
          provider: recProvider.trim() || undefined,
          ref: recRef.trim() || undefined,
          fileId: recFileId,
          verifierId: recVerifier || null,
        }),
      record: {
        name: person?.name ?? "this person",
        title: course?.name ?? "Training",
        result: recResult,
        date: formatDate(recDate),
        competent: recResult !== "Fail",
        failed: recResult === "Fail",
        needsVerify: !recVerifier,
        verified: Boolean(recVerifier),
        account: Boolean(person?.userId),
      },
      subtitle: person?.name,
      errorMessage: "Unable to save record",
    });
    if (result.status !== "saved") return;
    if (draftKey) {
      markDraftSaved(draftKey, {
        reference: `${course?.name ?? "Result"} · ${formatDate(recDate)}`,
        href: `/training?view=people&person=${personId}`,
      });
    }
    setRecCid("");
    setRecProvider("");
    setRecRef("");
    setRecFileId(null);
    setRecVerifier("");
    setRecDropKey((k) => k + 1);
  }

  async function handleVerify(recordId: string) {
    await action.run("training.verify", {
      save: () => verifyRecordMutation.mutateAsync(recordId),
      subtitle: person?.name,
      errorMessage: "Unable to verify record",
    });
  }

  function toggleExtra(id: string) {
    setExtra((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleRole(id: string) {
    setRoles((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]
    );
  }

  const title =
    mode === "create"
      ? "Add person"
      : person?.name ?? "Person";

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={
        mode === "create"
          ? "Add someone to the training matrix."
          : person?.email || undefined
      }
      className="sm:max-w-xl"
    >
      {mode !== "create" && personQuery.isLoading ? (
        <PageLoader label="Loading…" compact className="py-8" />
      ) : (
        <div className="space-y-4">
          {mode !== "create" && person ? (
            <div className="flex flex-wrap items-center gap-2">
              <TrainingPersonStatusBadge status={person.status} />
              {canCreate && mode === "view" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onModeChange("edit")}
                >
                  <Pencil className="size-3.5" /> Edit
                </Button>
              ) : null}
              {canCreate && (person.status !== "Leaver" || (leaverDraft && !person.end)) ? (
                <Button
                  type="button"
                  size="sm"
                  variant={leaverDraft ? "default" : "outline"}
                  disabled={pending}
                  className={cn(leaverDraft && ALICE_DRAFT_RING)}
                  onClick={() => void handleLeaver()}
                >
                  {person.status === "Leaver" ? "Record last day" : "Mark leaver"}
                </Button>
              ) : null}
            </div>
          ) : null}

          {mode === "view" && leaverDraft ? (
            <AliceDraftNotice draft={leaverDraft.draft} currentUpdatedAt={person?.updatedAt} className="mb-0" />
          ) : null}

          {mode !== "create" ? (
            <SheetPanelTabs tabs={TABS} value={tab} onChange={setTab} />
          ) : null}

          {mode === "create" || mode === "edit" ? (
            <div ref={formAnchor} className="scroll-mt-4">
            {formDraft ? (
              <AliceDraftNotice draft={formDraft.draft} currentUpdatedAt={mode === "edit" ? person?.updatedAt : undefined} />
            ) : null}
            <FormSection title="Person">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Name">
                  <input
                    className="ims-field"
                    value={name}
                    disabled={pending}
                    onChange={(e) => setName(e.target.value)}
                  />
                </FormField>
                <FormField label="Site">
                  {sites.length ? (
                    <select
                      className="ims-select ims-field"
                      value={site}
                      disabled={pending}
                      onChange={(e) => setSite(e.target.value)}
                    >
                      {sites.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="ims-field"
                      value={site}
                      disabled={pending}
                      onChange={(e) => setSite(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Email">
                  <input
                    type="email"
                    className="ims-field"
                    value={email}
                    disabled={pending}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </FormField>
                <FormField label="Manager">
                  <input
                    className="ims-field"
                    value={manager}
                    disabled={pending}
                    onChange={(e) => setManager(e.target.value)}
                  />
                </FormField>
                <FormField label="Start date">
                  <input
                    type="date"
                    className="ims-field"
                    value={start}
                    disabled={pending}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </FormField>
                <FormField label="Status">
                  <select
                    className="ims-select ims-field"
                    value={status}
                    disabled={pending}
                    onChange={(e) =>
                      setStatus(
                        e.target.value as (typeof TRAINING_PERSON_STATUSES)[number]
                      )
                    }
                  >
                    {TRAINING_PERSON_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Company (if external)">
                  <input
                    className="ims-field"
                    value={company}
                    disabled={pending}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </FormField>
              </div>
              <FormField label="Roles">
                <div className="flex flex-wrap gap-2">
                  {allRoles
                    .filter((r) => r.key !== "all")
                    .map((r) => (
                      <label
                        key={r.id}
                        className="flex items-center gap-1.5 rounded-md border border-border-subtle px-2 py-1 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={roles.includes(r.id)}
                          disabled={pending}
                          onChange={() => toggleRole(r.id)}
                        />
                        {r.name}
                      </label>
                    ))}
                </div>
              </FormField>
              <FormField
                label="Extra courses"
                description="Required of this person on top of their roles."
              >
                <div className="flex flex-wrap gap-2">
                  {comps.map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center gap-1.5 rounded-md border border-border-subtle px-2 py-1 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={extra.includes(c.id) || extra.includes(c.key)}
                        disabled={pending}
                        onChange={() => toggleExtra(c.id)}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </FormField>
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() => void handleSave()}
                >
                  {mode === "create" ? "Add person" : "Save"}
                </Button>
                {mode === "edit" ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => onModeChange("view")}
                  >
                    Cancel
                  </Button>
                ) : null}
              </div>
            </FormSection>
            </div>
          ) : null}

          {mode === "view" && tab === "details" && person ? (
            <div className="space-y-2 text-sm">
              <p>
                <span className="text-muted-foreground">Site:</span>{" "}
                {person.site || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">Manager:</span>{" "}
                {person.manager || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">Start:</span>{" "}
                {person.start || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">Roles:</span>{" "}
                {(person.roles || [])
                  .map(
                    (id) =>
                      allRoles.find((r) => r.id === id || r.key === id)?.name ??
                      id
                  )
                  .join(", ") || "—"}
              </p>
            </div>
          ) : null}

          {mode !== "create" && tab === "records" ? (
            <div className="space-y-4">
              {canCreate && recordDraft ? (
                <div ref={recordAnchor} className="scroll-mt-4">
                  <AliceDraftNotice draft={recordDraft.draft} className="mb-0" />
                </div>
              ) : null}
              {canCreate ? (
                <FormSection title="Record result">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Competency">
                      <select
                        className="ims-select ims-field"
                        value={recCid}
                        onChange={(e) => setRecCid(e.target.value)}
                      >
                        <option value="">Select…</option>
                        {comps.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Date">
                      <input
                        type="date"
                        className="ims-field"
                        value={recDate}
                        onChange={(e) => setRecDate(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Result">
                      <select
                        className="ims-select ims-field"
                        value={recResult}
                        onChange={(e) =>
                          setRecResult(
                            e.target.value as
                              | "Pass"
                              | "Pass with observations"
                              | "Fail"
                          )
                        }
                      >
                        <option value="Pass">Pass</option>
                        <option value="Pass with observations">
                          Pass with observations
                        </option>
                        <option value="Fail">Fail</option>
                      </select>
                    </FormField>
                    <FormField label="Provider">
                      <input
                        className="ims-field"
                        value={recProvider}
                        onChange={(e) => setRecProvider(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Reference">
                      <input
                        className="ims-field"
                        value={recRef}
                        onChange={(e) => setRecRef(e.target.value)}
                      />
                    </FormField>
                  </div>
                  <FormField label="Certificate / evidence file">
                    <FileDropZone
                      key={recDropKey}
                      path="training"
                      multiple={false}
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      disabled={createRecordMutation.isPending}
                      onUploaded={(meta) =>
                        setRecFileId(encodeTrainingFileId(meta))
                      }
                      onRemoved={() => setRecFileId(null)}
                    />
                    {recFileId ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        File attached for this result.
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Required for Certificate evidence unless you enter a
                        reference.
                      </p>
                    )}
                  </FormField>
                  <FormField
                    label="Verified by"
                    description="Someone other than you (and not the person trained) confirms the evidence. Leave it for later and the result still counts, listed as awaiting verification."
                  >
                    <select
                      className="ims-select"
                      aria-label="Verified by"
                      value={recVerifier}
                      disabled={createRecordMutation.isPending}
                      onChange={(e) => setRecVerifier(e.target.value)}
                    >
                      <option value="">Send for verification later</option>
                      {verifierOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <Button
                    type="button"
                    size="sm"
                    disabled={createRecordMutation.isPending}
                    className={cn(recordDraft && ALICE_DRAFT_RING)}
                    onClick={() => void handleRecord()}
                  >
                    Save record
                  </Button>
                </FormSection>
              ) : null}
              <div className="space-y-2">
                {records.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No records yet.</p>
                ) : (
                  records.map((r) => {
                    const c = comps.find((x) => x.id === r.cid);
                    const verification = recordVerification(r);
                    const blocked = cannotVerifyReason(r, me, person?.userId);
                    return (
                      <div
                        key={r.id}
                        className="rounded-lg border border-border-subtle px-3 py-2 text-sm"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-medium">
                              {c?.name ?? r.cid} · {r.result}
                              {verification === "to-verify" ? (
                                <span className="ml-2 text-xs text-amber-600">
                                  to verify
                                </span>
                              ) : verification === "awaiting" ? (
                                <span className="ml-2 text-xs text-amber-600">
                                  awaiting verification
                                </span>
                              ) : verification === "acknowledged" ? (
                                <span className="ml-2 text-xs text-muted-foreground">
                                  acknowledged
                                </span>
                              ) : (
                                <span
                                  className="ml-2 text-xs text-emerald-700"
                                  title={r.verifiedBy ? `Verified by ${r.verifiedBy}` : undefined}
                                >
                                  verified{r.verifiedBy ? ` by ${r.verifiedBy}` : ""}
                                </span>
                              )}
                            </div>
                            <div className="ims-text-meta">
                              {r.date}
                              {r.provider ? ` · ${r.provider}` : ""}
                              {r.ref ? ` · ${r.ref}` : ""}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {r.fileId ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  void openTrainingEvidence(r.fileId)
                                }
                              >
                                <FileText className="size-3.5" /> View file
                              </Button>
                            ) : null}
                            {canCreate &&
                            (verification === "to-verify" || verification === "awaiting") ? (
                              <Button
                                type="button"
                                size="sm"
                                disabled={verifyRecordMutation.isPending || Boolean(blocked)}
                                title={blocked ?? undefined}
                                onClick={() => void handleVerify(r.id)}
                              >
                                <CheckCircle2 className="size-3.5" /> Verify
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : null}

          {mode !== "create" && tab === "self" ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Issue a time-limited link so this person can view outstanding
                training, acknowledge policies, and upload certificates.
              </p>
              {canCreate ? (
                <Button
                  type="button"
                  disabled={selfTokenMutation.isPending}
                  onClick={() => void handleSelfToken()}
                >
                  <Link2 className="size-3.5" /> Issue self-service link
                </Button>
              ) : null}
              {selfUrl ? (
                <div className="space-y-3 rounded-lg border border-border-subtle p-3">
                  <div className="break-all font-mono text-xs">{selfUrl}</div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copySelfUrl()}
                    >
                      <Copy className="size-3.5" /> Copy
                    </Button>
                    {qr ? (
                      <img
                        src={qr}
                        alt="Self-service QR"
                        className="size-32 rounded border border-border-subtle bg-white p-1"
                      />
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {mode !== "create" && tab === "history" ? (
            <div className="space-y-2">
              {(person?.hist ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No history.</p>
              ) : (
                (person?.hist ?? []).map((h, idx) => (
                  <div
                    key={`${h.t}-${idx}`}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm"
                  >
                    <span className="text-xs text-muted-foreground">
                      {formatWhen(h.t)}
                    </span>
                    <span className="font-medium">{h.by}</span>
                    <span className="text-muted-foreground">{h.what}</span>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      )}
    </AppSheet>
  );
}
