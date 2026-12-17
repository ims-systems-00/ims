import { apiBlobRequest, apiRequest, type HttpMethod } from "@/shared/lib/http";
import { encodeTrainingFileId } from "../lib/file-id";
import type {
  CreateCompetencyInput,
  SaveCourseDraftInput,
  TrainingCourseContent,
  TrainingCourseContentView,
  TrainingCourseSummary,
  CreateExternalPersonInput,
  CreatePersonInput,
  CreateRecordInput,
  CreateRoleInput,
  CreateSessionInput,
  ListPeopleParams,
  SelfTokenResult,
  SessionOutcome,
  TrainingCompetency,
  TrainingGapItem,
  TrainingLogEntry,
  TrainingMatrix,
  TrainingOverview,
  TrainingPerson,
  TrainingPlanGroup,
  TrainingReadinessCheck,
  TrainingRecord,
  TrainingRole,
  TrainingRsvpStatus,
  TrainingRsvpView,
  TrainingSelfView,
  TrainingSession,
  TrainingSettings,
  UpdateCompetencyInput,
  UpdatePersonInput,
  UpdateRoleInput,
  UpdateSessionInput,
  UpdateTrainingSettingsInput,
  AssignCourseInput,
  AssignCourseResult,
  AutoAssignResult,
  ListAssignmentsParams,
  MyTrainingCourses,
  TrainingAssignment,
  TrainingAssignmentList,
  TrainingAttemptPaper,
  TrainingAttemptResult,
  UpdateAssignmentInput,
  TrainingAssessmentCheck,
  TrainingCourseInsights,
  TrainingScoreMatrix,
  TrainingLibrary,
  AdoptLibraryInput,
  AdoptLibraryResult,
  UpdateLibraryResult,
  DraftQuestionsInput,
  DraftQuestionsResult,
} from "../types";

function toQuery(
  params: Record<string, string | number | boolean | undefined>
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function publicRequest<T>(
  path: string,
  init?: { method?: HttpMethod; body?: unknown }
): Promise<T> {
  return apiRequest<T>(path, {
    method: init?.method,
    body: init?.body,
  });
}

// --- Settings / log / bootstrap ---

export function getTrainingSettings(): Promise<TrainingSettings> {
  return apiRequest<TrainingSettings>("/training/settings");
}

export function updateTrainingSettings(
  body: UpdateTrainingSettingsInput
): Promise<TrainingSettings> {
  return apiRequest<TrainingSettings>("/training/settings", {
    method: "PUT",
    body,
  });
}

export function getTrainingLog(): Promise<TrainingLogEntry[]> {
  return apiRequest<TrainingLogEntry[]>("/training/log");
}

export function ensureTrainingCatalogue(): Promise<unknown> {
  return apiRequest("/training/bootstrap", { method: "POST" });
}

// --- Competencies ---

export function listCompetencies(): Promise<TrainingCompetency[]> {
  return apiRequest<TrainingCompetency[]>("/training/competencies");
}

export function createCompetency(
  body: CreateCompetencyInput
): Promise<TrainingCompetency> {
  return apiRequest<TrainingCompetency>("/training/competencies", {
    method: "POST",
    body,
  });
}

export function updateCompetency(
  id: string,
  body: UpdateCompetencyInput
): Promise<TrainingCompetency> {
  return apiRequest<TrainingCompetency>(`/training/competencies/${id}`, {
    method: "PUT",
    body,
  });
}

export function archiveCompetency(id: string): Promise<TrainingCompetency> {
  return apiRequest<TrainingCompetency>(`/training/competencies/${id}`, {
    method: "DELETE",
  });
}

// --- Course content (Training Courses) ---

export function listCourseSummaries(): Promise<TrainingCourseSummary[]> {
  return apiRequest<TrainingCourseSummary[]>("/training/courses");
}

export function getCourseContent(cid: string): Promise<TrainingCourseContentView> {
  return apiRequest<TrainingCourseContentView>(`/training/competencies/${cid}/content`);
}

export function saveCourseDraft(
  cid: string,
  body: SaveCourseDraftInput
): Promise<{ draft: TrainingCourseContent; errors: string[] }> {
  return apiRequest(`/training/competencies/${cid}/content`, { method: "PUT", body });
}

export function discardCourseDraft(cid: string): Promise<{ ok: boolean; removed: boolean }> {
  return apiRequest(`/training/competencies/${cid}/content/draft`, { method: "DELETE" });
}

export function publishCourse(
  cid: string
): Promise<{ content: TrainingCourseContent; previousVersion: number | null }> {
  return apiRequest(`/training/competencies/${cid}/content/publish`, { method: "POST" });
}

// --- Assignments (Training Courses) ---

export function listAssignments(
  params: ListAssignmentsParams = {}
): Promise<TrainingAssignmentList> {
  return apiRequest<TrainingAssignmentList>(`/training/assignments${toQuery(params)}`);
}

export function assignCourse(body: AssignCourseInput): Promise<AssignCourseResult> {
  return apiRequest<AssignCourseResult>("/training/assignments", { method: "POST", body });
}

export function runAutoAssign(): Promise<AutoAssignResult> {
  return apiRequest<AutoAssignResult>("/training/assignments/auto", { method: "POST" });
}

export function updateAssignment(
  id: string,
  body: UpdateAssignmentInput
): Promise<TrainingAssignment> {
  return apiRequest<TrainingAssignment>(`/training/assignments/${id}`, { method: "PATCH", body });
}

// --- Scores, insights and the 7.2 check (Training Courses) ---

export function getTrainingScores(): Promise<TrainingScoreMatrix> {
  return apiRequest<TrainingScoreMatrix>("/training/scores");
}

export function getCourseInsights(cid: string): Promise<TrainingCourseInsights> {
  return apiRequest<TrainingCourseInsights>(`/training/insights/${cid}`);
}

export function getAssessmentCheck(): Promise<TrainingAssessmentCheck> {
  return apiRequest<TrainingAssessmentCheck>("/training/checks/assessments");
}

export function draftCourseQuestions(cid: string, body: DraftQuestionsInput): Promise<DraftQuestionsResult> {
  return apiRequest<DraftQuestionsResult>(`/training/competencies/${cid}/content/draft-questions`, {
    method: "POST",
    body,
  });
}

// --- Standard library (Training Courses) ---

export function getTrainingLibrary(): Promise<TrainingLibrary> {
  return apiRequest<TrainingLibrary>("/training/library");
}

export function adoptLibraryCourse(key: string, body: AdoptLibraryInput): Promise<AdoptLibraryResult> {
  return apiRequest<AdoptLibraryResult>(`/training/library/${encodeURIComponent(key)}/adopt`, {
    method: "POST",
    body,
  });
}

export function updateLibraryCourse(key: string): Promise<UpdateLibraryResult> {
  return apiRequest<UpdateLibraryResult>(`/training/library/${encodeURIComponent(key)}/update`, {
    method: "POST",
  });
}

/**
 * Where the learner's course calls go: the signed-in "My training" page, or
 * the self-service link (token in the path, no login).
 */
export type LearnerChannel = { kind: "me" } | { kind: "token"; token: string };

/** Stable, so query keys and effects don't churn. */
export const ME_CHANNEL: LearnerChannel = { kind: "me" };

function learnerBase(channel: LearnerChannel): string {
  return channel.kind === "me"
    ? "/training/me"
    : `/training/public/self/${encodeURIComponent(channel.token)}`;
}

export function getMyCourses(channel: LearnerChannel): Promise<MyTrainingCourses> {
  return apiRequest<MyTrainingCourses>(`${learnerBase(channel)}/courses`);
}

export function startCourseAttempt(
  channel: LearnerChannel,
  assignmentId: string
): Promise<TrainingAttemptPaper> {
  return apiRequest<TrainingAttemptPaper>(`${learnerBase(channel)}/attempts`, {
    method: "POST",
    body: { assignmentId },
  });
}

export function submitCourseAttempt(
  channel: LearnerChannel,
  attemptId: string,
  answers: Record<string, number | null>
): Promise<TrainingAttemptResult> {
  return apiRequest<TrainingAttemptResult>(
    `${learnerBase(channel)}/attempts/${attemptId}/submit`,
    { method: "POST", body: { answers } }
  );
}

export function completeCourse(
  channel: LearnerChannel,
  assignmentId: string
): Promise<{ status: "passed"; recordId: string }> {
  return apiRequest(`${learnerBase(channel)}/assignments/${assignmentId}/complete`, {
    method: "POST",
  });
}

export function getCourseModuleFile(
  channel: LearnerChannel,
  assignmentId: string,
  moduleId: string
): Promise<{ url: string; name: string }> {
  return apiRequest(
    `${learnerBase(channel)}/assignments/${assignmentId}/modules/${encodeURIComponent(moduleId)}/file`
  );
}

// --- Roles ---

export function listRoles(): Promise<TrainingRole[]> {
  return apiRequest<TrainingRole[]>("/training/roles");
}

export function createRole(body: CreateRoleInput): Promise<TrainingRole> {
  return apiRequest<TrainingRole>("/training/roles", {
    method: "POST",
    body,
  });
}

export function updateRole(
  id: string,
  body: UpdateRoleInput
): Promise<TrainingRole> {
  return apiRequest<TrainingRole>(`/training/roles/${id}`, {
    method: "PUT",
    body,
  });
}

export function removeRole(id: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/training/roles/${id}`, {
    method: "DELETE",
  });
}

// --- People ---

export function listPeople(
  params: ListPeopleParams = {}
): Promise<TrainingPerson[]> {
  return apiRequest<TrainingPerson[]>(
    `/training/people${toQuery({
      status: params.status,
      site: params.site,
      role: params.role,
      search: params.search,
      gapsOnly: params.gapsOnly,
    })}`
  );
}

export function getPerson(id: string): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>(`/training/people/${id}`);
}

export function createPerson(
  body: CreatePersonInput
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>("/training/people", {
    method: "POST",
    body,
  });
}

export function addExternalPerson(
  body: CreateExternalPersonInput
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>("/training/people/external", {
    method: "POST",
    body,
  });
}

export function updatePerson(
  id: string,
  body: UpdatePersonInput
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>(`/training/people/${id}`, {
    method: "PUT",
    body,
  });
}

export function markLeaver(
  id: string,
  body?: { date?: string }
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>(`/training/people/${id}/leaver`, {
    method: "POST",
    body: body ?? {},
  });
}

export function setExemption(
  id: string,
  body: { cid: string; reason: string }
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>(`/training/people/${id}/exempt`, {
    method: "POST",
    body,
  });
}

export function clearExemption(
  id: string,
  cid: string
): Promise<TrainingPerson> {
  return apiRequest<TrainingPerson>(
    `/training/people/${id}/exempt/${encodeURIComponent(cid)}`,
    { method: "DELETE" }
  );
}

export function acknowledgePolicy(
  id: string,
  body: { cid: string; answers?: number[] }
): Promise<TrainingRecord> {
  return apiRequest<TrainingRecord>(`/training/people/${id}/acknowledge`, {
    method: "POST",
    body,
  });
}

export function issueSelfToken(id: string): Promise<SelfTokenResult> {
  return apiRequest<SelfTokenResult>(`/training/people/${id}/self-token`, {
    method: "POST",
  });
}

// --- Records ---

export function listRecords(personId?: string): Promise<TrainingRecord[]> {
  return apiRequest<TrainingRecord[]>(
    `/training/records${toQuery({ personId })}`
  );
}

export function createRecord(
  body: CreateRecordInput
): Promise<TrainingRecord> {
  return apiRequest<TrainingRecord>("/training/records", {
    method: "POST",
    body,
  });
}

export function verifyRecord(id: string): Promise<TrainingRecord> {
  return apiRequest<TrainingRecord>(`/training/records/${id}/verify`, {
    method: "POST",
  });
}

// --- Sessions ---

export function listSessions(): Promise<TrainingSession[]> {
  return apiRequest<TrainingSession[]>("/training/sessions");
}

export function getSession(id: string): Promise<TrainingSession> {
  return apiRequest<TrainingSession>(`/training/sessions/${id}`);
}

export function createSession(
  body: CreateSessionInput
): Promise<TrainingSession> {
  return apiRequest<TrainingSession>("/training/sessions", {
    method: "POST",
    body,
  });
}

export function updateSession(
  id: string,
  body: UpdateSessionInput
): Promise<TrainingSession> {
  return apiRequest<TrainingSession>(`/training/sessions/${id}`, {
    method: "PUT",
    body,
  });
}

export function completeSession(
  id: string,
  outcomes?: Record<string, SessionOutcome>
): Promise<unknown> {
  return apiRequest(`/training/sessions/${id}/complete`, {
    method: "POST",
    body: { outcomes },
  });
}

export function cancelSession(
  id: string,
  reason?: string
): Promise<TrainingSession> {
  return apiRequest<TrainingSession>(`/training/sessions/${id}/cancel`, {
    method: "POST",
    body: { reason },
  });
}

export function inviteSession(
  id: string,
  personIds?: string[]
): Promise<unknown> {
  return apiRequest(`/training/sessions/${id}/invite`, {
    method: "POST",
    body: { personIds },
  });
}

export function rsvpSession(
  id: string,
  body: { personId?: string; status: TrainingRsvpStatus; note?: string }
): Promise<unknown> {
  return apiRequest(`/training/sessions/${id}/rsvp`, {
    method: "POST",
    body,
  });
}

export type SessionAttachmentInput = {
  name: string;
  size?: number;
  type?: string;
  fileId?: string | null;
  url?: string | null;
  shared?: boolean;
  note?: string;
};

export function addSessionAttachment(
  id: string,
  kind: "materials" | "outputs",
  body: SessionAttachmentInput
): Promise<TrainingSession> {
  return apiRequest<TrainingSession>(`/training/sessions/${id}/${kind}`, {
    method: "POST",
    body,
  });
}

export function removeSessionAttachment(
  id: string,
  kind: "materials" | "outputs",
  attachmentId: string
): Promise<TrainingSession> {
  return apiRequest<TrainingSession>(
    `/training/sessions/${id}/${kind}/${attachmentId}`,
    { method: "DELETE" }
  );
}

// --- Read models ---

export function getTrainingOverview(): Promise<TrainingOverview> {
  return apiRequest<TrainingOverview>("/training/overview");
}

export function getTrainingMatrix(): Promise<TrainingMatrix> {
  return apiRequest<TrainingMatrix>("/training/matrix");
}

export function getTrainingGaps(): Promise<TrainingGapItem[]> {
  return apiRequest<TrainingGapItem[]>("/training/gaps");
}

export function getTrainingPlan(months = 3): Promise<TrainingPlanGroup[]> {
  return apiRequest<TrainingPlanGroup[]>(
    `/training/plan${toQuery({ months })}`
  );
}

export function getTrainingReadiness(): Promise<TrainingReadinessCheck[]> {
  return apiRequest<TrainingReadinessCheck[]>("/training/readiness");
}

export async function openAuditorPack(): Promise<void> {
  const data = await apiRequest<{ html: string }>(
    "/training/auditor-pack?format=html"
  );
  const blob = new Blob([data.html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function downloadAuditorPackPdf(): Promise<void> {
  const { downloadHtmlDocumentAsPdf } = await import(
    "@/shared/lib/download-html-pdf"
  );
  const data = await apiRequest<{ html: string }>(
    "/training/auditor-pack?format=html"
  );
  await downloadHtmlDocumentAsPdf(data.html, "training-auditor-pack.pdf");
}

export async function downloadMatrixCsv(): Promise<void> {
  const blob = await apiBlobRequest("/training/export/matrix.csv", {
    accept: "text/csv",
  });
  triggerDownload(blob, "training-matrix.csv");
}

// --- Public self ---

export function getPublicSelfView(token: string): Promise<TrainingSelfView> {
  return publicRequest(
    `/training/public/self/${encodeURIComponent(token)}`
  );
}

export function publicSelfAcknowledge(
  token: string,
  body: { cid: string; answers?: number[] }
): Promise<TrainingRecord> {
  return publicRequest(
    `/training/public/self/${encodeURIComponent(token)}/acknowledge`,
    { method: "POST", body }
  );
}

export function publicSelfUpload(
  token: string,
  body: {
    cid: string;
    date?: string;
    provider?: string;
    ref?: string;
    fileId?: string | null;
    note?: string;
  }
): Promise<TrainingRecord> {
  return publicRequest(
    `/training/public/self/${encodeURIComponent(token)}/upload`,
    { method: "POST", body }
  );
}

export function preparePublicSelfUpload(
  token: string,
  body: { fileName: string; contentType?: string; fileSize?: number }
): Promise<{ url: string; storageInfo: import("../types").TrainingFileMeta }> {
  return publicRequest(
    `/training/public/self/${encodeURIComponent(token)}/prepare-upload`,
    { method: "POST", body }
  );
}

export async function uploadViaPublicSelfToken(
  token: string,
  file: File
): Promise<string> {
  const prepared = await preparePublicSelfUpload(token, {
    fileName: file.name,
    contentType: file.type || undefined,
    fileSize: file.size,
  });
  if (!prepared.url.startsWith("memory://")) {
    const response = await fetch(prepared.url, {
      method: "PUT",
      body: file,
      headers: {
        ...(file.type ? { "Content-Type": file.type } : {}),
      },
    });
    if (!response.ok) {
      throw new Error(`Upload failed (${response.status})`);
    }
  }
  return encodeTrainingFileId(prepared.storageInfo);
}

// --- Public RSVP ---

export function getPublicRsvpView(token: string): Promise<TrainingRsvpView> {
  return publicRequest(
    `/training/public/rsvp/${encodeURIComponent(token)}`
  );
}

export function publicRsvp(
  token: string,
  body: { status: TrainingRsvpStatus; note?: string }
): Promise<{ status: TrainingRsvpStatus; note: string; t: string }> {
  return publicRequest(`/training/public/rsvp/${encodeURIComponent(token)}`, {
    method: "POST",
    body,
  });
}

/** The learner's certificate for a course passed with a score (a PDF, opened by URL). */
export function getCourseCertificate(
  channel: LearnerChannel,
  assignmentId: string
): Promise<{ url: string; name: string }> {
  return apiRequest(`${learnerBase(channel)}/assignments/${assignmentId}/certificate`);
}
