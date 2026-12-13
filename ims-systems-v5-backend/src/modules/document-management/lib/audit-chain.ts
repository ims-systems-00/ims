/**
 * Hash chain for the document audit trail.
 *
 * Each event's hash covers its content plus the previous event's hash, and
 * events are numbered 1, 2, 3… per chain. Editing an event changes its hash;
 * removing one leaves a gap in the numbers or a broken prevHash link; removing
 * the newest event leaves the chain head (stored separately) pointing past
 * the end. Any of these makes verifyAuditChain report "broken".
 */

import {
  canonicalJson,
  GENESIS_HASH,
  sha256Hex,
  verifyHashChain,
  type ChainHead,
  type ChainVerdict,
} from "../../../shared/audit-chain";

export { canonicalJson };

export const AUDIT_GENESIS_HASH = GENESIS_HASH;

export type AuditActor = {
  kind: "user" | "external" | "system";
  id: string | null;
  name: string;
  email: string | null;
};

/** The fields an event's hash covers. */
export type AuditHashedFields = {
  organizationId: string;
  chainKey: string;
  seq: number;
  documentNodeId: string;
  type: string;
  actor: AuditActor;
  summary: string;
  data: Record<string, unknown>;
  occurredAt: Date;
  prevHash: string;
};

export type AuditChainEvent = AuditHashedFields & { hash: string };

export type AuditChainHead = ChainHead;

export type AuditChainVerdict = ChainVerdict;

export function computeAuditHash(fields: AuditHashedFields): string {
  const payload: AuditHashedFields = {
    organizationId: fields.organizationId,
    chainKey: fields.chainKey,
    seq: fields.seq,
    documentNodeId: fields.documentNodeId,
    type: fields.type,
    actor: {
      kind: fields.actor.kind,
      id: fields.actor.id ?? null,
      name: fields.actor.name,
      email: fields.actor.email ?? null,
    },
    summary: fields.summary,
    data: fields.data ?? {},
    occurredAt: new Date(fields.occurredAt),
    prevHash: fields.prevHash,
  };
  return sha256Hex(canonicalJson(payload));
}

/**
 * Verify a chain. `events` may arrive in any order; `head` is the separately
 * stored pointer to the newest event (null when none was ever written).
 */
export function verifyAuditChain(
  events: AuditChainEvent[],
  head: AuditChainHead | null
): AuditChainVerdict {
  return verifyHashChain(events, head, computeAuditHash);
}
