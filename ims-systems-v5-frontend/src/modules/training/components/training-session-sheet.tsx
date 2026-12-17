import { useEffect, useMemo, useRef, useState } from "react";
import { askConfirm } from "@/shared/components/confirm-store";
import { FileText, Mail, Pencil, Trash2, XCircle } from "lucide-react";
import { FileDropZone } from "@/modules/files";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { SheetPanelTabs } from "@/modules/activities";
import { notify } from "@/shared/lib/toast";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import {
  useAddSessionAttachmentMutation,
  useCancelSessionMutation,
  useCompetenciesQuery,
  useCompleteSessionMutation,
  useCreateSessionMutation,
  useInviteSessionMutation,
  usePeopleQuery,
  useRemoveSessionAttachmentMutation,
  useSessionQuery,
  useTrainingGapsQuery,
  useTrainingSettingsQuery,
  useUpdateSessionMutation,
} from "../hooks/use-training";
import {
  encodeTrainingFileId,
  openTrainingEvidence,
} from "../lib/file-id";
import { formatDate, nextWorkingDaySlot } from "../lib/training-display";
import { sessionFormSchema } from "../schemas";
import {
  TRAINING_RESULTS,
  type CreateSessionInput,
  type SessionOutcome,
  type TrainingAttachment,
  type TrainingResult,
  type UpdateSessionInput,
} from "../types";
import { TrainingSessionStatusBadge } from "./training-badges";
import { PageLoader } from "@/shared/components/ims-loader";
import { cn } from "@/shared/lib/utils";
import {
  AliceDraftNotice,
  useAliceDraftPrefill,
  useAliceDraftStore,
  useTrainingDraft,
} from "@/modules/ai";
import { ALICE_DRAFT_RING, draftIds, draftNumber, draftString } from "../lib/alice-draft";

export type TrainingSessionSheetMode = "create" | "view" | "edit";

type TrainingSessionSheetProps = {
  open: boolean;
  mode: TrainingSessionSheetMode;
  sessionId?: string | null;
  /** Prefill when booking from the plan. */
  draft?: { cid?: string; attendees?: string[] } | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: TrainingSessionSheetMode) => void;
  canCreate?: boolean;
};

const TABS = [
  { id: "details", label: "Details" },
  { id: "files", label: "Files" },
  { id: "rsvp", label: "RSVP" },
  { id: "actions", label: "Actions" },
];

export function TrainingSessionSheet({
  open,
  mode,
  sessionId,
  draft,
  onOpenChange,
  onModeChange,
  canCreate = true,
}: TrainingSessionSheetProps) {
  const [tab, setTab] = useState("details");
  const [cid, setCid] = useState("");
  const [date, setDate] = useState(() => nextWorkingDaySlot().date);
  const [time, setTime] = useState(() => nextWorkingDaySlot().time);
  const [duration, setDuration] = useState(120);
  const [location, setLocation] = useState("");
  const [trainer, setTrainer] = useState("");
  const [provider, setProvider] = useState("");
  const [cost, setCost] = useState("0");
  const [note, setNote] = useState("");
  const [attendees, setAttendees] = useState<string[]>([]);
  const [cancelReason, setCancelReason] = useState("");
  // Result per attendee when completing (Pass unless changed).
  const [outcomes, setOutcomes] = useState<Record<string, SessionOutcome>>({});
  // Who to invite: null = every attendee (the hub's default).
  const [inviteIds, setInviteIds] = useState<string[] | null>(null);
  const [materialsDropKey, setMaterialsDropKey] = useState(0);
  const [outputsDropKey, setOutputsDropKey] = useState(0);

  const sessionQuery = useSessionQuery(
    mode === "create" ? undefined : (sessionId ?? undefined)
  );
  const compsQuery = useCompetenciesQuery();
  const peopleQuery = usePeopleQuery();
  const settingsQuery = useTrainingSettingsQuery();
  const gapsQuery = useTrainingGapsQuery();
  const createMutation = useCreateSessionMutation();
  const updateMutation = useUpdateSessionMutation(sessionId ?? "");
  const completeMutation = useCompleteSessionMutation();
  const cancelMutation = useCancelSessionMutation();
  const inviteMutation = useInviteSessionMutation();
  const addAttachmentMutation = useAddSessionAttachmentMutation(
    sessionId ?? ""
  );
  const removeAttachmentMutation = useRemoveSessionAttachmentMutation(
    sessionId ?? ""
  );

  const session = sessionQuery.data;
  const comps = useMemo(
    () => (compsQuery.data ?? []).filter((c) => !c.archived),
    [compsQuery.data]
  );
  // Everyone, for names; the attendee list shows non-leavers plus anyone already on the session.
  const everyone = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data]);
  const people = useMemo(
    () => everyone.filter((p) => p.status !== "Leaver" || attendees.includes(p.id)),
    [everyone, attendees]
  );
  const nameOf = (id: string) => everyone.find((p) => p.id === id)?.name ?? id;

  // ALICE's drafts for this sheet (the user still saves or sends each one).
  const formDraft = useTrainingDraft(
    mode === "create" ? ["book_training_session"] : mode === "edit" ? ["update_training_session"] : [],
    mode === "create" ? undefined : (sessionId ?? null)
  );
  const actionDraft = useTrainingDraft(
    ["cancel_training_session", "complete_training_session", "training_invite"],
    sessionId ?? null
  );
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const providers = useMemo(
    () => settingsQuery.data?.providers ?? [],
    [settingsQuery.data?.providers]
  );

  useEffect(() => {
    if (open) setTab(actionDraft ? "actions" : "details");
    // The draft is read when the sheet opens; clearing it later keeps the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  // Results default to Pass for each attendee, once per session load.
  const sessionAttendees = (session?.attendees ?? []).join(",");
  useEffect(() => {
    if (!open || !session) return;
    setOutcomes(Object.fromEntries(session.attendees.map((id) => [id, { result: "Pass" as TrainingResult }])));
    setInviteIds(null);
    setCancelReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session?.id, sessionAttendees]);

  // Initialise the form once per opening (L18). Before, this ran on every
  // render (new draft / comps / providers arrays) and on every 20 s refetch,
  // so ticks, the note and the date snapped back as soon as they changed.
  // View mode follows the saved record; edit and create keep what is typed.
  const initKey = !open
    ? null
    : mode === "create"
      ? `create|${draft?.cid ?? ""}|${(draft?.attendees ?? []).join(",")}`
      : session
        ? `${mode}|${session.id}|${mode === "view" ? session.updatedAt : ""}`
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
      const slot = nextWorkingDaySlot();
      setCid(draft?.cid ?? "");
      setDate(slot.date);
      setTime(slot.time);
      setDuration(120);
      setLocation("");
      setTrainer("");
      setProvider("");
      setCost("0");
      setNote("");
      setAttendees(draft?.attendees ?? []);
      return;
    }
    if (!session) return;
    setCid(session.cid);
    setDate(session.date);
    setTime(session.time || "09:00");
    setDuration(session.duration || 120);
    setLocation(session.location || "");
    setTrainer(session.trainer || "");
    setProvider(session.provider || "");
    setCost(String(session.cost ?? 0));
    setNote(session.note || "");
    setAttendees(session.attendees || []);
  }, [open, initKey, mode, draft, session]);

  /** ALICE's values on top of the session form (after it is initialised). */
  function applyFormDraft(f: Record<string, unknown>) {
    if (draftString(f, "cid")) setCid(draftString(f, "cid")!);
    if (draftString(f, "date")) setDate(draftString(f, "date")!);
    if (draftString(f, "time")) setTime(draftString(f, "time")!);
    if (draftNumber(f, "duration") !== undefined) setDuration(draftNumber(f, "duration")!);
    if (draftString(f, "location") !== undefined) setLocation(draftString(f, "location")!);
    if (draftString(f, "trainer") !== undefined) setTrainer(draftString(f, "trainer")!);
    if (draftString(f, "provider") !== undefined) setProvider(draftString(f, "provider")!);
    if (draftNumber(f, "cost") !== undefined) setCost(String(draftNumber(f, "cost")));
    if (draftString(f, "note") !== undefined) setNote(draftString(f, "note")!);
    const a = draftIds(f, "attendees");
    if (a) setAttendees(a);
  }
  const formAnchor = useAliceDraftPrefill(
    open && (mode === "create" || (mode === "edit" && session)) ? formDraft : null,
    applyFormDraft
  );

  /** Cancel reason, results or invite selection from ALICE, on the Actions tab. */
  function applyActionDraft(f: Record<string, unknown>, d: { kind: string }) {
    if (d.kind === "cancel_training_session") setCancelReason(draftString(f, "reason") ?? "");
    if (d.kind === "complete_training_session" && f.outcomes && typeof f.outcomes === "object") {
      setOutcomes((prev) => ({ ...prev, ...(f.outcomes as Record<string, SessionOutcome>) }));
    }
    if (d.kind === "training_invite") setInviteIds(draftIds(f, "personIds") ?? null);
  }
  const actionAnchor = useAliceDraftPrefill(
    open && mode === "view" && session && tab === "actions" ? actionDraft : null,
    applyActionDraft
  );

  // Defaults that arrive after opening fill only fields still left blank.
  useEffect(() => {
    if (!open || mode !== "create") return;
    if (comps[0]) setCid((current) => current || comps[0]!.id);
  }, [open, mode, comps]);
  useEffect(() => {
    if (!open || mode !== "create") return;
    if (providers[0]) setProvider((current) => current || providers[0]!);
  }, [open, mode, providers]);

  const action = useSheetAction();
  const pending =
    action.pending ||
    createMutation.isPending ||
    updateMutation.isPending ||
    completeMutation.isPending ||
    cancelMutation.isPending ||
    inviteMutation.isPending ||
    addAttachmentMutation.isPending ||
    removeAttachmentMutation.isPending;

  function buildBody(): CreateSessionInput | UpdateSessionInput | null {
    const parsed = sessionFormSchema.safeParse({
      cid,
      date,
      time,
      duration,
      location,
      trainer,
      provider,
      cost: Number(cost) || 0,
      note,
      attendees,
    });
    if (!parsed.success) {
      notify.error(parsed.error.issues[0]?.message ?? "Invalid form");
      return null;
    }
    return {
      cid: parsed.data.cid,
      date: parsed.data.date,
      time: parsed.data.time || undefined,
      duration: parsed.data.duration,
      location: parsed.data.location || undefined,
      trainer: parsed.data.trainer || undefined,
      provider: parsed.data.provider || undefined,
      cost: parsed.data.cost,
      note: parsed.data.note || undefined,
      attendees: parsed.data.attendees,
    };
  }

  function plural(n: number, one: string, many: string): string | undefined {
    if (n <= 0) return undefined;
    return `${n} ${n === 1 ? one : many}`;
  }

  async function handleSave() {
    const body = buildBody();
    if (!body) return;
    if (mode === "create") {
      const ids = body.attendees ?? [];
      const count = ids.length;
      const withAccount = people.filter((p) => ids.includes(p.id) && p.userId).length;
      const draftKey = formDraft?.key;
      const created = await action.run("training.session", {
        save: () => createMutation.mutateAsync(body as CreateSessionInput),
        record: {
          title: comps.find((c) => c.id === body.cid)?.name ?? "Session",
          count: `${count} ${count === 1 ? "person" : "people"} on ${formatDate(body.date ?? "")}`,
          date: formatDate(body.date ?? ""),
          attendees: plural(withAccount, "attendee", "attendees"),
        },
        close: () => onOpenChange(false),
        errorMessage: "Unable to save session",
      });
      if (created.status === "saved" && draftKey) {
        const courseName = comps.find((c) => c.id === body.cid)?.name ?? "Session";
        markDraftSaved(draftKey, {
          reference: `${courseName} · ${formatDate(body.date ?? "")}`,
          href: `/training?view=sessions&session=${created.saved.id}`,
        });
      }
      return;
    }
    const draftKey = formDraft?.key;
    const updated = await action.run("training.session.update", {
      save: () => updateMutation.mutateAsync(body),
      close: () => onModeChange("view"),
      errorMessage: "Unable to save session",
    });
    if (updated.status === "saved" && draftKey && sessionId) {
      markDraftSaved(draftKey, { reference: sessionTitle ?? "Session", href: `/training?view=sessions&session=${sessionId}` });
    }
  }

  const sessionTitle = session
    ? `${comps.find((c) => c.id === session.cid)?.name ?? "Session"} on ${formatDate(session.date)}`
    : undefined;

  /** The action draft of this kind, if it is the open one. */
  const draftFor = (kind: string) => (actionDraft?.draft.kind === kind ? actionDraft : null);

  async function handleInvite() {
    if (!sessionId) return;
    if (inviteIds && !inviteIds.length) {
      notify.error("Choose who to invite");
      return;
    }
    const draft = draftFor("training_invite");
    const ids = inviteIds ?? undefined;
    const result = await action.run("training.session.invite", {
      save: () =>
        inviteMutation.mutateAsync({ id: sessionId, personIds: ids }) as Promise<{
          results?: { status: string }[];
        }>,
      fromSaved: (saved) => {
        const results = saved?.results ?? [];
        const by = (status: string) => results.filter((r) => r.status === status).length;
        return {
          sent: plural(by("sent"), "person was", "people were"),
          noEmail: plural(by("no-email"), "person", "people"),
          failed: plural(by("error"), "invite", "invites"),
        };
      },
      subtitle: sessionTitle,
      errorMessage: "Unable to send invites",
    });
    if (result.status === "saved" && draft) {
      const names = (ids ?? session?.attendees ?? []).map(nameOf);
      markDraftSaved(draft.key, { reference: names.join(", "), href: `/training?view=sessions&session=${sessionId}` });
    }
  }

  async function handleComplete() {
    if (!sessionId) return;
    const total = session?.attendees.length ?? 0;
    const draft = draftFor("complete_training_session");
    const result = await action.run("training.session.complete", {
      save: () =>
        completeMutation.mutateAsync({ id: sessionId, outcomes }) as Promise<{
          records?: unknown[];
        }>,
      fromSaved: (saved) => {
        const written = saved?.records?.length ?? 0;
        return {
          records: plural(written, "training record was", "training records were"),
          absent: plural(Math.max(0, total - written), "person was", "people were"),
        };
      },
      subtitle: sessionTitle,
      close: () => onOpenChange(false),
      errorMessage: "Unable to complete session",
    });
    if (result.status === "saved" && draft) {
      const n = result.saved?.records?.length ?? 0;
      markDraftSaved(draft.key, {
        reference: `${n} ${n === 1 ? "result" : "results"} for ${sessionTitle ?? "the session"}`,
        href: `/training?view=sessions&session=${sessionId}`,
      });
    }
  }

  async function handleCancel() {
    if (!sessionId) return;
    const reason = cancelReason.trim();
    const draft = draftFor("cancel_training_session");
    const result = await action.run("training.session.cancel", {
      save: () => cancelMutation.mutateAsync({ id: sessionId, reason: reason || undefined }),
      record: {
        title: comps.find((c) => c.id === session?.cid)?.name ?? "The session",
        date: session ? formatDate(session.date) : undefined,
        reason: reason || undefined,
      },
      subtitle: sessionTitle,
      close: () => onOpenChange(false),
      errorMessage: "Unable to cancel session",
    });
    if (result.status === "saved" && draft) {
      markDraftSaved(draft.key, { reference: sessionTitle ?? "Session", href: `/training?view=sessions&session=${sessionId}` });
    }
  }

  async function handleUpload(
    kind: "materials" | "outputs",
    meta: { Name: string; Key: string; key: string; Bucket: string },
    file: File
  ) {
    if (!sessionId) return;
    try {
      await addAttachmentMutation.mutateAsync({
        kind,
        body: {
          name: file.name || meta.Name,
          size: file.size,
          type: file.type || "application/octet-stream",
          fileId: encodeTrainingFileId(meta),
          shared: kind === "materials",
        },
      });
      notify.success(kind === "materials" ? "Material added" : "Output added");
      if (kind === "materials") setMaterialsDropKey((k) => k + 1);
      else setOutputsDropKey((k) => k + 1);
    } catch (error) {
      notify.fromError(error, "Unable to attach file");
    }
  }

  async function handleRemoveAttachment(
    kind: "materials" | "outputs",
    attachmentId: string
  ) {
    if (!sessionId) return;
    if (
      !(await askConfirm({
        title: "Remove this file from the session?",
        description: "The file is taken off the session for everyone.",
        confirmLabel: "Remove file",
        tone: "danger",
      }))
    )
      return;
    try {
      await removeAttachmentMutation.mutateAsync({ kind, attachmentId });
      notify.success("File removed");
    } catch (error) {
      notify.fromError(error, "Unable to remove file");
    }
  }

  // Everyone whose competency for the chosen course is expired, due or missing.
  const dueForCourse = useMemo(() => {
    const active = new Set(people.map((p) => p.id));
    return [
      ...new Set(
        (gapsQuery.data ?? [])
          .filter((g) => g.cid === cid && ["over", "soon", "none"].includes(g.st))
          .map((g) => g.personId)
          .filter((id) => active.has(id))
      ),
    ];
  }, [gapsQuery.data, cid, people]);
  const dueNotTicked = dueForCourse.filter((id) => !attendees.includes(id));

  function selectEveryoneDue() {
    setAttendees((prev) => [...new Set([...prev, ...dueForCourse])]);
  }

  function toggleAttendee(id: string) {
    setAttendees((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function renderAttachmentList(
    kind: "materials" | "outputs",
    items: TrainingAttachment[]
  ) {
    if (!items.length) {
      return (
        <p className="text-sm text-muted-foreground">
          No {kind === "materials" ? "materials" : "outputs"} yet.
        </p>
      );
    }
    return (
      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2 text-sm"
          >
            <div className="min-w-0">
              <div className="truncate font-medium">{item.name}</div>
              <div className="ims-text-meta">
                {item.by ? `${item.by} · ` : ""}
                {item.shared ? "Shared with invitees" : "Internal"}
              </div>
            </div>
            <div className="flex gap-1">
              {item.fileId || item.url ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (item.fileId) void openTrainingEvidence(item.fileId);
                    else if (item.url)
                      window.open(item.url, "_blank", "noopener,noreferrer");
                  }}
                >
                  <FileText className="size-3.5" /> Open
                </Button>
              ) : null}
              {canCreate && session?.status === "Planned" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => void handleRemoveAttachment(kind, item.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const title =
    mode === "create"
      ? "Plan session"
      : comps.find((c) => c.id === session?.cid)?.name ?? "Session";

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={
        session ? `${formatDate(session.date)} · ${session.status}` : undefined
      }
      className="sm:max-w-xl"
    >
      {mode !== "create" && sessionQuery.isLoading ? (
        <PageLoader label="Loading…" compact className="py-8" />
      ) : (
        <div className="space-y-4">
          {mode !== "create" && session ? (
            <div className="flex flex-wrap items-center gap-2">
              <TrainingSessionStatusBadge status={session.status} />
              {canCreate &&
              mode === "view" &&
              session.status === "Planned" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onModeChange("edit")}
                >
                  <Pencil className="size-3.5" /> Edit
                </Button>
              ) : null}
            </div>
          ) : null}

          {mode !== "create" ? (
            <SheetPanelTabs tabs={TABS} value={tab} onChange={setTab} />
          ) : null}

          {mode === "create" || mode === "edit" ? (
            <div ref={formAnchor} className="scroll-mt-4">
            {formDraft ? (
              <AliceDraftNotice draft={formDraft.draft} currentUpdatedAt={mode === "edit" ? session?.updatedAt : undefined} />
            ) : null}
            <FormSection title="Session">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Course">
                  <select
                    className="ims-select ims-field"
                    value={cid}
                    disabled={pending}
                    onChange={(e) => setCid(e.target.value)}
                  >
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
                    value={date}
                    disabled={pending}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </FormField>
                <FormField label="Time">
                  <input
                    type="time"
                    className="ims-field"
                    value={time}
                    disabled={pending}
                    onChange={(e) => setTime(e.target.value)}
                  />
                </FormField>
                <FormField label="Duration (minutes)">
                  <input
                    type="number"
                    className="ims-field"
                    value={duration}
                    disabled={pending}
                    onChange={(e) => setDuration(Number(e.target.value) || 0)}
                  />
                </FormField>
                <FormField label="Location">
                  <input
                    className="ims-field"
                    value={location}
                    disabled={pending}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </FormField>
                <FormField label="Trainer">
                  <input
                    className="ims-field"
                    value={trainer}
                    disabled={pending}
                    onChange={(e) => setTrainer(e.target.value)}
                  />
                </FormField>
                <FormField label="Provider">
                  {providers.length ? (
                    <select
                      className="ims-select ims-field"
                      value={provider}
                      disabled={pending}
                      onChange={(e) => setProvider(e.target.value)}
                    >
                      <option value="">—</option>
                      {providers.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="ims-field"
                      value={provider}
                      disabled={pending}
                      onChange={(e) => setProvider(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Cost">
                  <input
                    type="number"
                    className="ims-field"
                    value={cost}
                    disabled={pending}
                    onChange={(e) => setCost(e.target.value)}
                  />
                </FormField>
              </div>
              <FormField label="Note">
                <textarea
                  className="ims-field min-h-[60px]"
                  value={note}
                  disabled={pending}
                  onChange={(e) => setNote(e.target.value)}
                />
              </FormField>
              <FormField label="Attendees">
                {dueNotTicked.length ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mb-2"
                    disabled={pending}
                    onClick={selectEveryoneDue}
                  >
                    Select everyone due ({dueNotTicked.length})
                  </Button>
                ) : null}
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border-subtle p-2">
                  {people.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={attendees.includes(p.id)}
                        disabled={pending}
                        onChange={() => toggleAttendee(p.id)}
                      />
                      {p.name}
                      {p.email ? (
                        <span className="ims-text-meta">{p.email}</span>
                      ) : null}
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
                  {action.pending
                    ? "Saving…"
                    : mode === "create"
                      ? "Plan session"
                      : "Save"}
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

          {mode === "view" && tab === "details" && session ? (
            <div className="space-y-2 text-sm">
              <p>
                <span className="text-muted-foreground">Date:</span>{" "}
                {formatDate(session.date)}
                {session.time ? ` · ${session.time}` : ""}
              </p>
              <p>
                <span className="text-muted-foreground">Location:</span>{" "}
                {session.location || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">Trainer:</span>{" "}
                {session.trainer || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">Attendees:</span>{" "}
                {(session.attendees || []).map(nameOf).join(", ") || "—"}
              </p>
              {session.note ? (
                <p className="text-muted-foreground">{session.note}</p>
              ) : null}
            </div>
          ) : null}

          {mode === "view" && tab === "files" && session ? (
            <div className="space-y-5">
              <FormSection title="Course materials">
                <p className="mb-2 text-xs text-muted-foreground">
                  Shared with invitees (slides, agenda, pre-reads).
                </p>
                {renderAttachmentList("materials", session.materials || [])}
                {canCreate && session.status === "Planned" ? (
                  <div className="mt-3">
                    <FileDropZone
                      key={materialsDropKey}
                      path="training"
                      multiple={false}
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx"
                      disabled={pending}
                      onUploaded={(meta, file) =>
                        void handleUpload("materials", meta, file)
                      }
                    />
                  </div>
                ) : null}
              </FormSection>
              <FormSection title="Session outputs">
                <p className="mb-2 text-xs text-muted-foreground">
                  Attendance sheets, certificates or signed registers. The first
                  output with a file is linked when you complete the session.
                </p>
                {renderAttachmentList("outputs", session.outputs || [])}
                {canCreate && session.status === "Planned" ? (
                  <div className="mt-3">
                    <FileDropZone
                      key={outputsDropKey}
                      path="training"
                      multiple={false}
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      disabled={pending}
                      onUploaded={(meta, file) =>
                        void handleUpload("outputs", meta, file)
                      }
                    />
                  </div>
                ) : null}
              </FormSection>
            </div>
          ) : null}

          {mode === "view" && tab === "rsvp" && session ? (
            <div className="space-y-2">
              {(session.attendees || []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No attendees.</p>
              ) : (
                (session.attendees || []).map((pid) => {
                  const p = everyone.find((x) => x.id === pid);
                  const r = session.rsvp?.[pid];
                  return (
                    <div
                      key={pid}
                      className="flex items-center justify-between rounded-lg border border-border-subtle px-3 py-2 text-sm"
                    >
                      <span>{p?.name ?? pid}</span>
                      <span className="text-xs capitalize text-muted-foreground">
                        {r?.status ?? "pending"}
                        {r?.note ? ` · ${r.note}` : ""}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          ) : null}

          {mode === "view" &&
          tab === "actions" &&
          session &&
          canCreate &&
          session.status === "Planned" ? (
            <div ref={actionAnchor} className="scroll-mt-4 space-y-5">
              {actionDraft ? (
                <AliceDraftNotice
                  draft={actionDraft.draft}
                  currentUpdatedAt={session.updatedAt}
                  compact={actionDraft.draft.kind !== "cancel_training_session"}
                  className="mb-2"
                />
              ) : null}

              <FormSection title="Invitations">
                <p className="mb-2 text-xs text-muted-foreground">
                  Emails a calendar invite with accept and decline links
                  {inviteIds ? " to the people ticked." : " to every attendee."}
                </p>
                {inviteIds ? (
                  <div className="mb-3 divide-y divide-border-subtle rounded-md border border-border-subtle">
                    {session.attendees.map((pid) => (
                      <label key={pid} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
                        <input
                          type="checkbox"
                          checked={inviteIds.includes(pid)}
                          disabled={pending}
                          onChange={() =>
                            setInviteIds((prev) =>
                              (prev ?? []).includes(pid)
                                ? (prev ?? []).filter((x) => x !== pid)
                                : [...(prev ?? []), pid]
                            )
                          }
                        />
                        {nameOf(pid)}
                      </label>
                    ))}
                  </div>
                ) : null}
                <Button
                  type="button"
                  variant={draftFor("training_invite") ? "default" : "outline"}
                  disabled={pending}
                  className={cn(draftFor("training_invite") && ALICE_DRAFT_RING)}
                  onClick={() => void handleInvite()}
                >
                  <Mail className="size-3.5" /> Send invitations
                </Button>
              </FormSection>

              <FormSection title="Complete">
                <p className="mb-2 text-xs text-muted-foreground">
                  Records each attendee&apos;s result (Absent records nothing).
                  Upload session outputs under Files first if you want
                  certificates linked.
                </p>
                {session.attendees.length ? (
                  <div className="mb-3 divide-y divide-border-subtle rounded-md border border-border-subtle">
                    {session.attendees.map((pid) => (
                      <div key={pid} className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-sm">
                        <span className="min-w-0 truncate">{nameOf(pid)}</span>
                        <select
                          className="ims-select ims-field-sm w-auto min-w-[11rem]"
                          aria-label={`Result for ${nameOf(pid)}`}
                          value={outcomes[pid]?.result ?? "Pass"}
                          disabled={pending}
                          onChange={(e) =>
                            setOutcomes((prev) => ({
                              ...prev,
                              [pid]: { ...prev[pid], result: e.target.value as TrainingResult },
                            }))
                          }
                        >
                          {TRAINING_RESULTS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                ) : null}
                <Button
                  type="button"
                  variant={draftFor("complete_training_session") ? "default" : "outline"}
                  disabled={pending}
                  className={cn(draftFor("complete_training_session") && ALICE_DRAFT_RING)}
                  onClick={() => void handleComplete()}
                >
                  Complete session
                </Button>
              </FormSection>

              <FormSection title="Cancel">
                <FormField label="Cancel reason">
                  <input
                    className="ims-field"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                </FormField>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  className={cn("mt-2", draftFor("cancel_training_session") && ALICE_DRAFT_RING)}
                  onClick={() => void handleCancel()}
                >
                  <XCircle className="size-3.5" /> Cancel session
                </Button>
              </FormSection>
            </div>
          ) : null}
        </div>
      )}
    </AppSheet>
  );
}
