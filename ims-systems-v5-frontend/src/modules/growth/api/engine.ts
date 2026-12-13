import { apiBlobRequest, apiRequest } from "@/shared/lib/http";
import type {
  AccountingImport,
  AccountingProvider,
  AccountingStatus,
  BidSummary,
  GrowthInbox,
  GrowthSetup,
  ContractInput,
  FileMeta,
  Financials,
  GrowthNav,
  InvestorView,
  PassportAudience,
  PassportOwner,
  PassportSettings,
  PassportShare,
  PassportVerdict,
  PassportView,
  PublicTrustPage,
  ReviewPayload,
  SourceView,
  TrustActivity,
  TrustDocument,
  TrustDocumentInput,
  TrustOverview,
  TrustSettings,
  ValueOverview,
  ValueShare,
  WonContract,
  WonOverview,
} from "../engine-types";

const g = "/growth";
const post = <T>(path: string, body: unknown = {}) => apiRequest<T>(path, { method: "POST", body });

export const getGrowthNav = () => apiRequest<GrowthNav>(`${g}/nav`);
/** What is switched on for Growth on this server. */
export const getGrowthSetup = () => apiRequest<GrowthSetup>(`${g}/setup`);
export const getGrowthInbox = () => apiRequest<GrowthInbox>(`${g}/inbox`);

/* Accounting (Xero / QuickBooks) */
export const getAccounting = () => apiRequest<AccountingStatus>(`${g}/accounting`);
export const startAccounting = (p: AccountingProvider) => post<{ url: string }>(`${g}/accounting/${p}/start`);
export const finishAccounting = (p: AccountingProvider, body: { code: string; state: string; realmId?: string }) =>
  post<AccountingStatus>(`${g}/accounting/${p}/callback`, body);
export const importAccounting = (p: AccountingProvider, body: { yearEndMonth: number; years?: number }) =>
  post<AccountingImport>(`${g}/accounting/${p}/import`, body);
export const disconnectAccounting = (p: AccountingProvider) => apiRequest<AccountingStatus>(`${g}/accounting/${p}`, { method: "DELETE" });

/* Trust Centre */
export const getTrust = () => apiRequest<TrustOverview>(`${g}/trust`);
export const getTrustPreview = () => apiRequest<PublicTrustPage>(`${g}/trust/preview`);
export const getTrustActivity = () => apiRequest<TrustActivity>(`${g}/trust/activity`);
export const createTrustDocument = (body: TrustDocumentInput) =>
  post<{ document: TrustDocument; readiness: { before: number; after: number } }>(`${g}/trust/documents`, body);
export const archiveTrustDocument = (id: string) => apiRequest<{ archived: true }>(`${g}/trust/documents/${id}`, { method: "DELETE" });
export const openTrustFile = (id: string) => apiRequest<{ url: string }>(`${g}/trust/documents/${id}/file`);
export const updateTrustSettings = (body: Partial<TrustSettings>) =>
  apiRequest<TrustSettings>(`${g}/trust/settings`, { method: "PUT", body });
export const decideTrustRequest = (id: string, decision: "sent" | "declined") => post(`${g}/trust/requests/${id}`, { decision });

/** Upload a file straight to storage, then return its metadata for the document. */
export const MAX_TRUST_FILE_BYTES = 25 * 1024 * 1024;

export async function uploadTrustFile(file: File): Promise<{ fileMeta: FileMeta; suggestion: { key: string | null } }> {
  if (file.size > MAX_TRUST_FILE_BYTES) throw new Error("This file is over 25 MB. Upload a smaller copy, for example a PDF of the certificate.");
  const contentType = file.type || "application/octet-stream";
  const r = await post<{ url: string; fileMeta: FileMeta; suggestion: { key: string | null } }>(`${g}/trust/upload-url`, {
    fileName: file.name,
    contentType,
    fileSize: file.size,
  });
  const res = await fetch(r.url, { method: "PUT", body: file, headers: { "Content-Type": contentType } });
  if (res.status === 413) throw new Error("The server refused the file as too large. Ask your administrator to raise the upload limit (see Growth setup).");
  if (!res.ok) throw new Error(`The file didn’t upload (error ${res.status}). Try again, or contact support if it keeps happening.`);
  return { fileMeta: r.fileMeta, suggestion: r.suggestion };
}

/* Compliance Passport */
export const getPassport = () => apiRequest<PassportOwner>(`${g}/passport`);
export const updatePassportSettings = (body: Partial<PassportSettings>) =>
  apiRequest<PassportOwner>(`${g}/passport/settings`, { method: "PUT", body });
export const createPassportShare = (body: { audience: PassportAudience; name: string; days: 7 | 30 | 90 | 365 }) =>
  post<{ share: PassportShare; url: string }>(`${g}/passport/shares`, body);
export const revokePassportShare = (id: string) => apiRequest(`${g}/passport/shares/${id}`, { method: "DELETE" });
export const passportReport = (level: "public" | "shared") =>
  post<{ token: string; verifyUrl: string; view: PassportView }>(`${g}/passport/report`, { level });
export const decidePassportRequest = (id: string, decision: "sent" | "declined") =>
  post<{ status: string; link: { url: string; emailed: boolean } | null }>(`${g}/passport/requests/${id}`, { decision });

/* Won work */
export const getWon = () => apiRequest<WonOverview>(`${g}/won`);
export const createContract = (body: ContractInput) => post<WonContract>(`${g}/contracts`, body);
export const contractFromTender = (tenderId: string) => post<WonContract>(`${g}/contracts/from-tender/${tenderId}`);
export const archiveContract = (id: string) => apiRequest(`${g}/contracts/${id}`, { method: "DELETE" });
export const suggestRequirements = (text: string) =>
  post<Array<{ key: string; label: string }>>(`${g}/contracts/suggest`, { text });

/* Business value */
export const getValue = () => apiRequest<ValueOverview>(`${g}/value`);
export const updateFinancials = (body: Financials) => apiRequest<ValueOverview>(`${g}/value/financials`, { method: "PUT", body });
export const listShares = () => apiRequest<ValueShare[]>(`${g}/value/shares`);
export const createShare = (body: { recipient: string; financials: boolean; range: boolean; days: 14 | 30 | 90 }) =>
  post<ValueShare & { path: string }>(`${g}/value/shares`, body);
export const revokeShare = (id: string) => apiRequest(`${g}/value/shares/${id}`, { method: "DELETE" });

/* Tenders and bid review */
export const listBids = () => apiRequest<BidSummary[]>(`${g}/bids`);
export const getReview = (id: string) => apiRequest<ReviewPayload>(`${g}/bids/${id}/review`);
export const reviewAction = (id: string, body: { action: string; ref?: string; text?: string }) =>
  post<ReviewPayload>(`${g}/bids/${id}/review`, body);
export const getPortalCopy = (id: string) =>
  apiRequest<Array<{ ref: string; question: string; text: string; words: number; chars: number; limit: { kind: string; n: number } | null }>>(`${g}/bids/${id}/portal-copy`);
export const exportBid = (id: string) => post<{ markdown: string; appendix: ReviewPayload["appendix"] }>(`${g}/bids/${id}/export`);
/** Signed-off bid as a Word or PDF file. */
export async function downloadBid(id: string, format: "docx" | "pdf", fileName: string) {
  const blob = await apiBlobRequest(`${g}/bids/${id}/export/${format}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileName.replace(/[^\w .()-]+/g, " ").trim() || "Bid response"}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const getSource = (id: string, record: string) =>
  apiRequest<SourceView>(`${g}/bids/${id}/source?record=${encodeURIComponent(record)}`);

/* Public pages (no sign-in) */
const pub = "/public/growth";
export const getPublicTrust = (slug: string, ref?: string | null) =>
  apiRequest<PublicTrustPage>(`${pub}/trust/${encodeURIComponent(slug)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
export const requestTrustCopies = (slug: string, body: { name: string; email: string; company: string; types: string[]; message: string }) =>
  post(`${pub}/trust/${encodeURIComponent(slug)}/requests`, body);
export const getPublicProof = (token: string) =>
  apiRequest<{ supplier: string; proof: { status: string; message?: string; label?: string; issuer?: string | null; validTo?: string | null; reviewDate?: string | null; verified?: boolean; unchangedSinceBid?: boolean; module?: string } }>(`${pub}/proof/${token}`);
export const getPublicValue = (token: string) => apiRequest<InvestorView>(`${pub}/value/${token}`);

export const getPublicPassport = (slug: string) =>
  apiRequest<{ view: PassportView; url: string | null; requestAccess: boolean }>(`${pub}/passport/${encodeURIComponent(slug)}`);
export const getSharedPassport = (token: string) =>
  apiRequest<{ view: PassportView; url: string | null; share: { name: string; audience: string; expiresAt: string } }>(`${pub}/passport/s/${encodeURIComponent(token)}`);
export const verifyPassport = (token: string) => apiRequest<PassportVerdict>(`${pub}/passport/verify/${encodeURIComponent(token)}`);
export const requestPassportAccess = (slug: string, body: { name: string; email: string; company: string; audience: PassportAudience; message: string }) =>
  post(`${pub}/passport/${encodeURIComponent(slug)}/requests`, body);
