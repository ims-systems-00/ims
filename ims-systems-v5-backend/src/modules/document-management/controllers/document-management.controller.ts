import type { RequestHandler } from "express";
import { parseWithSchema, sendSuccess, ValidationAppError } from "../../../shared";
import { toClientPayload } from "../lib/client-payload";
import { streamStoredFile } from "../lib/stream-file";
import {
  accessTokenParamSchema,
  addAuthoriserBodySchema,
  addRevisionBodySchema,
  addVersionBodySchema,
  applyDocumentComplianceBodySchema,
  authorisationParamsSchema,
  changeRepositoryBodySchema,
  confirmEvidenceBodySchema,
  copyFolderStructureBodySchema,
  createFileNodesBodySchema,
  createFolderBodySchema,
  ensureFolderBodySchema,
  createRepositoryBodySchema,
  decideAuthorisationBodySchema,
  downloadNodesZipBodySchema,
  idParamSchema,
  listEvidenceSuggestionsQuerySchema,
  listPublishedDocumentsQuerySchema,
  listRepoNodesQuerySchema,
  listRepositoriesQuerySchema,
  moveNodeBodySchema,
  normalizeFileMeta,
  repoNodeParamsSchema,
  shareDocumentBodySchema,
  inviteSignaturesBodySchema,
  listSignatureRequestsQuerySchema,
  signDocumentBodySchema,
  signatureParamsSchema,
  ensureRenditionBodySchema,
  fileUrlQuerySchema,
  suggestEvidenceBodySchema,
  updateDocumentBodySchema,
  reviewDocumentBodySchema,
  updateFolderBodySchema,
  updateRepositoryBodySchema,
} from "../schemas";
import type { DocumentManagementService } from "../services/document-management.service";

export type DocumentManagementController = {
  overview: RequestHandler;
  evidenceCoverage: RequestHandler;
  listUnapproved: RequestHandler;
  listCertificates: RequestHandler;
  listBin: RequestHandler;
  suggestEvidence: RequestHandler;
  listEvidenceSuggestions: RequestHandler;
  confirmEvidence: RequestHandler;
  listRepositories: RequestHandler;
  createRepository: RequestHandler;
  getRepository: RequestHandler;
  updateRepository: RequestHandler;
  softDeleteRepository: RequestHandler;
  restoreRepository: RequestHandler;
  hardDeleteRepository: RequestHandler;
  copyFolderStructure: RequestHandler;
  downloadNodesZip: RequestHandler;
  listCrossOrgCopySources: RequestHandler;
  createFolder: RequestHandler;
  ensureFolder: RequestHandler;
  createFiles: RequestHandler;
  listNodes: RequestHandler;
  getNode: RequestHandler;
  listNodeVersions: RequestHandler;
  getNodePath: RequestHandler;
  updateFolder: RequestHandler;
  updateDocument: RequestHandler;
  reviewDocument: RequestHandler;
  applyComplianceClauses: RequestHandler;
  clearComplianceLinks: RequestHandler;
  addVersion: RequestHandler;
  addRevision: RequestHandler;
  createEditorSession: RequestHandler;
  editorCallback: RequestHandler;
  moveNode: RequestHandler;
  changeRepository: RequestHandler;
  softDeleteNode: RequestHandler;
  restoreNode: RequestHandler;
  hardDeleteNode: RequestHandler;
  addAuthoriser: RequestHandler;
  decideAuthorisation: RequestHandler;
  removeAuthoriser: RequestHandler;
  shareDocument: RequestHandler;
  resolveShare: RequestHandler;
  inviteSignatures: RequestHandler;
  listSignatures: RequestHandler;
  getNodeFileUrl: RequestHandler;
  getNodeContent: RequestHandler;
  getNodeRendition: RequestHandler;
  ensureNodeRendition: RequestHandler;
  getSignedCopyContent: RequestHandler;
  getSignedCopyUrl: RequestHandler;
  getAuditTrail: RequestHandler;
  resendSignature: RequestHandler;
  removeSignature: RequestHandler;
  listPreservedReviewers: RequestHandler;
  listSignatureRequests: RequestHandler;
  signDocument: RequestHandler;
  getPublicSignature: RequestHandler;
  signDocumentPublic: RequestHandler;
  listPublished: RequestHandler;
  getDocumentTreeNode: RequestHandler;
};

export function createDocumentManagementController(
  service: DocumentManagementService
): DocumentManagementController {
  const overview: RequestHandler = async (req, res, next) => {
    try {
      const data = await service.overview(req.identity);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const evidenceCoverage: RequestHandler = async (req, res, next) => {
    try {
      const data = await service.evidenceCoverage(req.identity);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listUnapproved: RequestHandler = async (req, res, next) => {
    try {
      const data = await service.listUnapprovedDocuments(req.identity);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listCertificates: RequestHandler = async (req, res, next) => {
    try {
      const data = await service.listCertificates(req.identity);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listBin: RequestHandler = async (req, res, next) => {
    try {
      const search =
        typeof req.query.search === "string" ? req.query.search.slice(0, 200) : undefined;
      const data = await service.listBinnedNodes(req.identity, { search });
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const suggestEvidence: RequestHandler = async (req, res, next) => {
    try {
      const body = parseWithSchema(suggestEvidenceBodySchema, req.body ?? {});
      const data = await service.suggestEvidenceTypes(req.identity, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listEvidenceSuggestions: RequestHandler = async (req, res, next) => {
    try {
      const query = parseWithSchema(
        listEvidenceSuggestionsQuerySchema,
        req.query
      );
      const data = await service.listEvidenceSuggestions(req.identity, query);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const confirmEvidence: RequestHandler = async (req, res, next) => {
    try {
      const body = parseWithSchema(confirmEvidenceBodySchema, req.body);
      const data = await service.confirmEvidenceTypes(req.identity, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listRepositories: RequestHandler = async (req, res, next) => {
    try {
      const query = parseWithSchema(listRepositoriesQuerySchema, req.query);
      const data = await service.listRepositories(req.identity, query);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const createRepository: RequestHandler = async (req, res, next) => {
    try {
      const body = parseWithSchema(createRepositoryBodySchema, req.body);
      const data = await service.createRepository(req.identity, {
        name: body.name,
        description: body.description ?? undefined,
        privacy: body.privacy,
        businessUnitId: body.businessUnitId,
        owners: body.owners,
        sharedWith: body.sharedWith,
        reviewInterval: body.reviewInterval,
        copyFolderStructureFromId: body.copyFolderStructureFromId,
      });
      sendClient(res, data, 201, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const data = await service.getRepository(req.identity, id);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const updateRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(updateRepositoryBodySchema, req.body);
      const data = await service.updateRepository(req.identity, id, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const softDeleteRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const data = await service.softDeleteRepository(req.identity, id);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const restoreRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const data = await service.restoreRepository(req.identity, id);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const hardDeleteRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const data = await service.hardDeleteRepository(req.identity, id);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const copyFolderStructure: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(copyFolderStructureBodySchema, req.body);
      const data = await service.copyFolderStructure(req.identity, id, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const downloadNodesZip: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(downloadNodesZipBodySchema, req.body);
      const { filename, body: zip } = await service.downloadNodesZip(
        req.identity,
        id,
        body.nodeIds
      );
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename.replace(/"/g, "")}"`
      );
      res.setHeader("Content-Length", String(zip.byteLength));
      res.status(200).send(zip);
    } catch (error) {
      next(error);
    }
  };

  const listCrossOrgCopySources: RequestHandler = async (req, res, next) => {
    try {
      const data = await service.listCrossOrgCopySources(req.identity);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const createFolder: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(createFolderBodySchema, req.body);
      const data = await service.createFolder(req.identity, id, {
        name: body.name,
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
        reviewDate: body.reviewDate ?? body.data?.reviewDate,
      });
      sendClient(res, data, 201, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const ensureFolder: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(ensureFolderBodySchema, req.body);
      const data = await service.ensureFolder(req.identity, id, {
        name: body.name,
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
      });
      sendClient(res, data, data.created ? 201 : 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const createFiles: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(createFileNodesBodySchema, req.body);
      const data = await service.createFileNodes(req.identity, id, {
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
        data: body.data.map((item) => ({
          ...item,
          storageInfo: normalizeFileMeta(item.storageInfo),
        })),
      });
      sendClient(res, data, 201, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listNodes: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const query = parseWithSchema(listRepoNodesQuerySchema, req.query);
      const data = await service.listRepoNodes(req.identity, id, query);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getNode: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.getNode(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listNodeVersions: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.listNodeVersions(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getNodePath: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.getNodePath(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const updateFolder: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(updateFolderBodySchema, req.body);
      const data = await service.updateFolder(req.identity, id, nodeId, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const updateDocument: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(updateDocumentBodySchema, req.body);
      const data = await service.updateDocument(req.identity, id, nodeId, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const reviewDocument: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(reviewDocumentBodySchema, req.body);
      const data = await service.reviewDocument(req.identity, id, nodeId, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const applyComplianceClauses: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(applyDocumentComplianceBodySchema, req.body);
      const data = await service.applyComplianceClauses(
        req.identity,
        id,
        nodeId,
        body
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const clearComplianceLinks: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.clearComplianceLinks(
        req.identity,
        id,
        nodeId
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const addVersion: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(addVersionBodySchema, req.body);
      const data = await service.addVersion(req.identity, id, nodeId, {
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
        storageInfo: normalizeFileMeta(body.data.storageInfo),
        owners: body.data.owners,
        authorisation: body.data.authorisation,
        changeNote: body.data.changeNote,
      });
      sendClient(res, data, 201, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const addRevision: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(addRevisionBodySchema, req.body);
      const data = await service.addRevision(req.identity, id, nodeId, {
        storageInfo: normalizeFileMeta(body.storageInfo),
      });
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const createEditorSession: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.createEditorSession(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  /**
   * OnlyOffice Document Server callback — responds with `{ error: 0|1 }`
   * (not the IMS success envelope). Auth is the `imsToken` query JWT.
   */
  const editorCallback: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const imsToken =
        typeof req.query.imsToken === "string" ? req.query.imsToken : "";
      if (!imsToken) {
        res.status(200).json({ error: 1 });
        return;
      }
      const body =
        req.body && typeof req.body === "object"
          ? (req.body as Record<string, unknown>)
          : {};
      const data = await service.handleEditorCallback(id, nodeId, imsToken, {
        key: typeof body.key === "string" ? body.key : undefined,
        status:
          typeof body.status === "number"
            ? body.status
            : typeof body.status === "string"
              ? Number(body.status)
              : undefined,
        url: typeof body.url === "string" ? body.url : undefined,
        users: Array.isArray(body.users)
          ? body.users.map(String)
          : undefined,
        token: typeof body.token === "string" ? body.token : undefined,
      });
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  };

  const moveNode: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(moveNodeBodySchema, req.body);
      const data = await service.moveNode(req.identity, id, nodeId, {
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
      });
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const changeRepository: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(changeRepositoryBodySchema, req.body);
      const targetId = body.repositoryId ?? body.repository;
      if (!targetId) {
        throw new ValidationAppError("Target repository id is required");
      }
      const data = await service.changeRepository(req.identity, id, nodeId, {
        repositoryId: targetId,
        parentNodeId: body.parentNodeId ?? body.parentNode ?? null,
      });
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const softDeleteNode: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.softDeleteNode(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const restoreNode: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.restoreNode(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const hardDeleteNode: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.hardDeleteNode(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const addAuthoriser: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(addAuthoriserBodySchema, req.body);
      const data = await service.addAuthoriser(
        req.identity,
        id,
        nodeId,
        body.userId ?? body.user
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const decideAuthorisation: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, authorisationId } = parseWithSchema(
        authorisationParamsSchema,
        req.params
      );
      const body = parseWithSchema(decideAuthorisationBodySchema, req.body);
      const data = await service.decideAuthorisation(
        req.identity,
        id,
        nodeId,
        authorisationId,
        body
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const removeAuthoriser: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, authorisationId } = parseWithSchema(
        authorisationParamsSchema,
        req.params
      );
      const data = await service.removeAuthoriser(
        req.identity,
        id,
        nodeId,
        authorisationId
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const shareDocument: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(shareDocumentBodySchema, req.body);
      const data = await service.shareDocument(req.identity, id, nodeId, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  /** Public share-link resolution — no identity required (token-gated). */
  const resolveShare: RequestHandler = async (req, res, next) => {
    try {
      const { token } = parseWithSchema(accessTokenParamSchema, req.params);
      const url = await service.resolveShareToken(token);
      res.redirect(302, url);
    } catch (error) {
      next(error);
    }
  };

  const inviteSignatures: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(inviteSignaturesBodySchema, req.body);
      const data = await service.inviteSignatures(req.identity, id, nodeId, body);
      sendClient(res, data, 201, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listSignatures: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.listSignatures(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getNodeFileUrl: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const { disposition } = parseWithSchema(fileUrlQuerySchema, req.query);
      const data = await service.getNodeFileUrl(req.identity, id, nodeId, disposition);
      res.setHeader("Cache-Control", "no-store");
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  /** Original file bytes, streamed from the API origin (Range + ETag). */
  const getNodeContent: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const { disposition } = parseWithSchema(fileUrlQuerySchema, req.query);
      const file = await service.getNodeContent(req.identity, id, nodeId);
      await streamStoredFile(req, res, file, disposition);
    } catch (error) {
      next(error);
    }
  };

  /** The document as PDF (original PDF, or the Office file's PDF copy). */
  const getNodeRendition: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const { disposition } = parseWithSchema(fileUrlQuerySchema, req.query);
      const file = await service.getNodeRendition(req.identity, id, nodeId);
      await streamStoredFile(req, res, file, disposition);
    } catch (error) {
      next(error);
    }
  };

  /** State of the PDF copy; queues it when missing (idempotent). */
  const ensureNodeRendition: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const body = parseWithSchema(ensureRenditionBodySchema, req.body ?? {});
      const data = await service.ensureNodeRendition(req.identity, id, nodeId, body);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getSignedCopyContent: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, signatureId } = parseWithSchema(
        signatureParamsSchema,
        req.params
      );
      const { disposition } = parseWithSchema(fileUrlQuerySchema, req.query);
      const file = await service.getSignedCopyContent(
        req.identity,
        id,
        nodeId,
        signatureId
      );
      await streamStoredFile(req, res, file, disposition);
    } catch (error) {
      next(error);
    }
  };

  const getSignedCopyUrl: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, signatureId } = parseWithSchema(
        signatureParamsSchema,
        req.params
      );
      const { disposition } = parseWithSchema(fileUrlQuerySchema, req.query);
      const data = await service.getSignedCopyUrl(
        req.identity,
        id,
        nodeId,
        signatureId,
        disposition
      );
      res.setHeader("Cache-Control", "no-store");
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getAuditTrail: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.getAuditTrail(req.identity, id, nodeId);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const resendSignature: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, signatureId } = parseWithSchema(
        signatureParamsSchema,
        req.params
      );
      const data = await service.resendSignature(
        req.identity,
        id,
        nodeId,
        signatureId
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const removeSignature: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, signatureId } = parseWithSchema(
        signatureParamsSchema,
        req.params
      );
      const data = await service.removeSignature(
        req.identity,
        id,
        nodeId,
        signatureId
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listPreservedReviewers: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId } = parseWithSchema(repoNodeParamsSchema, req.params);
      const data = await service.listPreservedReviewers(
        req.identity,
        id,
        nodeId
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listSignatureRequests: RequestHandler = async (req, res, next) => {
    try {
      const query = parseWithSchema(
        listSignatureRequestsQuerySchema,
        req.query
      );
      const data = await service.listSignatureRequests(req.identity, query);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const signDocument: RequestHandler = async (req, res, next) => {
    try {
      const { id, nodeId, signatureId } = parseWithSchema(
        signatureParamsSchema,
        req.params
      );
      const body = parseWithSchema(signDocumentBodySchema, req.body);
      const data = await service.signDocument(
        req.identity,
        id,
        nodeId,
        signatureId,
        body,
        signatureRequestContext(req)
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  /** Public external-signing context — token-gated, no identity. */
  const getPublicSignature: RequestHandler = async (req, res, next) => {
    try {
      const { token } = parseWithSchema(accessTokenParamSchema, req.params);
      const data = await service.getPublicSignatureContext(token);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  /** Public external signing — token-gated, no identity. */
  const signDocumentPublic: RequestHandler = async (req, res, next) => {
    try {
      const { token } = parseWithSchema(accessTokenParamSchema, req.params);
      const body = parseWithSchema(signDocumentBodySchema, req.body);
      const data = await service.signDocumentPublic(
        token,
        body,
        signatureRequestContext(req)
      );
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const listPublished: RequestHandler = async (req, res, next) => {
    try {
      const query = parseWithSchema(
        listPublishedDocumentsQuerySchema,
        req.query
      );
      const data = await service.listPublishedDocuments(req.identity, query);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  const getDocumentTreeNode: RequestHandler = async (req, res, next) => {
    try {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const data = await service.getDocumentTreeNode(req.identity, id);
      sendClient(res, data, 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  };

  return {
    overview,
    evidenceCoverage,
    listUnapproved,
    listCertificates,
    listBin,
    suggestEvidence,
    listEvidenceSuggestions,
    confirmEvidence,
    listRepositories,
    createRepository,
    getRepository,
    updateRepository,
    softDeleteRepository,
    restoreRepository,
    hardDeleteRepository,
    copyFolderStructure,
    downloadNodesZip,
    listCrossOrgCopySources,
    createFolder,
    ensureFolder,
    createFiles,
    listNodes,
    getNode,
    listNodeVersions,
    getNodePath,
    updateFolder,
    updateDocument,
    reviewDocument,
    applyComplianceClauses,
    clearComplianceLinks,
    addVersion,
    addRevision,
    createEditorSession,
    editorCallback,
    moveNode,
    changeRepository,
    softDeleteNode,
    restoreNode,
    hardDeleteNode,
    addAuthoriser,
    decideAuthorisation,
    removeAuthoriser,
    shareDocument,
    resolveShare,
    inviteSignatures,
    listSignatures,
    getNodeFileUrl,
    getSignedCopyUrl,
    getNodeContent,
    getNodeRendition,
    ensureNodeRendition,
    getSignedCopyContent,
    getAuditTrail,
    resendSignature,
    removeSignature,
    listPreservedReviewers,
    listSignatureRequests,
    signDocument,
    getPublicSignature,
    signDocumentPublic,
    listPublished,
    getDocumentTreeNode,
  };
}

/** Evidence captured with a signature (IP honours Express `trust proxy`). */
function signatureRequestContext(req: Parameters<RequestHandler>[0]): {
  ip: string | null;
  userAgent: string | null;
} {
  return {
    ip: req.ip ?? null,
    userAgent: req.get("user-agent")?.slice(0, 500) ?? null,
  };
}

/**
 * Every document response goes through here: storage bucket/key never leave
 * the server (see lib/client-payload.ts).
 */
function sendClient(
  res: Parameters<typeof sendSuccess>[0],
  data: unknown,
  status = 200,
  correlationId?: string
): void {
  sendSuccess(res, toClientPayload(data), status, correlationId);
}
