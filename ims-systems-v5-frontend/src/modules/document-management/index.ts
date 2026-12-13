/**
 * Document Management module public surface.
 */

export { DocumentsPage } from "./pages/documents-page";
export { RepositoryDetailPage } from "./pages/repository-detail-page";
export { DocumentDetailPage } from "./pages/document-detail-page";
export { DocumentPurposePage } from "./pages/document-purpose-page";
export { DocumentModuleSourcePage } from "./pages/document-module-source-page";
export { CertificatesPage } from "./pages/certificates-page";
export { SignatureRequestsPage } from "./pages/signature-requests-page";
export { PublicSignPage } from "./pages/public-sign-page";
export {
  DocumentsTabs,
} from "./components/documents-tabs";
export { DocumentsOverviewPanel } from "./components/documents-overview-panel";
export { RepositoriesPanel } from "./components/repositories-panel";
export { RepositoryWorkspace } from "./components/repository-workspace";
export { useDocumentsUiStore } from "./store/use-documents-ui-store";
export {
  documentManagementKeys,
  useDocumentOverviewQuery,
  useDocumentRepositoriesQuery,
  useDocumentRepositoryQuery,
  useRepoNodesQuery,
  useCreateDocumentRepositoryMutation,
  useReviewDocumentsMutation,
} from "./hooks/use-document-management";
export type { ReviewManyDocument, ReviewManyResult } from "./hooks/use-document-management";
export type {
  DocumentRepository,
  DocumentTreeNode,
  DocumentOverviewCounts,
  DocumentPurpose,
  DocumentPrivacy,
  DocumentsTabId,
  DocumentSignature,
  SignatureStatus,
} from "./types";
export {
  DOCUMENT_PURPOSES,
  DOCUMENT_PURPOSE_LABELS,
  DOCUMENT_PRIVACY_VALUES,
  DOCUMENT_SOURCE_MODULES,
  DOCUMENT_SOURCE_MODULE_LABELS,
} from "./types";
export type { DocumentSourceModule } from "./types";
