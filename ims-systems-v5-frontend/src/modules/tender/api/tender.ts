import { apiBlobRequest, apiRequest } from "@/shared/lib/http";
import type {
  AddDocumentInput,
  ApproveInput,
  AssessRequirementInput,
  CreateQuestionnaireInput,
  DraftQuestionnaireInput,
  FileUploadUrlInput,
  FileUploadUrlResult,
  MarkSubmittedInput,
  ParseUploadInput,
  ParseUploadResult,
  SetAnswerInput,
  SetPricingInput,
  StandaloneDraftInput,
  SubmitInput,
  TenderAliceBidResult,
  TenderAliceBidTask,
  TenderCaseStudy,
  TenderFlags,
  TenderGap,
  TenderCertificate,
  TenderDraftResult,
  TenderFacts,
  TenderGateResponse,
  TenderLibraryAnswer,
  TenderLibraryHealth,
  TenderLogEntry,
  TenderPolicy,
  TenderPricing,
  TenderQuestionnaire,
  TenderQuestion,
  TenderRate,
  TenderRequirement,
  TenderService,
  TenderSettings,
  TenderSettingsResponse,
  TenderStats,
  TenderSubmissionPreview,
  TenderSubmissionResult,
  UpdateBidInput,
  UpdateTenderSettingsInput,
  UpsertAnswerInput,
  UpsertCaseInput,
  UpsertCertificateInput,
  UpsertPolicyInput,
  UpsertRateInput,
  UpsertServiceInput,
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

/* ---------------- settings / facts / hub ---------------- */

export function getTenderSettings(): Promise<TenderSettingsResponse> {
  return apiRequest<TenderSettingsResponse>("/tender/settings");
}

export function updateTenderSettings(
  body: UpdateTenderSettingsInput
): Promise<TenderSettings> {
  return apiRequest<TenderSettings>("/tender/settings", {
    method: "PUT",
    body,
  });
}

export function updateTenderFacts(facts: TenderFacts): Promise<TenderFacts> {
  return apiRequest<TenderFacts>("/tender/facts", {
    method: "PUT",
    body: facts,
  });
}

export function getTenderHealth(): Promise<TenderLibraryHealth> {
  return apiRequest<TenderLibraryHealth>("/tender/health");
}

export function getTenderOverview(): Promise<TenderStats> {
  return apiRequest<TenderStats>("/tender/overview");
}

export function getTenderLog(): Promise<TenderLogEntry[]> {
  return apiRequest<TenderLogEntry[]>("/tender/log");
}

/* ---------------- library CRUD ---------------- */

export function listTenderAnswers(): Promise<TenderLibraryAnswer[]> {
  return apiRequest<TenderLibraryAnswer[]>("/tender/library/answers");
}

export function createTenderAnswer(
  body: UpsertAnswerInput
): Promise<TenderLibraryAnswer> {
  return apiRequest<TenderLibraryAnswer>("/tender/library/answers", {
    method: "POST",
    body,
  });
}

export function updateTenderAnswer(
  id: string,
  body: UpsertAnswerInput
): Promise<TenderLibraryAnswer> {
  return apiRequest<TenderLibraryAnswer>(`/tender/library/answers/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderAnswer(id: string): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/answers/${id}`, {
    method: "DELETE",
  });
}

export function listTenderCertificates(): Promise<TenderCertificate[]> {
  return apiRequest<TenderCertificate[]>("/tender/library/certificates");
}

export function createTenderCertificate(
  body: UpsertCertificateInput
): Promise<TenderCertificate> {
  return apiRequest<TenderCertificate>("/tender/library/certificates", {
    method: "POST",
    body,
  });
}

export function updateTenderCertificate(
  id: string,
  body: UpsertCertificateInput
): Promise<TenderCertificate> {
  return apiRequest<TenderCertificate>(
    `/tender/library/certificates/${id}`,
    { method: "PUT", body }
  );
}

export function deleteTenderCertificate(
  id: string
): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/certificates/${id}`, {
    method: "DELETE",
  });
}

export function listTenderPolicies(): Promise<TenderPolicy[]> {
  return apiRequest<TenderPolicy[]>("/tender/library/policies");
}

export function createTenderPolicy(
  body: UpsertPolicyInput
): Promise<TenderPolicy> {
  return apiRequest<TenderPolicy>("/tender/library/policies", {
    method: "POST",
    body,
  });
}

export function updateTenderPolicy(
  id: string,
  body: UpsertPolicyInput
): Promise<TenderPolicy> {
  return apiRequest<TenderPolicy>(`/tender/library/policies/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderPolicy(id: string): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/policies/${id}`, {
    method: "DELETE",
  });
}

export function listTenderServices(): Promise<TenderService[]> {
  return apiRequest<TenderService[]>("/tender/library/services");
}

export function createTenderService(
  body: UpsertServiceInput
): Promise<TenderService> {
  return apiRequest<TenderService>("/tender/library/services", {
    method: "POST",
    body,
  });
}

export function updateTenderService(
  id: string,
  body: UpsertServiceInput
): Promise<TenderService> {
  return apiRequest<TenderService>(`/tender/library/services/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderService(id: string): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/services/${id}`, {
    method: "DELETE",
  });
}

export function listTenderCases(): Promise<TenderCaseStudy[]> {
  return apiRequest<TenderCaseStudy[]>("/tender/library/cases");
}

export function createTenderCase(
  body: UpsertCaseInput
): Promise<TenderCaseStudy> {
  return apiRequest<TenderCaseStudy>("/tender/library/cases", {
    method: "POST",
    body,
  });
}

export function updateTenderCase(
  id: string,
  body: UpsertCaseInput
): Promise<TenderCaseStudy> {
  return apiRequest<TenderCaseStudy>(`/tender/library/cases/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderCase(id: string): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/cases/${id}`, {
    method: "DELETE",
  });
}

export function listTenderRates(): Promise<TenderRate[]> {
  return apiRequest<TenderRate[]>("/tender/library/rates");
}

export function createTenderRate(body: UpsertRateInput): Promise<TenderRate> {
  return apiRequest<TenderRate>("/tender/library/rates", {
    method: "POST",
    body,
  });
}

export function updateTenderRate(
  id: string,
  body: UpsertRateInput
): Promise<TenderRate> {
  return apiRequest<TenderRate>(`/tender/library/rates/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderRate(id: string): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/library/rates/${id}`, {
    method: "DELETE",
  });
}

/* ---------------- parse / questionnaires ---------------- */

export function parseTenderUpload(
  body: ParseUploadInput
): Promise<ParseUploadResult> {
  return apiRequest<ParseUploadResult>("/tender/parse", {
    method: "POST",
    body,
  });
}

export function listTenderQuestionnaires(): Promise<TenderQuestionnaire[]> {
  return apiRequest<TenderQuestionnaire[]>("/tender/questionnaires");
}

export function createTenderQuestionnaire(
  body: CreateQuestionnaireInput
): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>("/tender/questionnaires", {
    method: "POST",
    body,
  });
}

export function getTenderQuestionnaire(
  id: string
): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(`/tender/questionnaires/${id}`);
}

export function updateTenderQuestionnaire(
  id: string,
  body: UpdateBidInput
): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(`/tender/questionnaires/${id}`, {
    method: "PUT",
    body,
  });
}

export function deleteTenderQuestionnaire(
  id: string
): Promise<{ ok?: boolean }> {
  return apiRequest<{ ok?: boolean }>(`/tender/questionnaires/${id}`, {
    method: "DELETE",
  });
}

export function addTenderDocument(
  id: string,
  body: AddDocumentInput
): Promise<unknown> {
  return apiRequest(
    `/tender/questionnaires/${id}/documents`,
    { method: "POST", body }
  );
}

export function assessTenderRequirement(
  id: string,
  rid: string,
  body: AssessRequirementInput
): Promise<TenderRequirement> {
  return apiRequest<TenderRequirement>(
    `/tender/questionnaires/${id}/requirements/${rid}`,
    { method: "PUT", body }
  );
}

export function autoAssessTenderRequirements(
  id: string
): Promise<unknown> {
  return apiRequest(
    `/tender/questionnaires/${id}/requirements/assess`,
    { method: "POST", body: {} }
  );
}

export function setTenderPricing(
  id: string,
  body: SetPricingInput
): Promise<TenderPricing> {
  return apiRequest<TenderPricing>(`/tender/questionnaires/${id}/pricing`, {
    method: "PUT",
    body,
  });
}

export function getTenderGate(id: string): Promise<TenderGateResponse> {
  return apiRequest<TenderGateResponse>(`/tender/questionnaires/${id}/gate`);
}

export function draftTenderQuestionnaire(
  id: string,
  body: DraftQuestionnaireInput = {}
): Promise<{ drafted: number }> {
  return apiRequest<{ drafted: number }>(
    `/tender/questionnaires/${id}/draft`,
    { method: "POST", body }
  );
}

export function setTenderAnswer(
  id: string,
  qid: string,
  body: SetAnswerInput
): Promise<TenderQuestion> {
  return apiRequest<TenderQuestion>(
    `/tender/questionnaires/${id}/questions/${qid}`,
    { method: "PUT", body }
  );
}

export function acceptTenderAnswer(
  id: string,
  qid: string
): Promise<TenderQuestion> {
  return apiRequest<TenderQuestion>(
    `/tender/questionnaires/${id}/questions/${qid}/accept`,
    { method: "POST", body: {} }
  );
}

export function approveTenderAnswers(
  id: string,
  body: ApproveInput = {}
): Promise<{ approved: number; skipped: number }> {
  return apiRequest<{ approved: number; skipped: number }>(
    `/tender/questionnaires/${id}/approve`,
    { method: "POST", body }
  );
}

export function previewTenderSubmission(
  id: string,
  certificateIds?: string[]
): Promise<TenderSubmissionPreview> {
  return apiRequest<TenderSubmissionPreview>(
    `/tender/questionnaires/${id}/preview`,
    { method: "POST", body: { certificateIds } }
  );
}

export function releaseTenderSend(id: string): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(
    `/tender/questionnaires/${id}/release-send`,
    { method: "POST", body: {} }
  );
}

export function submitTenderQuestionnaire(
  id: string,
  body: SubmitInput = {}
): Promise<TenderSubmissionResult> {
  return apiRequest<TenderSubmissionResult>(
    `/tender/questionnaires/${id}/submit`,
    { method: "POST", body }
  );
}

export function markTenderSubmitted(
  id: string,
  body: MarkSubmittedInput = {}
): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(
    `/tender/questionnaires/${id}/submitted`,
    { method: "POST", body }
  );
}

export async function exportTenderQuestionnaire(
  id: string,
  format: "xlsx" | "docx" | "csv" = "xlsx"
): Promise<void> {
  const blob = await apiBlobRequest(
    `/tender/questionnaires/${id}/export${toQuery({ format })}`
  );
  const ext = format === "csv" ? "csv" : format;
  triggerDownload(blob, `tender-export.${ext}`);
}

export async function getTenderBidExport(
  id: string,
  what: "bid" | "pricing" | "questionnaire" = "bid"
): Promise<void> {
  const blob = await apiBlobRequest(
    `/tender/questionnaires/${id}/bid${toQuery({ what })}`
  );
  const name =
    what === "pricing"
      ? "tender-pricing.xlsx"
      : what === "questionnaire"
        ? "tender-questionnaire.xlsx"
        : "tender-bid.docx";
  triggerDownload(blob, name);
}

export function standaloneTenderDraft(
  body: StandaloneDraftInput
): Promise<TenderDraftResult> {
  return apiRequest<TenderDraftResult>("/tender/draft", {
    method: "POST",
    body,
  });
}

export function createTenderFileUploadUrl(
  body: FileUploadUrlInput
): Promise<FileUploadUrlResult> {
  return apiRequest<FileUploadUrlResult>("/tender/files/upload-url", {
    method: "POST",
    body,
  });
}

export async function openTenderAuditorPack(): Promise<void> {
  const blob = await apiBlobRequest("/tender/auditor-pack?format=html", {
    accept: "text/html",
  });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function downloadTenderAuditorPack(
  format: "html" | "pdf" = "html"
): Promise<void> {
  if (format === "pdf") {
    const { downloadHtmlDocumentAsPdf } = await import(
      "@/shared/lib/download-html-pdf"
    );
    const blob = await apiBlobRequest("/tender/auditor-pack?format=html", {
      accept: "text/html",
    });
    const html = await blob.text();
    await downloadHtmlDocumentAsPdf(html, "tender-auditor-pack.pdf");
    return;
  }
  const blob = await apiBlobRequest("/tender/auditor-pack?format=html", {
    accept: "text/html",
  });
  triggerDownload(blob, "tender-auditor-pack.html");
}

/** Base64 grows by a third and the API accepts 1 MB of JSON. */
const INLINE_LIMIT_BYTES = 600 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Files the backend can read into questions and requirements. */
export const TENDER_READABLE_FILES = ".xlsx,.xlsm,.docx,.pdf,.csv,.txt";

/** Send small files inline; put larger ones in storage and pass the key. */
export async function prepareTenderFile(
  file: File
): Promise<{ name: string; data?: string; storageKey?: string }> {
  if (file.size > MAX_FILE_BYTES) throw new Error("File is larger than 25 MB");
  if (file.size <= INLINE_LIMIT_BYTES) {
    return { name: file.name, data: await readFileAsBase64(file) };
  }
  const contentType = file.type || "application/octet-stream";
  const { url, storageInfo } = await createTenderFileUploadUrl({
    fileName: file.name,
    contentType,
    fileSize: file.size,
  });
  if (url.startsWith("memory://")) {
    throw new Error("File storage is not set up, so large files cannot be read");
  }
  const response = await fetch(url, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": contentType },
  });
  if (!response.ok) throw new Error(`File upload failed (${response.status})`);
  return { name: file.name, storageKey: storageInfo.Key || storageInfo.key };
}

/** Read a File as base64 (no data: prefix). */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

/* ---------------- Tender v2 (N4) ---------------- */

export function getTenderFlags(options: { classic?: boolean } = {}): Promise<TenderFlags> {
  return apiRequest<TenderFlags>(`/tender/flags${options.classic ? "?classic=1" : ""}`);
}

export function signOffTender(id: string, body: { note?: string } = {}): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(`/tender/questionnaires/${id}/sign-off`, { method: "POST", body });
}

export function withdrawTenderSignOff(id: string): Promise<TenderQuestionnaire> {
  return apiRequest<TenderQuestionnaire>(`/tender/questionnaires/${id}/sign-off`, { method: "DELETE" });
}

export function listTenderGaps(id: string): Promise<{ items: TenderGap[] }> {
  return apiRequest<{ items: TenderGap[] }>(`/tender/questionnaires/${id}/gaps`);
}

export function makeTenderGapTask(
  id: string,
  body: { key: string; assigneeId?: string | null }
): Promise<{ gap: TenderGap; taskId: string; created: boolean }> {
  return apiRequest(`/tender/questionnaires/${id}/gaps/task`, { method: "POST", body });
}

export function runTenderAliceBid<K extends TenderAliceBidTask>(
  id: string,
  task: K
): Promise<TenderAliceBidResult[K]> {
  return apiRequest<TenderAliceBidResult[K]>(`/tender/questionnaires/${id}/alice/${task}`, { method: "POST" });
}
