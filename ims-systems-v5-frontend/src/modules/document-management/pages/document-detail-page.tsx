import { useEffect, useMemo, useState } from "react";
import { Share2 } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { EmptyState } from "@/shared/components/empty-state";
import { Button } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/layout";
import { cn } from "@/shared/lib/utils";
import { signalSetupEvent } from "@/modules/setup-guide";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { DocumentGoBackButton } from "../components/document-go-back-button";
import { DocumentInfoPanel } from "../components/document-info-panel";
import { DocumentApprovalBanner } from "../components/document-approval-banner";
import { DocumentPreviewPanel } from "../components/document-preview-panel";
import { useDocumentFileSource } from "../hooks/use-document-file-source";
import { DocumentVersionsPanel } from "../components/document-versions-panel";
import { DocumentAuditTrailPanel } from "../components/document-audit-trail-panel";
import { ActivityTimeline } from "@/modules/activities";
import { DocumentUpdateDialog } from "../components/document-update-dialog";
import { NewVersionSheet } from "../components/new-version-sheet";
import { ReviewDocumentSheet } from "../components/review-document-sheet";
import { effectiveReviewDate } from "../lib/review-state";
import { RequestSignatureDialog } from "../components/request-signature-dialog";
import { ShareDocumentDialog } from "../components/share-document-dialog";
import { DocumentSignaturesPanel } from "../components/document-signatures-panel";
import { SignedDocumentPanel } from "../components/signed-document-panel";
import { DocumentComplianceSettingsPanel } from "../components/document-compliance-settings-panel";
import {
  useDocumentRepositoryQuery,
  useNodeVersionsQuery,
  useRepoNodeQuery,
  useSignaturesQuery,
} from "../hooks/use-document-management";
import { PageLoader } from "@/shared/components/ims-loader";
// Deep import: the AI module imports document-management hooks too.
import { AskAliceAboutDocument } from "@/modules/ai/components/ask-alice-document";

type DocumentTabId =
  | "overview"
  | "review"
  | "new-version"
  | "request-signature"
  | "signed"
  | "activities"
  | "versions"
  | "update"
  | "audit-trail"
  | "compliance-settings";

const TABS: Array<{ id: DocumentTabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "review", label: "Review" },
  { id: "new-version", label: "Add new version" },
  { id: "request-signature", label: "Request signature" },
  { id: "signed", label: "Signed document" },
  { id: "activities", label: "Activities" },
  { id: "versions", label: "Versions" },
  { id: "update", label: "Update" },
  { id: "audit-trail", label: "Audit trail" },
  { id: "compliance-settings", label: "Compliance Settings" },
];

/**
 * Individual document page — preview, metadata, and action tabs.
 */
const DETAIL_TAB_IDS = new Set<DocumentTabId>(
  TABS.map((tab) => tab.id)
);

export function DocumentDetailPage() {
  const params = useParams<{ id: string; nodeId: string }>();
  const [searchParams] = useSearchParams();
  const repositoryId = params.id;
  const nodeId = params.nodeId;

  const [tab, setTab] = useState<DocumentTabId>("overview");
  const [updateOpen, setUpdateOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  // R8: the brief's "Review document" link opens the review directly.
  useEffect(() => {
    if (searchParams.get("action") === "review") setReviewOpen(true);
  }, [searchParams]);

  useEffect(() => {
    const next = searchParams.get("tab");
    if (next && DETAIL_TAB_IDS.has(next as DocumentTabId)) {
      setTab(next as DocumentTabId);
      if (next === "compliance-settings") {
        signalSetupEvent("docs.compliance.tab-opened");
      }
    }
  }, [searchParams]);

  const repoQuery = useDocumentRepositoryQuery(repositoryId);
  const nodeQuery = useRepoNodeQuery(repositoryId, nodeId);
  const parentId = nodeQuery.data?.parentNodeId ?? undefined;
  const parentQuery = useRepoNodeQuery(repositoryId, parentId);
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const signaturesQuery = useSignaturesQuery(repositoryId, nodeId);
  const versionsQuery = useNodeVersionsQuery(repositoryId, nodeId);
  // Office files preview (and sign) as their server-made PDF copy.
  const fileSource = useDocumentFileSource(
    repositoryId,
    nodeQuery.data?.type === "document" ? nodeQuery.data : null
  );
  const signatureCount = signaturesQuery.data?.length ?? 0;
  const signedCopyCount = (signaturesQuery.data ?? []).filter(
    (row) => row.status === "Signed" && row.signedCopy
  ).length;

  const userNames = useMemo(() => {
    const map: Record<string, string> = {
      "dev-stub-user": "Dev stub user",
      "demo-seed": "Demo seed",
    };
    for (const row of usersQuery.data?.items ?? []) {
      map[row.user.id] = row.user.name?.trim() || row.user.email;
    }
    return map;
  }, [usersQuery.data?.items]);

  function handleTabChange(next: DocumentTabId) {
    if (next === "review") {
      setReviewOpen(true);
      setTab("overview");
      return;
    }
    if (next === "new-version") {
      setVersionOpen(true);
      setTab("overview");
      return;
    }
    if (next === "update") {
      setUpdateOpen(true);
      setTab("overview");
      return;
    }
    if (next === "request-signature") {
      setSignatureOpen(true);
      setTab("request-signature");
      return;
    }
    setTab(next);
  }

  if (!repositoryId || !nodeId) {
    return (
      <EmptyState
        title="Missing document"
        description="No repository or document id was provided in the URL."
      />
    );
  }

  if (repoQuery.isLoading || nodeQuery.isLoading) {
    return (
      <PageLoader label="Loading document…" />
    );
  }

  if (repoQuery.isError || !repoQuery.data) {
    return (
      <EmptyState
        title="Repository not found"
        description="This repository could not be loaded."
        action={
          <Button type="button" variant="outline" asChild>
            <Link to="/documents">Back to documents</Link>
          </Button>
        }
      />
    );
  }

  if (nodeQuery.isError || !nodeQuery.data) {
    return (
      <EmptyState
        title="Document not found"
        description="This document could not be loaded."
        action={
          <Button type="button" variant="outline" asChild>
            <Link to={`/documents/repositories/${repositoryId}`}>
              Back to repository
            </Link>
          </Button>
        }
      />
    );
  }

  const node = nodeQuery.data;
  if (node.type !== "document") {
    return (
      <EmptyState
        title="Not a document"
        description="This node is a folder. Open it from the repository browser."
        action={
          <Button type="button" variant="outline" asChild>
            <Link to={`/documents/repositories/${repositoryId}`}>
              Back to repository
            </Link>
          </Button>
        }
      />
    );
  }

  const parentFolder =
    parentQuery.data?.type === "folder" ? parentQuery.data : null;
  const canAddVersion = node.status === "Published";
  // Highest version in the family; when it isn't this node, we're viewing an
  // older version (opened from the Versions tab).
  const latestVersion = (versionsQuery.data ?? []).reduce<
    typeof node | null
  >(
    (best, v) =>
      !best || (v.documentData?.dvID ?? 0) > (best.documentData?.dvID ?? 0)
        ? v
        : best,
    null
  );
  const olderVersionOf =
    latestVersion && latestVersion.id !== node.id ? latestVersion : null;

  return (
    <div className="space-y-5" data-tour="docs.document.page">
      <div className="space-y-2 border-b border-border-subtle pb-4">
        <PageHeader
          className="border-b-0 pb-0"
          title={node.name}
          description={`${node.reference} · ${repoQuery.data.name}`}
          actions={
            <div className="flex items-center gap-2">
              {node.type === "document" ? (
                <AskAliceAboutDocument
                  nodeId={node.id}
                  reference={node.reference}
                  name={node.name}
                  href={`/documents/repositories/${repositoryId}/nodes/${node.id}`}
                />
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShareOpen(true)}
              >
                <Share2 className="size-3.5" />
                Share
              </Button>
            </div>
          }
        />
        <DocumentGoBackButton
          fallbackTo={`/documents/repositories/${repositoryId}`}
        />
        {olderVersionOf ? (
          <p className="rounded-md border border-border-subtle bg-muted/40 px-3 py-2 text-[0.8125rem] text-muted-foreground">
            You are viewing version v{node.documentData?.dvID}.{" "}
            <Link
              to={`/documents/repositories/${repositoryId}/nodes/${olderVersionOf.id}?tab=overview`}
              className="font-medium text-primary hover:underline"
            >
              Go to latest version (v{olderVersionOf.documentData?.dvID})
            </Link>
          </p>
        ) : null}
        <DocumentApprovalBanner repositoryId={repositoryId} node={node} />
      </div>

      <div
        className="flex flex-wrap gap-1 border-b border-border-subtle"
        role="tablist"
        aria-label="Document actions"
      >
        {TABS.map((item) => {
          const selected = tab === item.id;
          const disabled =
            (item.id === "new-version" || item.id === "review") && !canAddVersion;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={disabled}
              data-tour={
                item.id === "compliance-settings"
                  ? "docs.compliance.tab"
                  : undefined
              }
              title={
                disabled
                  ? item.id === "review"
                    ? "Only the published version is reviewed"
                    : "New version is only available for published documents"
                  : undefined
              }
              className={cn(
                "relative px-3 py-2.5 text-sm font-medium transition-colors",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
                disabled && "cursor-not-allowed opacity-40"
              )}
              onClick={() => {
                handleTabChange(item.id);
                if (item.id === "compliance-settings") {
                  signalSetupEvent("docs.compliance.tab-opened");
                }
              }}
            >
              {item.label}
              {item.id === "request-signature" && signatureCount > 0 ? (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[0.65rem] tabular-nums text-muted-foreground">
                  {signatureCount}
                </span>
              ) : null}
              {item.id === "signed" && signedCopyCount > 0 ? (
                <span className="ml-1.5 rounded-full bg-success/15 px-1.5 py-0.5 text-[0.65rem] tabular-nums text-success">
                  {signedCopyCount}
                </span>
              ) : null}
              {selected ? (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
      </div>

      {tab === "overview" || tab === "request-signature" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <DocumentPreviewPanel
            file={fileSource}
            title={node.name}
            repositoryId={repositoryId}
            nodeId={nodeId}
            canEditInPreview={canAddVersion}
          />
          <DocumentInfoPanel
            node={node}
            repository={repoQuery.data}
            parentFolder={parentFolder}
            userNames={userNames}
          />
        </div>
      ) : null}

      {tab === "activities" ? (
        <ActivityTimeline
          moduleType="documenttrees"
          moduleId={nodeId}
          title="Activities"
          emptyTitle="No activities yet"
          emptyDescription="Comments, authorisation, version and signature events for this document will appear here."
        />
      ) : null}

      {tab === "versions" ? (
        <DocumentVersionsPanel
          repositoryId={repositoryId}
          nodeId={nodeId}
          userNames={userNames}
        />
      ) : null}

      {tab === "audit-trail" ? (
        <DocumentAuditTrailPanel repositoryId={repositoryId} nodeId={nodeId} />
      ) : null}

      {tab === "request-signature" ? (
        <DocumentSignaturesPanel
          repositoryId={repositoryId}
          node={node}
          onRequestSignature={() => setSignatureOpen(true)}
        />
      ) : null}

      {tab === "signed" ? (
        <SignedDocumentPanel repositoryId={repositoryId} node={node} />
      ) : null}

      {tab === "compliance-settings" ? (
        <DocumentComplianceSettingsPanel
          repositoryId={repositoryId}
          node={node}
          canEdit={node.status !== "Archived"}
        />
      ) : null}

      {canAddVersion ? (
        <ReviewDocumentSheet
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          repositoryId={repositoryId}
          node={node}
          reviewInterval={repoQuery.data.reviewInterval}
          currentReviewDate={effectiveReviewDate(node, parentFolder).date}
          onNeedsNewVersion={() => setVersionOpen(true)}
        />
      ) : null}
      <NewVersionSheet
        open={versionOpen}
        onOpenChange={setVersionOpen}
        repositoryId={repositoryId}
        node={node}
        mode="version"
      />
      <DocumentUpdateDialog
        open={updateOpen}
        onOpenChange={setUpdateOpen}
        repositoryId={repositoryId}
        node={node}
      />
      <RequestSignatureDialog
        open={signatureOpen}
        onOpenChange={setSignatureOpen}
        repositoryId={repositoryId}
        node={node}
      />
      <ShareDocumentDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        repositoryId={repositoryId}
        node={node}
      />
    </div>
  );
}
