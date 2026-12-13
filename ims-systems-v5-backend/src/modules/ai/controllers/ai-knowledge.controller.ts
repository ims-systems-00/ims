/**
 * ALICE document knowledge HTTP: per-document readability (any reader of
 * the document), organisation status / re-index / on-off (organisation
 * admins: update permission on "organisation").
 */

import type { RequestHandler } from "express";
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  parseWithSchema,
  sendSuccess,
} from "../../../shared";
import type { AliceKnowledge } from "../knowledge";

const nodeParamSchema = z.object({ nodeId: z.string().trim().regex(/^[a-f0-9]{24}$/i) });
const enabledBodySchema = z.object({ enabled: z.boolean() });

function requireOrg(identity: SecurityIdentity | null | undefined) {
  if (!identity?.subjectId) throw new UnauthorizedError();
  if (!identity.organizationId) throw new ForbiddenError("Organisation context is required");
  return { identity, organizationId: identity.organizationId };
}

export type AiKnowledgeController = {
  documentStatus: RequestHandler;
  organisationStatus: RequestHandler;
  reindex: RequestHandler;
  setEnabled: RequestHandler;
};

export function createAiKnowledgeController(deps: {
  knowledge: AliceKnowledge;
  authorizer: Authorizer;
}): AiKnowledgeController {
  const allow = async (identity: SecurityIdentity, action: string, resourceType: string) => {
    try {
      return await deps.authorizer.allow({
        identity,
        action,
        resourceType,
        organizationId: identity.organizationId,
      });
    } catch {
      return false;
    }
  };

  const documentStatus: RequestHandler = async (req, res, next) => {
    try {
      const { identity, organizationId } = requireOrg(req.identity);
      const { nodeId } = parseWithSchema(nodeParamSchema, req.params);
      // Same visibility as ALICE: the user must be able to see the document.
      const facts = await deps.knowledge.facts.getDocument(identity, organizationId, {
        documentId: nodeId,
      });
      if (facts.status === "forbidden") throw new ForbiddenError("No access to this document");
      if (facts.status !== "ok") throw new NotFoundError("Document not found");
      sendSuccess(res, await deps.knowledge.documentStatus(organizationId, nodeId), 200);
    } catch (error) {
      next(error);
    }
  };

  const requireAdmin = async (identity: SecurityIdentity) => {
    if (!(await allow(identity, "update", "organisation"))) {
      throw new ForbiddenError("Only organisation admins can manage ALICE document reading");
    }
  };

  const organisationStatus: RequestHandler = async (req, res, next) => {
    try {
      const { identity, organizationId } = requireOrg(req.identity);
      await requireAdmin(identity);
      sendSuccess(res, await deps.knowledge.organisationStatus(organizationId), 200);
    } catch (error) {
      next(error);
    }
  };

  const reindex: RequestHandler = async (req, res, next) => {
    try {
      const { identity, organizationId } = requireOrg(req.identity);
      await requireAdmin(identity);
      sendSuccess(res, await deps.knowledge.reindex(organizationId), 202);
    } catch (error) {
      next(error);
    }
  };

  const setEnabled: RequestHandler = async (req, res, next) => {
    try {
      const { identity, organizationId } = requireOrg(req.identity);
      await requireAdmin(identity);
      const { enabled } = parseWithSchema(enabledBodySchema, req.body);
      await deps.knowledge.setEnabled(organizationId, enabled, identity.subjectId);
      sendSuccess(res, await deps.knowledge.organisationStatus(organizationId), 200);
    } catch (error) {
      next(error);
    }
  };

  return { documentStatus, organisationStatus, reindex, setEnabled };
}
